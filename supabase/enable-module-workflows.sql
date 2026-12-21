-- Apply after schema.sql. Enables delete for reviewed letters, automatic asset
-- audit history, and the public news image bucket with admin-only uploads.

alter table public.asset_history add column if not exists asset_name text;
alter table public.asset_history alter column asset_id drop not null;
alter table public.asset_history drop constraint if exists asset_history_asset_id_fkey;
alter table public.asset_history add constraint asset_history_asset_id_fkey
  foreign key (asset_id) references public.assets(id) on delete set null;

drop policy if exists "staff inserts asset history" on public.asset_history;

drop policy if exists "admins delete letters" on public.letters;
create policy "admins delete letters"
on public.letters for delete to authenticated
using (public.has_role(array['super_admin','admin']::public.app_role[]));

create or replace function public.audit_asset_changes()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.asset_history(asset_id, asset_name, changed_by, change_summary, before_data, after_data)
    values (new.id, new.name, auth.uid(), 'Aset ditambahkan', null, to_jsonb(new));
    return new;
  elsif tg_op = 'UPDATE' then
    insert into public.asset_history(asset_id, asset_name, changed_by, change_summary, before_data, after_data)
    values (new.id, new.name, auth.uid(), 'Data aset diperbarui', to_jsonb(old), to_jsonb(new));
    return new;
  else
    insert into public.asset_history(asset_id, asset_name, changed_by, change_summary, before_data, after_data)
    values (null, old.name, auth.uid(), 'Aset dihapus', to_jsonb(old), null);
    return old;
  end if;
end;
$$;

drop trigger if exists assets_audit_changes on public.assets;
create trigger assets_audit_changes
after insert or update or delete on public.assets
for each row execute function public.audit_asset_changes();

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('news-images', 'news-images', true, 5242880, array['image/png','image/jpeg','image/webp'])
on conflict (id) do update
set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "public reads news images" on storage.objects;
create policy "public reads news images" on storage.objects
for select to anon, authenticated using (bucket_id = 'news-images');

drop policy if exists "admins upload news images" on storage.objects;
create policy "admins upload news images" on storage.objects
for insert to authenticated with check (
  bucket_id = 'news-images'
  and public.has_role(array['super_admin','admin']::public.app_role[])
);

drop policy if exists "admins update news images" on storage.objects;
create policy "admins update news images" on storage.objects
for update to authenticated using (
  bucket_id = 'news-images'
  and public.has_role(array['super_admin','admin']::public.app_role[])
) with check (
  bucket_id = 'news-images'
  and public.has_role(array['super_admin','admin']::public.app_role[])
);

drop policy if exists "admins delete news images" on storage.objects;
create policy "admins delete news images" on storage.objects
for delete to authenticated using (
  bucket_id = 'news-images'
  and public.has_role(array['super_admin','admin']::public.app_role[])
);
