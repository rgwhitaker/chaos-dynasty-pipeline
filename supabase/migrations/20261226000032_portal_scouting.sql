/* 20261226000032_portal_scouting.sql
   Portal Scouting Tool: private coach shortlists with NIL planning and per-period AI scout cache. */

create table if not exists public.portal_scout_shortlists (
  id uuid primary key default gen_random_uuid(),
  dynasty_id text not null,
  season_year integer not null check (season_year between 1900 and 2200),
  discord_user_id text not null,
  team_key bigint not null,
  prospect_key bigint not null,
  prospect_name text not null,
  position text not null default '',
  archetype text not null default '',
  stars integer not null default 0 check (stars between 0 and 5),
  transfer_from text,
  desired_nil integer not null default 0 check (desired_nil >= 0),
  planned_nil integer,
  source_mode text not null default 'portal' check (source_mode in ('portal', 'hs_fallback', 'demo')),
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint portal_scout_shortlists_unique unique (dynasty_id, season_year, discord_user_id, prospect_key, source_mode)
);

create index if not exists portal_scout_shortlists_coach_idx
  on public.portal_scout_shortlists (dynasty_id, season_year, discord_user_id, source_mode);

create index if not exists portal_scout_shortlists_team_idx
  on public.portal_scout_shortlists (dynasty_id, season_year, team_key);

alter table public.portal_scout_shortlists enable row level security;

revoke all on table public.portal_scout_shortlists from anon, authenticated;
grant select, insert, update, delete on public.portal_scout_shortlists to service_role;

create table if not exists public.portal_scout_ai_cache (
  id uuid primary key default gen_random_uuid(),
  dynasty_id text not null,
  period_key text not null,
  discord_user_id text not null,
  team_key bigint not null,
  mode text not null check (mode in ('win_now', 'balanced', 'development')),
  upside_weight integer not null default 50 check (upside_weight between 0 and 100),
  source_mode text not null check (source_mode in ('portal', 'hs_fallback', 'demo')),
  filters_hash text not null,
  model text not null,
  summary text not null,
  picks_json jsonb not null default '[]'::jsonb,
  prompt_tokens integer,
  completion_tokens integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint portal_scout_ai_cache_unique unique (dynasty_id, period_key, discord_user_id, mode, source_mode, filters_hash)
);

create index if not exists portal_scout_ai_cache_lookup_idx
  on public.portal_scout_ai_cache (dynasty_id, period_key, discord_user_id);

alter table public.portal_scout_ai_cache enable row level security;

revoke all on table public.portal_scout_ai_cache from anon, authenticated;
grant select, insert, update, delete on public.portal_scout_ai_cache to service_role;
