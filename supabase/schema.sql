-- SIMDES initial schema. Run in Supabase SQL Editor after creating the project.
create extension if not exists "pgcrypto";

do $$ begin
  create type public.app_role as enum ('super_admin', 'admin', 'petugas');
exception when duplicate_object then null; end $$;
do $$ begin
  create type public.letter_status as enum ('diajukan', 'diproses', 'disetujui', 'ditolak', 'selesai');
exception when duplicate_object then null; end $$;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null,
  role public.app_role not null default 'petugas',
  created_at timestamptz not null default now()
);
create table if not exists public.residents (
  id uuid primary key default gen_random_uuid(), nik char(16) unique not null,
  full_name text not null, gender text not null check (gender in ('Laki-laki','Perempuan')),
  birth_date date not null, occupation text, family_card_number text, family_role text,
  rt text, rw text, address text, latitude double precision, longitude double precision,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table if not exists public.letters (
  id uuid primary key default gen_random_uuid(), resident_id uuid references public.residents(id) on delete set null,
  applicant_name text not null, letter_type text not null, purpose text, status public.letter_status not null default 'diajukan',
  reviewer_id uuid references public.profiles(id), review_note text, document_url text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table if not exists public.news (
  id uuid primary key default gen_random_uuid(), title text not null, slug text unique not null,
  category text not null, excerpt text, body text not null, image_url text,
  is_published boolean not null default false, author_id uuid references public.profiles(id),
  published_at timestamptz, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table if not exists public.assets (
  id uuid primary key default gen_random_uuid(), name text not null, category text not null,
  quantity integer not null default 1 check (quantity >= 0), condition text not null,
  location text, latitude double precision, longitude double precision, notes text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table if not exists public.asset_history (
  id uuid primary key default gen_random_uuid(), asset_id uuid references public.assets(id) on delete set null,
  asset_name text,
  changed_by uuid references public.profiles(id), change_summary text not null,
  before_data jsonb, after_data jsonb, created_at timestamptz not null default now()
);
create index if not exists residents_name_idx on public.residents using gin (to_tsvector('simple', full_name));
create index if not exists residents_rt_idx on public.residents (rt, rw);
create index if not exists letters_status_idx on public.letters (status, created_at desc);
create index if not exists news_published_idx on public.news (is_published, published_at desc);
create index if not exists assets_category_idx on public.assets (category);

create or replace function public.current_app_role()
returns public.app_role language sql stable security definer set search_path = public
as $$ select role from public.profiles where id = auth.uid() $$;
create or replace function public.has_role(allowed public.app_role[])
returns boolean language sql stable security definer set search_path = public
as $$ select coalesce(public.current_app_role() = any(allowed), false) $$;

alter table public.profiles enable row level security;
alter table public.residents enable row level security;
alter table public.letters enable row level security;
alter table public.news enable row level security;
alter table public.assets enable row level security;
alter table public.asset_history enable row level security;

create policy "profiles readable by staff" on public.profiles for select to authenticated using (public.has_role(array['super_admin','admin','petugas']::public.app_role[]));
create policy "super admin manages profiles" on public.profiles for all to authenticated using (public.has_role(array['super_admin']::public.app_role[])) with check (public.has_role(array['super_admin']::public.app_role[]));
create policy "staff reads residents" on public.residents for select to authenticated using (public.has_role(array['super_admin','admin','petugas']::public.app_role[]));
create policy "admins manage residents" on public.residents for all to authenticated using (public.has_role(array['super_admin','admin']::public.app_role[])) with check (public.has_role(array['super_admin','admin']::public.app_role[]));
create policy "staff reads letters" on public.letters for select to authenticated using (public.has_role(array['super_admin','admin','petugas']::public.app_role[]));
create policy "staff creates letters" on public.letters for insert to authenticated with check (public.has_role(array['super_admin','admin','petugas']::public.app_role[]) and status = 'diajukan' and reviewer_id is null);
create policy "admins review letters" on public.letters for update to authenticated using (public.has_role(array['super_admin','admin']::public.app_role[])) with check (public.has_role(array['super_admin','admin']::public.app_role[]));
create policy "public reads published news" on public.news for select to anon, authenticated using (is_published or public.has_role(array['super_admin','admin','petugas']::public.app_role[]));
create policy "admins manage news" on public.news for all to authenticated using (public.has_role(array['super_admin','admin']::public.app_role[])) with check (public.has_role(array['super_admin','admin']::public.app_role[]));
create policy "staff reads assets" on public.assets for select to authenticated using (public.has_role(array['super_admin','admin','petugas']::public.app_role[]));
create policy "admins manage assets" on public.assets for all to authenticated using (public.has_role(array['super_admin','admin']::public.app_role[])) with check (public.has_role(array['super_admin','admin']::public.app_role[]));
create policy "staff reads asset history" on public.asset_history for select to authenticated using (public.has_role(array['super_admin','admin','petugas']::public.app_role[]));
