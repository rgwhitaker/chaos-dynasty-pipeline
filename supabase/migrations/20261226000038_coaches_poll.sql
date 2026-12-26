/* 20261226000038_coaches_poll.sql
   Weekly Chaos Coaches Poll: one poll week per period and one top 10 ballot per member coach. */

create table if not exists public.coaches_poll_weeks (
  dynasty_id text not null,
  season_year integer not null check (season_year between 1900 and 2200),
  week_index integer not null,
  week_label text not null,
  lock_at timestamptz,
  commissioner_override text check (commissioner_override in ('locked', 'open')),
  overridden_by text,
  overridden_at timestamptz,
  ap_ranks jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (dynasty_id, season_year, week_index)
);

create table if not exists public.coaches_poll_ballots (
  id uuid primary key default gen_random_uuid(),
  dynasty_id text not null,
  season_year integer not null check (season_year between 1900 and 2200),
  week_index integer not null,
  discord_user_id text not null,
  coach_display_name text not null,
  coach_team_key bigint,
  rankings jsonb not null default '[]'::jsonb,
  submitted_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint coaches_poll_ballots_unique unique (dynasty_id, season_year, week_index, discord_user_id)
);

create index if not exists coaches_poll_ballots_week_idx
  on public.coaches_poll_ballots (dynasty_id, season_year, week_index);

alter table public.coaches_poll_weeks enable row level security;
alter table public.coaches_poll_ballots enable row level security;

revoke all on table public.coaches_poll_weeks from anon, authenticated;
revoke all on table public.coaches_poll_ballots from anon, authenticated;

grant select, insert, update, delete on table public.coaches_poll_weeks to service_role;
grant select, insert, update, delete on table public.coaches_poll_ballots to service_role;
