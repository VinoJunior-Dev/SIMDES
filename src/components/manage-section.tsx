"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import Image from "next/image";
import { jsPDF } from "jspdf";
import { Activity, Boxes, BookOpen, Check, Clock3, Eye, FileText, History, Pencil, Plus, Printer, Search, Send, ShieldCheck, Trash2, X } from "lucide-react";
import type { Person } from "@/lib/types";
import { supabase } from "@/lib/supabase";

const ResidentMap = dynamic(() => import("@/components/resident-map"), { ssr: false, loading: () => <div className="map-loading">Memuat peta...</div> });

type Section = "Manajemen Surat" | "Berita & Informasi" | "Aset Desa" | "Manajemen Pengguna";
type Row = Record<string, unknown> & { id: string };
type Field = { name: string; label: string; type?: "text" | "email" | "password" | "number" | "textarea" | "select" | "checkbox" | "file"; required?: boolean; options?: string[]; hint?: string };
type Notice = (message: string) => void;

const fieldSets: Record<Section, Field[]> = {
  "Manajemen Surat": [
    { name: "applicant_name", label: "Nama pemohon", required: true },
    { name: "letter_type", label: "Jenis surat", type: "select", required: true, options: ["domisili", "pengantar_skck", "keterangan_usaha", "keterangan_tidak_mampu", "lainnya"] },
    { name: "purpose", label: "Keperluan", type: "textarea", required: true },
  ],
  "Berita & Informasi": [
    { name: "title", label: "Judul berita", required: true },
    { name: "category", label: "Kategori", type: "select", required: true, options: ["Pengumuman", "Kegiatan", "Kesehatan", "Informasi"] },
    { name: "excerpt", label: "Ringkasan", type: "textarea" },
    { name: "body", label: "Isi berita", type: "textarea", required: true },
    { name: "image", label: "Gambar berita", type: "file", hint: "PNG, JPG, atau WebP. Maksimal 5 MB." },
    { name: "is_published", label: "Terbitkan sekarang", type: "checkbox" },
  ],
  "Aset Desa": [
    { name: "name", label: "Nama aset", required: true },
    { name: "category", label: "Kategori", type: "select", required: true, options: ["Bangunan", "Tanah", "Kendaraan", "Peralatan", "Lainnya"] },
    { name: "quantity", label: "Jumlah", type: "number", required: true },
    { name: "condition", label: "Kondisi", type: "select", required: true, options: ["Baik", "Perlu perbaikan", "Rusak"] },
    { name: "location", label: "Lokasi", required: true },
    { name: "latitude", label: "Latitude", type: "number", hint: "Opsional. Isi bersama longitude." },
    { name: "longitude", label: "Longitude", type: "number", hint: "Opsional. Isi bersama latitude." },
    { name: "notes", label: "Catatan", type: "textarea" },
  ],
  "Manajemen Pengguna": [
    { name: "full_name", label: "Nama lengkap", required: true },
    { name: "email", label: "Email", type: "email", required: true },
    { name: "password", label: "Kata sandi akun", type: "password", required: true, hint: "Minimal 8 karakter." },
    { name: "role", label: "Role", type: "select", required: true, options: ["admin", "petugas"] },
  ],
};

const titles: Record<Section, string> = {
  "Manajemen Surat": "Permohonan surat warga",
  "Berita & Informasi": "Berita dan pengumuman desa",
  "Aset Desa": "Inventaris aset desa",
  "Manajemen Pengguna": "Akun petugas SIMDES",
};

const isPrintable = (status: unknown) => status === "disetujui" || status === "selesai";
const display = (value: unknown) => value == null || value === "" ? "-" : String(value);
const dateText = (value: unknown) => value ? new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short" }).format(new Date(String(value))) : "-";
const slugify = (value: string) => value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
const errorText = (error: unknown, fallback: string) => typeof error === "object" && error !== null && "message" in error ? String(error.message) : fallback;

