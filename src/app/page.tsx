"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Activity, ArrowUpRight, Bell, BookOpen, Boxes, CalendarDays, Check, ChevronRight, Download, Eye, FileText, LayoutDashboard, Landmark, LogOut, Menu, MoreHorizontal, Pencil, Plus, Search, ShieldCheck, Trash2, Upload, Users, UserRound, Wallet, X } from "lucide-react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import dynamic from "next/dynamic";
import type { Person } from "@/lib/types";
import { supabase } from "@/lib/supabase";
import ManageSection from "@/components/manage-section";

const ResidentMap = dynamic(() => import("@/components/resident-map"), { ssr: false, loading: () => <div className="map-loading">Memuat peta lokasi…</div> });

type Section = "Dashboard" | "Data Penduduk" | "Manajemen Surat" | "Berita & Informasi" | "Aset Desa" | "Manajemen Pengguna";
const nav: { title: string; items: { label: Section; icon: typeof LayoutDashboard }[] }[] = [
  { title: "MENU UTAMA", items: [{ label: "Dashboard", icon: LayoutDashboard }, { label: "Data Penduduk", icon: Users }, { label: "Manajemen Surat", icon: FileText }] },
  { title: "LAYANAN DESA", items: [{ label: "Berita & Informasi", icon: BookOpen }, { label: "Aset Desa", icon: Boxes }, { label: "Manajemen Pengguna", icon: ShieldCheck }] },
];
type PopulationInterval = "day" | "week" | "month" | "year";
type PopulationBucket = { key: string; label: string; total: number };

