/* 20261224000030_rumor_mill.sql
   Recruiting Rumor Mill storage and scheduled drop kind extension. */

create table if not exists public.dynasty_rumor_mill (
  id uuid primary key default gen_random_uuid(),
  dynasty_id text not null,
  league_id integer not null,
  season_year integer not null check (season_year between 1900 and 2200),
  week_index integer not null,
  period_key text not null,
  week_label text not null,
  dedupe_key text not null,
  recruit_key bigint not null,
  recruit_name text not null,
  recruit_position text not null,
  recruit_stars integer not null check (recruit_stars between 1 and 5),
  recruit_stage text not null,
  subject_team_key bigint not null,
  subject_team_name text not null,
  subject_coach_name text not null,
  rival_team_name text,
  category_key text not null,
  severity_tier text not null check (severity_tier in ('calm', 'uneasy', 'frustrated', 'crash_out')),
  heat_score integer not null check (heat_score between 0 and 100),
  headline text not null,
  rumor_text text not null,
  persona_id text not null,
  signals_json jsonb not null default '{}'::jsonb,
  xpost_status text not null default 'pending' check (xpost_status in ('pending', 'posted', 'skipped')),
  discord_channel_id text,
  discord_message_id text,
  posted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint dynasty_rumor_mill_period_dedupe_unique unique (dynasty_id, period_key, dedupe_key)
);

create index if not exists dynasty_rumor_mill_archive_idx
  on public.dynasty_rumor_mill (dynasty_id, season_year desc, week_index desc, heat_score desc);

create index if not exists dynasty_rumor_mill_pending_idx
  on public.dynasty_rumor_mill (dynasty_id, period_key, xpost_status, heat_score desc);

alter table public.dynasty_rumor_mill enable row level security;

revoke all on table public.dynasty_rumor_mill from anon, authenticated;
grant select, insert, update, delete on public.dynasty_rumor_mill to service_role;

/* Extend dynasty_scheduled_drops.kind check constraint to include rumor_mill. */
alter table public.dynasty_scheduled_drops
  drop constraint if exists dynasty_scheduled_drops_kind_check;

alter table public.dynasty_scheduled_drops
  add constraint dynasty_scheduled_drops_kind_check
  check (kind in ('blitz_episode', 'blitz_xpost', 'record_book_alert', 'marquee', 'rumor_mill'));
