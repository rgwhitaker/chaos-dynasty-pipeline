/* 20261224000029_full_roster_storage_index.sql
   Small index table for full league roster (scope=all) snapshots stored as gzipped
   objects in the private Supabase Storage bucket dynasty-period-snapshots.
   The payload itself lives in Storage, so the database only keeps path, sizes and hash. */

insert into storage.buckets (id, name, public)
values ('dynasty-period-snapshots', 'dynasty-period-snapshots', false)
on conflict (id) do update set public = false;

create table if not exists public.dynasty_period_storage_objects (
  id bigserial primary key,
  dynasty_id text not null,
  league_id integer not null,
  season_year integer not null check (season_year between 1900 and 2200),
  week_index integer,
  period_key text not null,
  api_period_id integer,
  endpoint text not null default 'rosters',
  scope text not null default 'all',
  storage_bucket text not null,
  storage_path text not null,
  item_count integer not null default 0 check (item_count >= 0),
  raw_bytes bigint not null default 0 check (raw_bytes >= 0),
  stored_bytes bigint not null default 0 check (stored_bytes >= 0),
  content_sha256 text not null,
  captured_at timestamptz not null default now(),
  unique (dynasty_id, period_key, endpoint, scope)
);

create index if not exists dynasty_period_storage_objects_bucket_idx
  on public.dynasty_period_storage_objects (storage_bucket);

alter table public.dynasty_period_storage_objects enable row level security;

revoke all on table public.dynasty_period_storage_objects from public, anon, authenticated;
grant select, insert on table public.dynasty_period_storage_objects to service_role;
grant usage, select on sequence public.dynasty_period_storage_objects_id_seq to service_role;