function populationPeriod(interval: PopulationInterval, now = new Date()) {
  const startOfWeek = (date: Date) => {
    const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
    return monday;
  };
  let end: Date;
  let bucketCount: number;
  if (interval === "day") {
    end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    bucketCount = 30;
  } else if (interval === "week") {
    end = startOfWeek(now);
    end.setDate(end.getDate() + 7);
    bucketCount = 12;
  } else if (interval === "month") {
    end = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    bucketCount = 12;
  } else {
    end = new Date(now.getFullYear() + 1, 0, 1);
    bucketCount = 5;
  }

  const start = new Date(end);
  if (interval === "day") start.setDate(start.getDate() - bucketCount);
  else if (interval === "week") start.setDate(start.getDate() - bucketCount * 7);
  else if (interval === "month") start.setMonth(start.getMonth() - bucketCount);
  else start.setFullYear(start.getFullYear() - bucketCount);

  const format = (date: Date, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("id-ID", options).format(date);
  const buckets: PopulationBucket[] = Array.from({ length: bucketCount }, (_, index) => {
    const date = new Date(start);
    if (interval === "day") date.setDate(date.getDate() + index);
    else if (interval === "week") date.setDate(date.getDate() + index * 7);
    else if (interval === "month") date.setMonth(date.getMonth() + index);
    else date.setFullYear(date.getFullYear() + index);

    const key = interval === "day" ? `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`
      : interval === "week" ? `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`
      : interval === "month" ? `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`
      : String(date.getFullYear());
    const label = interval === "day" || interval === "week" ? format(date, { day: "numeric", month: "short" })
      : interval === "month" ? format(date, { month: "short", year: "2-digit" })
      : String(date.getFullYear());
    return { key, label, total: 0 };
  });
  return { start, end, buckets, startOfWeek };
}

function populationBucketKey(date: Date, interval: PopulationInterval, startOfWeek: (date: Date) => Date) {
  if (interval === "day") return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  if (interval === "week") {
    const monday = startOfWeek(date);
    return `${monday.getFullYear()}-${String(monday.getMonth() + 1).padStart(2, "0")}-${String(monday.getDate()).padStart(2, "0")}`;
  }
  if (interval === "month") return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
  return String(date.getFullYear());
}
const formatCount = (n: number) => new Intl.NumberFormat("id-ID").format(n);
const isProduction = process.env.NODE_ENV === "production";
const ageFromBirthDate = (value: string) => {
  const [year, month, day] = value.split("-").map(Number); const now = new Date();
  return now.getFullYear() - year - (now.getMonth() + 1 < month || (now.getMonth() + 1 === month && now.getDate() < day) ? 1 : 0);
};
const birthDateForAge = (age: number) => { const date = new Date(); date.setFullYear(date.getFullYear() - age); return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}`; };
const residentCsvHeaders = ["NIK", "Nama Lengkap", "Jenis Kelamin", "Tanggal Lahir", "Pekerjaan", "Nomor KK", "Peran Keluarga", "RT", "RW", "Alamat", "Latitude", "Longitude"];

function parseCsv(text: string): string[][] {
  let delimiter = ",";
  let scanQuoted = false; let commaCount = 0; let semicolonCount = 0;
  for (let index = 0; index < text.length && text[index] !== "\n" && text[index] !== "\r"; index += 1) {
    const character = text[index];
    if (character === '"' && text[index + 1] === '"' && scanQuoted) index += 1;
    else if (character === '"') scanQuoted = !scanQuoted;
    else if (!scanQuoted && character === ",") commaCount += 1;
    else if (!scanQuoted && character === ";") semicolonCount += 1;
  }
  if (semicolonCount > commaCount) delimiter = ";";
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character === '"' && text[index + 1] === '"') { field += '"'; index += 1; }
      else if (character === '"') quoted = false;
      else field += character;
    } else if (character === '"') {
      if (field.length) throw new Error(`Format CSV tidak valid pada karakter ${index + 1}.`);
      quoted = true;
    } else if (character === delimiter) {
      row.push(field); field = "";
    } else if (character === "\n" || character === "\r") {
      if (character === "\r" && text[index + 1] === "\n") index += 1;
      row.push(field); field = "";
      if (row.some(value => value.trim() !== "")) rows.push(row);
      row = [];
    } else field += character;
  }
  if (quoted) throw new Error("File CSV memiliki tanda kutip yang belum ditutup.");
  row.push(field);
  if (row.some(value => value.trim() !== "")) rows.push(row);
  if (rows.length < 2) throw new Error("CSV harus berisi header dan minimal satu baris data.");
  return rows;
}

const normalizeCsvHeader = (value: string) => value.replace(/^\uFEFF/, "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[_-]+/g, " ").replace(/\s+/g, " ");
const isIsoDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

const RESIDENT_SELECT = "id,nik,full_name,gender,birth_date,created_at,occupation,family_card_number,family_role,rt,rw,address,latitude,longitude";
const mapResidentRow = (row: Record<string, unknown>): Person => {
  const birthDate = String(row.birth_date ?? "");
  return { id: String(row.id), nik: String(row.nik ?? ""), name: String(row.full_name ?? ""), gender: row.gender === "Perempuan" ? "Perempuan" : "Laki-laki", age: ageFromBirthDate(birthDate), birthDate, createdAt: String(row.created_at ?? ""), job: String(row.occupation ?? "Belum diisi") || "Belum diisi", familyCardNumber: String(row.family_card_number ?? ""), rt: String(row.rt ?? "-") || "-", rw: String(row.rw ?? ""), address: String(row.address ?? ""), status: String(row.family_role ?? "Warga") || "Warga", lat: row.latitude == null || row.latitude === "" ? Number.NaN : Number(row.latitude), lng: row.longitude == null || row.longitude === "" ? Number.NaN : Number(row.longitude) };
};

async function fetchResidentPeople(options?: { onBatch?: (people: Person[]) => void; signal?: { cancelled: boolean } }) {
  if (!supabase) return { people: [] as Person[], error: null as string | null, truncated: false };
  const pageSize = 1000; const maximum = 100000; const concurrency = 4;
  try {
    const first = await supabase.from("residents").select(RESIDENT_SELECT, { count: "exact" }).order("id").range(0, pageSize - 1);
    if (first.error) return { people: [] as Person[], error: first.error.message, truncated: false };

    const total = first.count ?? (first.data?.length ?? 0);
    const pages = Math.ceil(Math.min(total, maximum) / pageSize);
    const recordsByPage: Person[][] = Array.from({ length: Math.max(pages, 1) }, () => []);
    recordsByPage[0] = (first.data ?? []).map(row => mapResidentRow(row as Record<string, unknown>));
    const emit = () => {
      if (options?.signal?.cancelled) return;
      const merged = recordsByPage.flat().sort((a, b) => a.name.localeCompare(b.name, "id") || a.id.localeCompare(b.id));
      options?.onBatch?.(merged);
    };
    emit();
    if (pages <= 1) return { people: recordsByPage[0], error: null, truncated: total > maximum };

    let nextPage = 1;
    const loadPage = async () => {
      while (true) {
        const pageIndex = nextPage++;
        if (pageIndex >= pages || options?.signal?.cancelled) return;
        const from = pageIndex * pageSize;
        const { data, error } = await supabase!.from("residents").select(RESIDENT_SELECT).order("id").range(from, from + pageSize - 1);
        if (error) throw new Error(error.message);
        recordsByPage[pageIndex] = (data ?? []).map(row => mapResidentRow(row as Record<string, unknown>));
        emit();
      }
    };

    await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(pages - 1, 0)) }, () => loadPage()));
    const records = recordsByPage.flat().sort((a, b) => a.name.localeCompare(b.name, "id") || a.id.localeCompare(b.id));
    return { people: records, error: null, truncated: total > maximum };
  } catch (error) {
    return { people: [] as Person[], error: error instanceof Error ? error.message : "Koneksi ke layanan data gagal.", truncated: false };
  }
}

export default function Home() {
  const [section, setSection] = useState<Section>("Dashboard");
  const [people, setPeople] = useState<Person[]>([]);
  const [query, setQuery] = useState("");
  const [gender, setGender] = useState("Semua jenis kelamin");
  const [rt, setRt] = useState("Semua RT");
  const [ageGroup, setAgeGroup] = useState("Semua usia");
  const [jobFilter, setJobFilter] = useState("Semua pekerjaan");
  const [page, setPage] = useState(0);
  const [modal, setModal] = useState(false);
  const [showDeleteAllResidents, setShowDeleteAllResidents] = useState(false);
  const [deleteAllConfirmation, setDeleteAllConfirmation] = useState("");
  const [isDeletingAllResidents, setIsDeletingAllResidents] = useState(false);
  const [editingPerson, setEditingPerson] = useState<Person | null>(null);
  const [detailPerson, setDetailPerson] = useState<Person | null>(null);
  const [mobileNav, setMobileNav] = useState(false);
  const [toast, setToast] = useState("");
  const [databaseReady, setDatabaseReady] = useState(false);
  const [peopleLoading, setPeopleLoading] = useState(Boolean(supabase));
  const [authenticated, setAuthenticated] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [loginError, setLoginError] = useState("");
  const [userRole, setUserRole] = useState(supabase ? "petugas" : isProduction ? "" : "super_admin");
  const [profileName, setProfileName] = useState("Petugas Desa");
  const toastTimer = useRef<number | null>(null);
  const csvInputRef = useRef<HTMLInputElement | null>(null);
  const [isImportingCsv, setIsImportingCsv] = useState(false);
  const [csvImportProgress, setCsvImportProgress] = useState<{ current: number; total: number; inserted: number; skipped: number; failed: number } | null>(null);
  const [csvImportErrors, setCsvImportErrors] = useState<string[]>([]);
  const [csvImportResult, setCsvImportResult] = useState("");
  const notify = useCallback((message: string) => {
    setToast(message);
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => { setToast(""); toastTimer.current = null; }, 2800);
  }, []);
  const downloadResidentTemplate = () => {
    const csv = `\uFEFF${residentCsvHeaders.join(",")}\r\n`;
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url; anchor.download = "template-data-penduduk.csv"; anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const importResidentsFromCsv = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    if (!file) return;
    setIsImportingCsv(true); setCsvImportResult(""); setCsvImportErrors([]); setCsvImportProgress(null);
    const errors: string[] = [];
    let inserted = 0; let skipped = 0; let failed = 0;
    const addError = (message: string) => { failed += 1; if (errors.length < 10) errors.push(message); };
    try {
      if (!file.name.toLowerCase().endsWith(".csv") && file.type !== "text/csv") throw new Error("Pilih file dengan format CSV.");
      if (file.size > 25 * 1024 * 1024) throw new Error("Ukuran CSV maksimal 25 MB.");
      if (supabase && !databaseReady) throw new Error("Data penduduk belum selesai dimuat.");
      const rows = parseCsv(await file.text());
      const maxRows = 100000;
      if (rows.length - 1 > maxRows) throw new Error(`Maksimal ${new Intl.NumberFormat("id-ID").format(maxRows)} baris per file.`);
      const headerAliases: Record<string, string[]> = {
        nik: ["nik"], full_name: ["nama lengkap", "nama", "full name"], gender: ["jenis kelamin", "gender"],
        birth_date: ["tanggal lahir", "birth date"], occupation: ["pekerjaan", "occupation"],
        family_card_number: ["nomor kk", "no kk", "no kartu keluarga", "family card number"],
        family_role: ["peran keluarga", "status keluarga", "family role"], rt: ["rt"], rw: ["rw"],
        address: ["alamat", "address"], latitude: ["latitude", "lat"], longitude: ["longitude", "long", "lng"],
      };
      const headerMap = new Map<string, number>();
      rows[0].forEach((header, index) => headerMap.set(normalizeCsvHeader(header), index));
      const columns = new Map<string, number>();
      for (const [field, aliases] of Object.entries(headerAliases)) {
        const index = aliases.map(normalizeCsvHeader).map(alias => headerMap.get(alias)).find(value => value !== undefined);
        if (index !== undefined) columns.set(field, index);
      }
      const requiredFields = ["nik", "full_name", "gender", "birth_date"];
      const missing = requiredFields.filter(field => !columns.has(field));
      if (missing.length) throw new Error(`Kolom wajib tidak ditemukan: ${missing.join(", ")}. Unduh template untuk melihat nama kolom yang benar.`);

      type CsvPerson = { line: number; person: Person; payload: Record<string, unknown> };
      const records: CsvPerson[] = [];
      const seenNiks = new Set<string>();
      const read = (row: string[], field: string) => { const index = columns.get(field); return index === undefined ? "" : String(row[index] ?? "").trim(); };
      for (let index = 1; index < rows.length; index += 1) {
        const row = rows[index]; const line = index + 1;
        if (row.slice(rows[0].length).some(value => value.trim())) { addError(`Baris ${line}: jumlah kolom melebihi header.`); continue; }
        const nik = read(row, "nik"); const name = read(row, "full_name"); const genderText = read(row, "gender"); const birthDate = read(row, "birth_date");
        const genderKey = genderText.toLowerCase().replace(/[\s-]/g, "");
        const gender: Person["gender"] | null = ["l", "lakilaki"].includes(genderKey) ? "Laki-laki" : ["p", "perempuan"].includes(genderKey) ? "Perempuan" : null;
        const age = isIsoDate(birthDate) ? ageFromBirthDate(birthDate) : -1;
        const latText = read(row, "latitude"); const lngText = read(row, "longitude");
        const lat = latText ? Number(latText) : Number.NaN; const lng = lngText ? Number(lngText) : Number.NaN;
        const coordinateInvalid = (Number.isFinite(lat) !== Number.isFinite(lng)) || (Number.isFinite(lat) && (lat < -90 || lat > 90)) || (Number.isFinite(lng) && (lng < -180 || lng > 180));
        if (!/^\d{16}$/.test(nik)) { addError(`Baris ${line}: NIK harus tepat 16 digit.`); continue; }
        if (seenNiks.has(nik)) { addError(`Baris ${line}: NIK duplikat di dalam file.`); continue; }
        if (!name) { addError(`Baris ${line}: nama lengkap wajib diisi.`); continue; }
        if (!gender) { addError(`Baris ${line}: jenis kelamin harus Laki-laki atau Perempuan.`); continue; }
        if (age < 0 || age > 120) { addError(`Baris ${line}: tanggal lahir harus valid (YYYY-MM-DD) dan usia maksimal 120 tahun.`); continue; }
        if (coordinateInvalid) { addError(`Baris ${line}: koordinat harus berpasangan dan berada dalam rentang yang valid.`); continue; }
        seenNiks.add(nik);
        const person: Person = {
          id: crypto.randomUUID(), nik, name, gender, age, birthDate, createdAt: new Date().toISOString(),
          job: read(row, "occupation") || "Belum diisi", familyCardNumber: read(row, "family_card_number"),
          status: read(row, "family_role") || "Warga", rt: read(row, "rt") || "-", rw: read(row, "rw"),
          address: read(row, "address"), lat, lng,
        };
        const payload = {
          nik, full_name: name, gender, birth_date: birthDate,
          occupation: read(row, "occupation") || null,
          family_card_number: read(row, "family_card_number") || null,
          family_role: read(row, "family_role") || "Warga",
          rt: read(row, "rt") || null, rw: read(row, "rw") || null, address: read(row, "address") || null,
          latitude: Number.isFinite(lat) ? lat : null, longitude: Number.isFinite(lng) ? lng : null,
        };
        records.push({ line, person, payload });
      }
      const total = rows.length - 1;
      setCsvImportProgress({ current: failed, total, inserted, skipped, failed });
      if (!supabase) {
        const existingNiks = new Set(people.map(person => person.nik));
        const newPeople: Person[] = [];
        for (const record of records) {
          if (existingNiks.has(record.person.nik)) { skipped += 1; if (errors.length < 10) errors.push(`Baris ${record.line}: NIK sudah ada.`); }
          else { existingNiks.add(record.person.nik); newPeople.push(record.person); }
        }
        inserted = newPeople.length;
        setPeople(current => [...newPeople, ...current]); setPage(0);
        setCsvImportProgress({ current: total, total, inserted, skipped, failed });
      } else {
        const pageSize = 500;
        let processed = 0;
        for (let offset = 0; offset < records.length; offset += pageSize) {
          const chunk = records.slice(offset, offset + pageSize);
          const { data: existingRows, error: existingError } = await supabase.from("residents").select("nik").in("nik", chunk.map(record => record.person.nik));
          if (existingError) throw new Error(`Gagal memeriksa NIK yang sudah terdaftar: ${existingError.message}`);
          const existingNiks = new Set((existingRows ?? []).map(record => record.nik));
          const newRecords = chunk.filter(record => {
            if (!existingNiks.has(record.person.nik)) return true;
            skipped += 1; if (errors.length < 10) errors.push(`Baris ${record.line}: NIK sudah terdaftar.`); return false;
          });
          if (newRecords.length) {
            const { error: insertError } = await supabase.from("residents").insert(newRecords.map(record => record.payload));
            if (insertError) {
              if (["42501", "42P01", "42703", "PGRST204", "PGRST205"].includes(insertError.code)) throw new Error(`Impor dihentikan: ${insertError.message}`);
              for (const record of newRecords) {
                const { error: rowError } = await supabase.from("residents").insert(record.payload);
                if (rowError) {
                  if (rowError.code === "23505") skipped += 1;
                  else addError(`Baris ${record.line}: ${rowError.message}`);
                } else inserted += 1;
              }
            } else inserted += newRecords.length;
          }
          processed += chunk.length;
          setCsvImportProgress({ current: failed + processed, total, inserted, skipped, failed });
        }
        let firstBatch = true;
        const refreshed = await fetchResidentPeople({ onBatch: (batch) => { setPeople(batch); if (firstBatch) { firstBatch = false; setPeopleLoading(false); setDatabaseReady(true); } } });
        if (refreshed.error) throw new Error(`Data berhasil diimpor, tetapi daftar gagal dimuat ulang: ${refreshed.error}`);
        setPeople(refreshed.people); setPage(0);

      }
      setCsvImportProgress({ current: total, total, inserted, skipped, failed });
      setCsvImportErrors(errors);
      setCsvImportResult(`Impor selesai: ${new Intl.NumberFormat("id-ID").format(inserted)} ditambahkan, ${new Intl.NumberFormat("id-ID").format(skipped)} duplikat dilewati, ${new Intl.NumberFormat("id-ID").format(failed)} baris gagal.`);
      notify(`Impor selesai: ${new Intl.NumberFormat("id-ID").format(inserted)} penduduk berhasil ditambahkan.`);
    } catch (error) {
      setCsvImportResult(`${error instanceof Error ? error.message : "Impor CSV gagal diproses."}${inserted > 0 ? ` ${new Intl.NumberFormat("id-ID").format(inserted)} baris sudah tersimpan sebelum proses berhenti; muat ulang daftar sebelum mencoba lagi.` : ""}`);
      setCsvImportErrors(errors);
      notify(error instanceof Error ? error.message : "Impor CSV gagal diproses.");
    } finally {
      setIsImportingCsv(false);
      if (csvInputRef.current) csvInputRef.current.value = "";
    }
  };
  useEffect(() => () => { if (toastTimer.current !== null) window.clearTimeout(toastTimer.current); }, []);
  useEffect(() => {
    if (!supabase) { setAuthenticated(!isProduction); setAuthReady(true); return; }
    supabase.auth.getSession().then(({ data }) => { setAuthenticated(Boolean(data.session)); setAuthReady(true); });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => setAuthenticated(Boolean(session)));
    return () => listener.subscription.unsubscribe();
  }, []);
  useEffect(() => {
    if (!supabase || !authenticated) return;
    let active = true;
    const signal = { cancelled: false };
    setPeopleLoading(true);
    const load = async () => {
      let gotFirst = false;
      const result = await fetchResidentPeople({ signal, onBatch: (batch) => {
        if (!active) return;
        setPeople(batch);
        if (!gotFirst) { gotFirst = true; setPeopleLoading(false); setDatabaseReady(true); }
      } });
      if (!active) return;
      setPeopleLoading(false);
      if (result.error) { notify(`Data belum dapat dimuat: ${result.error}`); return; }
      setPeople(result.people); setDatabaseReady(true);
      notify(`Seluruh data penduduk berhasil dimuat (${new Intl.NumberFormat("id-ID").format(result.people.length)} data).`);
    };
    void load();
    return () => { active = false; signal.cancelled = true; };
  }, [authenticated, notify]);
  useEffect(() => {
    if (!supabase || !authenticated) return;
    setUserRole("petugas");
    supabase.auth.getUser().then(async ({ data }) => {
      if (!data.user) return;
      const { data: profile } = await supabase!.from("profiles").select("full_name,role").eq("id", data.user.id).maybeSingle();
      if (profile) { setProfileName(profile.full_name); setUserRole(profile.role); }
      else setUserRole("petugas");
    });
  }, [authenticated]);
  const filtered = useMemo(() => people.filter(p => {
    const matchQuery = p.name.toLowerCase().includes(query.toLowerCase()) || p.nik.includes(query);
    const matchGender = gender === "Semua jenis kelamin" || p.gender === gender;
    const matchRt = rt === "Semua RT" || p.rt === rt;
    const matchAge = ageGroup === "Semua usia" || (ageGroup === "0-17" ? p.age <= 17 : ageGroup === "18-35" ? p.age >= 18 && p.age <= 35 : ageGroup === "36-60" ? p.age >= 36 && p.age <= 60 : p.age > 60);
    const matchJob = jobFilter === "Semua pekerjaan" || p.job === jobFilter;
    return matchQuery && matchGender && matchRt && matchAge && matchJob;
  }), [people, query, gender, rt, ageGroup, jobFilter]);
  const pageSize = 20;
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const visiblePeople = filtered.slice(page * pageSize, (page + 1) * pageSize);
  useEffect(() => { setPage(0); }, [query, gender, rt, ageGroup, jobFilter]);
  const canManageResidents = !supabase || userRole === "super_admin" || userRole === "admin";
  const canAccessSection = (target: Section) => userRole === "super_admin" || (userRole === "admin" ? target !== "Manajemen Pengguna" : ["Dashboard","Data Penduduk","Manajemen Surat"].includes(target));
  const openSection = (target: Section) => { if (!canAccessSection(target)) { notify("Anda tidak memiliki akses ke halaman ini."); return; } setSection(target); setMobileNav(false); };
  useEffect(() => { const allowed = userRole === "super_admin" || (userRole === "admin" ? section !== "Manajemen Pengguna" : ["Dashboard","Data Penduduk","Manajemen Surat"].includes(section)); if (!allowed) setSection("Dashboard"); }, [section, userRole]);
  const submitPerson = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault(); const form = e.currentTarget; const fd = new FormData(form); const birthDate = String(fd.get("birth_date") ?? "");
    if (supabase && !databaseReady) { notify("Data belum selesai dimuat. Muat ulang sebelum menyimpan."); return; }
    const age = ageFromBirthDate(birthDate);
    if (!birthDate || age < 0 || age > 120) { notify("Tanggal lahir harus valid dan usia maksimal 120 tahun."); return; }
    const latValue = String(fd.get("latitude") ?? ""); const lngValue = String(fd.get("longitude") ?? "");
    const lat = latValue.trim() ? Number(latValue) : Number.NaN; const lng = lngValue.trim() ? Number(lngValue) : Number.NaN;
    if ((Number.isFinite(lat) && !Number.isFinite(lng)) || (!Number.isFinite(lat) && Number.isFinite(lng))) { notify("Isi latitude dan longitude bersama-sama."); return; }
    if ((Number.isFinite(lat) && (lat < -90 || lat > 90)) || (Number.isFinite(lng) && (lng < -180 || lng > 180))) { notify("Koordinat latitude/longitude berada di luar rentang yang valid."); return; }
    const person: Person = { id: editingPerson?.id ?? Date.now().toString(), name: String(fd.get("name")).trim(), nik: String(fd.get("nik")).trim(), gender: String(fd.get("gender")) as Person["gender"], age, birthDate, createdAt: editingPerson?.createdAt ?? new Date().toISOString(), job: String(fd.get("job")).trim(), familyCardNumber: editingPerson?.familyCardNumber, rt: String(fd.get("rt")).trim(), rw: editingPerson?.rw, address: editingPerson?.address, status: String(fd.get("status") || "Warga"), lat, lng };
    if (databaseReady && supabase) {
      const payload = { nik: person.nik, full_name: person.name, gender: person.gender, birth_date: birthDate, occupation: person.job, rt: person.rt, family_role: person.status, latitude: Number.isFinite(lat) ? lat : null, longitude: Number.isFinite(lng) ? lng : null };
      try {
        const result = editingPerson
          ? await supabase.from("residents").update(payload).eq("id", editingPerson.id)
          : await supabase.from("residents").insert(payload).select("id").single();
        if (result.error) { notify(`Data gagal disimpan: ${result.error.message}`); return; }
        if (!editingPerson && result.data) person.id = result.data.id;
      } catch (error) {
        notify(`Data gagal disimpan: ${error instanceof Error ? error.message : "Koneksi ke layanan data gagal."}`);
        return;
      }
    }
    setPeople(current => editingPerson ? current.map(p => p.id === editingPerson.id ? person : p) : [person, ...current]);
    setPage(0);
    setModal(false); setEditingPerson(null); form.reset(); notify(editingPerson ? "Data penduduk berhasil diperbarui" : "Data penduduk berhasil disimpan");
  };
  const deletePerson = async (person: Person) => {
    if (!window.confirm(`Hapus data ${person.name}? Tindakan ini tidak dapat dibatalkan.`)) return;
    if (databaseReady && supabase) {
      try {
        const { error } = await supabase.from("residents").delete().eq("id", person.id);
        if (error) { notify(`Data gagal dihapus: ${error.message}`); return; }
      } catch (error) {
        notify(`Data gagal dihapus: ${error instanceof Error ? error.message : "Koneksi ke layanan data gagal."}`);
        return;
      }
    }
    setPeople(current => current.filter(p => p.id !== person.id)); setPage(0);
    notify("Data penduduk berhasil dihapus");
  };
  const deleteAllResidents = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (deleteAllConfirmation !== "HAPUS SEMUA" || isDeletingAllResidents) return;
    if (!canManageResidents) { notify("Anda tidak memiliki izin untuk menghapus data penduduk."); return; }
    if (supabase && !databaseReady) { notify("Data penduduk belum selesai dimuat."); return; }

    setIsDeletingAllResidents(true);
    let deletedCount = people.length;
    try {
      if (supabase) {
        const { error, count } = await supabase.from("residents").delete({ count: "exact" }).not("id", "is", null);
        if (error) throw error;
        deletedCount = count ?? deletedCount;
      }
      setPeople([]);
      setPage(0);
      setQuery("");
      setGender("Semua jenis kelamin");
      setRt("Semua RT");
      setShowDeleteAllResidents(false);
      setDeleteAllConfirmation("");
      notify(`${new Intl.NumberFormat("id-ID").format(deletedCount)} data penduduk berhasil dihapus.`);
    } catch {
      notify("Data penduduk gagal dihapus. Periksa izin akun dan coba lagi.");
    } finally {
      setIsDeletingAllResidents(false);
    }
  };
  const refreshPeople = async () => {
    if (!supabase) { notify("Data belum dapat dimuat ulang tanpa koneksi."); return; }
    setPeopleLoading(true);
    let gotFirst = false;
    const result = await fetchResidentPeople({ onBatch: (batch) => { setPeople(batch); if (!gotFirst) { gotFirst = true; setPeopleLoading(false); } } });
    setPeopleLoading(false);
    if (result.error) { notify(`Data gagal dimuat: ${result.error}`); return; }
    setPeople(result.people); setPage(0); setDatabaseReady(true);
    notify(`Seluruh data penduduk berhasil dimuat (${new Intl.NumberFormat("id-ID").format(result.people.length)} data).`);
  };
  if (isProduction && !supabase) return <div className="login-screen"><section className="login-card"><div className="brand-mark login-mark"><Landmark size={20} strokeWidth={1.8} aria-hidden="true"/></div><div className="eyebrow">KONFIGURASI DIPERLUKAN</div><h1>SIMDES belum siap</h1><p>Aplikasi belum dapat terhubung ke layanan data. Silakan hubungi administrator.</p></section></div>;
  if (supabase && !authReady) return <div className="auth-loading">Memeriksa sesi akun…</div>;
  if (supabase && !authenticated) return <div className="login-screen"><form className="login-card" onSubmit={async e=>{e.preventDefault();setLoginError("");const fd=new FormData(e.currentTarget);const {error}=await supabase!.auth.signInWithPassword({email:String(fd.get("email")),password:String(fd.get("password"))});if(error)setLoginError("Email atau kata sandi tidak valid.");}}><div className="brand-mark login-mark"><Landmark size={20} strokeWidth={1.8} aria-hidden="true"/></div><div className="eyebrow">SISTEM INFORMASI DESA</div><h1>Masuk ke SIMDES</h1><p>Gunakan akun petugas Desa Sukamaju untuk melanjutkan.</p><label>Email<input name="email" type="email" autoComplete="username" required placeholder="nama@desa.id"/></label><label>Kata sandi<input name="password" type="password" autoComplete="current-password" required placeholder="Masukkan kata sandi"/></label>{loginError&&<div className="login-error">{loginError}</div>}<button className="primary-btn">Masuk ke Dashboard <ArrowUpRight size={16}/></button></form></div>;
  return <div className="shell">
    {mobileNav && <button aria-label="Tutup menu" className="mobile-overlay" onClick={() => setMobileNav(false)} />}
    <aside className={`sidebar ${mobileNav ? "sidebar-open" : ""}`}>
      <div className="brand"><div className="brand-mark"><Landmark size={20} strokeWidth={1.8} aria-hidden="true"/></div><div><b>SIMDES</b><small>DESA SUKAMAJU</small></div><button className="icon-btn close-nav" onClick={() => setMobileNav(false)} aria-label="Tutup"><X size={18}/></button></div>
      <div className="village-switch"><div className="village-icon" aria-hidden="true"><Landmark size={17} strokeWidth={1.8}/></div><div><b>Desa Sukamaju</b><small>Kec. Cibiru, Kota Bandung</small></div></div>
      <nav>{nav.map(group => <div className="nav-group" key={group.title}><div className="nav-label">{group.title}</div>{group.items.filter(item => userRole === "super_admin" || (userRole === "admin" ? item.label !== "Manajemen Pengguna" : ["Dashboard","Data Penduduk","Manajemen Surat"].includes(item.label))).map(item => <button key={item.label} onClick={() => openSection(item.label)} className={`nav-item ${section === item.label ? "active" : ""}`}><item.icon size={18}/><span>{item.label}</span></button>)}</div>)}</nav>
      <div className="sidebar-bottom"><div className="help-card"><div className="help-icon"><Activity size={16}/></div><b>Butuh bantuan?</b><p>Untuk bantuan teknis, hubungi administrator desa.</p></div><div className="profile"><div className="avatar">{profileName.split(" ").map(x=>x[0]).slice(0,2).join("").toUpperCase()}</div><div className="profile-text"><b>{profileName}</b><small>{userRole.replace("_"," ")}</small></div>{supabase ? <button className="icon-btn" aria-label="Keluar" onClick={async()=>{if(supabase){const {error}=await supabase.auth.signOut();if(error){notify("Gagal keluar. Coba lagi.");return;}}setAuthenticated(false);setUserRole("petugas");setProfileName("Petugas Desa");}}><LogOut size={17}/></button> : null}</div></div>
    </aside>
    <main className="main"><header className="topbar"><div className="top-left"><button className="icon-btn menu-toggle" onClick={() => setMobileNav(true)} aria-label="Buka menu"><Menu size={21}/></button><div className="crumb">Halaman <ChevronRight size={14}/><b>{section}</b></div></div><div className="top-actions"><div className="top-date"><CalendarDays size={16}/><span>{new Intl.DateTimeFormat("id-ID", {weekday:"short",day:"numeric",month:"short",year:"numeric"}).format(new Date())}</span></div><button className="notification icon-btn" aria-label="Buka pengajuan surat" title="Buka pengajuan surat" onClick={() => openSection("Manajemen Surat")}><Bell size={19}/></button><div className="top-avatar">{profileName.split(" ").map(x=>x[0]).slice(0,2).join("").toUpperCase()}</div></div></header>
      <div className="content">{section === "Dashboard" ? <Dashboard people={people} peopleLoading={Boolean(supabase && peopleLoading)} onOpen={(target) => openSection((target ?? "Data Penduduk") as Section)} onNotify={notify} onRefresh={refreshPeople}/> : section === "Data Penduduk" ? <><PageHeading title="Data Penduduk" desc="Kelola data dan informasi warga Desa Sukamaju." action={canManageResidents ? <div className="resident-actions"><button className="outline-btn" type="button" onClick={downloadResidentTemplate} aria-label="Unduh template CSV penduduk" title="Unduh template CSV"><Download size={16}/> Template CSV</button><button className="outline-btn" type="button" onClick={()=>csvInputRef.current?.click()} aria-label="Import data penduduk dari CSV" title="Import CSV" disabled={isImportingCsv}><Upload size={16}/>{isImportingCsv?"Mengimpor...":"Import CSV"}</button><input ref={csvInputRef} className="csv-file-input" type="file" accept=".csv,text/csv" onChange={importResidentsFromCsv} aria-label="Pilih file CSV penduduk"/><button className="primary-btn" aria-label="Tambah penduduk" onClick={() => { setEditingPerson(null); setModal(true); }}><Plus size={17}/> Tambah Penduduk</button><button className="outline-btn danger-btn" type="button" aria-label="Hapus semua data penduduk" title="Hapus semua data penduduk" disabled={isImportingCsv || isDeletingAllResidents || Boolean(supabase && !databaseReady)} onClick={()=>{setDeleteAllConfirmation("");setShowDeleteAllResidents(true);}}><Trash2 size={16}/> Hapus Semua</button></div> : undefined}/>{(isImportingCsv || csvImportResult) && <div className="csv-import-summary" role="status" aria-live="polite">{csvImportProgress && csvImportProgress.total > 0 && <><span>Progres {new Intl.NumberFormat("id-ID").format(csvImportProgress.current)} dari {new Intl.NumberFormat("id-ID").format(csvImportProgress.total)} baris · {new Intl.NumberFormat("id-ID").format(csvImportProgress.inserted)} ditambahkan · {new Intl.NumberFormat("id-ID").format(csvImportProgress.skipped)} duplikat · {new Intl.NumberFormat("id-ID").format(csvImportProgress.failed)} gagal</span><progress value={csvImportProgress.current} max={csvImportProgress.total}/></>}{csvImportResult && <b>{csvImportResult}</b>}{csvImportErrors.length > 0 && <ul>{csvImportErrors.map((message,index)=><li key={`${index}-${message}`}>{message}</li>)}</ul>}</div>}<p className="csv-import-hint">CSV maksimal 25 MB. Format NIK sebagai teks agar 16 digit tetap utuh. Tanggal lahir gunakan YYYY-MM-DD; NIK terdaftar akan dilewati.</p><section className="panel people-panel"><div className="table-toolbar"><div className="searchbox"><Search size={17}/><input placeholder="Cari nama atau NIK..." value={query} onChange={e=>setQuery(e.target.value)}/></div><select value={gender} onChange={e=>setGender(e.target.value)}><option>Semua jenis kelamin</option><option>Laki-laki</option><option>Perempuan</option></select><select value={ageGroup} onChange={e=>setAgeGroup(e.target.value)} aria-label="Filter kelompok usia"><option>Semua usia</option><option value="0-17">0-17 tahun</option><option value="18-35">18-35 tahun</option><option value="36-60">36-60 tahun</option><option value="60+">&gt; 60 tahun</option></select><select value={jobFilter} onChange={e=>setJobFilter(e.target.value)} aria-label="Filter pekerjaan"><option>Semua pekerjaan</option>{Array.from(new Set(people.map(p=>p.job).filter(Boolean))).sort().map(value=><option key={value} value={value}>{value}</option>)}</select><select value={rt} onChange={e=>setRt(e.target.value)} aria-label="Filter RT"><option>Semua RT</option>{Array.from(new Set(people.map(p=>p.rt))).filter(value=>value!=="-").sort().map(value=><option key={value} value={value}>RT {value}</option>)}</select><span className="result-count">{filtered.length} data ditemukan</span></div>{(gender!=="Semua jenis kelamin"||ageGroup!=="Semua usia"||jobFilter!=="Semua pekerjaan"||rt!=="Semua RT"||query) && <div className="active-filters"><span>Filter aktif:</span>{query && <button type="button" className="filter-chip" onClick={()=>setQuery("")}>Cari: {query} <X size={12}/></button>}{gender!=="Semua jenis kelamin" && <button type="button" className="filter-chip" onClick={()=>setGender("Semua jenis kelamin")}>{gender} <X size={12}/></button>}{ageGroup!=="Semua usia" && <button type="button" className="filter-chip" onClick={()=>setAgeGroup("Semua usia")}>Usia: {ageGroup} <X size={12}/></button>}{jobFilter!=="Semua pekerjaan" && <button type="button" className="filter-chip" onClick={()=>setJobFilter("Semua pekerjaan")}>{jobFilter} <X size={12}/></button>}{rt!=="Semua RT" && <button type="button" className="filter-chip" onClick={()=>setRt("Semua RT")}>RT {rt} <X size={12}/></button>}<button type="button" className="filter-clear" onClick={()=>{setQuery("");setGender("Semua jenis kelamin");setAgeGroup("Semua usia");setJobFilter("Semua pekerjaan");setRt("Semua RT");}}>Reset</button></div>}<div className="table-scroll"><table><thead><tr><th>NAMA PENDUDUK</th><th>NIK</th><th>JENIS KELAMIN</th><th>USIA</th><th>PEKERJAAN</th><th>RT</th><th>AKSI</th></tr></thead><tbody>{visiblePeople.map((p,i)=><tr key={p.id}><td><div className="person-cell"><div className={`person-avatar tone-${(page*pageSize+i)%4}`}>{p.name.split(" ").map(x=>x[0]).slice(0,2).join("")}</div><b>{p.name}</b></div></td><td>{p.nik}</td><td><span className={`gender-pill ${p.gender === "Perempuan" ? "pink" : "blue"}`}>{p.gender}</span></td><td>{p.age} tahun</td><td>{p.job}</td><td>RT {p.rt}</td><td><button className="icon-btn row-more" aria-label={`Detail ${p.name}`} title="Detail" onClick={()=>setDetailPerson(p)}><Eye size={16}/></button>{canManageResidents&&<><button className="icon-btn row-more" aria-label={`Edit ${p.name}`} title="Edit" onClick={()=>{setEditingPerson(p);setModal(true);}}><Pencil size={15}/></button><button className="icon-btn row-more danger-action" aria-label={`Hapus ${p.name}`} title="Hapus" onClick={()=>deletePerson(p)}><Trash2 size={15}/></button></>}</td></tr>)}</tbody></table></div><div className="table-footer"><span>Menampilkan {filtered.length ? page*pageSize+1 : 0}–{Math.min((page+1)*pageSize,filtered.length)} dari {filtered.length} hasil · {people.length} warga dimuat</span><div className="pagination"><button className="page-btn" disabled={page===0} onClick={()=>setPage(current=>Math.max(0,current-1))} aria-label="Halaman sebelumnya"><ChevronRight size={16} className="rotate-left"/></button><span>Halaman {page+1} dari {pageCount}</span><button className="page-btn" disabled={page+1>=pageCount} onClick={()=>setPage(current=>Math.min(pageCount-1,current+1))} aria-label="Halaman berikutnya"><ChevronRight size={16}/></button></div></div></section><PopulationBreakdown people={people} onPick={(group)=>{ if(group.kind==="gender") setGender(group.value); if(group.kind==="age") setAgeGroup(group.value); if(group.kind==="job") setJobFilter(group.value); setPage(0); window.scrollTo({top:0,behavior:"smooth"}); }}/></> : <ManageSection key={section} section={section} role={userRole} onNotify={notify}/>}</div>
      {showDeleteAllResidents && <div className="modal-backdrop" onClick={() => { if (!isDeletingAllResidents) { setShowDeleteAllResidents(false); setDeleteAllConfirmation(""); } }}>
        <form className="modal delete-all-modal" role="alertdialog" aria-modal="true" aria-labelledby="delete-all-title" onSubmit={deleteAllResidents} onClick={event => event.stopPropagation()}>
          <div className="modal-head"><div><h2 id="delete-all-title">Hapus semua data penduduk?</h2><p>Seluruh identitas, alamat, dan koordinat warga akan dihapus permanen. Pengajuan surat tetap tersimpan, tetapi tidak lagi tertaut ke data warga.</p></div><button type="button" className="icon-btn" onClick={() => { setShowDeleteAllResidents(false); setDeleteAllConfirmation(""); }} aria-label="Tutup" disabled={isDeletingAllResidents}><X size={19}/></button></div>
          <label>Ketik HAPUS SEMUA untuk melanjutkan<input autoComplete="off" value={deleteAllConfirmation} onChange={event => setDeleteAllConfirmation(event.target.value)} disabled={isDeletingAllResidents}/></label>
          <div className="modal-actions"><button type="button" className="outline-btn" onClick={() => { setShowDeleteAllResidents(false); setDeleteAllConfirmation(""); }} disabled={isDeletingAllResidents}>Batal</button><button type="submit" className="danger-solid-btn" disabled={deleteAllConfirmation !== "HAPUS SEMUA" || isDeletingAllResidents}><Trash2 size={16}/>{isDeletingAllResidents ? "Menghapus..." : "Hapus semua penduduk"}</button></div>
        </form>
      </div>}
    </main>
    {modal && <div className="modal-backdrop" onClick={()=>{setModal(false);setEditingPerson(null);}}><form className="modal" onSubmit={submitPerson} onClick={e=>e.stopPropagation()}><div className="modal-head"><div><h2>{editingPerson ? "Edit penduduk" : "Tambah penduduk"}</h2><p>{editingPerson ? "Perbarui data warga." : "Lengkapi identitas warga baru."}</p></div><button type="button" className="icon-btn" onClick={()=>{setModal(false);setEditingPerson(null);}} aria-label="Tutup"><X size={19}/></button></div><label>Nama lengkap<input required name="name" defaultValue={editingPerson?.name ?? ""} placeholder="Nama sesuai identitas"/></label><label>NIK<input required name="nik" inputMode="numeric" pattern="[0-9]{16}" minLength={16} maxLength={16} defaultValue={editingPerson?.nik ?? ""} placeholder="16 digit NIK"/></label><div className="form-grid"><label>Jenis kelamin<select name="gender" defaultValue={editingPerson?.gender ?? "Laki-laki"}><option>Laki-laki</option><option>Perempuan</option></select></label><label>Tanggal lahir<input required name="birth_date" type="date" max={birthDateForAge(0)} defaultValue={editingPerson?.birthDate ?? birthDateForAge(editingPerson?.age ?? 0)}/></label></div><div className="form-grid"><label>Pekerjaan<input required name="job" defaultValue={editingPerson?.job ?? ""} placeholder="Pekerjaan"/></label><label>Nomor RT<input required name="rt" defaultValue={editingPerson?.rt ?? ""} placeholder="01"/></label></div><div className="form-grid"><label>Status keluarga<select name="status" defaultValue={editingPerson?.status ?? "Warga"}><option>Warga</option><option>Kepala Keluarga</option><option>Istri</option><option>Anak</option></select></label><label>Latitude<input name="latitude" type="number" step="any" defaultValue={editingPerson && Number.isFinite(editingPerson.lat) ? editingPerson.lat : ""} placeholder="-6.9147"/></label></div><label>Longitude<input name="longitude" type="number" step="any" defaultValue={editingPerson && Number.isFinite(editingPerson.lng) ? editingPerson.lng : ""} placeholder="107.6098"/></label><div className="modal-actions"><button type="button" className="outline-btn" onClick={()=>{setModal(false);setEditingPerson(null);}}>Batal</button><button className="primary-btn"><Plus size={16}/> {editingPerson ? "Simpan Perubahan" : "Simpan Data"}</button></div></form></div>}
    {detailPerson && <div className="modal-backdrop" onClick={()=>setDetailPerson(null)}><section className="modal detail-modal" onClick={e=>e.stopPropagation()}><div className="modal-head"><div><h2>Detail penduduk</h2><p>Identitas warga Desa Sukamaju</p></div><button className="icon-btn" onClick={()=>setDetailPerson(null)} aria-label="Tutup"><X size={19}/></button></div><div className="detail-grid"><span>Nama lengkap</span><b>{detailPerson.name}</b><span>NIK</span><b>{detailPerson.nik}</b><span>Nomor KK</span><b>{detailPerson.familyCardNumber||"Belum diisi"}</b><span>Jenis kelamin</span><b>{detailPerson.gender}</b><span>Tanggal lahir</span><b>{detailPerson.birthDate ?? "Belum tersedia"} ({detailPerson.age} tahun)</b><span>Pekerjaan</span><b>{detailPerson.job}</b><span>Status keluarga</span><b>{detailPerson.status}</b><span>RT/RW</span><b>{detailPerson.rt}{detailPerson.rw?` / ${detailPerson.rw}`:""}</b><span>Alamat</span><b>{detailPerson.address||"Belum diisi"}</b><span>Koordinat</span><b>{Number.isFinite(detailPerson.lat) ? `${detailPerson.lat}, ${detailPerson.lng}` : "Belum ditentukan"}</b></div></section></div>}{toast && <div className="toast"><Check size={17}/>{toast}</div>}
  </div>;
}

function PageHeading({title,desc,action}:{title:string;desc:string;action?:React.ReactNode}) { return <div className="page-heading"><div><div className="eyebrow">ADMINISTRASI DESA</div><h1>{title}</h1><p>{desc}</p></div>{action}</div>; }
function PopulationBreakdown({people,onPick}:{people:Person[];onPick:(group:{kind:"gender"|"age"|"job";value:string;label:string})=>void}) {
  const ranges = [
    {label:"0-17 tahun", value:"0-17", count:people.filter(person=>person.age<=17).length},
    {label:"18-35 tahun", value:"18-35", count:people.filter(person=>person.age>=18&&person.age<=35).length},
    {label:"36-60 tahun", value:"36-60", count:people.filter(person=>person.age>=36&&person.age<=60).length},
    {label:"> 60 tahun", value:"60+", count:people.filter(person=>person.age>60).length},
  ];
  const jobs = Array.from(people.reduce((counts,person)=>counts.set(person.job || "Belum diisi",(counts.get(person.job || "Belum diisi")??0)+1),new Map<string,number>()).entries()).sort((a,b)=>b[1]-a[1]).slice(0,6);
  const genders = ["Laki-laki","Perempuan"].map(g => ({ label:g, count: people.filter(p=>p.gender===g).length }));
  return <div className="group-cards group-cards-3">
    <div className="mini-panel"><h3>Kelompok jenis kelamin</h3><p>Klik untuk memfilter tabel penduduk</p>{genders.map(item=><button type="button" className="group-row-btn" key={item.label} onClick={()=>onPick({kind:"gender",value:item.label,label:`Jenis kelamin: ${item.label}`})}><span>{item.label}</span><b>{item.count} <small>({people.length?Math.round(item.count/people.length*100):0}%)</small></b></button>)}</div>
    <div className="mini-panel"><h3>Kelompok usia</h3><p>Klik untuk memfilter tabel penduduk</p>{ranges.map(range=><button type="button" className="group-row-btn age-row-btn" key={range.label} onClick={()=>onPick({kind:"age",value:range.value,label:`Usia: ${range.label}`})}><span>{range.label}</span><b>{range.count} <small>({people.length?Math.round(range.count/people.length*100):0}%)</small></b><div className="age-bar"><i style={{width:`${people.length?range.count/people.length*100:0}%`}}/></div></button>)}</div>
    <div className="mini-panel"><h3>Kelompok pekerjaan</h3><p>Klik untuk memfilter tabel penduduk</p>{jobs.length?jobs.map(([job,count])=><button type="button" className="group-row-btn job-row-btn" key={job} onClick={()=>onPick({kind:"job",value:job,label:`Pekerjaan: ${job}`})}><span>{job}</span><b>{count} ({people.length?Math.round(count/people.length*100):0}%)</b></button>):<div className="module-empty">Belum ada data pekerjaan.</div>}</div>
  </div>;
}
function Dashboard({people,peopleLoading,onOpen,onNotify,onRefresh}:{people:Person[];peopleLoading:boolean;onOpen:(section?:Section)=>void;onNotify:(s:string)=>void;onRefresh:()=>void}) {
  const [populationInterval, setPopulationInterval] = useState<PopulationInterval>("month");
  const populationData = useMemo(() => {
    const period = populationPeriod(populationInterval);
    const bucketsByKey = new Map(period.buckets.map(bucket => [bucket.key, bucket]));
    people.forEach(person => {
      if (!person.createdAt) return;
      const date = new Date(person.createdAt);
      if (!Number.isFinite(date.getTime()) || date < period.start || date >= period.end) return;
      const bucket = bucketsByKey.get(populationBucketKey(date, populationInterval, period.startOfWeek));
      if (bucket) bucket.total += 1;
    });
    return period.buckets;
  }, [people, populationInterval]);
  const [recentLetters, setRecentLetters] = useState<{ name: string; person: string; date: string; status: string }[]>([]);
  const [letterTotal, setLetterTotal] = useState(0);
  const [letterDone, setLetterDone] = useState(0);
  const [letterApproved, setLetterApproved] = useState(0);
  const [letterPending, setLetterPending] = useState(0);
  const [letterRejected, setLetterRejected] = useState(0);
  useEffect(() => {
    if (!supabase) return;
    const client = supabase;
    let active = true;
    const loadLetters = async () => {
      try {
        const [recent, total, done, approved, pending, rejected] = await Promise.all([
        client.from("letters").select("id,applicant_name,letter_type,status,created_at").order("created_at", { ascending: false }).limit(5),
        client.from("letters").select("id", { count: "exact", head: true }),
        client.from("letters").select("id", { count: "exact", head: true }).eq("status", "selesai"),
        client.from("letters").select("id", { count: "exact", head: true }).eq("status", "disetujui"),
        client.from("letters").select("id", { count: "exact", head: true }).in("status", ["diajukan", "diproses"]),
        client.from("letters").select("id", { count: "exact", head: true }).eq("status", "ditolak"),
        ]);
        if (!active) return;
        const failed=[recent,total,done,approved,pending,rejected].find(result=>result.error);
        if (failed?.error) { onNotify(`Statistik surat gagal dimuat: ${failed.error.message}`); return; }
        setRecentLetters((recent.data ?? []).map(letter => ({ name: `Surat ${String(letter.letter_type).replaceAll("_", " ")}`, person: letter.applicant_name, date: new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short" }).format(new Date(letter.created_at)), status: letter.status === "selesai" ? "Selesai" : letter.status === "ditolak" ? "Ditolak" : letter.status === "disetujui" ? "Disetujui" : "Menunggu" })));
        setLetterTotal(total.count ?? 0); setLetterDone(done.count ?? 0); setLetterApproved(approved.count ?? 0); setLetterPending(pending.count ?? 0); setLetterRejected(rejected.count ?? 0);
      } catch (error) {
        if (active) onNotify(`Statistik surat gagal dimuat: ${error instanceof Error ? error.message : "Koneksi ke layanan data gagal."}`);
      }
    };
    void loadLetters();
    return () => { active = false; };
  }, [onNotify]);
  const residentSummary = useMemo(() => people.reduce((summary, person) => {
    summary.total += 1;
    if (person.gender === "Laki-laki") summary.male += 1;
    if (person.gender === "Perempuan") summary.female += 1;
    if (person.status === "Kepala Keluarga") summary.households += 1;
    return summary;
  }, { total: 0, male: 0, female: 0, households: 0 }), [people]);
  const totalCount = residentSummary.total;
  const maleCount = residentSummary.male;
  const femaleCount = residentSummary.female;
  const householdCount = residentSummary.households;
  const [mapRt, setMapRt] = useState("Semua RT");
  const mapPeople = useMemo(() => people.filter(person => Number.isFinite(person.lat) && Number.isFinite(person.lng)), [people]);
  const visibleMapPeople = useMemo(() => mapRt === "Semua RT" ? mapPeople : mapPeople.filter(person => person.rt === mapRt), [mapRt, mapPeople]);
  const doneCount = letterDone;
  const approvedCount = letterApproved;
  const pendingCount = letterPending;
  const rejectedCount = letterRejected;
  const percent = (value: number) => letterTotal ? Math.round(value / letterTotal * 100) : 0;
  const dateLabel = new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date());
  const intervalSummary: Record<PopulationInterval, string> = { day: "30 hari", week: "12 minggu", month: "12 bulan", year: "5 tahun" };
  const downloadReport = () => {
    const quote = (value: string) => {
      const safeValue = /^[\s]*[=+@-]/.test(value) ? `'${value}` : value;
      return `"${safeValue.replaceAll('"', '""')}"`;
    };
    const csv = [residentCsvHeaders.join(","), ...people.map(person => [person.nik,person.name,person.gender,person.birthDate ?? "",person.job,person.familyCardNumber ?? "",person.status,person.rt,person.rw ?? "",person.address ?? "",Number.isFinite(person.lat)?String(person.lat):"",Number.isFinite(person.lng)?String(person.lng):""].map(quote).join(","))].join(String.fromCharCode(13, 10));
    const url = URL.createObjectURL(new Blob([String.fromCharCode(0xFEFF), csv], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a"); anchor.href = url; anchor.download = "data-penduduk-sukamaju.csv"; anchor.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    onNotify(`Laporan ${people.length} warga berhasil diunduh`);
  };
  return <>
    <PageHeading title="Ringkasan Desa Sukamaju" desc={`Selamat datang kembali. Kondisi data per ${dateLabel}.`} action={<button className="outline-btn" onClick={downloadReport}><Download size={16}/> Unduh CSV</button>}/>
    <div className="stats-grid">
      <Stat icon={<Users size={19}/>} tone="green" label="Total Penduduk" value={formatCount(totalCount)} change="Terdata" caption="jumlah penduduk"/>
      <Stat icon={<UserRound size={19}/>} tone="blue" label="Laki-laki" value={formatCount(maleCount)} change={totalCount ? `${Math.round(maleCount / totalCount * 100)}%` : "0%"} caption="dari total penduduk"/>
      <Stat icon={<UserRound size={19}/>} tone="pink" label="Perempuan" value={formatCount(femaleCount)} change={totalCount ? `${Math.round(femaleCount / totalCount * 100)}%` : "0%"} caption="dari total penduduk"/>
      <Stat icon={<Wallet size={19}/>} tone="gold" label="Kepala Keluarga" value={formatCount(householdCount)} change="Terdata" caption="kepala keluarga"/>
    </div>
    <div className="dashboard-grid">
      <section className="panel chart-panel"><div className="panel-head"><div><h2>Statistik Penduduk</h2><p>Jumlah warga baru tercatat</p></div><select className="select-btn" aria-label="Pilih rentang grafik" value={populationInterval} onChange={event=>setPopulationInterval(event.target.value as PopulationInterval)}><option value="day">Per hari</option><option value="week">Per minggu</option><option value="month">Per bulan</option><option value="year">Per tahun</option></select></div><div className="chart-legend"><i/> {"Warga baru tercatat"} <b>{formatCount(populationData.reduce((sum,point)=>sum+point.total,0))} <span>{intervalSummary[populationInterval]}</span></b></div><div className="chart-wrap">{peopleLoading ? <div className="chart-empty">Memuat grafik...</div> : populationData.length ? <ResponsiveContainer width="100%" height="100%"><AreaChart data={populationData} margin={{top:10,right:8,left:-20,bottom:0}}><defs><linearGradient id="fillGreen" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#159c72" stopOpacity={.18}/><stop offset="100%" stopColor="#159c72" stopOpacity={0}/></linearGradient></defs><CartesianGrid stroke="#edf0ee" vertical={false}/><XAxis dataKey="label" axisLine={false} tickLine={false} tick={{fill:"#89928d",fontSize:11}} dy={10}/><YAxis domain={[0,"auto"]} axisLine={false} tickLine={false} tick={{fill:"#89928d",fontSize:11}} tickFormatter={v=>String(v)}/><Tooltip contentStyle={{border:"1px solid #e8eeeb",borderRadius:10,fontSize:12}} formatter={(v)=>[`${v} warga baru`,"Jumlah"]}/><Area type="monotone" dataKey="total" stroke="#168e68" strokeWidth={2.5} fill="url(#fillGreen)" activeDot={{r:5,strokeWidth:3,stroke:"#d9f2e8"}}/></AreaChart></ResponsiveContainer> : <div className="chart-empty">Belum ada statistik penduduk.</div>}</div></section>
      <section className="panel letter-panel"><div className="panel-head"><div><h2>Statistik Surat</h2><p>Ringkasan pengajuan surat</p></div><button className="icon-btn" aria-label="Lihat surat" title="Lihat surat" onClick={()=>onOpen("Manajemen Surat")}><ArrowUpRight size={17}/></button></div><div className="letter-total"><div><span>Total pengajuan</span><b>{formatCount(letterTotal)} <small>surat</small></b></div><div className="letter-trend">{percent(doneCount)}% selesai</div></div><div className="letter-bars"><div className="bar-row"><span>Surat selesai</span><b>{formatCount(doneCount)} <small>({percent(doneCount)}%)</small></b><div><i style={{width:`${percent(doneCount)}%`}}/></div></div><div className="bar-row"><span>Disetujui</span><b>{formatCount(approvedCount)} <small>({percent(approvedCount)}%)</small></b><div><i style={{width:`${percent(approvedCount)}%`}}/></div></div><div className="bar-row"><span>Menunggu / diproses</span><b>{formatCount(pendingCount)} <small>({percent(pendingCount)}%)</small></b><div><i className="orange" style={{width:`${percent(pendingCount)}%`}}/></div></div><div className="bar-row"><span>Ditolak</span><b>{formatCount(rejectedCount)} <small>({percent(rejectedCount)}%)</small></b><div><i className="gray" style={{width:`${percent(rejectedCount)}%`}}/></div></div></div><button className="link-btn" onClick={()=>onOpen("Manajemen Surat")}>Lihat semua pengajuan <ArrowUpRight size={15}/></button></section>
    </div>
    <div className="dashboard-grid lower-grid">
      <section className="panel map-panel"><div className="panel-head"><div><h2>Lokasi Penduduk</h2><p>Sebaran warga dengan koordinat tersimpan</p></div><select className="select-btn" value={mapRt} onChange={event=>setMapRt(event.target.value)} aria-label="Filter lokasi berdasarkan RT"><option>Semua RT</option>{Array.from(new Set(mapPeople.map(person=>person.rt))).sort().map(value=><option key={value} value={value}>RT {value}</option>)}</select></div><ResidentMap people={visibleMapPeople} compact/><div className="map-foot"><span><i/> Lokasi terdata</span><b>{formatCount(visibleMapPeople.length)} <small>dari {formatCount(people.length)} warga dimuat</small></b><button className="link-btn" onClick={()=>onOpen("Data Penduduk")}>Lihat data penduduk <ArrowUpRight size={14}/></button></div></section>
      <section className="panel recent-panel"><div className="panel-head"><div><h2>Pengajuan Surat Terbaru</h2><p>{"Pengajuan surat terbaru"}</p></div><button className="icon-btn" onClick={()=>onOpen("Manajemen Surat")} aria-label="Lihat surat" title="Lihat surat"><MoreHorizontal size={19}/></button></div><div className="recent-list">{recentLetters.length ? recentLetters.map((letter,index)=><div className="recent-item" key={`${letter.name}-${index}`}><div className={`doc-icon doc-${index%3}`}><FileText size={17}/></div><div className="recent-info"><b>{letter.name}</b><span>{letter.person} · {letter.date}</span></div><span className={`status ${letter.status === "Selesai" || letter.status === "Disetujui" ? "done" : "pending"}`}>{letter.status}</span></div>) : <div className="module-empty">Belum ada pengajuan surat.</div>}</div><button className="link-btn" onClick={()=>onOpen("Manajemen Surat")}>Lihat semua surat <ArrowUpRight size={15}/></button></section>
    </div>
    <div className="bottom-note"><div className="note-icon"><Activity size={17}/></div><span><b>Data penduduk dimuat</b> {formatCount(people.length)} baris pada tampilan ini.</span><button onClick={onRefresh}>Muat ulang data <ArrowUpRight size={14}/></button></div>
  </>;
}
function Stat({icon,tone,label,value,change,caption}:{icon:React.ReactNode;tone:string;label:string;value:string;change:string;caption:string}) { return <div className="stat-card"><div className="stat-top"><div className={`stat-icon ${tone}`}>{icon}</div></div><span className="stat-label">{label}</span><div className="stat-value">{value}</div><div className="stat-foot"><span className="stat-change"><ArrowUpRight size={13}/>{change}</span><span>{caption}</span></div></div>; }




