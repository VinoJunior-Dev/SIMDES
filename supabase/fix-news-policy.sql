-- Run once in Supabase SQL Editor to stop ordinary signed-in users from
-- reading unpublished news drafts. Staff roles retain dashboard access.
drop policy if exists "public reads published news" on public.news;

create policy "public reads published news"
on public.news
for select
to anon, authenticated
using (
  is_published
  or public.has_role(array['super_admin', 'admin', 'petugas']::public.app_role[])
);
