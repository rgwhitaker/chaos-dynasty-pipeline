/* 20261226000031_pickem_and_survivor.sql
   Weekly Chaos Pick'em and Survivor Pool tables. */

create table if not exists public.pickem_weeks (
  id uuid primary key default gen_random_uuid(),
  dynasty_id text not null,
  league_id integer not null,
  season_year integer not null check (season_year between 1900 and 2200),
  week_index integer not null,
  week_label text not null,
  status text not null default 'open' check (status in ('open', 'locked', 'scored')),
  lock_at timestamptz,
  tiebreaker_game_key bigint,
  tiebreaker_actual_total integer,
  reminder_message_id text,
  reminder_posted_at timestamptz,
  results_message_id text,
  results_posted_at timestamptz,
  opened_at timestamptz not null default now(),
  scored_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint pickem_weeks_unique unique (dynasty_id, season_year, week_index)
);

create index if not exists pickem_weeks_season_idx
  on public.pickem_weeks (dynasty_id, season_year desc, week_index desc);

create table if not exists public.pickem_games (
  id uuid primary key default gen_random_uuid(),
  dynasty_id text not null,
  season_year integer not null check (season_year between 1900 and 2200),
  week_index integer not null,
  game_key bigint not null,
  sort_order integer not null default 0,
  category text not null check (category in ('pvp', 'member_vs_ranked', 'top25', 'member_game')),
  home_team_key bigint not null,
  home_team_name text not null,
  home_coach_name text,
  home_rank integer,
  away_team_key bigint not null,
  away_team_name text not null,
  away_coach_name text,
  away_rank integer,
  spread_home numeric(5,1),
  over_under numeric(5,1),
  is_tiebreaker boolean not null default false,
  is_played boolean not null default false,
  home_score integer,
  away_score integer,
  winner_team_key bigint,
  ats_winner_side text check (ats_winner_side in ('home', 'away', 'push')),
  commissioner_override boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint pickem_games_unique unique (dynasty_id, season_year, week_index, game_key)
);

create index if not exists pickem_games_week_idx
  on public.pickem_games (dynasty_id, season_year, week_index, sort_order asc);

create table if not exists public.pickem_picks (
  id uuid primary key default gen_random_uuid(),
  dynasty_id text not null,
  season_year integer not null check (season_year between 1900 and 2200),
  week_index integer not null,
  game_key bigint not null,
  discord_user_id text not null,
  coach_display_name text not null,
  coach_team_key bigint,
  picked_team_key bigint not null,
  picked_side text not null check (picked_side in ('home', 'away')),
  pick_mode text not null default 'straight' check (pick_mode in ('straight', 'ats')),
  result_status text not null default 'pending' check (result_status in ('pending', 'win', 'loss', 'push')),
  points_awarded numeric(4,1) not null default 0,
  commissioner_override boolean not null default false,
  submitted_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint pickem_picks_unique unique (dynasty_id, season_year, week_index, game_key, discord_user_id)
);

create index if not exists pickem_picks_season_user_idx
  on public.pickem_picks (dynasty_id, season_year, discord_user_id, week_index);

create table if not exists public.pickem_tiebreakers (
  id uuid primary key default gen_random_uuid(),
  dynasty_id text not null,
  season_year integer not null check (season_year between 1900 and 2200),
  week_index integer not null,
  discord_user_id text not null,
  coach_display_name text not null,
  predicted_total integer not null check (predicted_total between 0 and 250),
  updated_at timestamptz not null default now(),
  constraint pickem_tiebreakers_unique unique (dynasty_id, season_year, week_index, discord_user_id)
);

create table if not exists public.survivor_settings (
  dynasty_id text not null,
  season_year integer not null check (season_year between 1900 and 2200),
  max_strikes integer not null default 1 check (max_strikes between 1 and 5),
  allow_team_reuse boolean not null default false,
  updated_by_discord_id text,
  updated_at timestamptz not null default now(),
  primary key (dynasty_id, season_year)
);

create table if not exists public.survivor_picks (
  id uuid primary key default gen_random_uuid(),
  dynasty_id text not null,
  season_year integer not null check (season_year between 1900 and 2200),
  week_index integer not null,
  week_label text not null,
  discord_user_id text not null,
  coach_display_name text not null,
  coach_team_key bigint,
  game_key bigint not null,
  picked_team_key bigint not null,
  picked_team_name text not null,
  opponent_team_name text not null,
  result_status text not null default 'pending' check (result_status in ('pending', 'survived', 'eliminated', 'void')),
  strikes_added integer not null default 0 check (strikes_added in (0, 1)),
  commissioner_override boolean not null default false,
  submitted_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint survivor_picks_unique unique (dynasty_id, season_year, week_index, discord_user_id)
);

create index if not exists survivor_picks_season_user_idx
  on public.survivor_picks (dynasty_id, season_year, discord_user_id, week_index);

alter table public.pickem_weeks enable row level security;
alter table public.pickem_games enable row level security;
alter table public.pickem_picks enable row level security;
alter table public.pickem_tiebreakers enable row level security;
alter table public.survivor_settings enable row level security;
alter table public.survivor_picks enable row level security;

revoke all on table public.pickem_weeks from anon, authenticated;
revoke all on table public.pickem_games from anon, authenticated;
revoke all on table public.pickem_picks from anon, authenticated;
revoke all on table public.pickem_tiebreakers from anon, authenticated;
revoke all on table public.survivor_settings from anon, authenticated;
revoke all on table public.survivor_picks from anon, authenticated;

grant select, insert, update, delete on table public.pickem_weeks to service_role;
grant select, insert, update, delete on table public.pickem_games to service_role;
grant select, insert, update, delete on table public.pickem_picks to service_role;
grant select, insert, update, delete on table public.pickem_tiebreakers to service_role;
grant select, insert, update, delete on table public.survivor_settings to service_role;
grant select, insert, update, delete on table public.survivor_picks to service_role;
