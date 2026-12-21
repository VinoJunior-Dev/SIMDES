import { NextRequest, NextResponse } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export const runtime = "nodejs";

type AdminContext = { client: SupabaseClient; userId: string };

function clients() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !anonKey || !serviceKey) throw new Error("Konfigurasi Supabase server belum lengkap. Tambahkan SUPABASE_SERVICE_ROLE_KEY di .env.local.");
  return {
    auth: createClient(url, anonKey, { auth: { autoRefreshToken: false, persistSession: false } }),
    admin: createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } }),
  };
}

async function authorize(request: NextRequest): Promise<AdminContext> {
  const authorization = request.headers.get("authorization");
  const token = authorization?.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!token) throw new Error("Sesi login tidak ditemukan.");
  const { auth, admin } = clients();
  const { data: { user }, error: authError } = await auth.auth.getUser(token);
  if (authError || !user) throw new Error("Sesi login tidak valid.");
  const { data: profile, error: profileError } = await admin.from("profiles").select("role").eq("id", user.id).single();
  if (profileError || profile?.role !== "super_admin") throw new Error("Hanya super admin yang dapat mengelola akun.");
  return { client: admin, userId: user.id };
}

function errorResponse(error: unknown) {
  const message = error instanceof Error ? error.message : "Permintaan gagal diproses.";
  const status = message.includes("belum lengkap") ? 503 : message.includes("super admin") ? 403 : message.includes("login") ? 401 : 500;
  return NextResponse.json({ error: message }, { status });
}

export async function GET(request: NextRequest) {
  try {
    const { client } = await authorize(request);
    const [{ data: profiles, error: profilesError }, { data: authUsers, error: usersError }] = await Promise.all([
      client.from("profiles").select("id,full_name,role,created_at").order("created_at", { ascending: false }).limit(500),
      client.auth.admin.listUsers({ page: 1, perPage: 1000 }),
    ]);
    if (profilesError) throw profilesError;
    if (usersError) throw usersError;
    const emails = new Map(authUsers.users.map(user => [user.id, user.email ?? ""]));
    const users = (profiles ?? []).map(profile => ({ ...profile, email: emails.get(profile.id) ?? "" }));
    return NextResponse.json({ users });
  } catch (error) { return errorResponse(error); }
}

export async function POST(request: NextRequest) {
  try {
    const { client } = await authorize(request);
    const body = await request.json() as { full_name?: string; email?: string; password?: string; role?: string };
    const fullName = body.full_name?.trim(); const email = body.email?.trim().toLowerCase(); const password = body.password ?? "";
    const role = body.role === "admin" ? "admin" : body.role === "petugas" ? "petugas" : "";
    if (!fullName || !email || password.length < 8 || !role) return NextResponse.json({ error: "Nama, email, role, dan kata sandi minimal 8 karakter wajib diisi." }, { status: 400 });
    const { data, error: createError } = await client.auth.admin.createUser({ email, password, email_confirm: true });
    if (createError || !data.user) throw createError ?? new Error("Akun Auth gagal dibuat.");
    const { error: profileError } = await client.from("profiles").insert({ id: data.user.id, full_name: fullName, role });
    if (profileError) {
      await client.auth.admin.deleteUser(data.user.id);
      throw profileError;
    }
    return NextResponse.json({ user: { id: data.user.id, full_name: fullName, email, role, created_at: data.user.created_at } }, { status: 201 });
  } catch (error) { return errorResponse(error); }
}

export async function PATCH(request: NextRequest) {
  try {
    const { client, userId } = await authorize(request);
    const body = await request.json() as { id?: string; full_name?: string; role?: string; password?: string };
    if (!body.id) return NextResponse.json({ error: "ID pengguna wajib disertakan." }, { status: 400 });
    if (body.password !== undefined && body.password.length < 8) return NextResponse.json({ error: "Kata sandi minimal 8 karakter." }, { status: 400 });
    if (body.role !== undefined && !["super_admin", "admin", "petugas"].includes(body.role)) return NextResponse.json({ error: "Role pengguna tidak valid." }, { status: 400 });
    const fullName = body.full_name?.trim();
    if (body.full_name !== undefined && !fullName) return NextResponse.json({ error: "Nama lengkap wajib diisi." }, { status: 400 });
    if (body.password === undefined && body.full_name === undefined && body.role === undefined) return NextResponse.json({ error: "Tidak ada data yang diubah." }, { status: 400 });
    const { data: target, error: targetError } = await client.from("profiles").select("role").eq("id", body.id).single();
    if (targetError) throw targetError;
    if (body.role && body.role !== target.role) {
      if (body.id === userId) return NextResponse.json({ error: "Role akun yang sedang digunakan tidak dapat diubah." }, { status: 409 });
      if (target.role === "super_admin" && body.role !== "super_admin") {
        const { count, error: countError } = await client.from("profiles").select("id", { count: "exact", head: true }).eq("role", "super_admin");
        if (countError) throw countError;
        if ((count ?? 0) <= 1) return NextResponse.json({ error: "Super admin terakhir tidak dapat diturunkan rolenya." }, { status: 409 });
      }
    }
    if (body.password !== undefined) {
      const { error: passwordError } = await client.auth.admin.updateUserById(body.id, { password: body.password });
      if (passwordError) throw passwordError;
    }
    const profileUpdate: { full_name?: string; role?: "super_admin" | "admin" | "petugas" } = {};
    if (fullName !== undefined) profileUpdate.full_name = fullName;
    if (body.role !== undefined) profileUpdate.role = body.role as "super_admin" | "admin" | "petugas";
    if (Object.keys(profileUpdate).length) {
      const { error: profileError } = await client.from("profiles").update(profileUpdate).eq("id", body.id);
      if (profileError) throw profileError;
    }
    return NextResponse.json({ success: true });
  } catch (error) { return errorResponse(error); }
}

export async function DELETE(request: NextRequest) {
  try {
    const { client, userId } = await authorize(request);
    const id = request.nextUrl.searchParams.get("id");
    if (!id) return NextResponse.json({ error: "ID pengguna wajib disertakan." }, { status: 400 });
    if (id === userId) return NextResponse.json({ error: "Akun yang sedang digunakan tidak dapat dihapus." }, { status: 400 });
    const { data: target, error: targetError } = await client.from("profiles").select("role").eq("id", id).single();
    if (targetError) throw targetError;
    if (target.role === "super_admin") {
      const { count, error: countError } = await client.from("profiles").select("id", { count: "exact", head: true }).eq("role", "super_admin");
      if (countError) throw countError;
      if ((count ?? 0) <= 1) return NextResponse.json({ error: "Super admin terakhir tidak dapat dihapus." }, { status: 409 });
    }
    const { error: deleteError } = await client.auth.admin.deleteUser(id);
    if (deleteError) throw deleteError;
    return NextResponse.json({ success: true });
  } catch (error) { return errorResponse(error); }
}