function ModuleHeading({ title, desc, action }: { title: string; desc: string; action?: React.ReactNode }) {
  return <div className="page-heading"><div><div className="eyebrow">ADMINISTRASI DESA</div><h1>{title}</h1><p>{desc}</p></div>{action}</div>;
}

export default function ManageSection({ section, role, onNotify }: { section: Section; role: string; onNotify: Notice }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("Semua status");
  const [listPage, setListPage] = useState(0);
  const [loading, setLoading] = useState(Boolean(supabase));
  const [error, setError] = useState("");
  const [truncated, setTruncated] = useState(false);
  const [modal, setModal] = useState(false);
  const [editing, setEditing] = useState<Row | null>(null);
  const [detail, setDetail] = useState<Row | null>(null);
  const [historyFor, setHistoryFor] = useState<Row | null>(null);
  const [historyRows, setHistoryRows] = useState<Row[]>([]);
  const [draft, setDraft] = useState<Record<string, string | boolean>>({});
  const [busy, setBusy] = useState(false);

  const isSuperAdmin = role === "super_admin";
  const isAdmin = isSuperAdmin || role === "admin";
  const canWrite = section === "Manajemen Surat" ? role !== "" : section === "Manajemen Pengguna" ? isSuperAdmin : isAdmin;
  const canEdit = section === "Manajemen Surat" ? isAdmin : canWrite;
  const fields = useMemo(() => section === "Manajemen Pengguna" && editing
    ? fieldSets[section].filter(field => field.name === "full_name" || field.name === "role" || field.name === "password").map(field => field.name === "password" ? { ...field, required: false, hint: "Kosongkan bila tidak ingin mengubah kata sandi." } : field.name === "role" && editing.role === "super_admin" ? { ...field, options: ["super_admin", "admin", "petugas"] } : field)
    : fieldSets[section], [section, editing]);

  const load = useCallback(async () => {
    if (!supabase) { setRows([]); setLoading(false); setError(""); setTruncated(false); return; }
    setLoading(true); setError(""); setTruncated(false);
    try {
      if (section === "Manajemen Pengguna") {
        const { data: sessionData } = await supabase.auth.getSession();
        const token = sessionData.session?.access_token;
        if (!token) { setError("Sesi login tidak ditemukan."); setRows([]); return; }
        const response = await fetch("/api/admin/users", { headers: { Authorization: `Bearer ${token}` } });
        const result = await response.json();
        if (!response.ok) { setError(result.error ?? "Gagal memuat akun."); setRows([]); }
        else setRows((result.users ?? []) as Row[]);
        return;
      }
      const table = section === "Manajemen Surat" ? "letters" : section === "Berita & Informasi" ? "news" : "assets";
      const pageSize = 1000; const concurrency = 4;
      const { count, error: countError } = await supabase.from(table).select("id", { count: "exact", head: true });
      if (countError) { setError(countError.message); setRows([]); return; }
      const total = count ?? 0;
      const pageCount = Math.ceil(total / pageSize);
      const rowsByPage: Row[][] = Array.from({ length: pageCount }, () => []);
      let nextPage = 0;
      const loadPage = async () => {
        while (true) {
          const pageIndex = nextPage++;
          if (pageIndex >= pageCount) return;
          const from = pageIndex * pageSize;
          const { data, error: queryError } = await supabase!.from(table).select("*").order("created_at", { ascending: false }).order("id").range(from, from + pageSize - 1);
          if (queryError) throw queryError;
          rowsByPage[pageIndex] = (data ?? []) as Row[];
        }
      };
      await Promise.all(Array.from({ length: Math.min(concurrency, pageCount) }, () => loadPage()));
      setRows(rowsByPage.flat());
      setTruncated(false);
    } catch (caught) { setError(errorText(caught, "Gagal memuat data.")); setRows([]); }
    finally { setLoading(false); }
  }, [section]);

  useEffect(() => { void load(); }, [load]);

  const filtered = useMemo(() => rows.filter(row => {
    const haystack = Object.values(row).map(value => String(value ?? "")).join(" ").toLowerCase();
    const status = section === "Berita & Informasi" ? (row.is_published ? "Terbit" : "Draft") : section === "Manajemen Pengguna" ? String(row.role) : String(row.status ?? row.condition ?? "");
    return haystack.includes(query.toLowerCase()) && (statusFilter === "Semua status" || status === statusFilter);
  }), [rows, query, section, statusFilter]);
  const listPageSize = 20;
  const listPageCount = Math.max(1, Math.ceil(filtered.length / listPageSize));
  const visibleRows = filtered.slice(listPage * listPageSize, (listPage + 1) * listPageSize);
  useEffect(() => { setListPage(0); }, [query, statusFilter, section]);
  useEffect(() => { setListPage(current => Math.min(current, listPageCount - 1)); }, [listPageCount]);

  const startCreate = () => {
    setEditing(null);
    setDraft(Object.fromEntries(fieldSets[section].map(field => [field.name, field.type === "checkbox" ? false : field.name === "quantity" ? "1" : ""])));
    setModal(true);
  };
  const startEdit = (row: Row) => {
    setEditing(row);
    const nextDraft: Record<string, string | boolean> = {};
    for (const field of fields) {
      const value = row[field.name];
      nextDraft[field.name] = typeof value === "boolean" ? value : value == null ? field.type === "checkbox" ? false : "" : String(value);
    }
    setDraft(nextDraft);
    setModal(true);
  };

  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setBusy(true);
    try {
      if (section === "Manajemen Pengguna" && !supabase) {
        if (editing) setRows(current => current.map(row => row.id === editing.id ? { ...row, full_name: draft.full_name, role: draft.role } : row));
        else setRows(current => [{ id: crypto.randomUUID(), full_name: draft.full_name, email: draft.email, role: draft.role, created_at: new Date().toISOString() }, ...current]);
        setModal(false); onNotify("Perubahan akun diterapkan."); return;
      }
      if (section === "Manajemen Pengguna" && supabase) {
        const { data: sessionData } = await supabase.auth.getSession();
        const token = sessionData.session?.access_token;
        if (!token) throw new Error("Sesi login tidak ditemukan.");
        if (editing) {
          const password = String(draft.password ?? "");
          if (password && password.length < 8) throw new Error("Kata sandi minimal 8 karakter.");
          const response = await fetch("/api/admin/users", {
            method: "PATCH",
            headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
            body: JSON.stringify({ id: editing.id, full_name: draft.full_name, role: draft.role, ...(password ? { password } : {}) }),
          });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error ?? "Gagal memperbarui akun.");
        } else {
          const response = await fetch("/api/admin/users", { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(draft) });
          const result = await response.json(); if (!response.ok) throw new Error(result.error ?? "Gagal membuat akun.");
        }
        setModal(false); await load(); onNotify("Data akun berhasil disimpan."); return;
      }

      const form = event.currentTarget;
      const formData = new FormData(form);
      const payload: Record<string, unknown> = {};
      for (const field of fields) {
        if (field.type === "file" || field.type === "checkbox") continue;
        const value = String(formData.get(field.name) ?? "").trim();
        payload[field.name] = field.type === "number" && value ? Number(value) : value || null;
      }
      if (section === "Manajemen Surat" && !editing) payload.status = "diajukan";
      if (section === "Berita & Informasi") {
        payload.slug = slugify(String(payload.title ?? ""));
        payload.is_published = Boolean(draft.is_published);
        payload.published_at = payload.is_published ? new Date().toISOString() : null;
        if (supabase) {
          const { data: userData } = await supabase.auth.getUser();
          payload.author_id = userData.user?.id ?? null;
          const file = formData.get("image");
          if (file instanceof File && file.size > 0) {
            if (file.size > 5 * 1024 * 1024) throw new Error("Ukuran gambar maksimal 5 MB.");
            if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error("Format gambar harus PNG, JPG, atau WebP.");
            const path = `${Date.now()}-${slugify(file.name)}`;
            const { error: uploadError } = await supabase.storage.from("news-images").upload(path, file, { upsert: true });
            if (uploadError) throw uploadError;
            payload.image_url = supabase.storage.from("news-images").getPublicUrl(path).data.publicUrl;
          }
        }
      }
      if (section === "Aset Desa") {
        const lat = payload.latitude; const lng = payload.longitude;
        if ((lat == null) !== (lng == null)) throw new Error("Isi latitude dan longitude bersama-sama.");
      }

      if (!supabase) {
        const row = { ...payload, id: editing?.id ?? crypto.randomUUID(), created_at: editing?.created_at ?? new Date().toISOString() } as Row;
        setRows(current => editing ? current.map(item => item.id === editing.id ? row : item) : [row, ...current]);
      } else {
        const table = section === "Manajemen Surat" ? "letters" : section === "Berita & Informasi" ? "news" : "assets";
        const result = editing
          ? await supabase.from(table).update({ ...payload, updated_at: new Date().toISOString() }).eq("id", editing.id)
          : await supabase.from(table).insert(payload);
        if (result.error) throw result.error;
        setModal(false); await load(); onNotify("Perubahan berhasil disimpan."); return;
      }
      setModal(false); onNotify("Perubahan berhasil diterapkan.");
    } catch (caught) {
      onNotify(errorText(caught, "Terjadi kesalahan saat menyimpan."));
    } finally { setBusy(false); }
  };

  const remove = async (row: Row) => {
    const label = String(row.title ?? row.name ?? row.applicant_name ?? row.full_name ?? "data");
    if (!window.confirm(`Hapus ${label}? Tindakan ini tidak dapat dibatalkan.`)) return;
    try {
      if (section === "Manajemen Pengguna" && supabase) {
        const { data } = await supabase.auth.getSession(); const token = data.session?.access_token;
        if (!token) throw new Error("Sesi login tidak ditemukan.");
        const response = await fetch(`/api/admin/users?id=${encodeURIComponent(row.id)}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
        const result = await response.json(); if (!response.ok) throw new Error(result.error ?? "Gagal menghapus akun.");
      } else if (supabase) {
        const table = section === "Manajemen Surat" ? "letters" : section === "Berita & Informasi" ? "news" : "assets";
        const { error: deleteError } = await supabase.from(table).delete().eq("id", row.id);
        if (deleteError) throw deleteError;
      }
      setRows(current => current.filter(item => item.id !== row.id));
      onNotify("Data berhasil dihapus.");
    } catch (caught) { onNotify(errorText(caught, "Gagal menghapus data.")); }
  };

  const updateStatus = async (row: Row, status: string) => {
    if (!supabase) { setRows(current => current.map(item => item.id === row.id ? { ...item, status } : item)); onNotify(`Status diubah menjadi ${status}.`); return; }
    try {
      const { data: userData } = await supabase.auth.getUser();
      const { error: updateError } = await supabase.from("letters").update({ status, reviewer_id: userData.user?.id ?? null, updated_at: new Date().toISOString() }).eq("id", row.id);
      if (updateError) onNotify(`Status gagal diperbarui: ${updateError.message}`);
      else { await load(); onNotify("Status surat berhasil diperbarui."); }
    } catch (caught) { onNotify(errorText(caught, "Gagal mengubah status surat.")); }
  };

  const togglePublish = async (row: Row) => {
    const next = !row.is_published;
    try {
      if (supabase) {
        const { error: publishError } = await supabase.from("news").update({ is_published: next, published_at: next ? new Date().toISOString() : null, updated_at: new Date().toISOString() }).eq("id", row.id);
        if (publishError) throw publishError;
        await load();
      } else {
        setRows(current => current.map(item => item.id === row.id ? { ...item, is_published: next } : item));
      }
      onNotify(next ? "Berita diterbitkan." : "Berita dijadikan draft.");
    } catch (caught) { onNotify(errorText(caught, "Status publikasi gagal diperbarui.")); }
  };

  const printLetter = (row: Row) => {
    if (!isPrintable(row.status)) { onNotify("Surat hanya dapat dicetak setelah disetujui."); return; }
    try {
      const doc = new jsPDF({ unit: "mm", format: "a4" });
      const pageWidth = doc.internal.pageSize.getWidth();
      const margin = 20;
      const contentWidth = pageWidth - margin * 2;
      const title = `SURAT ${String(row.letter_type ?? "KETERANGAN").replaceAll("_", " ").toUpperCase()}`;
      const date = new Intl.DateTimeFormat("id-ID", { dateStyle: "long" }).format(new Date());
      const body = `Yang bertanda tangan di bawah ini Kepala Desa Sukamaju, Kecamatan Cibiru, Kota Bandung, menerangkan bahwa:`;
      const lines = [
        `Nama           : ${display(row.applicant_name)}`,
        `Jenis Surat    : ${display(row.letter_type).replaceAll("_", " ")}`,
        `Keperluan      : ${display(row.purpose)}`,
        `Status         : ${display(row.status)}`,
        `Tanggal ajukan : ${dateText(row.created_at)}`,
      ];
      const closing = "Demikian surat keterangan ini dibuat untuk dipergunakan sebagaimana mestinya.";

      doc.setFont("times", "bold"); doc.setFontSize(14);
      doc.text("PEMERINTAH DESA SUKAMAJU", pageWidth / 2, 20, { align: "center" });
      doc.setFontSize(10); doc.setFont("times", "normal");
      doc.text("Kecamatan Cibiru, Kota Bandung", pageWidth / 2, 26, { align: "center" });
      doc.setLineWidth(0.5); doc.line(margin, 30, pageWidth - margin, 30);
      doc.setLineWidth(0.2); doc.line(margin, 31, pageWidth - margin, 31);

      doc.setFont("times", "bold"); doc.setFontSize(13);
      doc.text(title, pageWidth / 2, 44, { align: "center" });
      const titleWidth = doc.getTextWidth(title);
      doc.setLineWidth(0.3); doc.line((pageWidth - titleWidth) / 2, 45.5, (pageWidth + titleWidth) / 2, 45.5);
      doc.setFont("times", "normal"); doc.setFontSize(11);
      doc.text(`Nomor: ${String(row.id).slice(0, 8).toUpperCase()}/DS/${new Date().getFullYear()}`, pageWidth / 2, 52, { align: "center" });

      doc.text(doc.splitTextToSize(body, contentWidth), margin, 66);
      let y = 78;
      lines.forEach((line) => { doc.text(line, margin + 6, y); y += 8; });
      y += 4;
      doc.text(doc.splitTextToSize(closing, contentWidth), margin, y);
      y += 20;

      const signX = pageWidth - margin - 55;
      doc.text(`Sukamaju, ${date}`, signX, y, { align: "left" });
      doc.text("Kepala Desa Sukamaju", signX, y + 7, { align: "left" });
      doc.text("________________________", signX, y + 35, { align: "left" });

      const safeName = String(row.applicant_name ?? "surat").replace(/[^a-z0-9-_]+/gi, "-").toLowerCase();
      doc.save(`surat-${String(row.letter_type ?? "keterangan").replaceAll("_", "-")}-${safeName}.pdf`);
      onNotify("Surat berhasil diunduh sebagai PDF.");
    } catch (caught) {
      onNotify(errorText(caught, "Gagal membuat PDF surat."));
    }
  };

  const openHistory = async (row: Row) => {
    setHistoryFor(row); setHistoryRows([]);
    if (!supabase) { onNotify("Riwayat aset belum tersedia."); return; }
    try {
      const { data, error: historyError } = await supabase.from("asset_history").select("*").eq("asset_id", row.id).order("created_at", { ascending: false });
      if (historyError) onNotify(`Riwayat gagal dimuat: ${historyError.message}`); else setHistoryRows((data ?? []) as Row[]);
    } catch (caught) { onNotify(errorText(caught, "Riwayat aset gagal dimuat.")); }
  };

  const statusOptions = section === "Manajemen Surat" ? ["Semua status", "diajukan", "diproses", "disetujui", "ditolak", "selesai"] : section === "Berita & Informasi" ? ["Semua status", "Terbit", "Draft"] : section === "Manajemen Pengguna" ? ["Semua status", "super_admin", "admin", "petugas"] : ["Semua status", "Baik", "Perlu perbaikan", "Rusak"];
  const counter = rows.length;
  const assetsAsPeople = useMemo(() => rows.filter(row => row.latitude != null && row.longitude != null).map(row => ({ id: row.id, name: String(row.name), nik: "", gender: "Laki-laki", age: 0, job: String(row.category ?? "Aset"), rt: String(row.location ?? ""), status: "Aset", lat: Number(row.latitude), lng: Number(row.longitude) } as Person)), [rows]);

  return <>
    <ModuleHeading title={section} desc={titles[section]} action={canWrite ? <button className="primary-btn" onClick={startCreate}><Plus size={17}/>{section === "Manajemen Surat" ? "Ajukan Surat" : section === "Manajemen Pengguna" ? "Tambah Pengguna" : section === "Aset Desa" ? "Tambah Aset" : "Tambah Berita"}</button> : <span className="preview-badge">Akses baca</span>} />
    {error && <div className="module-error">{error}<button onClick={()=>void load()}>Coba lagi</button></div>}

    <div className="module-stats"><div className="module-stat"><Activity size={20}/><span>{supabase ? "Total data" : "Total data"}</span><b>{counter}</b></div><div className="module-stat"><Check size={20}/><span>Aktif / selesai</span><b>{rows.filter(row=>row.status==="selesai"||row.is_published===true||row.condition==="Baik"||row.role!==undefined).length}</b></div><div className="module-stat"><Clock3 size={20}/><span>Perlu ditinjau</span><b>{rows.filter(row=>row.status==="diajukan"||row.status==="diproses"||row.is_published===false||row.condition==="Perlu perbaikan"||row.condition==="Rusak").length}</b></div></div>
    {section === "Aset Desa" && <section className="panel asset-map-panel"><div className="panel-head"><div><h2>Peta aset desa</h2><p>{assetsAsPeople.length} aset memiliki koordinat</p></div></div><ResidentMap people={assetsAsPeople} compact/></section>}
    <section className="panel module-panel">
      <div className="panel-head"><div><h2>{section}</h2><p>{loading ? "Memuat data..." : `${rows.length} data tersedia`}</p></div><div className="table-actions"><div className="searchbox"><Search size={16}/><input placeholder="Cari data..." value={query} onChange={event=>setQuery(event.target.value)}/></div><select value={statusFilter} onChange={event=>setStatusFilter(event.target.value)} aria-label="Filter status">{statusOptions.map(status=><option key={status}>{status}</option>)}</select></div></div>
      <div className="module-list">{loading ? <div className="module-empty">Memuat data...</div> : filtered.length ? visibleRows.map((row,index)=>{
        const name = String(row.title ?? row.name ?? row.applicant_name ?? row.full_name ?? "Data");
        const letterStatusLabels: Record<string,string> = { diajukan: "Diajukan", diproses: "Diproses", disetujui: "Disetujui", ditolak: "Ditolak", selesai: "Selesai" };
        const state = section === "Berita & Informasi" ? (row.is_published ? "Terbit" : "Draft") : section === "Manajemen Pengguna" ? String(row.role ?? "petugas") : section === "Manajemen Surat" ? letterStatusLabels[String(row.status)] ?? String(row.status) : String(row.condition ?? "Aktif");
        const meta = section === "Manajemen Surat" ? `${display(row.letter_type)} | ${dateText(row.created_at)}` : section === "Berita & Informasi" ? `${display(row.category)} | ${dateText(row.created_at)}` : section === "Aset Desa" ? `${display(row.category)} | ${display(row.location)} | ${display(row.quantity)} unit` : `${display(row.email)} | ${state}`;
        return <div className="module-row" key={row.id}><div className={`module-row-icon tone-${index%4}`}>{section === "Manajemen Surat" ? <FileText size={18}/> : section === "Berita & Informasi" ? <BookOpen size={18}/> : section === "Aset Desa" ? <Boxes size={18}/> : <ShieldCheck size={18}/>}</div>{section === "Berita & Informasi" && typeof row.image_url === "string" && <Image className="news-thumb" src={row.image_url} alt="" width={42} height={36} sizes="42px"/>}<div className="module-row-main"><b>{name}</b><span>{meta}</span></div><span className={`status ${state === "Ditolak" ? "rejected" : ["Diajukan","Diproses","Draft","Perlu perbaikan","Rusak"].includes(state)?"pending":"done"}`}>{state}</span><div className="row-controls"><button className="icon-btn" onClick={()=>setDetail(row)} aria-label={`Detail ${name}`} title="Detail"><Eye size={16}/></button>{section === "Manajemen Surat" && isPrintable(row.status) && <button className="icon-btn" onClick={()=>printLetter(row)} aria-label="Cetak surat" title="Cetak / simpan PDF"><Printer size={16}/></button>}{section === "Manajemen Surat" && isAdmin && row.status !== "selesai" && row.status !== "ditolak" && row.status !== "disetujui" && <><button className="icon-btn success-action" onClick={()=>void updateStatus(row,"disetujui")} aria-label="Setujui surat" title="Setujui"><Check size={16}/></button><button className="icon-btn danger-action" onClick={()=>void updateStatus(row,"ditolak")} aria-label="Tolak surat" title="Tolak"><X size={16}/></button></>}{section === "Manajemen Surat" && isAdmin && row.status === "disetujui" && <button className="icon-btn success-action" onClick={()=>void updateStatus(row,"selesai")} aria-label="Tandai surat selesai" title="Tandai selesai"><Check size={16}/></button>}{section === "Berita & Informasi" && isAdmin && <button className="icon-btn" onClick={()=>void togglePublish(row)} aria-label={row.is_published?"Jadikan draft":"Terbitkan berita"} title={row.is_published?"Jadikan draft":"Terbitkan"}><Send size={16}/></button>}{section === "Aset Desa" && <button className="icon-btn" onClick={()=>void openHistory(row)} aria-label="Riwayat perubahan" title="Riwayat perubahan"><History size={16}/></button>}{canEdit && <button className="icon-btn" onClick={()=>startEdit(row)} aria-label={`Edit ${name}`} title="Edit"><Pencil size={16}/></button>}{canEdit && <button className="icon-btn danger-action" onClick={()=>void remove(row)} aria-label={`Hapus ${name}`} title="Hapus"><Trash2 size={16}/></button>}</div></div>;
      }) : <div className="module-empty">{error ? "Data tidak dapat dimuat." : "Belum ada data. Ubah pencarian/filter atau tambahkan data baru."}</div>}</div>
      <div className="table-footer"><span>Menampilkan {filtered.length ? listPage * listPageSize + 1 : 0}–{Math.min((listPage + 1) * listPageSize, filtered.length)} dari {filtered.length} data</span><div className="module-pagination"><button className="page-btn" disabled={listPage === 0} onClick={() => setListPage(current => Math.max(0, current - 1))} aria-label="Halaman sebelumnya">‹</button><span>Halaman {listPage + 1} dari {listPageCount}</span><button className="page-btn" disabled={listPage + 1 >= listPageCount} onClick={() => setListPage(current => Math.min(listPageCount - 1, current + 1))} aria-label="Halaman berikutnya">›</button></div></div>
    </section>
    {modal && <div className="modal-backdrop" onClick={()=>{setModal(false);setEditing(null);}}><form className="modal module-form" onSubmit={save} onClick={event=>event.stopPropagation()}><div className="modal-head"><div><h2>{editing ? "Edit" : "Tambah"} {section}</h2><p>Lengkapi informasi berikut.</p></div><button type="button" className="icon-btn" onClick={()=>setModal(false)} aria-label="Tutup"><X size={19}/></button></div>{fields.map(field=><label key={field.name}>{field.label}{field.type==="textarea"?<textarea name={field.name} required={field.required} value={String(draft[field.name]??"")} onChange={event=>setDraft(current=>({...current,[field.name]:event.target.value}))}/>:field.type==="select"?<select name={field.name} required={field.required} value={String(draft[field.name]??field.options?.[0]??"")} onChange={event=>setDraft(current=>({...current,[field.name]:event.target.value}))}>{field.options?.map(option=><option key={option} value={option}>{option.replaceAll("_"," ")}</option>)}</select>:field.type==="checkbox"?<input type="checkbox" name={field.name} checked={Boolean(draft[field.name])} onChange={event=>setDraft(current=>({...current,[field.name]:event.target.checked}))}/>:<input name={field.name} type={field.type??"text"} accept={field.type==="file"?"image/png,image/jpeg,image/webp":undefined} required={field.required} min={field.name==="latitude"?-90:field.name==="longitude"?-180:field.name==="quantity"?0:undefined} max={field.name==="latitude"?90:field.name==="longitude"?180:undefined} step={field.name==="latitude"||field.name==="longitude"?"any":undefined} value={field.type==="file"?undefined:String(draft[field.name]??"")} onChange={event=>setDraft(current=>({...current,[field.name]:event.target.value}))}/>}{field.hint&&<small className="field-hint">{field.hint}</small>}</label>)}<div className="modal-actions"><button type="button" className="outline-btn" onClick={()=>setModal(false)}>Batal</button><button className="primary-btn" disabled={busy}>{busy?"Menyimpan...":"Simpan"}</button></div></form></div>}
    {detail && <div className="modal-backdrop" onClick={()=>setDetail(null)}><section className="modal" onClick={event=>event.stopPropagation()}><div className="modal-head"><div><h2>{String(detail.title??detail.name??detail.applicant_name??detail.full_name??"Detail")}</h2><p>Informasi lengkap</p></div><button className="icon-btn" onClick={()=>setDetail(null)} aria-label="Tutup"><X size={19}/></button></div>{section === "Berita & Informasi" && typeof detail.image_url === "string" && <Image className="news-detail-image" src={detail.image_url} alt={`Gambar ${String(detail.title ?? "berita")}`} width={1200} height={800} sizes="(max-width: 600px) 100vw, 700px"/>}<div className="detail-grid">{Object.entries(detail).filter(([key,value])=>key!=="id"&&value!=null).map(([key,value])=><div className="detail-pair" key={key}><span>{key.replaceAll("_"," ")}</span><b>{typeof value==="boolean"?(value?"Ya":"Tidak"):String(value)}</b></div>)}</div></section></div>}
    {historyFor && <div className="modal-backdrop" onClick={()=>setHistoryFor(null)}><section className="modal" onClick={event=>event.stopPropagation()}><div className="modal-head"><div><h2>Riwayat aset</h2><p>{String(historyFor.name)}</p></div><button className="icon-btn" onClick={()=>setHistoryFor(null)} aria-label="Tutup"><X size={19}/></button></div>{historyRows.length ? historyRows.map(item=><div className="history-row" key={item.id}><b>{String(item.change_summary)}</b><small>{dateText(item.created_at)}</small></div>) : <div className="module-empty">{supabase?"Belum ada riwayat perubahan untuk aset ini.":"Riwayat perubahan belum tersedia."}</div>}</section></div>}
  </>;
}





