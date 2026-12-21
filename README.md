# SIMDES - Sistem Informasi Desa

Dashboard administrasi Desa Sukamaju menggunakan Next.js, TypeScript, dan Supabase.

## Menjalankan aplikasi (development)

1. Pasang Node.js 20 atau lebih baru.
2. Jalankan `npm install`, lalu `npm run dev`.
3. Salin `.env.example` menjadi `.env.local`, lalu isi:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY` (hanya untuk server; jangan pakai prefix `NEXT_PUBLIC_`)
4. Jalankan `supabase/schema.sql` di SQL Editor Supabase.
5. Jika schema awal sudah pernah dijalankan, jalankan juga `supabase/fix-news-policy.sql` dan `supabase/enable-module-workflows.sql`.
6. Buat akun super admin awal melalui Supabase Auth, lalu masukkan profilnya ke tabel `profiles` dengan role `super_admin`.

Tanpa kredensial Supabase, aplikasi berjalan dalam mode lokal/demo. Perubahan lokal hanya tersedia selama sesi browser aktif. Dengan kredensial tersedia, modul login, penduduk, surat, berita, aset, dan pengguna tersambung ke Supabase. Gambar berita disimpan pada bucket `news-images`; trigger SQL mencatat perubahan aset ke `asset_history`.

## Fitur

- Dashboard statistik penduduk dan surat, grafik warga baru, peta koordinat penduduk, serta ekspor CSV.
- Data penduduk: tambah, edit, hapus, detail, pencarian, filter, dan pengelompokan interaktif (jenis kelamin/usia/pekerjaan).
- Surat: pengajuan, persetujuan/penolakan/selesai, detail, dan cetak/unduh PDF.
- Berita: tambah, edit, hapus, upload gambar, kategori, dan publikasi/draft.
- Aset desa: inventaris, kondisi/lokasi, peta Leaflet (koordinat), dan riwayat perubahan otomatis.
- Pengguna: login/logout, pengelolaan akun, role `super_admin`/`admin`/`petugas`, proteksi akses.

## Produksi nyata (checklist)

- [ ] Gunakan project Supabase produksi (bukan dev) dan isi env produksi: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (server secret only).
- [ ] Terapkan SQL di Supabase produksi: `supabase/schema.sql`, lalu `supabase/fix-news-policy.sql`, lalu `supabase/enable-module-workflows.sql`.
- [ ] Pastikan bucket `news-images` ada dan policy storage aktif (dibuat oleh migrasi workflow).
- [ ] Buat user super admin awal (Supabase Auth) dan row `profiles` dengan role `super_admin`.
- [ ] Build & jalankan: `npm ci && npm run build && npm run start` (Node 20+). Set env yang sama di platform deploy.
- [ ] Verifikasi pasca-deploy: login/logout, hak akses role, CRUD penduduk/surat/berita/aset, upload gambar, unduh PDF surat, riwayat aset, peta koordinat.
- [ ] Keamanan/operasi: jangan expose service role key; aktifkan backup/retensi Supabase; siapkan rotasi key; batasi akses dashboard ke operator desa.

## Keamanan (ringkas)

- Proteksi data utama ada di **Supabase RLS** (`schema.sql`) dan API admin memverifikasi sesi + role `super_admin`.
- Middleware (`src/middleware.ts`) me-refresh/menyinkronkan cookie sesi Supabase di sisi server.
- Service role key hanya untuk server route (`/api/admin/users`) dan tidak boleh diekspos ke browser.

## Operasi / runbook singkat

- **Backup/restore**: gunakan backup bawaan Supabase; uji restore secara berkala.
- **Rotasi key**: jika anon/service key dirotasi, perbarui secret deploy lalu redeploy.
- **Insiden akses**: nonaktifkan user di Supabase Auth dan/atau turunkan role di tabel `profiles`.
- **CI**: workflow GitHub Actions (`.github/workflows/ci.yml`) menjalankan lint + build.

## Catatan

- Pencetakan surat menghasilkan file PDF yang diunduh langsung dari browser.
- Mode lokal/demo tanpa Supabase tidak dimaksudkan untuk data produksi.