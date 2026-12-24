/* 20261223000024_member_depth_charts.sql
   My Depth Chart and AI Depth Chart Optimizer persistence. */

create table if not exists public.dynasty_member_depth_charts (
  id bigint generated always as identity primary key,
  dynasty_id text not null,
  season_number integer not null,
  team_key bigint not null,
  discord_user_id text not null,
  active_strategy text not null default 'balanced'
    check (active_strategy in ('speed_is_king', 'highest_ovr', 'balanced', 'develop_young')),
  roster_hash text,
  slots_json jsonb not null default '{}'::jsonb,
  ai_slots_json jsonb,
  ai_rationale_json jsonb,
  ai_summary text,
  ai_source text check (ai_source is null or ai_source in ('grok', 'deterministic')),
  ai_roster_hash text,
  is_custom_edited boolean not null default false,
  version integer not null default 1 check (version >= 1),
  ai_generated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (dynasty_id, season_number, team_key, discord_user_id)
);

create table if not exists public.dynasty_depth_chart_ai_runs (
  id bigint generated always as identity primary key,
  dynasty_id text not null,
  season_number integer not null,
  discord_user_id text not null,
  team_key bigint not null,
  strategy text not null
    check (strategy in ('speed_is_king', 'highest_ovr', 'balanced', 'develop_young')),
  roster_hash text not null,
  cache_hit boolean not null default false,
  force_regenerate boolean not null default false,
  status text not null
    check (status in ('ok', 'fallback_invalid_output', 'fallback_error', 'fallback_timeout', 'rate_limited', 'deterministic_only')),
  model text,
  prompt_tokens integer,
  completion_tokens integer,
  latency_ms integer,
  validation_errors jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists dynasty_depth_chart_ai_runs_user_time_idx
  on public.dynasty_depth_chart_ai_runs (discord_user_id, created_at desc);
create index if not exists dynasty_depth_chart_ai_runs_cache_idx
  on public.dynasty_depth_chart_ai_runs (dynasty_id, season_number, team_key, strategy, roster_hash);

alter table public.dynasty_member_depth_charts enable row level security;
alter table public.dynasty_depth_chart_ai_runs enable row level security;

revoke all on table
  public.dynasty_member_depth_charts,
  public.dynasty_depth_chart_ai_runs
  from anon, authenticated;

grant select, insert, update, delete on public.dynasty_member_depth_charts to service_role;
grant select, insert, update, delete on public.dynasty_depth_chart_ai_runs to service_role;
grant usage, select on sequence public.dynasty_member_depth_charts_id_seq to service_role;
grant usage, select on sequence public.dynasty_depth_chart_ai_runs_id_seq to service_role;
