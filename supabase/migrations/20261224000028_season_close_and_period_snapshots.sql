/* 20261224000028_season_close_and_period_snapshots.sql
   Per-period Dynasty API raw snapshots (compact gzipped payloads, idempotent on period_key)
   and immutable insert-only per-season archives for multi-season history preservation. */

create table if not exists public.dynasty_period_snapshots (
  id bigserial primary key,
  dynasty_id text not null,
  league_id integer not null,
  season_year integer not null check (season_year between 1900 and 2200),
  week_index integer,
  period_key text not null,
  api_period_id integer,
  endpoint text not null,
  scope text not null default 'all',
  payload_encoding text not null default 'gzip_base64' check (payload_encoding in ('gzip_base64', 'json')),
  payload_gzip_base64 text,
  payload_json jsonb,
  raw_bytes integer not null default 0 check (raw_bytes >= 0),
  stored_bytes integer not null default 0 check (stored_bytes >= 0),
  item_count integer not null default 0 check (item_count >= 0),
  content_sha256 text not null,
  captured_at timestamptz not null default now(),
  unique (dynasty_id, period_key, endpoint, scope)
);

create index if not exists dynasty_period_snapshots_period_idx
  on public.dynasty_period_snapshots (dynasty_id, season_year desc, period_key, endpoint);

create index if not exists dynasty_period_snapshots_endpoint_idx
  on public.dynasty_period_snapshots (dynasty_id, endpoint, captured_at desc);

create table if not exists public.dynasty_season_archives (
  dynasty_id text not null,
  league_id integer not null,
  season_year integer not null check (season_year between 1900 and 2200),
  season_number integer check (season_number >= 1),
  final_period_key text,
  champion_team_id integer,
  champion_team_name text,
  champion_coach_name text,
  final_elo_snapshot_json jsonb,
  summary_json jsonb not null default '{}'::jsonb,
  payload_encoding text not null default 'gzip_base64' check (payload_encoding in ('gzip_base64', 'json')),
  archive_payload_gzip_base64 text,
  raw_bytes integer not null default 0 check (raw_bytes >= 0),
  stored_bytes integer not null default 0 check (stored_bytes >= 0),
  content_sha256 text not null,
  completeness_json jsonb not null default '{}'::jsonb,
  archived_at timestamptz not null default now(),
  primary key (dynasty_id, season_year)
);

create or replace function public.prevent_season_archive_mutation()
returns trigger
language plpgsql
as $$
begin
  raise exception 'dynasty_season_archives is immutable and insert-only';
end;
$$;

drop trigger if exists dynasty_season_archives_immutable_trg on public.dynasty_season_archives;
create trigger dynasty_season_archives_immutable_trg
  before update or delete on public.dynasty_season_archives
  for each row execute function public.prevent_season_archive_mutation();

alter table public.dynasty_period_snapshots enable row level security;
alter table public.dynasty_season_archives enable row level security;

revoke all on table public.dynasty_period_snapshots, public.dynasty_season_archives
  from public, anon, authenticated;
grant select, insert on table public.dynasty_period_snapshots to service_role;
grant usage, select on sequence public.dynasty_period_snapshots_id_seq to service_role;
grant select, insert on table public.dynasty_season_archives to service_role;
