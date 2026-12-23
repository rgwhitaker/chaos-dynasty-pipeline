/*
 * League Record Book tables, RLS policies, and atomic alert claim RPCs.
 * Tracks all-time Chaos Dynasty high-water marks across seasons, immutable
 * alert delivery events, and per-league sync / persona rotation state.
 */

create table if not exists public.league_records (
  league_id integer not null,
  record_key text not null,
  category text not null check (category in (
    'streaks', 'h2h', 'single_game', 'single_season', 'career',
    'upsets_margins', 'elo', 'championships_awards', 'recruiting_draft'
  )),
  scope text not null check (scope in (
    'single_game', 'single_season', 'career', 'streak', 'h2h', 'elo', 'franchise'
  )),
  comparison text not null default 'higher' check (comparison in ('higher', 'lower')),
  display_label text not null,
  current_value numeric not null,
  display_value text not null,

  /* Canonical holder identity for takeover vs self-extension checks */
  holder_key text not null,
  holder_member_user_id bigint,
  holder_user_name text,
  holder_team_key integer,
  holder_team_name text,
  holder_player_key integer,
  holder_player_name text,
  holder_position text,

  /* Optional opponent context for PvP streaks, H2H, upsets, and single-game marks */
  opponent_member_user_id bigint,
  opponent_user_name text,
  opponent_team_key integer,
  opponent_team_name text,

  /* When and where achieved (in-game CFB 27 label plus raw API period key for audit/dedupe) */
  season integer not null,
  week_label text not null,
  api_period_key text not null,
  game_key text,
  achieved_at timestamptz not null default now(),

  /* Previous holder snapshot for the PREVIOUS strip on alert cards */
  broken_from_value numeric,
  broken_from_display_value text,
  broken_from_holder_key text,
  broken_from_member_user_id bigint,
  broken_from_user_name text,
  broken_from_team_name text,
  broken_from_player_name text,

  /* Anti-spam self-extension tracking */
  last_announced_value numeric,
  last_announced_at timestamptz,

  /* Ties and rich context */
  tied_holders jsonb not null default '[]'::jsonb,
  is_baseline boolean not null default false,
  metadata jsonb not null default '{}'::jsonb,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (league_id, record_key)
);

create index if not exists league_records_category_idx
  on public.league_records (league_id, category, record_key);

create table if not exists public.league_record_events (
  id uuid primary key default gen_random_uuid(),
  league_id integer not null,
  record_key text not null,
  category text not null,
  event_kind text not null check (event_kind in (
    'established', 'broken', 'tied', 'extended'
  )),
  season integer not null,
  period_id integer not null,
  week_label text not null,
  api_period_key text not null,
  game_key text,

  holder_key text not null,
  holder_member_user_id bigint,
  holder_user_name text,
  holder_team_key integer,
  holder_team_name text,
  holder_player_key integer,
  holder_player_name text,
  holder_position text,

  opponent_member_user_id bigint,
  opponent_user_name text,
  opponent_team_name text,

  previous_value numeric,
  previous_display_value text,
  previous_holder_key text,
  previous_member_user_id bigint,
  previous_user_name text,
  previous_team_name text,
  previous_player_name text,

  new_value numeric not null,
  new_display_value text not null,

  priority_tier integer not null check (priority_tier in (1, 2, 3)),
  priority_score numeric not null default 0,
  alert_status text not null check (alert_status in (
    'suppressed_baseline',
    'suppressed_self_extension',
    'pending',
    'claimed',
    'posted',
    'rolled_to_digest',
    'failed'
  )),

  persona_id text,
  broadcast_copy text,
  channel_id text,
  discord_message_id text,

  claim_token text,
  lease_until timestamptz,
  attempts integer not null default 0,
  last_error text,
  posted_at timestamptz,
  metadata jsonb not null default '{}'::jsonb,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (league_id, record_key, api_period_key, holder_key, new_value)
);

create index if not exists league_record_events_period_status_idx
  on public.league_record_events (league_id, season, period_id, alert_status);

create index if not exists league_record_events_recent_idx
  on public.league_record_events (league_id, created_at desc);

create table if not exists public.league_record_sync_state (
  league_id integer primary key,
  last_season integer,
  last_period_id integer,
  last_period_text text,
  last_data_version integer,
  last_persona_id text,
  last_run_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.league_records enable row level security;
alter table public.league_record_events enable row level security;
alter table public.league_record_sync_state enable row level security;

revoke all on table public.league_records, public.league_record_events, public.league_record_sync_state
  from anon, authenticated;
grant select, insert, update, delete on public.league_records, public.league_record_events, public.league_record_sync_state
  to service_role;

create or replace function public.claim_record_alert(
  p_event_id uuid,
  p_claim_token text
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_claimed boolean := false;
begin
  update public.league_record_events
     set alert_status = 'claimed',
         claim_token = p_claim_token,
         lease_until = now() + interval '5 minutes',
         attempts = attempts + 1,
         updated_at = now()
   where id = p_event_id
     and attempts < 5
     and (
       alert_status in ('pending', 'failed')
       or (alert_status = 'claimed' and (lease_until is null or lease_until < now()))
     )
  returning true into v_claimed;

  return coalesce(v_claimed, false);
end;
$$;

create or replace function public.complete_record_alert(
  p_event_id uuid,
  p_claim_token text,
  p_persona_id text,
  p_broadcast_copy text,
  p_channel_id text,
  p_message_id text
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_league_id integer;
  v_record_key text;
  v_new_value numeric;
begin
  update public.league_record_events
     set alert_status = 'posted',
         persona_id = p_persona_id,
         broadcast_copy = p_broadcast_copy,
         channel_id = p_channel_id,
         discord_message_id = p_message_id,
         claim_token = null,
         lease_until = null,
         last_error = null,
         posted_at = now(),
         updated_at = now()
   where id = p_event_id
     and claim_token = p_claim_token
  returning league_id, record_key, new_value
       into v_league_id, v_record_key, v_new_value;

  if v_league_id is not null then
    update public.league_records
       set last_announced_value = v_new_value,
           last_announced_at = now(),
           updated_at = now()
     where league_id = v_league_id
       and record_key = v_record_key;

    insert into public.league_record_sync_state (league_id, last_persona_id, updated_at)
    values (v_league_id, p_persona_id, now())
    on conflict (league_id) do update
      set last_persona_id = excluded.last_persona_id,
          updated_at = now();
  end if;
end;
$$;

create or replace function public.release_record_alert(
  p_event_id uuid,
  p_claim_token text,
  p_error text default null
) returns void
language sql
security definer
set search_path = public
as $$
  update public.league_record_events
     set claim_token = null,
         lease_until = null,
         alert_status = case when posted_at is null then 'failed' else 'posted' end,
         last_error = p_error,
         updated_at = now()
   where id = p_event_id
     and claim_token = p_claim_token;
$$;

revoke all on function public.claim_record_alert(uuid, text) from public, anon, authenticated;
grant execute on function public.claim_record_alert(uuid, text) to service_role;

revoke all on function public.complete_record_alert(uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.complete_record_alert(uuid, text, text, text, text, text) to service_role;

revoke all on function public.release_record_alert(uuid, text, text) from public, anon, authenticated;
grant execute on function public.release_record_alert(uuid, text, text) to service_role;
