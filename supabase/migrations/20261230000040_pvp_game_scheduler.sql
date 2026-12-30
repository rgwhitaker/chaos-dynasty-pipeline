/*
  20261230000040_pvp_game_scheduler.sql
  PvP Game Scheduler: per coach IANA time zones, one scheduling row per PvP game
  with compact availability bitmasks, and a single rollout settings row.
*/

create table if not exists public.coach_timezones (
  discord_user_id text primary key,
  time_zone text not null check (char_length(time_zone) between 1 and 64),
  updated_at timestamptz not null default now()
);

create table if not exists public.pvp_game_schedules (
  game_key bigint primary key,
  dynasty_id text not null default 'default',
  league_id bigint not null,
  season_year integer not null,
  period_key text not null,
  week_index integer not null,
  week_label text not null,
  home_discord_user_id text,
  away_discord_user_id text,
  home_member_user_id bigint not null,
  away_member_user_id bigint not null,
  home_coach_name text not null,
  away_coach_name text not null,
  home_team_name text not null,
  away_team_name text not null,
  grid_start_at timestamptz not null,
  window_end_at timestamptz not null,
  status text not null default 'requested'
    check (status in ('requested', 'scheduled', 'no_overlap', 'closed')),
  close_reason text
    check (close_reason is null or close_reason in ('played', 'period_advanced', 'window_passed', 'no_window', 'commissioner')),
  home_availability_mask bigint check (home_availability_mask is null or home_availability_mask between 0 and 281474976710655),
  away_availability_mask bigint check (away_availability_mask is null or away_availability_mask between 0 and 281474976710655),
  home_submitted_at timestamptz,
  away_submitted_at timestamptz,
  scheduled_at timestamptz,
  backup_at timestamptz,
  near_misses jsonb,
  home_request_claimed_at timestamptz,
  home_request_sent_at timestamptz,
  home_request_attempts smallint not null default 0,
  home_request_failed boolean not null default false,
  away_request_claimed_at timestamptz,
  away_request_sent_at timestamptz,
  away_request_attempts smallint not null default 0,
  away_request_failed boolean not null default false,
  result_version integer not null default 0,
  notified_version integer not null default 0,
  notify_claimed_at timestamptz,
  notify_not_before timestamptz,
  previous_scheduled_at timestamptz,
  reschedule_count smallint not null default 0,
  announced_status text,
  announced_scheduled_at timestamptz,
  announced_backup_at timestamptz,
  last_editor_discord_user_id text,
  home_result_notified_version integer not null default 0,
  away_result_notified_version integer not null default 0,
  home_result_attempts smallint not null default 0,
  away_result_attempts smallint not null default 0,
  home_result_failed boolean not null default false,
  away_result_failed boolean not null default false,
  lobby_message_id text,
  commissioner_alert_version integer not null default 0,
  home_reminder_claimed_at timestamptz,
  home_reminder_sent_at timestamptz,
  home_reminder_attempts smallint not null default 0,
  home_reminder_failed boolean not null default false,
  away_reminder_claimed_at timestamptz,
  away_reminder_sent_at timestamptz,
  away_reminder_attempts smallint not null default 0,
  away_reminder_failed boolean not null default false,
  deadline_risk boolean not null default false,
  reset_count smallint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (status <> 'scheduled' or scheduled_at is not null),
  check (status <> 'closed' or close_reason is not null)
);

create index if not exists pvp_game_schedules_open_idx
  on public.pvp_game_schedules (dynasty_id, status)
  where status <> 'closed';

create index if not exists pvp_game_schedules_period_idx
  on public.pvp_game_schedules (period_key);

create table if not exists public.pvp_scheduler_settings (
  dynasty_id text primary key,
  enabled boolean not null default true,
  skip_period_key text,
  skip_season_year integer,
  skip_week_index integer,
  activated_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into public.pvp_scheduler_settings (dynasty_id, skip_period_key, skip_season_year, skip_week_index)
select d.dynasty_id, d.api_period_key, nullif(split_part(coalesce(d.api_period_key, ''), ':', 2), '')::integer, d.current_week
from public.dynasty_state d
on conflict (dynasty_id) do nothing;

alter table public.coach_timezones enable row level security;
alter table public.pvp_game_schedules enable row level security;
alter table public.pvp_scheduler_settings enable row level security;

revoke all on table public.coach_timezones from anon, authenticated;
revoke all on table public.pvp_game_schedules from anon, authenticated;
revoke all on table public.pvp_scheduler_settings from anon, authenticated;

grant select, insert, update, delete on table public.coach_timezones to service_role;
grant select, insert, update, delete on table public.pvp_game_schedules to service_role;
grant select, insert, update, delete on table public.pvp_scheduler_settings to service_role;
