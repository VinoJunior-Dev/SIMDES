-- Surat baru wajib berstatus 'diajukan'. Jalankan di SQL Editor Supabase.
drop policy if exists "staff creates letters" on public.letters;
create policy "staff creates letters" on public.letters
for insert to authenticated with check (
  public.has_role(array['super_admin','admin','petugas']::public.app_role[])
  and status = 'diajukan' and reviewer_id is null
);
