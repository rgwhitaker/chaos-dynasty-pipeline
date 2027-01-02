-- Chaos Dynasty Pipeline — Supabase schema
--
-- Run this in the Supabase SQL editor (or via the Supabase CLI) to create the
-- tables backing the season calendar, team registry, and bot features.
--
-- Design notes:
--  * `teams`             — one row per team in a dynasty.
--  * `dynasty_state`     — one row per dynasty holding the *current* week (a
--                          0-based index into the schedule in `lib/weekSchedule.ts`)
--                          and its deadline, synchronized from the Dynasty API.
--                          `api_period_key` prevents duplicate change notices.
--  * `week_states` and `team_ready_states` — legacy readiness history retained
--                          for compatibility with existing databases.

-- Teams -----------------------------------------------------------------------
create table if not exists public.dynasty_ready_declarations (
  league_id integer not null,
  period_key text not null,
  member_user_id bigint not null,
  discord_user_id text not null,
  primary key (league_id, period_key, member_user_id)
);

create table if not exists public.dynasty_early_advances (
  league_id integer not null,
  period_key text not null,
  deadline timestamptz not null,
  primary key (league_id, period_key)
);

create table if not exists public.dynasty_advance_notifications (
  league_id integer not null,
  period_key text not null,
  notification_key text not null,
  lease_until timestamptz,
  sent_at timestamptz,
  primary key (league_id, period_key, notification_key)
);

create table if not exists public.dynasty_week_announcements (
  dynasty_id text not null,
  period_key text not null,
  previous_week integer not null,
  current_week integer not null,
  deadline timestamptz,
  status text not null default 'pending'
    check (status in ('pending', 'sent', 'escalating', 'escalated')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  lease_token text,
  lease_until timestamptz,
  primary key (dynasty_id, period_key)
);

alter table public.dynasty_ready_declarations enable row level security;
alter table public.dynasty_early_advances enable row level security;
alter table public.dynasty_advance_notifications enable row level security;
alter table public.dynasty_week_announcements enable row level security;
grant select, insert, update, delete on public.dynasty_week_announcements to service_role;

create or replace function public.claim_week_announcement(p_dynasty_id text, p_token text)
returns setof public.dynasty_week_announcements language sql as $$
  with candidate as (
    select dynasty_id, period_key
    from public.dynasty_week_announcements
    where dynasty_id = p_dynasty_id
      and status in ('pending', 'escalating')
      and next_attempt_at <= now()
      and (lease_until is null or lease_until < now())
    order by next_attempt_at, period_key
    for update skip locked
    limit 1
  )
  update public.dynasty_week_announcements q
  set lease_token = p_token,
      lease_until = now() + interval '2 minutes',
      status = case when q.status = 'pending' and q.attempts >= 3 then 'escalating' else q.status end,
      attempts = case when q.status = 'pending' and q.attempts < 3 then q.attempts + 1 else q.attempts end
  from candidate
  where q.dynasty_id = candidate.dynasty_id and q.period_key = candidate.period_key
  returning q.*;
$$;

create or replace function public.finish_week_announcement(
  p_dynasty_id text, p_period_key text, p_token text, p_success boolean
) returns boolean language plpgsql as $$
declare
  updated boolean;
begin
  update public.dynasty_week_announcements q
  set status = case
        when q.status = 'pending' and p_success then 'sent'
        when q.status = 'pending' and q.attempts >= 3 then 'escalating'
        when q.status = 'escalating' and p_success then 'escalated'
        else q.status
      end,
      next_attempt_at = case
        when not p_success and q.status = 'pending' and q.attempts >= 3 then now()
        else now() + interval '1 minute'
      end,
      lease_token = null,
      lease_until = null
  where q.dynasty_id = p_dynasty_id and q.period_key = p_period_key
    and q.lease_token = p_token and q.status in ('pending', 'escalating')
  returning true into updated;
  return coalesce(updated, false);
end;
$$;

revoke all on function public.claim_week_announcement(text, text) from public, anon, authenticated;
grant execute on function public.claim_week_announcement(text, text) to service_role;
revoke all on function public.finish_week_announcement(text, text, text, boolean) from public, anon, authenticated;
grant execute on function public.finish_week_announcement(text, text, text, boolean) to service_role;

create or replace function public.claim_dynasty_advance_notification(
  p_league_id integer, p_period_key text, p_notification_key text
) returns boolean language plpgsql as $$
declare
  claimed boolean;
begin
  insert into public.dynasty_advance_notifications
    (league_id, period_key, notification_key, lease_until)
  values
    (p_league_id, p_period_key, p_notification_key, now() + interval '5 minutes')
  on conflict (league_id, period_key, notification_key) do update
    set lease_until = now() + interval '5 minutes'
    where dynasty_advance_notifications.sent_at is null
      and (dynasty_advance_notifications.lease_until is null
        or dynasty_advance_notifications.lease_until < now())
  returning true into claimed;
  return coalesce(claimed, false);
end;
$$;
revoke all on function public.claim_dynasty_advance_notification(integer, text, text)
  from public, anon, authenticated;
grant execute on function public.claim_dynasty_advance_notification(integer, text, text)
  to service_role;

create table if not exists public.teams (
  id              text primary key,
  dynasty_id      text not null default 'default',
  name            text not null,
  abbreviation    text,
  emoji           text,
  discord_user_id text unique,
  created_at      timestamptz not null default now()
);

-- Backfill the emoji column for databases created before it was introduced.
alter table public.teams add column if not exists emoji text;

create index if not exists teams_dynasty_id_idx on public.teams (dynasty_id);

-- A Discord account linked to the corresponding in-game Dynasty member.
create table if not exists public.dynasty_member_links (
  discord_user_id text primary key,
  league_id integer not null,
  member_user_id bigint not null,
  team_key integer not null,
  display_name text,
  updated_at timestamptz not null default now(),
  unique (league_id, member_user_id)
);

alter table public.dynasty_member_links enable row level security;

alter table public.dynasty_member_links
  add column if not exists display_name text;

alter table public.dynasty_member_links
  drop constraint if exists dynasty_member_links_display_name_check;
alter table public.dynasty_member_links
  add constraint dynasty_member_links_display_name_check check (
    display_name is null or (
      display_name = btrim(display_name)
      and char_length(display_name) between 1 and 32
      and display_name !~ '[<>@]'
    )
  );

-- Week state ------------------------------------------------------------------
-- Legacy per-(dynasty, week) status history. The *current* week now lives in
-- `dynasty_state` (below); this table is retained for backwards compatibility.
create table if not exists public.week_states (
  dynasty_id text not null default 'default',
  week       integer not null,
  status     text not null default 'READY_CHECK'
    check (status in ('DATA_COLLECTION', 'READY_CHECK', 'ADVANCING', 'COMPLETE')),
  updated_at timestamptz not null default now(),
  primary key (dynasty_id, week)
);

-- Dynasty state ---------------------------------------------------------------
-- One row per dynasty pointing at the current week (a 0-based index into the
-- schedule in `lib/weekSchedule.ts`) and its API-derived deadline.
create table if not exists public.dynasty_state (
  dynasty_id   text primary key default 'default',
  current_week integer not null default 0,
  deadline     timestamptz,
  updated_at   timestamptz not null default now()
);

-- Per-team readiness ----------------------------------------------------------
create table if not exists public.team_ready_states (
  week                       integer not null,
  team_id                    text not null references public.teams (id) on delete cascade,
  is_ready                   boolean not null default false,
  updated_by_discord_user_id text,
  updated_at                 timestamptz not null default now(),
  primary key (week, team_id)
);

create index if not exists team_ready_states_team_id_idx
  on public.team_ready_states (team_id);

-- A null start on an older row is intentional: it cannot safely be inferred
-- from a deadline.
alter table public.dynasty_state
  add column if not exists week_started_at timestamptz,
  add column if not exists game_schedule jsonb not null default '{}'::jsonb,
  add column if not exists game_schedule_updated_at timestamptz,
  add column if not exists api_period_key text;

-- Save the reciprocal schedule and clear affected readiness in one transaction.
-- The expected snapshot rejects simultaneous edits instead of losing one.
create or replace function public.set_week_game_schedule(
  p_dynasty_id text, p_week integer, p_started_at timestamptz,
  p_expected jsonb, p_schedule jsonb, p_changed_teams text[]
) returns void language plpgsql as $$
declare
  current_state public.dynasty_state%rowtype;
begin
  select * into current_state from public.dynasty_state
    where dynasty_id = p_dynasty_id for update;
  if not found or current_state.current_week <> p_week
    or current_state.week_started_at is distinct from p_started_at
    or current_state.game_schedule is distinct from p_expected then
    raise exception 'Week or schedule changed; refresh and try again';
  end if;
  update public.dynasty_state set game_schedule = p_schedule, game_schedule_updated_at = now()
    where dynasty_id = p_dynasty_id;
  delete from public.team_ready_states
    where week = p_week and team_id = any(p_changed_teams)
      and team_id in (select id from public.teams where dynasty_id = p_dynasty_id);
end;
$$;
revoke all on function public.set_week_game_schedule(text, integer, timestamptz, jsonb, jsonb, text[]) from public, anon, authenticated;
grant execute on function public.set_week_game_schedule(text, integer, timestamptz, jsonb, jsonb, text[]) to service_role;

-- Record each API period once and synchronize the in-bot calendar atomically.
create or replace function public.sync_dynasty_api_period(
  p_dynasty_id text,
  p_period_key text,
  p_week integer,
  p_deadline timestamptz,
  p_started_at timestamptz
) returns table (
  previous_period_key text,
  previous_week integer,
  initialized boolean,
  period_changed boolean,
  dynasty_id text,
  current_week integer,
  deadline timestamptz,
  week_started_at timestamptz,
  game_schedule jsonb,
  game_schedule_updated_at timestamptz,
  api_period_key text
) language plpgsql as $$
#variable_conflict use_column
declare
  current_state public.dynasty_state%rowtype;
  v_previous_period_key text;
  v_previous_week integer;
begin
  if p_period_key is null or btrim(p_period_key) = '' then
    raise exception 'API period key must not be empty';
  end if;
  if p_week < 0 then
    raise exception 'API week must not be negative';
  end if;

  insert into public.dynasty_state (dynasty_id, current_week)
    values (p_dynasty_id, p_week)
    on conflict (dynasty_id) do nothing;

  select * into current_state
    from public.dynasty_state
    where dynasty_id = p_dynasty_id
    for update;

  v_previous_period_key := current_state.api_period_key;
  v_previous_week := current_state.current_week;

  if v_previous_period_key is not distinct from p_period_key
    and current_state.current_week = p_week then
    return query select
      v_previous_period_key,
      v_previous_week,
      false,
      false,
      current_state.dynasty_id,
      current_state.current_week,
      current_state.deadline,
      current_state.week_started_at,
      current_state.game_schedule,
      current_state.game_schedule_updated_at,
      current_state.api_period_key;
    return;
  end if;

  update public.dynasty_state
    set current_week = p_week,
        deadline = p_deadline,
        week_started_at = p_started_at,
        game_schedule = '{}'::jsonb,
        game_schedule_updated_at = p_started_at,
        api_period_key = p_period_key,
        updated_at = now()
    where dynasty_id = p_dynasty_id;

  delete from public.team_ready_states ready
    using public.teams team
    where ready.team_id = team.id
      and team.dynasty_id = p_dynasty_id
      and ready.week = p_week;

  if v_previous_period_key is not null and v_previous_period_key is distinct from p_period_key then
    insert into public.dynasty_week_announcements
      (dynasty_id, period_key, previous_week, current_week, deadline)
    values (p_dynasty_id, p_period_key, v_previous_week, p_week, p_deadline)
    on conflict (dynasty_id, period_key) do nothing;
  end if;

  select * into current_state
    from public.dynasty_state
    where dynasty_id = p_dynasty_id;

  return query select
    v_previous_period_key,
    v_previous_week,
    v_previous_period_key is null,
    v_previous_period_key is not null and v_previous_period_key is distinct from p_period_key,
    current_state.dynasty_id,
    current_state.current_week,
    current_state.deadline,
    current_state.week_started_at,
    current_state.game_schedule,
    current_state.game_schedule_updated_at,
    current_state.api_period_key;
end;
$$;
revoke all on function public.sync_dynasty_api_period(text, text, integer, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.sync_dynasty_api_period(text, text, integer, timestamptz, timestamptz) to service_role;

-- Weekly newspapers -----------------------------------------------------------
-- One row per generated "Weekly Newspaper". `content` holds the structured
-- newspaper (headline, summary, highlights, power poll) as JSON so the shape can
-- evolve without migrations. A dynasty/week can have multiple rows (e.g. a
-- manual regeneration via `/newspaper`); the most recent `generated_at` wins.
create table if not exists public.newspapers (
  id           text primary key,
  dynasty_id   text not null default 'default',
  week         integer not null,
  headline     text not null,
  content      jsonb not null,
  model        text,
  generated_at timestamptz not null default now()
);

create index if not exists newspapers_dynasty_week_idx
  on public.newspapers (dynasty_id, week, generated_at desc);

-- Weekly user-vs-user matchup previews --------------------------------------
-- One row per dynasty/season/week/team pairing. It provides deduplication and
-- stores basic projection and historical H2H metadata for later use.
create table if not exists public.matchup_previews (
  id text primary key,
  dynasty_id text not null default 'default',
  season integer not null,
  week integer not null,
  home_team_key integer not null,
  away_team_key integer not null,
  home_team text not null,
  away_team text not null,
  projection jsonb not null,
  head_to_head jsonb,
  generated_at timestamptz not null default now()
);

create index if not exists matchup_previews_dynasty_week_idx
  on public.matchup_previews (dynasty_id, season, week, generated_at desc);

alter table public.matchup_previews enable row level security;
grant select, insert, update, delete on public.matchup_previews to service_role;

-- Short-lived delivery locks prevent concurrent commands and scheduler runs
-- from generating posters or posting the same matchup twice.
create table if not exists public.matchup_preview_claims (
  matchup_id text primary key,
  claim_token text not null,
  lease_until timestamptz not null
);

alter table public.matchup_preview_claims enable row level security;
grant select, insert, update, delete on public.matchup_preview_claims to service_role;

create or replace function public.claim_matchup_preview(p_matchup_id text, p_claim_token text)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  claimed boolean;
begin
  insert into public.matchup_preview_claims (matchup_id, claim_token, lease_until)
  values (p_matchup_id, p_claim_token, now() + interval '10 minutes')
  on conflict (matchup_id) do update
    set claim_token = excluded.claim_token,
        lease_until = excluded.lease_until
    where matchup_preview_claims.lease_until < now()
  returning true into claimed;
  return coalesce(claimed, false);
end;
$$;

create or replace function public.release_matchup_preview_claim(p_matchup_id text, p_claim_token text)
returns void language sql security definer set search_path = public as $$
  delete from public.matchup_preview_claims
    where matchup_id = p_matchup_id and claim_token = p_claim_token;
$$;

revoke all on function public.claim_matchup_preview(text, text) from public, anon, authenticated;
grant execute on function public.claim_matchup_preview(text, text) to service_role;
revoke all on function public.release_matchup_preview_claim(text, text) from public, anon, authenticated;
grant execute on function public.release_matchup_preview_claim(text, text) to service_role;

-- Box scores (from videos) --------------------------------------------------
-- One row per Box Score extracted from an uploaded game video by
-- `/process-video`. The full structured result (team names, scores, quarter
-- scores, stats) is stored in `data` (JSONB) so the shape can evolve without
-- migrations; a few common fields are also promoted to columns for easy
-- querying/joins. `week` is nullable because the uploader may not tag a week.
create table if not exists public.box_scores (
  id           text primary key,
  dynasty_id   text not null default 'default',
  week         integer,
  home_team    text,
  home_score   integer,
  away_team    text,
  away_score   integer,
  data         jsonb not null,
  model        text,
  source_video text,
  created_at   timestamptz not null default now()
);

create index if not exists box_scores_dynasty_week_idx
  on public.box_scores (dynasty_id, week, created_at desc);

-- Extracted screenshot data ---------------------------------------------------
-- One row per screenshot processed by the OneDrive monitor (or the manual
-- `/process-screenshot` command). The structured result Grok Vision returns is
-- stored in `data` (JSONB) so each `data_type` can carry its own shape without
-- migrations. `data_type` records the inferred kind of screenshot (e.g.
-- `box-score`, `heisman`, `player-stats`, `standings`). `week` is nullable
-- because it can't always be inferred. `source_path` is the original OneDrive
-- (or upload) path and is unique per dynasty so a file is never processed twice.
create table if not exists public.extracted_data (
  id           text primary key,
  dynasty_id   text not null default 'default',
  data_type    text not null default 'unknown',
  week         integer,
  data         jsonb not null,
  model        text,
  source_path  text not null,
  source_name  text,
  processed_at timestamptz not null default now(),
  created_at   timestamptz not null default now()
);

create unique index if not exists extracted_data_source_path_idx
  on public.extracted_data (dynasty_id, source_path);

create index if not exists extracted_data_type_week_idx
  on public.extracted_data (dynasty_id, data_type, week, processed_at desc);

-- Bot runtime state ----------------------------------------------------------
-- One row per dynasty holding small pieces of state the Discord bot needs to
-- survive restarts:
--   * `status_channel_id` / `status_message_id` — the single persistent status
--     dashboard message (edited in place instead of reposting each update).
--   * `last_advance_at` — when the week was last advanced, which anchors the
--     recurring reminder window (reminders fire 12h after the last advance).
--   * `last_reminder_at` — when the recurring "not ready" reminder last ran, so
--     the 12h cadence keeps recurring and is preserved across restarts.
create table if not exists public.bot_state (
  dynasty_id             text primary key default 'default',
  status_channel_id      text,
  status_message_id      text,
  last_advance_at        timestamptz,
  last_reminder_at       timestamptz,
  all_ready_notified_week integer,
  onedrive_delta_link    text,
  updated_at             timestamptz not null default now()
);

-- Backfill for existing databases created before `last_advance_at` was added.
alter table public.bot_state
  add column if not exists last_advance_at timestamptz;

-- Backfill for existing databases created before `all_ready_notified_week` was
-- added. Tracks the week for which commissioners were already pinged that every
-- team is ready, so the ping fires only once per week.
alter table public.bot_state
  add column if not exists all_ready_notified_week integer;

-- Backfill for existing databases created before OneDrive monitoring was added.
-- Stores the Microsoft Graph delta link so polling resumes from the last known
-- state across restarts instead of re-scanning the whole folder.
alter table public.bot_state
  add column if not exists onedrive_delta_link text;

alter table public.bot_state
  add column if not exists early_advance_notice jsonb;

-- Reminder stats --------------------------------------------------------------
-- Legacy reminder counts retained for existing deployments and reset cleanup.
-- The bot no longer records or uses these counts.
create table if not exists public.reminder_stats (
  team_id          text primary key references public.teams (id) on delete cascade,
  reminder_count   integer not null default 0,
  last_reminded_at timestamptz,
  updated_at       timestamptz not null default now()
);

-- Discord message log ---------------------------------------------------------
-- Rolling window of recent (non-bot) approved-channel guild messages captured live by the bot's
-- `messageCreate` listener, used as extra roast material. Only populated when
-- `DISCORD_MESSAGE_LOGGING_ENABLED=true` (requires the privileged Message
-- Content intent). There is NO historical backfill: Discord API rate limits and
-- permissions make a bulk scrape impractical, so only messages sent while the
-- bot is online are captured. Rows older than the retention window are pruned
-- by the bot automatically.
create table if not exists public.discord_messages (
  id                 text primary key,
  guild_id           text,
  channel_id         text not null,
  author_id          text not null,
  author_name        text,
  content            text not null,
  mentioned_user_ids text[] not null default '{}',
  created_at         timestamptz not null default now()
);

create index if not exists discord_messages_created_at_idx
  on public.discord_messages (created_at desc);

create index if not exists discord_messages_author_id_idx
  on public.discord_messages (author_id, created_at desc);

-- Shared bot memory -----------------------------------------------------------
-- Each row is a bot conversation or a roast that was actually posted. The
-- user_id identifies the conversation participant or roast target.
create table if not exists public.bot_memories (
  id          text primary key,
  guild_id    text not null,
  channel_id  text not null,
  user_id     text not null,
  kind        text not null check (kind in ('conversation', 'roast')),
  user_text   text,
  bot_text    text not null,
  created_at  timestamptz not null default now()
);

create index if not exists bot_memories_guild_created_idx
  on public.bot_memories (guild_id, created_at desc);
create index if not exists bot_memories_user_idx
  on public.bot_memories (user_id);

-- Member-reported PvP results and incomplete confirmation drafts --------------
create table if not exists public.pvp_score_drafts (
  id text primary key,
  guild_id text not null,
  channel_id text not null,
  reporter_id text not null,
  history_revision_id text,
  details jsonb not null,
  updated_at timestamptz not null default now(),
  unique (guild_id, channel_id, reporter_id)
);

alter table public.pvp_score_drafts add column if not exists history_revision_id text;

create table if not exists public.pvp_scores (
  id text primary key,
  revision_id text not null,
  guild_id text not null,
  channel_id text not null,
  reporter_id text not null,
  season_year integer not null check (season_year between 1900 and 2200),
  week text not null,
  team_one_id text not null,
  team_one_name text not null,
  team_one_score integer not null check (team_one_score between 0 and 999),
  team_one_coach text,
  team_two_id text not null,
  team_two_name text not null,
  team_two_score integer not null check (team_two_score between 0 and 999),
  team_two_coach text,
  home_team_id text,
  confirmed_at timestamptz not null default now(),
  check (team_one_id <> team_two_id),
  check (home_team_id is null or home_team_id in (team_one_id, team_two_id)),
  unique (guild_id, season_year, week, team_one_id, team_two_id)
);

alter table public.pvp_scores add column if not exists revision_id text;
alter table public.pvp_scores add column if not exists team_one_coach text;
alter table public.pvp_scores add column if not exists team_two_coach text;
update public.pvp_scores set revision_id = id where revision_id is null;
alter table public.pvp_scores alter column revision_id set not null;

create index if not exists pvp_scores_guild_confirmed_idx
  on public.pvp_scores (guild_id, confirmed_at desc);

-- A confirmed season roster is separate from the current readiness roster.
create table if not exists public.coach_history (
  guild_id text not null,
  channel_id text not null,
  season_year integer not null check (season_year between 1900 and 2200),
  revision_id text not null,
  assignments jsonb not null check (jsonb_typeof(assignments) = 'array'),
  primary key (guild_id, season_year)
);

create table if not exists public.coach_history_drafts (
  id text primary key,
  guild_id text not null,
  channel_id text not null,
  reporter_id text not null,
  season_year integer not null check (season_year between 1900 and 2200),
  assignments jsonb not null check (jsonb_typeof(assignments) = 'array'),
  expected_revision_id text,
  updated_at timestamptz not null default now(),
  unique (guild_id, channel_id, reporter_id)
);

create or replace function public.confirm_coach_history(p_draft_id text, p_reporter_id text, p_channel_ids text[])
returns text language plpgsql as $$
declare
  draft public.coach_history_drafts%rowtype;
  existing public.coach_history%rowtype;
begin
  select * into draft from public.coach_history_drafts
    where id = p_draft_id and reporter_id = p_reporter_id for update;
  if not found then return 'missing'; end if;
  if not coalesce(draft.channel_id = any(p_channel_ids), false) then return 'blocked'; end if;
  perform pg_advisory_xact_lock(hashtextextended('coach-history:' || draft.guild_id || ':' || draft.season_year, 0));
  select * into existing from public.coach_history
    where guild_id = draft.guild_id and season_year = draft.season_year for update;
  if found then
    if not coalesce(existing.channel_id = any(p_channel_ids), false) then return 'blocked'; end if;
    if existing.revision_id is distinct from draft.expected_revision_id then return 'conflict'; end if;
    update public.coach_history set channel_id = draft.channel_id, revision_id = draft.id,
      assignments = draft.assignments where guild_id = draft.guild_id and season_year = draft.season_year;
  else
    if draft.expected_revision_id is not null then return 'conflict'; end if;
    insert into public.coach_history (guild_id, channel_id, season_year, revision_id, assignments)
      values (draft.guild_id, draft.channel_id, draft.season_year, draft.id, draft.assignments);
  end if;
  delete from public.coach_history_drafts where id = draft.id;
  return 'saved';
end;
$$;

-- Confirming is idempotent and a conflicting score requires an explicit replace.
create or replace function public.confirm_pvp_score(p_draft_id text, p_reporter_id text, p_replace boolean, p_channel_ids text[], p_expected_revision_id text)
returns text language plpgsql as $$
declare
  draft public.pvp_score_drafts%rowtype;
  existing public.pvp_scores%rowtype;
  history public.coach_history%rowtype;
  details jsonb;
begin
  select * into draft from public.pvp_score_drafts
    where id = p_draft_id and reporter_id = p_reporter_id for update;
  if not found then return 'missing'; end if;
  if not coalesce(draft.channel_id = any(p_channel_ids), false) then return 'blocked'; end if;
  details := draft.details;
  perform pg_advisory_xact_lock(hashtextextended('coach-history:' || draft.guild_id || ':' || (details->>'year'), 0));
  select * into history from public.coach_history
    where guild_id = draft.guild_id and season_year = (details->>'year')::integer for update;
  if found and not coalesce(history.channel_id = any(p_channel_ids), false) then return 'blocked'; end if;
  if history.revision_id is distinct from draft.history_revision_id then return 'history_changed'; end if;
  perform pg_advisory_xact_lock(hashtextextended(
    draft.guild_id || ':' || (details->>'year') || ':' || (details->>'week') || ':' ||
    (details->>'teamOneId') || ':' || (details->>'teamTwoId'), 0));
  select * into existing from public.pvp_scores
    where guild_id = draft.guild_id and season_year = (details->>'year')::integer
      and week = details->>'week'
      and team_one_id = details->>'teamOneId' and team_two_id = details->>'teamTwoId'
    for update;
  if found then
    if not coalesce(existing.channel_id = any(p_channel_ids), false) then return 'blocked'; end if;
    if existing.team_one_score = (details->>'teamOneScore')::integer
       and existing.team_two_score = (details->>'teamTwoScore')::integer
       and (details->>'homeTeamId' is null or existing.home_team_id is not distinct from (details->>'homeTeamId'))
       and (details->>'teamOneCoach' is null or existing.team_one_coach is null or existing.team_one_coach = details->>'teamOneCoach')
       and (details->>'teamTwoCoach' is null or existing.team_two_coach is null or existing.team_two_coach = details->>'teamTwoCoach') then
      if (existing.team_one_coach is null and details->>'teamOneCoach' is not null)
         or (existing.team_two_coach is null and details->>'teamTwoCoach' is not null) then
        update public.pvp_scores set
          team_one_coach = coalesce(existing.team_one_coach, details->>'teamOneCoach'),
          team_two_coach = coalesce(existing.team_two_coach, details->>'teamTwoCoach'),
          revision_id = draft.id where id = existing.id;
      end if;
      delete from public.pvp_score_drafts where id = draft.id;
      return 'duplicate';
    end if;
    if p_replace is not true then return 'conflict'; end if;
    if existing.revision_id is distinct from p_expected_revision_id then return 'conflict'; end if;
    update public.pvp_scores set
      revision_id = draft.id, channel_id = draft.channel_id, reporter_id = draft.reporter_id,
      team_one_name = details->>'teamOneName', team_one_score = (details->>'teamOneScore')::integer,
      team_one_coach = details->>'teamOneCoach',
      team_two_name = details->>'teamTwoName', team_two_score = (details->>'teamTwoScore')::integer,
      team_two_coach = details->>'teamTwoCoach',
      home_team_id = details->>'homeTeamId', confirmed_at = now()
      where id = existing.id;
  else
    if p_replace is true then return 'missing'; end if;
    insert into public.pvp_scores (
      id, revision_id, guild_id, channel_id, reporter_id, season_year, week, team_one_id,
      team_one_name, team_one_score, team_one_coach, team_two_id, team_two_name, team_two_score, team_two_coach, home_team_id
    ) values (
      draft.id, draft.id, draft.guild_id, draft.channel_id, draft.reporter_id, (details->>'year')::integer,
      details->>'week', details->>'teamOneId', details->>'teamOneName', (details->>'teamOneScore')::integer, details->>'teamOneCoach',
      details->>'teamTwoId', details->>'teamTwoName', (details->>'teamTwoScore')::integer, details->>'teamTwoCoach',
      details->>'homeTeamId'
    );
  end if;
  delete from public.pvp_score_drafts where id = draft.id;
  return 'saved';
end;
$$;

-- Delete the member's conversations, roasts, and captured messages together.
create or replace function public.forget_member_memory(p_user_id text)
returns void language plpgsql as $$
begin
  delete from public.bot_memories where user_id = p_user_id;
  delete from public.discord_messages where author_id = p_user_id;
  delete from public.pvp_score_drafts where reporter_id = p_user_id;
  delete from public.coach_history_drafts where reporter_id = p_user_id;
end;
$$;

-- Commissioner release reset; memory data is cleared in one transaction.
create or replace function public.reset_bot_memory()
returns void language plpgsql as $$
begin
  delete from public.bot_memories;
  delete from public.discord_messages;
  delete from public.reminder_stats;
  delete from public.pvp_score_drafts;
  delete from public.pvp_scores;
  delete from public.coach_history_drafts;
  delete from public.coach_history;
end;
$$;

revoke all on function public.forget_member_memory(text) from public, anon, authenticated;
revoke all on function public.reset_bot_memory() from public, anon, authenticated;
revoke all on function public.confirm_pvp_score(text, text, boolean, text[], text) from public, anon, authenticated;
revoke all on function public.confirm_coach_history(text, text, text[]) from public, anon, authenticated;
grant execute on function public.forget_member_memory(text) to service_role;
grant execute on function public.reset_bot_memory() to service_role;
grant execute on function public.confirm_pvp_score(text, text, boolean, text[], text) to service_role;
grant execute on function public.confirm_coach_history(text, text, text[]) to service_role;

-- Row level security ----------------------------------------------------------
-- The Discord bot talks to Supabase with the service role key, which bypasses
-- RLS. Enabling RLS with no public policies keeps these tables private from the
-- anon/authenticated clients used by the web app.
alter table public.teams enable row level security;
alter table public.week_states enable row level security;
alter table public.dynasty_state enable row level security;
alter table public.team_ready_states enable row level security;
alter table public.newspapers enable row level security;
alter table public.box_scores enable row level security;
alter table public.extracted_data enable row level security;
alter table public.bot_state enable row level security;
alter table public.reminder_stats enable row level security;
alter table public.discord_messages enable row level security;
alter table public.bot_memories enable row level security;
alter table public.pvp_score_drafts enable row level security;
alter table public.pvp_scores enable row level security;
alter table public.coach_history enable row level security;
alter table public.coach_history_drafts enable row level security;

-- Elo rankings ----------------------------------------------------------------
-- `elo_games` is the source of truth. Ratings and their history are rebuilt from
-- it in chronological order, so late or corrected results land in the right
-- place. Sides keep unregistered coach names until that member registers.
create table if not exists public.elo_state (
  league_id integer primary key,
  revision bigint not null,
  k_factor double precision not null check (k_factor > 0),
  backfilled_at timestamptz,
  details jsonb not null,
  updated_at timestamptz not null default now()
);

-- The Discord member to in-game coach mapping.
create table if not exists public.elo_coaches (
  league_id integer not null references public.elo_state(league_id) on delete cascade,
  discord_user_id text not null,
  member_user_id bigint not null,
  user_name text not null,
  coach_name text not null,
  confirmed boolean not null,
  active boolean not null,
  primary key (league_id, discord_user_id)
);

create table if not exists public.elo_games (
  league_id integer not null references public.elo_state(league_id) on delete cascade,
  game_key text not null,
  source text not null check (source in ('schedule', 'history')),
  season integer not null,
  stage integer not null,
  week integer not null,
  week_label text not null,
  side_one jsonb not null,
  side_two jsonb not null,
  winner integer not null check (winner in (0, 1, 2)),
  primary key (league_id, game_key)
);

create table if not exists public.elo_ratings (
  league_id integer not null references public.elo_state(league_id) on delete cascade,
  player_key text not null,
  discord_user_id text,
  name text not null,
  rating double precision not null,
  games integer not null,
  wins integer not null,
  losses integer not null,
  ties integer not null,
  primary key (league_id, player_key)
);

create table if not exists public.elo_rating_history (
  league_id integer not null references public.elo_state(league_id) on delete cascade,
  sequence integer not null,
  game_key text not null,
  season integer not null,
  stage integer not null,
  week integer not null,
  week_label text not null,
  player_key text not null,
  opponent_key text not null,
  result text not null check (result in ('win', 'loss', 'tie')),
  win_probability double precision not null,
  rating_before double precision not null,
  rating_after double precision not null,
  primary key (league_id, sequence)
);

alter table public.elo_state enable row level security;
alter table public.elo_coaches enable row level security;
alter table public.elo_games enable row level security;
alter table public.elo_ratings enable row level security;
alter table public.elo_rating_history enable row level security;
grant select, insert, update, delete on public.elo_state, public.elo_coaches, public.elo_games,
  public.elo_ratings, public.elo_rating_history to service_role;

create or replace function public.load_elo_state(p_league_id integer)
returns jsonb language sql stable as $$
  select s.details || jsonb_build_object(
    'revision', s.revision,
    'coaches', coalesce((
      select jsonb_agg(jsonb_build_object(
        'discordUserId', c.discord_user_id, 'memberUserId', c.member_user_id, 'userName', c.user_name,
        'coachName', c.coach_name, 'confirmed', c.confirmed, 'active', c.active
      ) order by c.discord_user_id)
      from public.elo_coaches c where c.league_id = s.league_id), '[]'::jsonb),
    'games', coalesce((
      select jsonb_agg(jsonb_build_object(
        'gameKey', g.game_key, 'source', g.source, 'season', g.season, 'stage', g.stage, 'week', g.week,
        'weekLabel', g.week_label, 'sideOne', g.side_one, 'sideTwo', g.side_two, 'winner', g.winner
      ) order by g.season, g.stage, g.week, g.game_key)
      from public.elo_games g where g.league_id = s.league_id), '[]'::jsonb)
  )
  from public.elo_state s where s.league_id = p_league_id;
$$;

-- Replaces a league's Elo data in one transaction, or returns false when it
-- changed since the caller loaded it.
create or replace function public.commit_elo_state(
  p_league_id integer, p_expected_revision bigint, p_state jsonb, p_coaches jsonb,
  p_games jsonb, p_ratings jsonb, p_history jsonb
) returns boolean language plpgsql as $$
begin
  if p_expected_revision = 0 then
    insert into public.elo_state (league_id, revision, k_factor, backfilled_at, details)
      values (p_league_id, 1, (p_state->>'kFactor')::double precision,
        (p_state->>'backfilledAt')::timestamptz, p_state)
      on conflict (league_id) do nothing;
  else
    update public.elo_state set revision = revision + 1,
      k_factor = (p_state->>'kFactor')::double precision,
      backfilled_at = (p_state->>'backfilledAt')::timestamptz,
      details = p_state, updated_at = now()
      where league_id = p_league_id and revision = p_expected_revision;
  end if;
  if not found then return false; end if;

  delete from public.elo_coaches where league_id = p_league_id;
  delete from public.elo_games where league_id = p_league_id;
  delete from public.elo_ratings where league_id = p_league_id;
  delete from public.elo_rating_history where league_id = p_league_id;

  insert into public.elo_coaches
    (league_id, discord_user_id, member_user_id, user_name, coach_name, confirmed, active)
  select p_league_id, c."discordUserId", c."memberUserId", c."userName", c."coachName", c.confirmed, c.active
  from jsonb_to_recordset(p_coaches) as c("discordUserId" text, "memberUserId" bigint, "userName" text,
    "coachName" text, confirmed boolean, active boolean);

  insert into public.elo_games
    (league_id, game_key, source, season, stage, week, week_label, side_one, side_two, winner)
  select p_league_id, g."gameKey", g.source, g.season, g.stage, g.week, g."weekLabel",
    g."sideOne", g."sideTwo", g.winner
  from jsonb_to_recordset(p_games) as g("gameKey" text, source text, season integer, stage integer,
    week integer, "weekLabel" text, "sideOne" jsonb, "sideTwo" jsonb, winner integer);

  insert into public.elo_ratings
    (league_id, player_key, discord_user_id, name, rating, games, wins, losses, ties)
  select p_league_id, r."playerKey", r."discordUserId", r.name, r.rating, r.games, r.wins, r.losses, r.ties
  from jsonb_to_recordset(p_ratings) as r("playerKey" text, "discordUserId" text, name text,
    rating double precision, games integer, wins integer, losses integer, ties integer);

  insert into public.elo_rating_history
    (league_id, sequence, game_key, season, stage, week, week_label, player_key, opponent_key,
      result, win_probability, rating_before, rating_after)
  select p_league_id, h.sequence, h."gameKey", h.season, h.stage, h.week, h."weekLabel", h."playerKey",
    h."opponentKey", h.result, h."winProbability", h."ratingBefore", h."ratingAfter"
  from jsonb_to_recordset(p_history) as h(sequence integer, "gameKey" text, season integer, stage integer,
    week integer, "weekLabel" text, "playerKey" text, "opponentKey" text, result text,
    "winProbability" double precision, "ratingBefore" double precision, "ratingAfter" double precision);
  return true;
end;
$$;

-- Current ratings plus the latest rated week and the newest `p_recent` rows.
create or replace function public.load_elo_rankings(p_league_id integer, p_recent integer)
returns jsonb language sql stable as $$
  with league as (
    select * from public.elo_state
    where p_league_id is null or league_id = p_league_id
    order by updated_at desc limit 1
  ), latest as (
    select h.* from public.elo_rating_history h join league l using (league_id)
    order by h.sequence desc limit 1
  )
  select jsonb_strip_nulls(jsonb_build_object(
    'leagueId', l.league_id,
    'kFactor', l.k_factor,
    'backfilledAt', l.backfilled_at,
    'coaches', coalesce((
      select jsonb_agg(jsonb_build_object(
        'discordUserId', c.discord_user_id, 'memberUserId', c.member_user_id, 'userName', c.user_name,
        'coachName', c.coach_name, 'confirmed', c.confirmed, 'active', c.active))
      from public.elo_coaches c where c.league_id = l.league_id), '[]'::jsonb),
    'ratings', coalesce((
      select jsonb_agg(jsonb_build_object(
        'playerKey', r.player_key, 'discordUserId', r.discord_user_id, 'name', r.name, 'rating', r.rating,
        'games', r.games, 'wins', r.wins, 'losses', r.losses, 'ties', r.ties))
      from public.elo_ratings r where r.league_id = l.league_id), '[]'::jsonb),
    'history', coalesce((
      select jsonb_agg(jsonb_build_object(
        'sequence', h.sequence, 'gameKey', h.game_key, 'season', h.season, 'stage', h.stage, 'week', h.week,
        'weekLabel', h.week_label, 'playerKey', h.player_key, 'opponentKey', h.opponent_key,
        'result', h.result, 'winProbability', h.win_probability, 'ratingBefore', h.rating_before,
        'ratingAfter', h.rating_after) order by h.sequence)
      from public.elo_rating_history h cross join latest
      where h.league_id = l.league_id and (h.sequence > latest.sequence - p_recent
        or (h.season, h.stage, h.week) = (latest.season, latest.stage, latest.week))), '[]'::jsonb)
  ))
  from league l;
$$;

revoke all on function public.load_elo_state(integer) from public, anon, authenticated;
revoke all on function public.commit_elo_state(integer, bigint, jsonb, jsonb, jsonb, jsonb, jsonb)
  from public, anon, authenticated;
revoke all on function public.load_elo_rankings(integer, integer) from public, anon, authenticated;
grant execute on function public.load_elo_state(integer) to service_role;
grant execute on function public.commit_elo_state(integer, bigint, jsonb, jsonb, jsonb, jsonb, jsonb) to service_role;
grant execute on function public.load_elo_rankings(integer, integer) to service_role;

-- Recruiting News state (added by 20261223000011_recruiting_news.sql)
-- Recruiting News: per league + season record of announced commitment events,
-- the last announced data version, and the previous class ranks (for movement).
create table if not exists public.recruiting_news_state (
  league_id integer not null,
  season integer not null,
  baselined_at timestamptz,
  seen_event_keys text[] not null default '{}',
  last_announced_data_version bigint,
  last_announced_period_id integer,
  previous_ranks jsonb not null default '{}'::jsonb,  -- { "<team_key>": <national rank> }
  updated_at timestamptz not null default now(),
  primary key (league_id, season)
);

alter table public.recruiting_news_state enable row level security;
revoke all on table public.recruiting_news_state from anon, authenticated;

-- Newsletter editions (added by 20261223000012_newsletter_editions.sql)
-- The Daily Drive: one stored edition per league + trigger period, with a lease
-- so auto-posting never duplicates across restarts or concurrent ticks.
create table if not exists public.newsletter_editions (
  league_id integer not null,
  season integer not null,
  period_id integer not null,
  period_text text not null,
  edition_kind text not null default 'weekly' check (edition_kind in ('weekly', 'season_preview')),
  recap_season integer,
  recap_stage integer,
  recap_week integer,
  recap_label text,
  status text not null default 'generating' check (status in ('generating', 'published', 'failed')),
  trigger text not null default 'auto' check (trigger in ('auto', 'admin')),
  packet jsonb,
  editorial jsonb,
  sections jsonb,
  model text,
  headline text,
  channel_id text,
  message_id text,
  attempts integer not null default 0,
  last_error text,
  claim_token text,
  lease_until timestamptz,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (league_id, season, period_id)
);

create index if not exists newsletter_editions_published_idx
  on public.newsletter_editions (league_id, published_at desc);

alter table public.newsletter_editions enable row level security;
revoke all on table public.newsletter_editions from anon, authenticated;
grant select, insert, update, delete on public.newsletter_editions to service_role;

-- Claim: succeeds when the edition isn't published yet (or p_force, for an admin
-- regeneration) and nobody holds an unexpired lease. Creates the row if missing.
create or replace function public.claim_newsletter_edition(
  p_league_id integer, p_season integer, p_period_id integer, p_period_text text,
  p_claim_token text, p_trigger text, p_force boolean default false
) returns boolean language plpgsql security definer set search_path = public as $$
declare claimed boolean;
begin
  insert into public.newsletter_editions (league_id, season, period_id, period_text, trigger, claim_token, lease_until, attempts)
  values (p_league_id, p_season, p_period_id, p_period_text, p_trigger, p_claim_token, now() + interval '10 minutes', 1)
  on conflict (league_id, season, period_id) do update
    set claim_token = excluded.claim_token,
        lease_until = excluded.lease_until,
        status = 'generating',
        trigger = excluded.trigger,
        attempts = newsletter_editions.attempts + 1,
        updated_at = now()
    where (newsletter_editions.lease_until is null or newsletter_editions.lease_until < now())
      and (p_force or newsletter_editions.status <> 'published')
      and (p_force or newsletter_editions.attempts < 5)
  returning true into claimed;
  return coalesce(claimed, false);
end;
$$;

create or replace function public.release_newsletter_edition_claim(
  p_league_id integer, p_season integer, p_period_id integer, p_claim_token text, p_error text default null
) returns void language sql security definer set search_path = public as $$
  update public.newsletter_editions
     set claim_token = null, lease_until = null,
         status = case when published_at is null then 'failed' else 'published' end,
         last_error = p_error, updated_at = now()
   where league_id = p_league_id and season = p_season and period_id = p_period_id
     and claim_token = p_claim_token;
$$;

revoke all on function public.claim_newsletter_edition(integer, integer, integer, text, text, text, boolean) from public, anon, authenticated;
grant execute on function public.claim_newsletter_edition(integer, integer, integer, text, text, text, boolean) to service_role;
revoke all on function public.release_newsletter_edition_claim(integer, integer, integer, text, text) from public, anon, authenticated;
grant execute on function public.release_newsletter_edition_claim(integer, integer, integer, text, text) to service_role;

-- Discord feedback / bug intake (added by 20261223000016_discord_feedback_intake.sql)
-- Discord feedback / bug intake: one row per @bot intake message, with delivery state
-- for the signed webhook to Discord Bot Manager.
create table if not exists public.dynasty_feedback_intake (
  id uuid primary key default gen_random_uuid(),
  guild_id text not null,
  channel_id text not null,
  channel_name text,
  discord_message_id text not null unique,          -- idempotency guard for duplicate gateway events
  jump_url text not null,
  author_discord_id text not null,
  author_display_name text not null,
  kind text not null check (kind in ('suggestion', 'bug')),
  content text not null,
  attachment_urls text[] not null default '{}',
  is_commissioner boolean not null default false,
  triage_tier text not null check (triage_tier in (
    'auto_implement_commissioner', 'auto_implement_bug', 'queue_for_rob_approval')),
  status text not null default 'new' check (status in ('new', 'triaged', 'planned', 'done', 'dismissed')),
  webhook_delivered_at timestamptz,
  webhook_error text,
  created_at timestamptz not null default now(),
  -- tier must agree with kind + commissioner flag
  constraint dynasty_feedback_intake_tier_consistency check (
    (is_commissioner and triage_tier = 'auto_implement_commissioner')
    or (not is_commissioner and kind = 'bug' and triage_tier = 'auto_implement_bug')
    or (not is_commissioner and kind = 'suggestion' and triage_tier = 'queue_for_rob_approval')
  )
);

create index if not exists dynasty_feedback_intake_status_created_idx
  on public.dynasty_feedback_intake (status, created_at desc);
create index if not exists dynasty_feedback_intake_author_created_idx
  on public.dynasty_feedback_intake (author_discord_id, created_at desc);

alter table public.dynasty_feedback_intake enable row level security;
revoke all on table public.dynasty_feedback_intake from anon, authenticated;
grant select, insert, update, delete on public.dynasty_feedback_intake to service_role;

-- Commissioner override --------------------------------------------------------
-- Commissioner Override (tag-to-talk): additive schema & sync precedence.
-- Adds override marker columns to dynasty_state, creates the audit table
-- dynasty_commissioner_overrides with RLS, updates sync_dynasty_api_period to
-- respect active overrides and catch-up rebinds, and adds transactional
-- apply/clear/undo RPCs for service_role.

alter table public.dynasty_state
  add column if not exists override_api_period_key text,
  add column if not exists override_week_set boolean not null default false,
  add column if not exists override_deadline_set boolean not null default false,
  add column if not exists override_paused boolean not null default false,
  add column if not exists override_by_discord_id text,
  add column if not exists override_at timestamptz,
  add column if not exists override_reason text,
  add column if not exists override_prev_week integer,
  add column if not exists override_prev_deadline timestamptz,
  add column if not exists override_prev_started_at timestamptz;

create table if not exists public.dynasty_commissioner_overrides (
  id bigserial primary key,
  dynasty_id text not null,
  action text not null check (action in ('apply','pause','reset','clear','undo','expire_sync','rebind_sync')),
  actor_discord_id text,
  api_period_key text,
  before_state jsonb not null,
  after_state jsonb not null,
  reason text,
  created_at timestamptz not null default now()
);

create index if not exists dynasty_commissioner_overrides_dynasty_created_idx
  on public.dynasty_commissioner_overrides (dynasty_id, created_at desc);

alter table public.dynasty_commissioner_overrides enable row level security;
revoke all on table public.dynasty_commissioner_overrides from anon, authenticated;
grant select, insert on public.dynasty_commissioner_overrides to service_role;
grant usage, select on sequence public.dynasty_commissioner_overrides_id_seq to service_role;

create or replace function public.sync_dynasty_api_period(
  p_dynasty_id text,
  p_period_key text,
  p_week integer,
  p_deadline timestamptz,
  p_started_at timestamptz
) returns table (
  previous_period_key text,
  previous_week integer,
  initialized boolean,
  period_changed boolean,
  dynasty_id text,
  current_week integer,
  deadline timestamptz,
  week_started_at timestamptz,
  game_schedule jsonb,
  game_schedule_updated_at timestamptz,
  api_period_key text
) language plpgsql as $$
#variable_conflict use_column
declare
  current_state public.dynasty_state%rowtype;
  v_previous_period_key text;
  v_previous_week integer;
  v_override_active boolean;
  v_before_state jsonb;
  v_after_state jsonb;
begin
  if p_period_key is null or btrim(p_period_key) = '' then
    raise exception 'API period key must not be empty';
  end if;
  if p_week < 0 then
    raise exception 'API week must not be negative';
  end if;

  insert into public.dynasty_state (dynasty_id, current_week)
    values (p_dynasty_id, p_week)
    on conflict (dynasty_id) do nothing;

  select * into current_state
    from public.dynasty_state
    where dynasty_id = p_dynasty_id
    for update;

  v_previous_period_key := current_state.api_period_key;
  v_previous_week := current_state.current_week;
  v_override_active := current_state.override_api_period_key is not null;

  -- Case 1: Same API period.
  if v_previous_period_key is not distinct from p_period_key then
    -- If an override is bound to this period, or the week matches, keep state unchanged.
    if (v_override_active and current_state.override_api_period_key is not distinct from p_period_key)
      or current_state.current_week = p_week then
      return query select v_previous_period_key, v_previous_week, false, false,
        current_state.dynasty_id, current_state.current_week, current_state.deadline,
        current_state.week_started_at, current_state.game_schedule,
        current_state.game_schedule_updated_at, current_state.api_period_key;
      return;
    end if;
  end if;

  -- Case 2: New genuine API period where p_week matches the effective current_week (catch-up).
  if v_previous_period_key is not null
    and v_previous_period_key is distinct from p_period_key
    and p_week = current_state.current_week then
    v_before_state := jsonb_build_object(
      'current_week', current_state.current_week,
      'deadline', current_state.deadline,
      'week_started_at', current_state.week_started_at,
      'api_period_key', current_state.api_period_key,
      'override_api_period_key', current_state.override_api_period_key,
      'override_week_set', current_state.override_week_set,
      'override_deadline_set', current_state.override_deadline_set,
      'override_paused', current_state.override_paused
    );

    update public.dynasty_state
      set api_period_key = p_period_key,
          override_api_period_key = case
            when override_api_period_key is not null then p_period_key
            else null
          end,
          updated_at = now()
      where dynasty_id = p_dynasty_id;

    select * into current_state
      from public.dynasty_state
      where dynasty_id = p_dynasty_id;

    if v_override_active then
      v_after_state := jsonb_build_object(
        'current_week', current_state.current_week,
        'deadline', current_state.deadline,
        'week_started_at', current_state.week_started_at,
        'api_period_key', current_state.api_period_key,
        'override_api_period_key', current_state.override_api_period_key,
        'override_week_set', current_state.override_week_set,
        'override_deadline_set', current_state.override_deadline_set,
        'override_paused', current_state.override_paused
      );
      insert into public.dynasty_commissioner_overrides
        (dynasty_id, action, actor_discord_id, api_period_key, before_state, after_state, reason)
      values
        (p_dynasty_id, 'rebind_sync', null, p_period_key, v_before_state, v_after_state,
         'API period caught up to overridden week');
    end if;

    return query select v_previous_period_key, v_previous_week, false, false,
      current_state.dynasty_id, current_state.current_week, current_state.deadline,
      current_state.week_started_at, current_state.game_schedule,
      current_state.game_schedule_updated_at, current_state.api_period_key;
    return;
  end if;

  -- Case 3: First initialization OR new genuine API period with a different week.
  if v_previous_period_key is not null
    and v_previous_period_key is distinct from p_period_key
    and v_override_active then
    v_before_state := jsonb_build_object(
      'current_week', current_state.current_week,
      'deadline', current_state.deadline,
      'week_started_at', current_state.week_started_at,
      'api_period_key', current_state.api_period_key,
      'override_api_period_key', current_state.override_api_period_key,
      'override_week_set', current_state.override_week_set,
      'override_deadline_set', current_state.override_deadline_set,
      'override_paused', current_state.override_paused
    );
  end if;

  update public.dynasty_state
    set current_week = p_week,
        deadline = p_deadline,
        week_started_at = p_started_at,
        game_schedule = '{}'::jsonb,
        game_schedule_updated_at = p_started_at,
        api_period_key = p_period_key,
        override_api_period_key = null,
        override_week_set = false,
        override_deadline_set = false,
        override_paused = false,
        override_by_discord_id = null,
        override_at = null,
        override_reason = null,
        override_prev_week = null,
        override_prev_deadline = null,
        override_prev_started_at = null,
        updated_at = now()
    where dynasty_id = p_dynasty_id;

  delete from public.team_ready_states ready
    using public.teams team
    where ready.team_id = team.id
      and team.dynasty_id = p_dynasty_id
      and ready.week = p_week;

  if v_previous_period_key is not null and v_previous_period_key is distinct from p_period_key then
    insert into public.dynasty_week_announcements
      (dynasty_id, period_key, previous_week, current_week, deadline)
    values (p_dynasty_id, p_period_key, v_previous_week, p_week, p_deadline)
    on conflict (dynasty_id, period_key) do nothing;
  end if;

  select * into current_state
    from public.dynasty_state
    where dynasty_id = p_dynasty_id;

  if v_previous_period_key is not null
    and v_previous_period_key is distinct from p_period_key
    and v_override_active then
    v_after_state := jsonb_build_object(
      'current_week', current_state.current_week,
      'deadline', current_state.deadline,
      'week_started_at', current_state.week_started_at,
      'api_period_key', current_state.api_period_key,
      'override_api_period_key', current_state.override_api_period_key,
      'override_week_set', current_state.override_week_set,
      'override_deadline_set', current_state.override_deadline_set,
      'override_paused', current_state.override_paused
    );
    insert into public.dynasty_commissioner_overrides
      (dynasty_id, action, actor_discord_id, api_period_key, before_state, after_state, reason)
    values
      (p_dynasty_id, 'expire_sync', null, p_period_key, v_before_state, v_after_state,
       'API period advanced to a new week');
  end if;

  return query select v_previous_period_key, v_previous_week,
    v_previous_period_key is null,
    v_previous_period_key is not null and v_previous_period_key is distinct from p_period_key,
    current_state.dynasty_id, current_state.current_week, current_state.deadline,
    current_state.week_started_at, current_state.game_schedule,
    current_state.game_schedule_updated_at, current_state.api_period_key;
end;
$$;

revoke all on function public.sync_dynasty_api_period(text, text, integer, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.sync_dynasty_api_period(text, text, integer, timestamptz, timestamptz) to service_role;

create or replace function public.apply_commissioner_override(
  p_dynasty_id text,
  p_actor_discord_id text,
  p_action text,
  p_week integer,
  p_deadline timestamptz,
  p_started_at timestamptz,
  p_set_week boolean,
  p_set_deadline boolean,
  p_pause boolean,
  p_reset_clock boolean,
  p_reason text,
  p_now timestamptz
) returns table (
  audit_id bigint,
  before_state jsonb,
  after_state jsonb
) language plpgsql as $$
#variable_conflict use_column
declare
  current_state public.dynasty_state%rowtype;
  v_before jsonb;
  v_after jsonb;
  v_audit_id bigint;
  v_next_week integer;
  v_next_deadline timestamptz;
  v_next_started_at timestamptz;
  v_next_week_set boolean;
  v_next_deadline_set boolean;
  v_next_paused boolean;
  v_prev_week integer;
  v_prev_deadline timestamptz;
  v_prev_started_at timestamptz;
  v_now timestamptz := coalesce(p_now, now());
begin
  select * into current_state
    from public.dynasty_state
    where dynasty_id = p_dynasty_id
    for update;

  if not found or current_state.api_period_key is null then
    raise exception 'The calendar has not synced with the Dynasty API yet.';
  end if;

  v_before := jsonb_build_object(
    'dynasty_id', current_state.dynasty_id,
    'current_week', current_state.current_week,
    'deadline', current_state.deadline,
    'week_started_at', current_state.week_started_at,
    'api_period_key', current_state.api_period_key,
    'override_api_period_key', current_state.override_api_period_key,
    'override_week_set', current_state.override_week_set,
    'override_deadline_set', current_state.override_deadline_set,
    'override_paused', current_state.override_paused,
    'override_by_discord_id', current_state.override_by_discord_id,
    'override_at', current_state.override_at,
    'override_reason', current_state.override_reason,
    'override_prev_week', current_state.override_prev_week,
    'override_prev_deadline', current_state.override_prev_deadline,
    'override_prev_started_at', current_state.override_prev_started_at
  );

  if current_state.override_api_period_key is null then
    v_prev_week := current_state.current_week;
    v_prev_deadline := current_state.deadline;
    v_prev_started_at := current_state.week_started_at;
  else
    v_prev_week := current_state.override_prev_week;
    v_prev_deadline := current_state.override_prev_deadline;
    v_prev_started_at := current_state.override_prev_started_at;
  end if;

  v_next_week := case when p_set_week then p_week else current_state.current_week end;
  v_next_week_set := case when p_set_week then true else current_state.override_week_set end;

  if p_pause then
    v_next_deadline := current_state.deadline;
    v_next_started_at := current_state.week_started_at;
    v_next_deadline_set := current_state.override_deadline_set;
    v_next_paused := true;
  elsif p_reset_clock then
    v_next_deadline := p_deadline;
    v_next_started_at := coalesce(p_started_at, v_now);
    v_next_deadline_set := true;
    v_next_paused := false;
  elsif p_set_deadline then
    v_next_deadline := p_deadline;
    v_next_started_at := current_state.week_started_at;
    v_next_deadline_set := true;
    v_next_paused := false;
  else
    v_next_deadline := current_state.deadline;
    v_next_started_at := current_state.week_started_at;
    v_next_deadline_set := current_state.override_deadline_set;
    v_next_paused := current_state.override_paused;
  end if;

  update public.dynasty_state
    set current_week = v_next_week,
        deadline = v_next_deadline,
        week_started_at = v_next_started_at,
        override_api_period_key = current_state.api_period_key,
        override_week_set = v_next_week_set,
        override_deadline_set = v_next_deadline_set,
        override_paused = v_next_paused,
        override_by_discord_id = p_actor_discord_id,
        override_at = v_now,
        override_reason = p_reason,
        override_prev_week = v_prev_week,
        override_prev_deadline = v_prev_deadline,
        override_prev_started_at = v_prev_started_at,
        updated_at = now()
    where dynasty_id = p_dynasty_id;

  select * into current_state
    from public.dynasty_state
    where dynasty_id = p_dynasty_id;

  v_after := jsonb_build_object(
    'dynasty_id', current_state.dynasty_id,
    'current_week', current_state.current_week,
    'deadline', current_state.deadline,
    'week_started_at', current_state.week_started_at,
    'api_period_key', current_state.api_period_key,
    'override_api_period_key', current_state.override_api_period_key,
    'override_week_set', current_state.override_week_set,
    'override_deadline_set', current_state.override_deadline_set,
    'override_paused', current_state.override_paused,
    'override_by_discord_id', current_state.override_by_discord_id,
    'override_at', current_state.override_at,
    'override_reason', current_state.override_reason,
    'override_prev_week', current_state.override_prev_week,
    'override_prev_deadline', current_state.override_prev_deadline,
    'override_prev_started_at', current_state.override_prev_started_at
  );

  insert into public.dynasty_commissioner_overrides
    (dynasty_id, action, actor_discord_id, api_period_key, before_state, after_state, reason)
  values
    (p_dynasty_id, p_action, p_actor_discord_id, current_state.api_period_key, v_before, v_after, p_reason)
  returning id into v_audit_id;

  return query select v_audit_id, v_before, v_after;
end;
$$;

revoke all on function public.apply_commissioner_override(text, text, text, integer, timestamptz, timestamptz, boolean, boolean, boolean, boolean, text, timestamptz) from public, anon, authenticated;
grant execute on function public.apply_commissioner_override(text, text, text, integer, timestamptz, timestamptz, boolean, boolean, boolean, boolean, text, timestamptz) to service_role;

create or replace function public.clear_commissioner_override(
  p_dynasty_id text,
  p_actor_discord_id text
) returns table (
  audit_id bigint,
  before_state jsonb,
  after_state jsonb
) language plpgsql as $$
#variable_conflict use_column
declare
  current_state public.dynasty_state%rowtype;
  v_before jsonb;
  v_after jsonb;
  v_audit_id bigint;
  v_restored_week integer;
  v_restored_deadline timestamptz;
  v_restored_started_at timestamptz;
begin
  select * into current_state
    from public.dynasty_state
    where dynasty_id = p_dynasty_id
    for update;

  if not found or current_state.override_api_period_key is null then
    raise exception 'No active commissioner override to clear.';
  end if;

  v_before := jsonb_build_object(
    'dynasty_id', current_state.dynasty_id,
    'current_week', current_state.current_week,
    'deadline', current_state.deadline,
    'week_started_at', current_state.week_started_at,
    'api_period_key', current_state.api_period_key,
    'override_api_period_key', current_state.override_api_period_key,
    'override_week_set', current_state.override_week_set,
    'override_deadline_set', current_state.override_deadline_set,
    'override_paused', current_state.override_paused,
    'override_by_discord_id', current_state.override_by_discord_id,
    'override_at', current_state.override_at,
    'override_reason', current_state.override_reason,
    'override_prev_week', current_state.override_prev_week,
    'override_prev_deadline', current_state.override_prev_deadline,
    'override_prev_started_at', current_state.override_prev_started_at
  );

  v_restored_week := case
    when current_state.override_week_set and current_state.override_prev_week is not null
      then current_state.override_prev_week
    else current_state.current_week
  end;
  v_restored_deadline := case
    when (current_state.override_deadline_set or current_state.override_paused)
      then current_state.override_prev_deadline
    else current_state.deadline
  end;
  v_restored_started_at := case
    when (current_state.override_deadline_set or current_state.override_paused)
      then coalesce(current_state.override_prev_started_at, current_state.week_started_at)
    else current_state.week_started_at
  end;

  update public.dynasty_state
    set current_week = v_restored_week,
        deadline = v_restored_deadline,
        week_started_at = v_restored_started_at,
        override_api_period_key = null,
        override_week_set = false,
        override_deadline_set = false,
        override_paused = false,
        override_by_discord_id = null,
        override_at = null,
        override_reason = null,
        override_prev_week = null,
        override_prev_deadline = null,
        override_prev_started_at = null,
        updated_at = now()
    where dynasty_id = p_dynasty_id;

  select * into current_state
    from public.dynasty_state
    where dynasty_id = p_dynasty_id;

  v_after := jsonb_build_object(
    'dynasty_id', current_state.dynasty_id,
    'current_week', current_state.current_week,
    'deadline', current_state.deadline,
    'week_started_at', current_state.week_started_at,
    'api_period_key', current_state.api_period_key,
    'override_api_period_key', current_state.override_api_period_key,
    'override_week_set', current_state.override_week_set,
    'override_deadline_set', current_state.override_deadline_set,
    'override_paused', current_state.override_paused
  );

  insert into public.dynasty_commissioner_overrides
    (dynasty_id, action, actor_discord_id, api_period_key, before_state, after_state, reason)
  values
    (p_dynasty_id, 'clear', p_actor_discord_id, current_state.api_period_key, v_before, v_after, null)
  returning id into v_audit_id;

  return query select v_audit_id, v_before, v_after;
end;
$$;

revoke all on function public.clear_commissioner_override(text, text) from public, anon, authenticated;
grant execute on function public.clear_commissioner_override(text, text) to service_role;

create or replace function public.undo_commissioner_override(
  p_dynasty_id text,
  p_audit_id bigint,
  p_actor_discord_id text
) returns table (
  audit_id bigint,
  before_state jsonb,
  after_state jsonb
) language plpgsql as $$
#variable_conflict use_column
declare
  current_state public.dynasty_state%rowtype;
  target_audit public.dynasty_commissioner_overrides%rowtype;
  latest_audit_id bigint;
  v_before jsonb;
  v_after jsonb;
  v_restore jsonb;
  v_audit_id bigint;
begin
  select * into current_state
    from public.dynasty_state
    where dynasty_id = p_dynasty_id
    for update;

  if not found then
    raise exception 'Dynasty state not found.';
  end if;

  select * into target_audit
    from public.dynasty_commissioner_overrides
    where id = p_audit_id and dynasty_id = p_dynasty_id;

  if not found then
    raise exception 'Override audit record not found.';
  end if;

  select max(id) into latest_audit_id
    from public.dynasty_commissioner_overrides
    where dynasty_id = p_dynasty_id;

  if latest_audit_id is distinct from p_audit_id then
    raise exception 'Cannot undo: a newer override or sync change occurred.';
  end if;

  if target_audit.api_period_key is distinct from current_state.api_period_key then
    raise exception 'Cannot undo: the API period has changed since this override.';
  end if;

  if target_audit.created_at < now() - interval '15 minutes' then
    raise exception 'Undo window (15 minutes) has expired. Use clear override instead.';
  end if;

  v_before := jsonb_build_object(
    'dynasty_id', current_state.dynasty_id,
    'current_week', current_state.current_week,
    'deadline', current_state.deadline,
    'week_started_at', current_state.week_started_at,
    'api_period_key', current_state.api_period_key,
    'override_api_period_key', current_state.override_api_period_key,
    'override_week_set', current_state.override_week_set,
    'override_deadline_set', current_state.override_deadline_set,
    'override_paused', current_state.override_paused,
    'override_by_discord_id', current_state.override_by_discord_id,
    'override_at', current_state.override_at,
    'override_reason', current_state.override_reason,
    'override_prev_week', current_state.override_prev_week,
    'override_prev_deadline', current_state.override_prev_deadline,
    'override_prev_started_at', current_state.override_prev_started_at
  );

  v_restore := target_audit.before_state;

  update public.dynasty_state
    set current_week = (v_restore->>'current_week')::integer,
        deadline = (v_restore->>'deadline')::timestamptz,
        week_started_at = (v_restore->>'week_started_at')::timestamptz,
        override_api_period_key = v_restore->>'override_api_period_key',
        override_week_set = coalesce((v_restore->>'override_week_set')::boolean, false),
        override_deadline_set = coalesce((v_restore->>'override_deadline_set')::boolean, false),
        override_paused = coalesce((v_restore->>'override_paused')::boolean, false),
        override_by_discord_id = v_restore->>'override_by_discord_id',
        override_at = (v_restore->>'override_at')::timestamptz,
        override_reason = v_restore->>'override_reason',
        override_prev_week = (v_restore->>'override_prev_week')::integer,
        override_prev_deadline = (v_restore->>'override_prev_deadline')::timestamptz,
        override_prev_started_at = (v_restore->>'override_prev_started_at')::timestamptz,
        updated_at = now()
    where dynasty_id = p_dynasty_id;

  select * into current_state
    from public.dynasty_state
    where dynasty_id = p_dynasty_id;

  v_after := jsonb_build_object(
    'dynasty_id', current_state.dynasty_id,
    'current_week', current_state.current_week,
    'deadline', current_state.deadline,
    'week_started_at', current_state.week_started_at,
    'api_period_key', current_state.api_period_key,
    'override_api_period_key', current_state.override_api_period_key,
    'override_week_set', current_state.override_week_set,
    'override_deadline_set', current_state.override_deadline_set,
    'override_paused', current_state.override_paused
  );

  insert into public.dynasty_commissioner_overrides
    (dynasty_id, action, actor_discord_id, api_period_key, before_state, after_state, reason)
  values
    (p_dynasty_id, 'undo', p_actor_discord_id, current_state.api_period_key, v_before, v_after,
     'Undid audit #' || p_audit_id::text)
  returning id into v_audit_id;

  return query select v_audit_id, v_before, v_after;
end;
$$;

revoke all on function public.undo_commissioner_override(text, bigint, text) from public, anon, authenticated;
grant execute on function public.undo_commissioner_override(text, bigint, text) to service_role;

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

/* The Chaos Blitz Room: episode ledger, PvP picks, X-posts, persistent memory, RPCs, storage bucket, shared commentary view */

/* Episode ledger with idempotent claims */
create table if not exists public.dynasty_blitz_episodes (
  id uuid primary key default gen_random_uuid(),
  dynasty_id text not null,
  league_id integer,
  episode_key text not null,
  period_key text,
  season_year integer not null,
  stage_index integer not null default 0,
  week_index integer not null,
  episode_type text not null check (episode_type in ('preseason_pilot', 'preseason', 'regular', 'postseason')),
  episode_revision integer not null default 1,
  is_dry_run boolean not null default false,
  trigger_source text not null default 'week_advance' check (trigger_source in ('week_advance', 'reconcile', 'commissioner_pilot')),
  previous_week_index integer,
  week_label text not null,
  title text,
  summary text,
  show_notes text,
  status text not null default 'queued' check (status in (
    'queued', 'claiming', 'generating', 'delivered', 'failed', 'skipped_no_tts', 'skipped_offseason', 'preview_ready',
    'needs_commissioner_review'
  )),
  quality_gate_report jsonb,
  script_attempts integer not null default 0,
  memory_extracted_at timestamptz,
  packet_json jsonb,
  script_json jsonb,
  transcript_text text,
  duration_sec integer,
  audio_bytes integer,
  tts_provider text,
  storage_path text,
  audio_url text,
  storage_error text,
  discord_channel_id text,
  discord_message_id text,
  attempts integer not null default 0,
  error_message text,
  claim_token text,
  lease_until timestamptz,
  next_attempt_at timestamptz not null default now(),
  delivered_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint dynasty_blitz_episodes_slot_unique unique (dynasty_id, episode_key)
);

create index if not exists dynasty_blitz_episodes_status_idx
  on public.dynasty_blitz_episodes (status, next_attempt_at);
create index if not exists dynasty_blitz_episodes_archive_idx
  on public.dynasty_blitz_episodes (status, delivered_at desc);

/* Vinny's PvP board and grading ledger */
create table if not exists public.dynasty_blitz_pvp_picks (
  id uuid primary key default gen_random_uuid(),
  episode_id uuid not null references public.dynasty_blitz_episodes(id) on delete cascade,
  dynasty_id text not null,
  season_year integer not null,
  stage_index integer not null,
  week_index integer not null,
  game_id text not null,
  is_lookahead boolean not null default false,
  is_cpu_spotlight boolean not null default false,
  home_team_id integer not null,
  away_team_id integer not null,
  home_team_name text not null,
  away_team_name text not null,
  home_coach_name text,
  away_coach_name text,
  spread_home numeric(4,1) not null,
  over_under numeric(4,1),
  picked_side text not null check (picked_side in ('home', 'away')),
  picked_ou text check (picked_ou in ('over', 'under')),
  is_best_bet boolean not null default false,
  vinny_note text,
  home_score integer,
  away_score integer,
  ats_result text not null default 'pending' check (ats_result in ('win', 'loss', 'push', 'pending', 'void')),
  ou_result text not null default 'pending' check (ou_result in ('win', 'loss', 'push', 'pending', 'void')),
  blown_cover_by numeric(4,1),
  graded_at timestamptz,
  created_at timestamptz not null default now(),
  constraint dynasty_blitz_pvp_picks_unique unique (dynasty_id, season_year, stage_index, week_index, game_id, episode_id)
);

/* Mid-week in-character X-post drops */
create table if not exists public.dynasty_blitz_xposts (
  id uuid primary key default gen_random_uuid(),
  league_id integer not null,
  season_year integer not null,
  stage_index integer not null,
  week_index integer not null,
  dedupe_key text not null unique,
  event_type text not null check (event_type in (
    'major_upset', 'close_loss_robbery', 'elo_surge', 'stat_dunk', 'blown_cover', 'receipt_pull', 'record_book_break'
  )),
  event_facts jsonb not null,
  personality_id text,
  copy_text text,
  status text not null default 'pending' check (status in (
    'pending', 'claimed', 'posted', 'failed', 'suppressed_cap', 'suppressed_cooldown'
  )),
  attempts integer not null default 0,
  claim_token text,
  lease_until timestamptz,
  discord_channel_id text,
  discord_message_id text,
  last_error text,
  posted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists dynasty_blitz_xposts_week_idx
  on public.dynasty_blitz_xposts (league_id, season_year, stage_index, week_index, status);

/* Persistent show and host memory tables */
create table if not exists public.dynasty_blitz_episode_memory (
  id uuid primary key default gen_random_uuid(),
  episode_id uuid not null unique references public.dynasty_blitz_episodes(id) on delete cascade,
  dynasty_id text not null,
  season_year integer not null,
  stage_index integer not null default 0,
  week_index integer not null,
  summary_bullets jsonb not null default '[]'::jsonb,
  key_quotes jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists dynasty_blitz_episode_memory_recent_idx
  on public.dynasty_blitz_episode_memory (dynasty_id, season_year, created_at desc);

create table if not exists public.dynasty_blitz_narratives (
  id uuid primary key default gen_random_uuid(),
  dynasty_id text not null,
  season_year integer not null,
  subject_coach_name text,
  subject_team_id integer,
  narrative_type text not null check (narrative_type in ('running_joke', 'grudge', 'storyline')),
  title text not null,
  detail text not null,
  origin_episode_id uuid references public.dynasty_blitz_episodes(id) on delete set null,
  last_referenced_episode_id uuid references public.dynasty_blitz_episodes(id) on delete set null,
  status text not null default 'active' check (status in ('active', 'resolved', 'retired')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists dynasty_blitz_narratives_unique_idx
  on public.dynasty_blitz_narratives (dynasty_id, season_year, coalesce(subject_coach_name, ''), narrative_type, lower(title));

create index if not exists dynasty_blitz_narratives_active_idx
  on public.dynasty_blitz_narratives (dynasty_id, season_year, status, updated_at desc);

create table if not exists public.dynasty_blitz_host_takes (
  id uuid primary key default gen_random_uuid(),
  dynasty_id text not null,
  season_year integer not null,
  episode_id uuid not null references public.dynasty_blitz_episodes(id) on delete cascade,
  speaker text not null check (speaker in ('moe', 'ice', 'vinny', 'dev')),
  subject_coach_name text,
  stance_text text not null,
  outcome_status text not null default 'open' check (outcome_status in ('open', 'vindicated', 'exposed', 'pushed')),
  receipt_note text,
  resolved_episode_id uuid references public.dynasty_blitz_episodes(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists dynasty_blitz_host_takes_status_idx
  on public.dynasty_blitz_host_takes (dynasty_id, season_year, outcome_status, created_at desc);

/* Row Level Security and service_role grants */
alter table public.dynasty_blitz_episodes enable row level security;
alter table public.dynasty_blitz_pvp_picks enable row level security;
alter table public.dynasty_blitz_xposts enable row level security;
alter table public.dynasty_blitz_episode_memory enable row level security;
alter table public.dynasty_blitz_narratives enable row level security;
alter table public.dynasty_blitz_host_takes enable row level security;

revoke all on table
  public.dynasty_blitz_episodes,
  public.dynasty_blitz_pvp_picks,
  public.dynasty_blitz_xposts,
  public.dynasty_blitz_episode_memory,
  public.dynasty_blitz_narratives,
  public.dynasty_blitz_host_takes
  from anon, authenticated;

grant select, insert, update, delete on table
  public.dynasty_blitz_episodes,
  public.dynasty_blitz_pvp_picks,
  public.dynasty_blitz_xposts,
  public.dynasty_blitz_episode_memory,
  public.dynasty_blitz_narratives,
  public.dynasty_blitz_host_takes
  to service_role;

/* Idempotent episode enqueue RPC */
create or replace function public.enqueue_blitz_episode(
  p_dynasty_id text,
  p_league_id integer,
  p_episode_key text,
  p_period_key text,
  p_season_year integer,
  p_stage_index integer,
  p_week_index integer,
  p_episode_type text,
  p_episode_revision integer default 1,
  p_is_dry_run boolean default false,
  p_trigger_source text default 'week_advance',
  p_previous_week_index integer default null,
  p_week_label text default '',
  p_status text default 'queued'
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  inserted_id uuid;
begin
  insert into public.dynasty_blitz_episodes (
    dynasty_id, league_id, episode_key, period_key, season_year, stage_index, week_index,
    episode_type, episode_revision, is_dry_run, trigger_source, previous_week_index,
    week_label, status
  )
  values (
    p_dynasty_id, p_league_id, p_episode_key, p_period_key, p_season_year, p_stage_index, p_week_index,
    p_episode_type, p_episode_revision, p_is_dry_run, p_trigger_source, p_previous_week_index,
    p_week_label, p_status
  )
  on conflict (dynasty_id, episode_key) do nothing
  returning id into inserted_id;

  return inserted_id is not null;
end;
$$;

/* Lease-based episode claim RPC */
create or replace function public.claim_blitz_episode(
  p_dynasty_id text,
  p_claim_token text
)
returns setof public.dynasty_blitz_episodes
language plpgsql
security definer
set search_path = public
as $$
declare
  target_id uuid;
begin
  select id into target_id
  from public.dynasty_blitz_episodes
  where dynasty_id = p_dynasty_id
    and status in ('queued', 'failed')
    and attempts < 3
    and next_attempt_at <= now()
    and (lease_until is null or lease_until < now())
  order by created_at asc
  limit 1
  for update skip locked;

  if target_id is null then
    return;
  end if;

  return query
  update public.dynasty_blitz_episodes
  set status = 'claiming',
      claim_token = p_claim_token,
      lease_until = now() + interval '10 minutes',
      attempts = attempts + 1,
      updated_at = now()
  where id = target_id
  returning *;
end;
$$;

/* Complete or release an episode claim */
create or replace function public.finish_blitz_episode(
  p_id uuid,
  p_claim_token text,
  p_status text,
  p_error_message text default null,
  p_next_attempt_at timestamptz default null
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  updated_id uuid;
begin
  update public.dynasty_blitz_episodes
  set status = p_status,
      error_message = p_error_message,
      next_attempt_at = coalesce(p_next_attempt_at, next_attempt_at),
      claim_token = null,
      lease_until = null,
      delivered_at = case when p_status = 'delivered' then coalesce(delivered_at, now()) else delivered_at end,
      updated_at = now()
  where id = p_id
    and claim_token = p_claim_token
  returning id into updated_id;

  return updated_id is not null;
end;
$$;

/* Lease-based X-post claim RPCs */
create or replace function public.claim_blitz_xpost(
  p_xpost_id uuid,
  p_claim_token text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  updated_id uuid;
begin
  update public.dynasty_blitz_xposts
  set status = 'claimed',
      claim_token = p_claim_token,
      lease_until = now() + interval '5 minutes',
      attempts = attempts + 1,
      updated_at = now()
  where id = p_xpost_id
    and status in ('pending', 'failed')
    and (lease_until is null or lease_until < now())
  returning id into updated_id;

  return updated_id is not null;
end;
$$;

create or replace function public.complete_blitz_xpost(
  p_xpost_id uuid,
  p_claim_token text,
  p_personality_id text,
  p_copy_text text,
  p_channel_id text,
  p_message_id text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  updated_id uuid;
begin
  update public.dynasty_blitz_xposts
  set status = 'posted',
      personality_id = p_personality_id,
      copy_text = p_copy_text,
      discord_channel_id = p_channel_id,
      discord_message_id = p_message_id,
      claim_token = null,
      lease_until = null,
      last_error = null,
      posted_at = now(),
      updated_at = now()
  where id = p_xpost_id
    and claim_token = p_claim_token
  returning id into updated_id;

  return updated_id is not null;
end;
$$;

create or replace function public.release_blitz_xpost(
  p_xpost_id uuid,
  p_claim_token text,
  p_error text default null
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  updated_id uuid;
begin
  update public.dynasty_blitz_xposts
  set status = 'failed',
      claim_token = null,
      lease_until = null,
      last_error = p_error,
      updated_at = now()
  where id = p_xpost_id
    and claim_token = p_claim_token
  returning id into updated_id;

  return updated_id is not null;
end;
$$;

revoke all on function
  public.enqueue_blitz_episode(text, integer, text, text, integer, integer, integer, text, integer, boolean, text, integer, text, text),
  public.claim_blitz_episode(text, text),
  public.finish_blitz_episode(uuid, text, text, text, timestamptz),
  public.claim_blitz_xpost(uuid, text),
  public.complete_blitz_xpost(uuid, text, text, text, text, text),
  public.release_blitz_xpost(uuid, text, text)
  from public, anon, authenticated;

grant execute on function
  public.enqueue_blitz_episode(text, integer, text, text, integer, integer, integer, text, integer, boolean, text, integer, text, text),
  public.claim_blitz_episode(text, text),
  public.finish_blitz_episode(uuid, text, text, text, timestamptz),
  public.claim_blitz_xpost(uuid, text),
  public.complete_blitz_xpost(uuid, text, text, text, text, text),
  public.release_blitz_xpost(uuid, text, text)
  to service_role;

/* Public read Supabase Storage bucket for episode audio */
insert into storage.buckets (id, name, public)
values ('chaos-blitz-room-episodes', 'chaos-blitz-room-episodes', true)
on conflict (id) do update set public = true;

drop policy if exists "Public read Chaos Blitz Room episodes" on storage.objects;
create policy "Public read Chaos Blitz Room episodes"
  on storage.objects for select
  to anon, authenticated
  using (bucket_id = 'chaos-blitz-room-episodes');

/* Shared commentary post history view across Blitz Room and League Record Book */
create or replace view public.dynasty_commentary_posts as
  select 'blitz_room'::text as source, personality_id, posted_at, league_id
  from public.dynasty_blitz_xposts
  where status = 'posted'
  union all
  select 'record_book'::text as source, persona_id as personality_id, posted_at, league_id
  from public.league_record_events
  where alert_status = 'posted';

revoke all on table public.dynasty_commentary_posts from anon, authenticated;
grant select on table public.dynasty_commentary_posts to service_role;

/* 20261223000019_shared_season_state.sql
   Shared Season-State: canonical season registry, active pointer, transition log,
   atomic apply_season_transition RPC, and idempotent backfill. */

create table if not exists public.dynasty_seasons (
  dynasty_id text not null,
  league_id integer,
  season_year integer not null check (season_year between 1900 and 2200),
  season_number integer not null check (season_number >= 1),
  status text not null default 'active' check (status in ('active', 'completed', 'archived')),
  started_at timestamptz,
  completed_at timestamptz,
  champion_team_id integer,
  champion_team_name text,
  champion_coach_name text,
  final_elo_snapshot_json jsonb,
  summary_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (dynasty_id, season_year),
  unique (dynasty_id, season_number)
);

/* At most one active season per dynasty. */
create unique index if not exists dynasty_seasons_one_active_idx
  on public.dynasty_seasons (dynasty_id) where status = 'active';

create table if not exists public.dynasty_season_state (
  dynasty_id text primary key,
  league_id integer,
  active_season_year integer not null,
  active_stage_index integer not null default 0,
  active_week_index integer not null,
  in_game_week_label text not null,
  phase text not null check (phase in ('preseason', 'regular', 'conference_championship', 'bowl_cfp', 'offseason')),
  is_playable_week boolean not null default false,
  api_period_key text,
  api_period_id integer,
  api_season_text text,
  api_advance_deadline timestamptz,
  last_resolved boolean not null default true,
  last_synced_at timestamptz not null default now(),
  last_transition_id bigint,
  updated_at timestamptz not null default now(),
  foreign key (dynasty_id, active_season_year)
    references public.dynasty_seasons (dynasty_id, season_year)
);

create table if not exists public.dynasty_season_transitions (
  id bigserial primary key,
  dynasty_id text not null,
  league_id integer,
  transition_type text not null check (transition_type in (
    'initial_sync', 'week_advance', 'week_skip', 'stage_change', 'season_rollover',
    'commissioner_week_change', 'commissioner_force_reset', 'unresolved_label', 'regression_rejected'
  )),
  status text not null default 'accepted' check (status in ('accepted', 'rejected', 'observed')),
  from_season_year integer,
  from_stage_index integer,
  from_week_index integer,
  to_season_year integer not null,
  to_stage_index integer not null,
  to_week_index integer not null,
  from_label text,
  to_label text not null,
  skipped_week_indexes integer[] not null default '{}',
  source text not null default 'api_sync' check (source in ('api_sync', 'commissioner', 'backfill')),
  actor_discord_id text,
  reason text,
  idempotency_key text not null unique,
  processed_surfaces jsonb not null default '{}'::jsonb,
  detected_at timestamptz not null default now()
);

create index if not exists dynasty_season_transitions_dynasty_idx
  on public.dynasty_season_transitions (dynasty_id, id desc);

alter table public.dynasty_seasons enable row level security;
alter table public.dynasty_season_state enable row level security;
alter table public.dynasty_season_transitions enable row level security;

revoke all on table public.dynasty_seasons, public.dynasty_season_state, public.dynasty_season_transitions
  from public, anon, authenticated;
grant select, insert, update, delete on table
  public.dynasty_seasons, public.dynasty_season_state, public.dynasty_season_transitions
  to service_role;
grant usage, select on sequence public.dynasty_season_transitions_id_seq to service_role;

create or replace function public.apply_season_transition(
  p_dynasty_id text,
  p_league_id integer,
  p_transition jsonb,
  p_close_season jsonb,
  p_open_season jsonb,
  p_state jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing_state public.dynasty_season_state%rowtype;
  v_has_state boolean := false;
  v_existing_transition_id bigint;
  v_transition_id bigint;
  v_transition_type text := p_transition->>'transition_type';
  v_status text := coalesce(p_transition->>'status', 'accepted');
  v_idempotency_key text := p_transition->>'idempotency_key';
  v_from_season integer := nullif(p_transition->>'from_season_year', '')::integer;
  v_from_stage integer := nullif(p_transition->>'from_stage_index', '')::integer;
  v_from_week integer := nullif(p_transition->>'from_week_index', '')::integer;
  v_to_season integer := (p_transition->>'to_season_year')::integer;
  v_to_stage integer := (p_transition->>'to_stage_index')::integer;
  v_to_week integer := (p_transition->>'to_week_index')::integer;
  v_from_label text := p_transition->>'from_label';
  v_to_label text := p_transition->>'to_label';
  v_source text := coalesce(p_transition->>'source', 'api_sync');
  v_actor text := p_transition->>'actor_discord_id';
  v_reason text := p_transition->>'reason';
  v_skipped integer[] := coalesce(
    (select array_agg(elem::integer) from jsonb_array_elements_text(coalesce(p_transition->'skipped_week_indexes', '[]'::jsonb)) as elem),
    '{}'::integer[]
  );
  v_next_season_number integer;
  v_skip_year integer;
  v_now timestamptz := now();
begin
  /* 1. Serialize transitions per dynasty using a transaction-scoped advisory lock and row lock. */
  perform pg_advisory_xact_lock(hashtext('apply_season_transition:' || p_dynasty_id));

  select * into v_existing_state
  from public.dynasty_season_state
  where dynasty_id = p_dynasty_id
  for update;
  v_has_state := found;

  /* 2. Idempotency check on transition key. */
  select id into v_existing_transition_id
  from public.dynasty_season_transitions
  where idempotency_key = v_idempotency_key;

  if found then
    return jsonb_build_object(
      'changed', false,
      'stale', false,
      'idempotent', true,
      'transition_id', v_existing_transition_id
    );
  end if;

  /* 3. Re-check expected from tuple against locked pointer. */
  if v_transition_type = 'initial_sync' then
    if v_has_state then
      return jsonb_build_object('changed', false, 'stale', true, 'transition_id', null);
    end if;
  elsif v_has_state and v_from_season is not null then
    if v_existing_state.active_season_year <> v_from_season
       or (v_from_week is not null and v_existing_state.active_week_index <> v_from_week) then
      return jsonb_build_object('changed', false, 'stale', true, 'transition_id', null);
    end if;
  end if;

  /* 4. Handle observed/rejected outcomes without moving the active pointer. */
  if v_transition_type in ('unresolved_label', 'regression_rejected') then
    insert into public.dynasty_season_transitions (
      dynasty_id, league_id, transition_type, status,
      from_season_year, from_stage_index, from_week_index,
      to_season_year, to_stage_index, to_week_index,
      from_label, to_label, skipped_week_indexes,
      source, actor_discord_id, reason, idempotency_key, detected_at
    ) values (
      p_dynasty_id, p_league_id, v_transition_type, v_status,
      v_from_season, v_from_stage, v_from_week,
      v_to_season, v_to_stage, v_to_week,
      v_from_label, v_to_label, v_skipped,
      v_source, v_actor, v_reason, v_idempotency_key, v_now
    ) returning id into v_transition_id;

    if v_transition_type = 'unresolved_label' and v_has_state then
      update public.dynasty_season_state
      set last_resolved = false,
          last_synced_at = coalesce(nullif(p_state->>'last_synced_at', '')::timestamptz, v_now),
          api_season_text = coalesce(p_state->>'api_season_text', api_season_text),
          updated_at = v_now
      where dynasty_id = p_dynasty_id;
    end if;

    return jsonb_build_object(
      'changed', true,
      'stale', false,
      'transition_id', v_transition_id
    );
  end if;

  /* 5. Season lifecycle mutations for initial_sync, season_rollover, or commissioner_force_reset. */
  if v_transition_type = 'season_rollover' then
    if v_from_season is not null then
      update public.dynasty_seasons
      set status = 'completed',
          completed_at = coalesce(completed_at, v_now),
          champion_team_id = coalesce(nullif(p_close_season->>'champion_team_id', '')::integer, champion_team_id),
          champion_team_name = coalesce(p_close_season->>'champion_team_name', champion_team_name),
          champion_coach_name = coalesce(p_close_season->>'champion_coach_name', champion_coach_name),
          final_elo_snapshot_json = coalesce(p_close_season->'final_elo_snapshot_json', final_elo_snapshot_json),
          summary_json = case
            when p_close_season is not null and p_close_season ? 'summary_json'
              then coalesce(p_close_season->'summary_json', '{}'::jsonb)
            else summary_json
          end,
          updated_at = v_now
      where dynasty_id = p_dynasty_id and season_year = v_from_season;
    end if;

    /* Create any skipped seasons between outgoing and incoming as completed with empty snapshot. */
    if p_open_season is not null and p_open_season ? 'skipped_seasons' then
      for v_skip_year in
        select elem::integer
        from jsonb_array_elements_text(p_open_season->'skipped_seasons') as elem
        order by elem::integer asc
      loop
        select coalesce(max(season_number), 0) + 1 into v_next_season_number
        from public.dynasty_seasons
        where dynasty_id = p_dynasty_id;

        insert into public.dynasty_seasons (
          dynasty_id, league_id, season_year, season_number, status, completed_at, summary_json, updated_at
        ) values (
          p_dynasty_id, p_league_id, v_skip_year, v_next_season_number, 'completed', v_now, '{}'::jsonb, v_now
        ) on conflict (dynasty_id, season_year) do nothing;
      end loop;
    end if;

    /* Ensure no other season stays active before opening the incoming season. */
    update public.dynasty_seasons
    set status = 'completed',
        completed_at = coalesce(completed_at, v_now),
        updated_at = v_now
    where dynasty_id = p_dynasty_id and status = 'active' and season_year <> v_to_season;

    select coalesce(max(season_number), 0) + 1 into v_next_season_number
    from public.dynasty_seasons
    where dynasty_id = p_dynasty_id;

    insert into public.dynasty_seasons (
      dynasty_id, league_id, season_year, season_number, status, started_at, updated_at
    ) values (
      p_dynasty_id,
      p_league_id,
      v_to_season,
      coalesce(nullif(p_open_season->>'season_number', '')::integer, v_next_season_number),
      'active',
      v_now,
      v_now
    )
    on conflict (dynasty_id, season_year) do update
      set status = 'active',
          league_id = coalesce(excluded.league_id, public.dynasty_seasons.league_id),
          started_at = coalesce(public.dynasty_seasons.started_at, excluded.started_at),
          updated_at = v_now;

  elsif v_transition_type = 'initial_sync' then
    select coalesce(max(season_number), 0) + 1 into v_next_season_number
    from public.dynasty_seasons
    where dynasty_id = p_dynasty_id;

    update public.dynasty_seasons
    set status = 'completed',
        completed_at = coalesce(completed_at, v_now),
        updated_at = v_now
    where dynasty_id = p_dynasty_id and status = 'active' and season_year <> v_to_season;

    insert into public.dynasty_seasons (
      dynasty_id, league_id, season_year, season_number, status, started_at, updated_at
    ) values (
      p_dynasty_id,
      p_league_id,
      v_to_season,
      coalesce(nullif(p_open_season->>'season_number', '')::integer, v_next_season_number),
      'active',
      v_now,
      v_now
    )
    on conflict (dynasty_id, season_year) do update
      set status = 'active',
          league_id = coalesce(excluded.league_id, public.dynasty_seasons.league_id),
          started_at = coalesce(public.dynasty_seasons.started_at, excluded.started_at),
          updated_at = v_now;

  elsif v_transition_type = 'commissioner_force_reset' and v_from_season is distinct from v_to_season then
    update public.dynasty_seasons
    set status = 'completed',
        completed_at = coalesce(completed_at, v_now),
        updated_at = v_now
    where dynasty_id = p_dynasty_id and status = 'active' and season_year <> v_to_season;

    select coalesce(max(season_number), 0) + 1 into v_next_season_number
    from public.dynasty_seasons
    where dynasty_id = p_dynasty_id;

    insert into public.dynasty_seasons (
      dynasty_id, league_id, season_year, season_number, status, started_at, updated_at
    ) values (
      p_dynasty_id, p_league_id, v_to_season, v_next_season_number, 'active', v_now, v_now
    )
    on conflict (dynasty_id, season_year) do update
      set status = 'active',
          updated_at = v_now;
  end if;

  /* 6. Insert transition log row and upsert dynasty_season_state pointer. */
  insert into public.dynasty_season_transitions (
    dynasty_id, league_id, transition_type, status,
    from_season_year, from_stage_index, from_week_index,
    to_season_year, to_stage_index, to_week_index,
    from_label, to_label, skipped_week_indexes,
    source, actor_discord_id, reason, idempotency_key, detected_at
  ) values (
    p_dynasty_id, p_league_id, v_transition_type, v_status,
    v_from_season, v_from_stage, v_from_week,
    v_to_season, v_to_stage, v_to_week,
    v_from_label, v_to_label, v_skipped,
    v_source, v_actor, v_reason, v_idempotency_key, v_now
  ) returning id into v_transition_id;

  insert into public.dynasty_season_state (
    dynasty_id, league_id, active_season_year, active_stage_index, active_week_index,
    in_game_week_label, phase, is_playable_week,
    api_period_key, api_period_id, api_season_text, api_advance_deadline,
    last_resolved, last_synced_at, last_transition_id, updated_at
  ) values (
    p_dynasty_id,
    p_league_id,
    (p_state->>'active_season_year')::integer,
    (p_state->>'active_stage_index')::integer,
    (p_state->>'active_week_index')::integer,
    p_state->>'in_game_week_label',
    p_state->>'phase',
    coalesce((p_state->>'is_playable_week')::boolean, false),
    p_state->>'api_period_key',
    nullif(p_state->>'api_period_id', '')::integer,
    p_state->>'api_season_text',
    nullif(p_state->>'api_advance_deadline', '')::timestamptz,
    coalesce((p_state->>'last_resolved')::boolean, true),
    coalesce(nullif(p_state->>'last_synced_at', '')::timestamptz, v_now),
    v_transition_id,
    v_now
  )
  on conflict (dynasty_id) do update
    set league_id = coalesce(excluded.league_id, public.dynasty_season_state.league_id),
        active_season_year = excluded.active_season_year,
        active_stage_index = excluded.active_stage_index,
        active_week_index = excluded.active_week_index,
        in_game_week_label = excluded.in_game_week_label,
        phase = excluded.phase,
        is_playable_week = excluded.is_playable_week,
        api_period_key = excluded.api_period_key,
        api_period_id = excluded.api_period_id,
        api_season_text = excluded.api_season_text,
        api_advance_deadline = excluded.api_advance_deadline,
        last_resolved = excluded.last_resolved,
        last_synced_at = excluded.last_synced_at,
        last_transition_id = excluded.last_transition_id,
        updated_at = v_now;

  return jsonb_build_object(
    'changed', true,
    'stale', false,
    'transition_id', v_transition_id
  );
end;
$$;

revoke all on function public.apply_season_transition(text, integer, jsonb, jsonb, jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.apply_season_transition(text, integer, jsonb, jsonb, jsonb, jsonb)
  to service_role;

/* Backfill the active season from dynasty_state.api_period_key ("<league_id>:<season>:<period_id>"). */
with parsed as (
  select
    s.dynasty_id,
    split_part(s.api_period_key, ':', 1)::integer as league_id,
    split_part(s.api_period_key, ':', 2)::integer as season_year,
    split_part(s.api_period_key, ':', 3)::integer as period_id,
    s.current_week,
    s.deadline
  from public.dynasty_state s
  where s.api_period_key ~ '^[0-9]+:[0-9]+:[0-9]+$'
)
insert into public.dynasty_seasons (dynasty_id, league_id, season_year, season_number, status, started_at)
select p.dynasty_id, p.league_id, p.season_year,
       1 + (select count(distinct g.season) from public.elo_games g
            where g.league_id = p.league_id and g.season < p.season_year),
       'active', now()
from parsed p
on conflict (dynasty_id, season_year) do nothing;

/* Earlier seasons seen by Elo, if any, are recorded as completed. */
insert into public.dynasty_seasons (dynasty_id, league_id, season_year, season_number, status, completed_at)
select p.dynasty_id, p.league_id, g.season,
       1 + (select count(distinct g2.season) from public.elo_games g2
            where g2.league_id = p.league_id and g2.season < g.season),
       'completed', now()
from (select distinct dynasty_id, split_part(api_period_key, ':', 1)::integer as league_id,
             split_part(api_period_key, ':', 2)::integer as season_year
      from public.dynasty_state where api_period_key ~ '^[0-9]+:[0-9]+:[0-9]+$') p
join (select distinct league_id, season from public.elo_games) g
  on g.league_id = p.league_id and g.season < p.season_year
on conflict (dynasty_id, season_year) do nothing;

/* DBM-35: instant advance checks, weekly sync completion gate, organic scheduled drops */

create table if not exists public.dynasty_instant_advance_checks (
  dynasty_id text primary key,
  state text not null default 'idle' check (state in ('idle', 'running')),
  claim_token text,
  started_at timestamptz,
  finished_at timestamptz,
  last_result text check (last_result in ('no_change', 'changed', 'already_detected', 'error')),
  last_source text check (last_source in ('button', 'mention')),
  last_actor_discord_id text,
  cooldown_until timestamptz,
  updated_at timestamptz not null default now()
);

create table if not exists public.dynasty_week_sync_gates (
  id uuid primary key default gen_random_uuid(),
  dynasty_id text not null,
  period_key text not null,
  transition_id bigint,
  season_year integer not null,
  week_index integer not null,
  phase text not null check (phase in ('preseason', 'regular', 'conference_championship', 'bowl_cfp', 'offseason')),
  api_period_id integer,
  period_first_seen_at timestamptz not null,
  detected_at timestamptz not null default now(),
  detected_by text not null check (detected_by in ('poll', 'instant_button', 'instant_mention', 'commissioner')),
  state text not null default 'waiting' check (state in (
    'waiting', 'open', 'released_degraded', 'superseded', 'released_by_commissioner'
  )),
  deadline_at timestamptz not null,
  check_count integer not null default 0,
  next_check_at timestamptz not null default now(),
  weekly_sync_started_at timestamptz,
  weekly_sync_finished_at timestamptz,
  readiness_report jsonb,
  last_sync_error text,
  opened_at timestamptz,
  degraded_at timestamptz,
  commissioner_alerted_at timestamptz,
  lobby_card_posted_at timestamptz,
  status_card_updated_at timestamptz,
  drops_planned_at timestamptz,
  fanout_completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint dynasty_week_sync_gates_period_unique unique (dynasty_id, period_key)
);

create index if not exists dynasty_week_sync_gates_waiting_idx
  on public.dynasty_week_sync_gates (state, next_check_at);

create table if not exists public.dynasty_scheduled_drops (
  id uuid primary key default gen_random_uuid(),
  dynasty_id text not null,
  period_key text not null,
  gate_id uuid references public.dynasty_week_sync_gates (id),
  season_year integer not null,
  week_index integer not null,
  phase text not null,
  kind text not null check (kind in ('blitz_episode', 'blitz_xpost', 'record_book_alert', 'marquee')),
  slot integer not null default 0,
  source_ref text,
  scheduled_for timestamptz not null,
  status text not null default 'scheduled' check (status in (
    'scheduled', 'claimed', 'posted', 'failed', 'canceled_early_advance',
    'skipped_phase', 'skipped_cap', 'skipped_stale', 'skipped_no_window'
  )),
  attempts integer not null default 0,
  claim_token text,
  lease_until timestamptz,
  discord_channel_id text,
  discord_message_id text,
  last_error text,
  posted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint dynasty_scheduled_drops_slot_unique unique (dynasty_id, period_key, kind, slot)
);

create index if not exists dynasty_scheduled_drops_due_idx
  on public.dynasty_scheduled_drops (status, scheduled_for);

alter table public.dynasty_instant_advance_checks enable row level security;
alter table public.dynasty_week_sync_gates enable row level security;
alter table public.dynasty_scheduled_drops enable row level security;

revoke all on table
  public.dynasty_instant_advance_checks,
  public.dynasty_week_sync_gates,
  public.dynasty_scheduled_drops
  from anon, authenticated;

grant select, insert, update, delete on public.dynasty_instant_advance_checks to service_role;
grant select, insert, update, delete on public.dynasty_week_sync_gates to service_role;
grant select, insert, update, delete on public.dynasty_scheduled_drops to service_role;

/* Atomic single-flight and cooldown claim for instant advance checks */
create or replace function public.claim_instant_advance_check(
  p_dynasty_id text,
  p_claim_token text,
  p_source text,
  p_actor text
)
returns table (
  outcome text,
  cooldown_until timestamptz,
  last_result text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.dynasty_instant_advance_checks%rowtype;
  v_now timestamptz := now();
begin
  insert into public.dynasty_instant_advance_checks (dynasty_id)
  values (p_dynasty_id)
  on conflict (dynasty_id) do nothing;

  select * into v_row
  from public.dynasty_instant_advance_checks
  where dynasty_id = p_dynasty_id
  for update;

  if v_row.state = 'running'
     and v_row.started_at is not null
     and v_row.started_at > v_now - interval '90 seconds' then
    return query select 'joined_running'::text, v_row.cooldown_until, v_row.last_result;
    return;
  end if;

  if v_row.cooldown_until is not null and v_row.cooldown_until > v_now then
    return query select 'cooldown'::text, v_row.cooldown_until, v_row.last_result;
    return;
  end if;

  update public.dynasty_instant_advance_checks
  set state = 'running',
      claim_token = p_claim_token,
      started_at = v_now,
      last_source = p_source,
      last_actor_discord_id = p_actor,
      updated_at = v_now
  where dynasty_id = p_dynasty_id;

  return query select 'claimed'::text, null::timestamptz, v_row.last_result;
end;
$$;

create or replace function public.finish_instant_advance_check(
  p_dynasty_id text,
  p_claim_token text,
  p_result text,
  p_cooldown_seconds integer
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_cooldown timestamptz := case
    when p_cooldown_seconds > 0 then v_now + make_interval(secs => p_cooldown_seconds)
    else null
  end;
  v_updated integer;
begin
  update public.dynasty_instant_advance_checks
  set state = 'idle',
      claim_token = null,
      finished_at = v_now,
      last_result = p_result,
      cooldown_until = v_cooldown,
      updated_at = v_now
  where dynasty_id = p_dynasty_id
    and claim_token = p_claim_token;

  get diagnostics v_updated = row_count;
  return v_updated > 0;
end;
$$;

/* Idempotently open a weekly sync gate and supersede older waiting gates for the dynasty */
create or replace function public.upsert_week_sync_gate(
  p_dynasty_id text,
  p_period_key text,
  p_transition_id bigint,
  p_season_year integer,
  p_week_index integer,
  p_phase text,
  p_api_period_id integer,
  p_period_first_seen_at timestamptz,
  p_detected_by text,
  p_deadline_at timestamptz
)
returns setof public.dynasty_week_sync_gates
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
begin
  update public.dynasty_week_sync_gates
  set state = 'superseded',
      updated_at = v_now
  where dynasty_id = p_dynasty_id
    and period_key <> p_period_key
    and state = 'waiting';

  insert into public.dynasty_week_sync_gates (
    dynasty_id,
    period_key,
    transition_id,
    season_year,
    week_index,
    phase,
    api_period_id,
    period_first_seen_at,
    detected_at,
    detected_by,
    state,
    deadline_at,
    next_check_at,
    created_at,
    updated_at
  )
  values (
    p_dynasty_id,
    p_period_key,
    p_transition_id,
    p_season_year,
    p_week_index,
    p_phase,
    p_api_period_id,
    p_period_first_seen_at,
    v_now,
    p_detected_by,
    'waiting',
    p_deadline_at,
    v_now,
    v_now,
    v_now
  )
  on conflict (dynasty_id, period_key) do nothing;

  return query
    select *
    from public.dynasty_week_sync_gates
    where dynasty_id = p_dynasty_id
      and period_key = p_period_key;
end;
$$;

/* Cancel any scheduled or claimed drops from prior periods on early advance */
create or replace function public.cancel_stale_scheduled_drops(
  p_dynasty_id text,
  p_current_period_key text
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  update public.dynasty_scheduled_drops
  set status = 'canceled_early_advance',
      claim_token = null,
      lease_until = null,
      updated_at = now()
  where dynasty_id = p_dynasty_id
    and period_key <> p_current_period_key
    and status in ('scheduled', 'claimed');

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

/* Atomically claim one due organic drop with FOR UPDATE SKIP LOCKED */
create or replace function public.claim_scheduled_drop(
  p_dynasty_id text,
  p_claim_token text,
  p_current_period_key text
)
returns setof public.dynasty_scheduled_drops
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_id uuid;
begin
  /* Reclaim expired leases from crashed workers */
  update public.dynasty_scheduled_drops
  set status = 'scheduled',
      claim_token = null,
      lease_until = null,
      updated_at = v_now
  where dynasty_id = p_dynasty_id
    and status = 'claimed'
    and lease_until is not null
    and lease_until <= v_now;

  /* Cancel any due drops from stale periods */
  update public.dynasty_scheduled_drops
  set status = 'canceled_early_advance',
      claim_token = null,
      lease_until = null,
      updated_at = v_now
  where dynasty_id = p_dynasty_id
    and period_key <> p_current_period_key
    and status = 'scheduled';

  select id into v_id
  from public.dynasty_scheduled_drops
  where dynasty_id = p_dynasty_id
    and period_key = p_current_period_key
    and status = 'scheduled'
    and scheduled_for <= v_now
  order by scheduled_for asc, slot asc
  limit 1
  for update skip locked;

  if v_id is null then
    return;
  end if;

  return query
    update public.dynasty_scheduled_drops
    set status = 'claimed',
        claim_token = p_claim_token,
        lease_until = v_now + interval '15 minutes',
        updated_at = v_now
    where id = v_id
    returning *;
end;
$$;

/* Finish a claimed organic drop, retrying transient failures up to 3 attempts */
create or replace function public.finish_scheduled_drop(
  p_id uuid,
  p_claim_token text,
  p_status text,
  p_channel_id text default null,
  p_message_id text default null,
  p_error text default null
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_row public.dynasty_scheduled_drops%rowtype;
begin
  select * into v_row
  from public.dynasty_scheduled_drops
  where id = p_id
    and claim_token = p_claim_token
    and status = 'claimed'
  for update;

  if not found then
    return false;
  end if;

  if p_status = 'posted' then
    update public.dynasty_scheduled_drops
    set status = 'posted',
        discord_channel_id = p_channel_id,
        discord_message_id = p_message_id,
        last_error = null,
        posted_at = v_now,
        claim_token = null,
        lease_until = null,
        updated_at = v_now
    where id = p_id;
    return true;
  end if;

  if p_status = 'failed' then
    if v_row.attempts + 1 < 3 then
      update public.dynasty_scheduled_drops
      set status = 'scheduled',
          attempts = v_row.attempts + 1,
          scheduled_for = v_now + interval '10 minutes',
          last_error = p_error,
          claim_token = null,
          lease_until = null,
          updated_at = v_now
      where id = p_id;
    else
      update public.dynasty_scheduled_drops
      set status = 'failed',
          attempts = v_row.attempts + 1,
          last_error = p_error,
          claim_token = null,
          lease_until = null,
          updated_at = v_now
      where id = p_id;
    end if;
    return true;
  end if;

  update public.dynasty_scheduled_drops
  set status = p_status,
      last_error = p_error,
      claim_token = null,
      lease_until = null,
      updated_at = v_now
  where id = p_id;
  return true;
end;
$$;

/* Release a claimed week announcement without burning an attempt while a sync gate is waiting */
create or replace function public.release_week_announcement(
  p_dynasty_id text,
  p_period_key text,
  p_token text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_updated integer;
begin
  update public.dynasty_week_announcements
  set attempts = case when status = 'pending' then greatest(attempts - 1, 0) else attempts end,
      lease_token = null,
      lease_until = null,
      next_attempt_at = now()
  where dynasty_id = p_dynasty_id
    and period_key = p_period_key
    and lease_token = p_token
    and status in ('pending', 'escalating');

  get diagnostics v_updated = row_count;
  return v_updated > 0;
end;
$$;

revoke all on function public.claim_instant_advance_check(text, text, text, text) from public, anon, authenticated;
revoke all on function public.finish_instant_advance_check(text, text, text, integer) from public, anon, authenticated;
revoke all on function public.upsert_week_sync_gate(text, text, bigint, integer, integer, text, integer, timestamptz, text, timestamptz) from public, anon, authenticated;
revoke all on function public.cancel_stale_scheduled_drops(text, text) from public, anon, authenticated;
revoke all on function public.claim_scheduled_drop(text, text, text) from public, anon, authenticated;
revoke all on function public.finish_scheduled_drop(uuid, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.release_week_announcement(text, text, text) from public, anon, authenticated;

grant execute on function public.claim_instant_advance_check(text, text, text, text) to service_role;
grant execute on function public.finish_instant_advance_check(text, text, text, integer) to service_role;
grant execute on function public.upsert_week_sync_gate(text, text, bigint, integer, integer, text, integer, timestamptz, text, timestamptz) to service_role;
grant execute on function public.cancel_stale_scheduled_drops(text, text) to service_role;
grant execute on function public.claim_scheduled_drop(text, text, text) to service_role;
grant execute on function public.finish_scheduled_drop(uuid, text, text, text, text, text) to service_role;
grant execute on function public.release_week_announcement(text, text, text) to service_role;

/* Admin Engineering Board (/admin/board): Kanban tasks, atomic reorder, and kickoff claim RPCs */

create table if not exists public.dynasty_engineering_tasks (
  id uuid primary key default gen_random_uuid(),
  task_key text not null unique
    check (task_key ~ '^[A-Z][A-Z0-9]{1,11}(-[A-Z0-9]{1,16}){0,3}$'),
  title text not null check (char_length(title) between 1 and 200),
  status text not null default 'backlog' check (status in (
    'backlog', 'active_kickoff', 'in_progress', 'in_review', 'waiting_on_rob', 'done')),
  priority text not null default 'p2' check (priority in ('p0', 'p1', 'p2', 'p3')),
  owner text not null default 'manager' check (owner in ('architect', 'developer', 'manager', 'rob')),
  owner_label text check (owner_label is null or char_length(owner_label) <= 80),
  category text check (category is null or char_length(category) <= 40),
  notes text not null default '' check (char_length(notes) <= 4000),
  is_blocked boolean not null default false,
  blocked_reason text check (blocked_reason is null or char_length(blocked_reason) <= 400),
  sort_order integer not null default 0,
  version integer not null default 1,
  kicked_off_at timestamptz,
  kickoff_delivery_id uuid,
  kickoff_webhook_status text check (kickoff_webhook_status is null or kickoff_webhook_status in (
    'pending', 'delivered', 'failed', 'not_configured')),
  kickoff_webhook_error text check (kickoff_webhook_error is null or char_length(kickoff_webhook_error) <= 300),
  kickoff_attempts integer not null default 0,
  source text not null default 'board' check (source in ('seed', 'board', 'api', 'sync')),
  source_hash text,
  external_ref text,
  done_at timestamptz,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists dynasty_engineering_tasks_board_idx
  on public.dynasty_engineering_tasks (status, sort_order)
  where archived_at is null;

create or replace function public.dynasty_engineering_tasks_touch()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  new.version := old.version + 1;
  if new.status = 'done' and old.status <> 'done' then
    new.done_at := now();
  elsif new.status <> 'done' then
    new.done_at := null;
  end if;
  return new;
end;
$$;

drop trigger if exists dynasty_engineering_tasks_touch on public.dynasty_engineering_tasks;
create trigger dynasty_engineering_tasks_touch
  before update on public.dynasty_engineering_tasks
  for each row execute function public.dynasty_engineering_tasks_touch();

alter table public.dynasty_engineering_tasks enable row level security;
revoke all on table public.dynasty_engineering_tasks from public, anon, authenticated;
grant select, insert, update, delete on table public.dynasty_engineering_tasks to service_role;

create or replace function public.reorder_engineering_tasks(
  p_status text,
  p_ordered_ids uuid[],
  p_moved_id uuid default null
) returns setof public.dynasty_engineering_tasks
language plpgsql as $$
declare
  v_id uuid;
  v_pos integer := 0;
begin
  if p_status not in ('backlog','active_kickoff','in_progress','in_review','waiting_on_rob','done') then
    raise exception 'invalid status';
  end if;
  foreach v_id in array p_ordered_ids loop
    v_pos := v_pos + 1000;
    update public.dynasty_engineering_tasks
      set sort_order = v_pos,
          status = case when id = p_moved_id then p_status else status end,
          source = 'board'
      where id = v_id and archived_at is null
        and (id = p_moved_id or status = p_status);
  end loop;
  return query
    select * from public.dynasty_engineering_tasks
    where status = p_status and archived_at is null
    order by sort_order, created_at;
end;
$$;

revoke all on function public.reorder_engineering_tasks(text, uuid[], uuid) from public, anon, authenticated;
grant execute on function public.reorder_engineering_tasks(text, uuid[], uuid) to service_role;

create or replace function public.claim_engineering_kickoff(
  p_id uuid,
  p_delivery_id uuid,
  p_retrigger boolean default false
) returns setof public.dynasty_engineering_tasks
language sql as $$
  update public.dynasty_engineering_tasks
    set kicked_off_at = coalesce(kicked_off_at, now()),
        kickoff_delivery_id = p_delivery_id,
        kickoff_webhook_status = 'pending',
        kickoff_webhook_error = null,
        kickoff_attempts = kickoff_attempts + 1
    where id = p_id
      and status = 'active_kickoff'
      and archived_at is null
      and (kicked_off_at is null or p_retrigger)
  returning *;
$$;

revoke all on function public.claim_engineering_kickoff(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.claim_engineering_kickoff(uuid, uuid, boolean) to service_role;

/* 20261223000023_cfb_precalculated_analytics.sql
   Pre-calculated CFB analytics layer. Service role only. */

create table if not exists public.dynasty_team_roster_analytics (
  dynasty_id text not null,
  season_number integer not null check (season_number >= 1),
  season_year integer not null,
  week_index integer not null check (week_index >= 0),
  team_id bigint not null,
  team_name text not null,
  conference text,
  coach_display_name text,
  roster_available boolean not null default true,
  roster_period_id integer,
  roster_player_count integer not null default 0,
  injured_count integer not null default 0,
  team_speed_avg numeric(5,1),
  starter_speed_avg numeric(5,1),
  wr_top3_speed_avg numeric(5,1),
  wr_top3_acceleration_avg numeric(5,1),
  wr_top3_route_short_avg numeric(5,1),
  wr_top3_route_med_avg numeric(5,1),
  wr_top3_route_deep_avg numeric(5,1),
  wr_top3_route_avg numeric(5,1),
  cb_starters_speed_avg numeric(5,1),
  cb_starters_man_avg numeric(5,1),
  cb_starters_zone_avg numeric(5,1),
  cb_starters_press_avg numeric(5,1),
  safety_starters_speed_avg numeric(5,1),
  safety_starters_man_avg numeric(5,1),
  safety_starters_zone_avg numeric(5,1),
  qb1_player_key bigint,
  qb1_name text,
  qb1_throw_power integer,
  qb1_throw_power_band text check (qb1_throw_power_band in ('cannon', 'real_arm', 'adequate', 'limited_arm')),
  qb1_acc_short integer,
  qb1_acc_mid integer,
  qb1_acc_deep integer,
  qb1_speed integer,
  qb1_mobility_band text check (qb1_mobility_band in ('dual_threat', 'scrambler', 'pocket_passer')),
  rb1_speed integer,
  rb1_break_tackle integer,
  ol_pass_block_power_avg numeric(5,1),
  ol_pass_block_finesse_avg numeric(5,1),
  ol_pass_block_avg numeric(5,1),
  ol_run_block_avg numeric(5,1),
  ol_run_block_power_avg numeric(5,1),
  ol_run_block_finesse_avg numeric(5,1),
  ol_impact_block_avg numeric(5,1),
  dl_power_moves_avg numeric(5,1),
  dl_finesse_moves_avg numeric(5,1),
  dl_block_shedding_avg numeric(5,1),
  lb_speed_avg numeric(5,1),
  lb_tackle_avg numeric(5,1),
  lb_speed_band text check (lb_speed_band in ('sideline_to_sideline', 'adequate', 'coverage_liability')),
  k1_kick_power integer,
  k1_kick_accuracy integer,
  offense_unit_rating numeric(5,1),
  defense_unit_rating numeric(5,1),
  players_speed_95_plus integer not null default 0,
  players_ovr_90_plus integer not null default 0,
  players_ovr_85_plus integer not null default 0,
  team_speed_rank smallint,
  wr_top3_speed_rank smallint,
  cb_starters_speed_rank smallint,
  qb1_throw_power_rank smallint,
  ol_pass_block_rank smallint,
  dl_pass_rush_rank smallint,
  ranks_json jsonb not null default '{}'::jsonb,
  metrics_json jsonb not null default '{}'::jsonb,
  source_data_version integer,
  computed_at timestamptz not null default now(),
  primary key (dynasty_id, season_number, week_index, team_id)
);

create table if not exists public.dynasty_matchup_speed_analytics (
  dynasty_id text not null,
  season_number integer not null check (season_number >= 1),
  season_year integer not null,
  week_index integer not null check (week_index >= 0),
  game_key bigint not null,
  game_week_index integer not null,
  game_week_label text not null,
  is_played boolean not null default false,
  offense_team_id bigint not null,
  defense_team_id bigint not null,
  offense_is_home boolean not null,
  offense_coach_display_name text,
  defense_coach_display_name text,
  offense_roster_available boolean not null default false,
  defense_roster_available boolean not null default false,
  wr_top3_speed_avg numeric(5,1),
  cb_starters_speed_avg numeric(5,1),
  wr_cb_unit_speed_gap numeric(5,1),
  fastest_wr_player_key bigint,
  fastest_wr_name text,
  fastest_wr_speed integer,
  fastest_wr_vs_slowest_cb_gap numeric(5,1),
  wr_cb_speed_tier text check (wr_cb_speed_tier in ('cooked', 'mismatch', 'edge', 'even', 'defender_edge', 'speed_neutralized')),
  wr_cb_mismatch_flag boolean,
  wr_safety_speed_tier text check (wr_safety_speed_tier in ('cooked', 'mismatch', 'edge', 'even', 'defender_edge', 'speed_neutralized')),
  rb_lb_speed_gap numeric(5,1),
  rb_lb_speed_tier text check (rb_lb_speed_tier in ('cooked', 'mismatch', 'edge', 'even', 'defender_edge', 'speed_neutralized')),
  offense_qb_throw_power integer,
  offense_qb_throw_power_band text check (offense_qb_throw_power_band in ('cannon', 'real_arm', 'adequate', 'limited_arm')),
  pass_rush_finesse_edge numeric(5,1),
  pass_rush_power_edge numeric(5,1),
  pass_rush_vs_ol_edge numeric(5,1),
  verdict_json jsonb not null default '{}'::jsonb,
  computed_at timestamptz not null default now(),
  primary key (dynasty_id, season_number, week_index, game_key, offense_team_id),
  check (offense_team_id <> defense_team_id)
);

create table if not exists public.dynasty_team_season_analytics (
  dynasty_id text not null,
  season_number integer not null check (season_number >= 1),
  season_year integer not null,
  week_index integer not null check (week_index >= 0),
  team_id bigint not null,
  team_name text not null,
  conference text,
  coach_display_name text,
  games_played integer not null default 0,
  wins integer not null default 0,
  losses integer not null default 0,
  ties integer not null default 0,
  points_for integer not null default 0,
  points_against integer not null default 0,
  points_for_per_game numeric(6,2),
  points_against_per_game numeric(6,2),
  point_differential integer not null default 0,
  point_differential_per_game numeric(6,2),
  off_total_yards integer,
  off_yards_per_game numeric(7,2),
  off_yards_per_play numeric(6,2),
  off_pass_yards_per_game numeric(7,2),
  off_rush_yards_per_game numeric(7,2),
  off_yards_per_pass_attempt numeric(6,2),
  off_yards_per_rush numeric(6,2),
  def_total_yards integer,
  def_yards_per_game numeric(7,2),
  def_yards_per_play numeric(6,2),
  def_yards_per_play_source text not null default 'unavailable' check (def_yards_per_play_source in ('unavailable')),
  def_yards_per_play_faced_avg numeric(6,2),
  def_pass_yards_per_game numeric(7,2),
  def_rush_yards_per_game numeric(7,2),
  sacks_made numeric(6,1),
  sacks_allowed numeric(6,1),
  sack_differential numeric(6,1),
  turnovers_forced integer,
  turnovers_lost integer,
  turnover_margin integer,
  one_score_wins integer not null default 0,
  one_score_losses integer not null default 0,
  one_score_ties integer not null default 0,
  home_wins integer not null default 0,
  home_losses integer not null default 0,
  away_wins integer not null default 0,
  away_losses integer not null default 0,
  sos_opponent_elo_avg numeric(7,2),
  sos_opponent_win_pct_avg numeric(5,3),
  sos_user_opponents integer not null default 0,
  sos_cpu_opponents integer not null default 0,
  team_avg_game_total numeric(6,2),
  scoring_pace_index numeric(6,1),
  point_differential_rank smallint,
  off_yards_per_play_rank smallint,
  scoring_pace_rank smallint,
  turnover_margin_rank smallint,
  ranks_json jsonb not null default '{}'::jsonb,
  stats_source text not null default 'api_cumulative' check (stats_source in ('api_cumulative', 'schedule_only', 'baseline')),
  stats_period_id integer,
  computed_at timestamptz not null default now(),
  primary key (dynasty_id, season_number, week_index, team_id),
  check (games_played > 0 or (
    points_for_per_game is null and points_against_per_game is null
    and point_differential_per_game is null and scoring_pace_index is null
  ))
);

create table if not exists public.dynasty_player_season_analytics (
  dynasty_id text not null,
  season_number integer not null check (season_number >= 1),
  season_year integer not null,
  week_index integer not null check (week_index >= 0),
  player_key bigint not null,
  team_id bigint not null,
  team_name text not null,
  player_name text not null,
  position text not null,
  position_group text not null check (position_group in ('QB', 'RB', 'WR', 'TE', 'OL', 'DL', 'LB', 'DB', 'KP')),
  overall integer,
  games_played integer not null default 0 check (games_played >= 1),
  qb_passer_rating_ncaa numeric(6,2),
  api_passer_rating numeric(6,2),
  qb_yards_per_attempt numeric(6,2),
  qb_completion_pct numeric(5,1),
  pass_td integer,
  pass_int integer,
  qb_td_int_ratio numeric(6,2),
  rb_yards_per_carry numeric(6,2),
  rb_scrimmage_yards integer,
  rb_scrimmage_yards_per_game numeric(6,2),
  wr_yards_per_reception numeric(6,2),
  wr_yards_per_game numeric(6,2),
  def_tackles_for_loss_per_game numeric(6,2),
  def_sacks_per_game numeric(6,2),
  def_ints_per_game numeric(6,2),
  rank_category text check (rank_category in ('qb_passer_rating', 'rb_scrimmage', 'receiving', 'defense_disruption')),
  primary_value numeric(8,2),
  league_rank smallint,
  position_rank smallint,
  stats_json jsonb not null default '{}'::jsonb,
  computed_at timestamptz not null default now(),
  primary key (dynasty_id, season_number, week_index, player_key)
);

create table if not exists public.dynasty_analytics_runs (
  id bigserial primary key,
  dynasty_id text not null,
  season_number integer not null,
  week_index integer not null,
  trigger text not null check (trigger in ('gate_release', 'scheduler', 'cli_backfill')),
  status text not null check (status in ('ok', 'partial', 'failed', 'skipped_unchanged')),
  source_data_version integer,
  roster_rows integer not null default 0,
  matchup_rows integer not null default 0,
  team_season_rows integer not null default 0,
  player_rows integer not null default 0,
  warnings_json jsonb not null default '[]'::jsonb,
  error text,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

create index if not exists dynasty_team_roster_analytics_team_idx
  on public.dynasty_team_roster_analytics (dynasty_id, team_id, season_number, week_index);
create index if not exists dynasty_matchup_speed_analytics_week_idx
  on public.dynasty_matchup_speed_analytics (dynasty_id, season_number, week_index, game_week_index);
create index if not exists dynasty_team_season_analytics_team_idx
  on public.dynasty_team_season_analytics (dynasty_id, team_id, season_number, week_index);
create index if not exists dynasty_player_season_analytics_rank_idx
  on public.dynasty_player_season_analytics (dynasty_id, season_number, week_index, position_group, position_rank);

alter table public.dynasty_team_roster_analytics enable row level security;
alter table public.dynasty_matchup_speed_analytics enable row level security;
alter table public.dynasty_team_season_analytics enable row level security;
alter table public.dynasty_player_season_analytics enable row level security;
alter table public.dynasty_analytics_runs enable row level security;

revoke all on table
  public.dynasty_team_roster_analytics,
  public.dynasty_matchup_speed_analytics,
  public.dynasty_team_season_analytics,
  public.dynasty_player_season_analytics,
  public.dynasty_analytics_runs
  from anon, authenticated;

grant select, insert, update, delete on public.dynasty_team_roster_analytics to service_role;
grant select, insert, update, delete on public.dynasty_matchup_speed_analytics to service_role;
grant select, insert, update, delete on public.dynasty_team_season_analytics to service_role;
grant select, insert, update, delete on public.dynasty_player_season_analytics to service_role;
grant select, insert on public.dynasty_analytics_runs to service_role;
grant usage, select on sequence public.dynasty_analytics_runs_id_seq to service_role;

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

/* 20261224000025_depth_chart_previous_order.sql
   Keep one previous depth chart order so coaches can revert after AI optimize or reset. */

alter table public.dynasty_member_depth_charts
  add column if not exists previous_slots_json jsonb,
  add column if not exists previous_is_custom_edited boolean,
  add column if not exists previous_strategy text,
  add column if not exists previous_reason text,
  add column if not exists previous_saved_at timestamptz;

alter table public.dynasty_member_depth_charts
  drop constraint if exists dynasty_member_depth_charts_previous_strategy_check;
alter table public.dynasty_member_depth_charts
  add constraint dynasty_member_depth_charts_previous_strategy_check
  check (previous_strategy is null or previous_strategy in ('speed_is_king', 'highest_ovr', 'balanced', 'develop_young'));

alter table public.dynasty_member_depth_charts
  drop constraint if exists dynasty_member_depth_charts_previous_reason_check;
alter table public.dynasty_member_depth_charts
  add constraint dynasty_member_depth_charts_previous_reason_check
  check (previous_reason is null or previous_reason in ('ai_optimize', 'reset', 'revert'));

alter table public.dynasty_member_depth_charts
  drop constraint if exists dynasty_member_depth_charts_previous_consistency_check;
alter table public.dynasty_member_depth_charts
  add constraint dynasty_member_depth_charts_previous_consistency_check
  check (
    (previous_slots_json is null and previous_saved_at is null)
    or (previous_slots_json is not null and previous_saved_at is not null)
  );

/* 20261224000026_feedback_intake_reply_context.sql
   Record reply parent context, intake source, Commissioner approval, and requester attribution on feedback intake rows. */

alter table public.dynasty_feedback_intake
  add column if not exists intake_source text not null default 'prefix',
  add column if not exists referenced_message_id text,
  add column if not exists referenced_author_discord_id text,
  add column if not exists referenced_author_display_name text,
  add column if not exists referenced_content text,
  add column if not exists referenced_status text,
  add column if not exists commissioner_approved boolean not null default false,
  add column if not exists approved_by_discord_id text,
  add column if not exists requester_discord_user_id text,
  add column if not exists requester_display_name text,
  add column if not exists requester_channel_id text,
  add column if not exists requester_message_id text,
  add column if not exists requester_notified_at timestamptz,
  add column if not exists requester_notification_message_id text;

alter table public.dynasty_feedback_intake
  drop constraint if exists dynasty_feedback_intake_source_check;
alter table public.dynasty_feedback_intake
  add constraint dynasty_feedback_intake_source_check
  check (intake_source in ('prefix', 'commissioner_backlog', 'member_backlog'));

alter table public.dynasty_feedback_intake
  drop constraint if exists dynasty_feedback_intake_referenced_status_check;
alter table public.dynasty_feedback_intake
  add constraint dynasty_feedback_intake_referenced_status_check
  check (referenced_status is null or referenced_status in ('ok', 'content_unavailable', 'deleted_or_unfetchable', 'forward'));

create index if not exists dynasty_feedback_intake_referenced_message_idx
  on public.dynasty_feedback_intake (referenced_message_id)
  where referenced_message_id is not null;

alter table public.dynasty_feedback_intake
  drop constraint if exists dynasty_feedback_intake_requester_notice_check;
alter table public.dynasty_feedback_intake
  add constraint dynasty_feedback_intake_requester_notice_check
  check (requester_notification_message_id is null or requester_notified_at is not null);

create index if not exists dynasty_feedback_intake_requester_pending_idx
  on public.dynasty_feedback_intake (status, created_at)
  where requester_notified_at is null;

/* Backfill requester columns for rows created before this migration: the original submitter. */
update public.dynasty_feedback_intake
  set requester_discord_user_id = coalesce(requester_discord_user_id, author_discord_id),
      requester_display_name = coalesce(requester_display_name, author_display_name),
      requester_channel_id = coalesce(requester_channel_id, channel_id),
      requester_message_id = coalesce(requester_message_id, discord_message_id)
  where requester_discord_user_id is null
     or requester_channel_id is null
     or requester_message_id is null;

/* 20261224000027_feedback_intake_commissioner_directive.sql
   Allow natural Commissioner directives to be logged with intake_source commissioner_directive. */

alter table public.dynasty_feedback_intake
  drop constraint if exists dynasty_feedback_intake_source_check;
alter table public.dynasty_feedback_intake
  add constraint dynasty_feedback_intake_source_check
  check (intake_source in ('prefix', 'commissioner_backlog', 'member_backlog', 'commissioner_directive'));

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

/* Canonical Coach Profiles, AI Coach Avatars, and Cross-Version Chaos Hall of Fame.
   These tables live outside dynasty-scoped tables so coach identities, tenure histories,
   avatars, and Hall of Fame plaques persist across July 2027 wipes and future CFB versions. */

create table if not exists public.coaches (
  id uuid primary key default gen_random_uuid(),
  discord_user_id text not null unique,
  slug text not null unique,
  display_name text not null,
  gamertag text,
  avatar_url text,
  avatar_storage_path text,
  avatar_updated_at timestamptz,
  bio text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.coach_tenures (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.coaches(id) on delete cascade,
  game_version text not null,
  dynasty_id text not null,
  league_id integer,
  member_user_id bigint,
  team_key integer,
  school_name text not null,
  school_slug text,
  start_season_year integer not null,
  end_season_year integer,
  is_active boolean not null default true,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (coach_id, game_version, dynasty_id, school_name, start_season_year)
);

create index if not exists idx_coach_tenures_coach_active
  on public.coach_tenures (coach_id, is_active desc, start_season_year desc);

create index if not exists idx_coach_tenures_league_member
  on public.coach_tenures (league_id, member_user_id);

create table if not exists public.coach_avatar_generations (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.coaches(id) on delete cascade,
  requested_by_discord_id text not null,
  source_storage_path text,
  status text not null default 'generated'
    check (status in ('generated', 'selected', 'discarded', 'failed')),
  model text not null,
  approach text not null
    check (approach in ('image_edit', 'vision_fallback')),
  options_json jsonb not null default '[]'::jsonb,
  selected_index integer,
  image_count integer not null default 0,
  estimated_cost_usd numeric(8,4) not null default 0,
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_coach_avatar_generations_rate_limit
  on public.coach_avatar_generations (coach_id, created_at desc);

create table if not exists public.hall_of_fame_inductees (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.coaches(id) on delete cascade,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected')),
  source text not null default 'auto_proposal'
    check (source in ('auto_proposal', 'commissioner_manual')),
  game_version text not null,
  dynasty_id text,
  season_year integer,
  years_label text not null,
  schools_json jsonb not null default '[]'::jsonb,
  criterion_key text not null,
  criterion_label text not null,
  headline text not null,
  achievements_json jsonb not null default '[]'::jsonb,
  citation text,
  snapshot_avatar_url text,
  snapshot_display_name text not null,
  proposed_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by_discord_id text,
  review_note text,
  idempotency_key text unique
);

create index if not exists idx_hof_inductees_status_version
  on public.hall_of_fame_inductees (status, game_version, proposed_at desc);

alter table public.coaches enable row level security;
alter table public.coach_tenures enable row level security;
alter table public.coach_avatar_generations enable row level security;
alter table public.hall_of_fame_inductees enable row level security;

grant select, insert, update, delete on
  public.coaches,
  public.coach_tenures,
  public.coach_avatar_generations,
  public.hall_of_fame_inductees
  to service_role;

/* Create storage buckets: private for uploaded source photos, public for chosen 512px WebP avatars. */
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('coach-avatar-sources', 'coach-avatar-sources', false, 6291456, array['image/jpeg', 'image/png', 'image/webp']),
  ('coach-avatars', 'coach-avatars', true, 2097152, array['image/webp', 'image/png', 'image/jpeg'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

/* Seed canonical coaches for the 7 league members (pc-sync-01 is never a coach). */
insert into public.coaches (discord_user_id, slug, display_name, gamertag)
values
  ('223514170543308800', 'rob', 'Rob', 'RibFalcon'),
  ('749815094547841034', 'al', 'Al', 'Alonius38'),
  ('1391142587934703717', 'tony', 'Tony', 'vAutoBoard'),
  ('1262477200737828877', 'kevin', 'Kevin', 'Buckeye3333'),
  ('368190541781008384', 'grice', 'Grice', 'Dodgerblue2544'),
  ('673571562334453796', 'derek', 'Derek', 'HookJamORWeasel'),
  ('356284036358078465', 'jpatt', 'JPATT', 'I Jpatt I')
on conflict (discord_user_id) do update
  set display_name = coalesce(public.coaches.display_name, excluded.display_name),
      gamertag = coalesce(public.coaches.gamertag, excluded.gamertag),
      updated_at = now();

/* Seed the 7 active CFB 27 tenures for dynasty default, league 5659488. */
with seed_tenures (discord_user_id, member_user_id, team_key, school_name, school_slug) as (
  values
    ('223514170543308800', 169583228::bigint, 832438274, 'Alabama', 'alabama'),
    ('749815094547841034', 169580312::bigint, 832438364, 'Oregon', 'oregon'),
    ('1391142587934703717', 1005453896963::bigint, 832438293, 'Clemson', 'clemson'),
    ('1262477200737828877', 246579300::bigint, 832438359, 'Ohio State', 'ohio-state'),
    ('368190541781008384', 2000474752::bigint, 832438337, 'Miami', 'miami'),
    ('673571562334453796', 170550045::bigint, 832438312, 'Georgia', 'georgia'),
    ('356284036358078465', 181907280::bigint, 832438384, 'Texas', 'texas')
)
insert into public.coach_tenures (
  coach_id, game_version, dynasty_id, league_id, member_user_id, team_key,
  school_name, school_slug, start_season_year, end_season_year, is_active
)
select
  c.id, 'CFB 27', 'default', 5659488, s.member_user_id, s.team_key,
  s.school_name, s.school_slug, 2026, null, true
from seed_tenures s
join public.coaches c on c.discord_user_id = s.discord_user_id
on conflict (coach_id, game_version, dynasty_id, school_name, start_season_year) do update
  set league_id = excluded.league_id,
      member_user_id = excluded.member_user_id,
      team_key = excluded.team_key,
      school_slug = excluded.school_slug,
      updated_at = now();

/* 20261226000034_watch_party.sql
   PvP stream viewing and Watch Party rooms: coach stream channels, live status,
   prediction poll votes, reactions, saved VODs and go live post dedupe. */

create table if not exists public.coach_stream_channels (
  dynasty_id text not null,
  discord_user_id text not null,
  platform text not null check (platform in ('twitch', 'youtube', 'kick')),
  channel_handle text not null,
  channel_url text not null,
  youtube_channel_id text,
  updated_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (dynasty_id, discord_user_id, platform)
);

create table if not exists public.coach_stream_live (
  dynasty_id text not null,
  discord_user_id text not null,
  platform text not null check (platform in ('twitch', 'youtube', 'kick')),
  is_live boolean not null default false,
  source text not null default 'manual' check (source in ('manual', 'twitch', 'youtube', 'kick')),
  title text,
  game_key bigint,
  started_at timestamptz,
  expires_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (dynasty_id, discord_user_id, platform)
);

create table if not exists public.watch_party_votes (
  dynasty_id text not null,
  game_key bigint not null,
  discord_user_id text not null,
  pick text not null check (pick in ('home', 'away')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (dynasty_id, game_key, discord_user_id)
);

create index if not exists watch_party_votes_game_idx
  on public.watch_party_votes (dynasty_id, game_key);

create table if not exists public.watch_party_reactions (
  dynasty_id text not null,
  game_key bigint not null,
  discord_user_id text not null,
  reaction text not null check (reaction in ('fire', 'eyes', 'shock', 'clap')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (dynasty_id, game_key, discord_user_id, reaction)
);

create table if not exists public.watch_party_vods (
  id uuid primary key default gen_random_uuid(),
  dynasty_id text not null,
  game_key bigint not null,
  discord_user_id text not null,
  platform text not null check (platform in ('twitch', 'youtube', 'kick')),
  vod_url text not null,
  video_id text,
  title text,
  created_at timestamptz not null default now(),
  constraint watch_party_vods_unique unique (dynasty_id, game_key, vod_url)
);

create index if not exists watch_party_vods_recent_idx
  on public.watch_party_vods (dynasty_id, created_at desc);

create table if not exists public.watch_party_live_posts (
  dynasty_id text not null,
  game_key bigint not null,
  discord_channel_id text,
  discord_message_id text,
  claimed_at timestamptz not null default now(),
  posted_at timestamptz,
  primary key (dynasty_id, game_key)
);

alter table public.coach_stream_channels enable row level security;
alter table public.coach_stream_live enable row level security;
alter table public.watch_party_votes enable row level security;
alter table public.watch_party_reactions enable row level security;
alter table public.watch_party_vods enable row level security;
alter table public.watch_party_live_posts enable row level security;

revoke all on table public.coach_stream_channels from anon, authenticated;
revoke all on table public.coach_stream_live from anon, authenticated;
revoke all on table public.watch_party_votes from anon, authenticated;
revoke all on table public.watch_party_reactions from anon, authenticated;
revoke all on table public.watch_party_vods from anon, authenticated;
revoke all on table public.watch_party_live_posts from anon, authenticated;

grant select, insert, update, delete on table public.coach_stream_channels to service_role;
grant select, insert, update, delete on table public.coach_stream_live to service_role;
grant select, insert, update, delete on table public.watch_party_votes to service_role;
grant select, insert, update, delete on table public.watch_party_reactions to service_role;
grant select, insert, update, delete on table public.watch_party_vods to service_role;
grant select, insert, update, delete on table public.watch_party_live_posts to service_role;

/* Coach profiles, avatars and Hall of Fame hardening.
   1. Revoke anon and authenticated access on the four coach and Hall of Fame tables.
   2. Block deletes on coaches so Hall of Fame plaques, tenures and avatars are never cascaded away. */

revoke all on table public.coaches from anon, authenticated;
revoke all on table public.coach_tenures from anon, authenticated;
revoke all on table public.coach_avatar_generations from anon, authenticated;
revoke all on table public.hall_of_fame_inductees from anon, authenticated;

create or replace function public.prevent_coaches_delete()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  raise exception 'Deleting rows from coaches is blocked so Hall of Fame history is preserved.';
end;
$$;

drop trigger if exists coaches_block_delete on public.coaches;
create trigger coaches_block_delete
  before delete on public.coaches
  for each row
  execute function public.prevent_coaches_delete();

drop trigger if exists coaches_block_truncate on public.coaches;
create trigger coaches_block_truncate
  before truncate on public.coaches
  for each statement
  execute function public.prevent_coaches_delete();

/*
 * Central AI usage ledger for tracking token spend and enforcing per coach daily caps
 * across Portal Scout AI and future AI features.
 */

create table if not exists public.ai_usage_ledger (
  id uuid primary key default gen_random_uuid(),
  dynasty_id text not null default 'default',
  feature text not null,
  discord_user_id text,
  model text not null,
  prompt_tokens integer not null default 0 check (prompt_tokens >= 0),
  completion_tokens integer not null default 0 check (completion_tokens >= 0),
  estimated_cost_usd numeric(10, 6) not null default 0 check (estimated_cost_usd >= 0),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists ai_usage_ledger_feature_user_created_idx
  on public.ai_usage_ledger (feature, discord_user_id, created_at desc);

create index if not exists ai_usage_ledger_created_idx
  on public.ai_usage_ledger (created_at desc);

alter table public.ai_usage_ledger enable row level security;

revoke all on table public.ai_usage_ledger from anon, authenticated;

grant select, insert, update, delete on table public.ai_usage_ledger to service_role;

/* 20261226000037_game_of_the_week.sql
   One featured Game of the Week per period, with an optional Commissioner override. */

create table if not exists public.game_of_the_week (
  dynasty_id text not null,
  season_year integer not null,
  week_index integer not null,
  game_key bigint not null,
  auto_game_key bigint,
  selection_tier text not null check (selection_tier in ('coach_vs_coach', 'ranked_vs_ranked', 'member_game')),
  selection_reason text not null default '',
  commissioner_override boolean not null default false,
  overridden_by text,
  overridden_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (dynasty_id, season_year, week_index)
);

alter table public.game_of_the_week enable row level security;

revoke all on table public.game_of_the_week from anon, authenticated;

grant select, insert, update, delete on table public.game_of_the_week to service_role;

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

create table if not exists public.rivalry_renames (
  rivalry_key text primary key,
  rivalry_name text,
  trophy_name text,
  updated_by text,
  updated_at timestamptz not null default now()
);

alter table public.rivalry_renames enable row level security;
revoke all on table public.rivalry_renames from anon, authenticated;
grant select, insert, update, delete on table public.rivalry_renames to service_role;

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

/*
  20261231000041_blitz_rushmore.sql
  Mount Rushmore results for the Blitz Room. One row per delivered Rushmore episode:
  the topic, the code lottery order, and the winner Dev declared, or null when the
  writer left the winner tag out or wrote an invalid one.
*/

create table if not exists public.dynasty_blitz_rushmore (
  id uuid primary key default gen_random_uuid(),
  episode_id uuid references public.dynasty_blitz_episodes (id),
  league_id text,
  topic text,
  lottery_order text[],
  winner text null,
  created_at timestamptz default now()
);

alter table public.dynasty_blitz_rushmore enable row level security;

revoke all on table public.dynasty_blitz_rushmore from anon, authenticated;

grant select, insert, update, delete on table public.dynasty_blitz_rushmore to service_role;

/* AI usage tracking and Project Fund ledger. */

alter table public.ai_usage_ledger
  add column if not exists kind text not null default 'legacy',
  add column if not exists provider text not null default 'xai',
  add column if not exists cached_tokens integer,
  add column if not exists reasoning_tokens integer,
  add column if not exists extra_reasoning_tokens integer not null default 0,
  add column if not exists voice text,
  add column if not exists characters integer,
  add column if not exists audio_seconds numeric(10, 3),
  add column if not exists image_count integer,
  add column if not exists period_key text,
  add column if not exists advance_id text,
  add column if not exists provider_cost_usd numeric(12, 6),
  add column if not exists cost_status text not null default 'legacy',
  add column if not exists status text not null default 'ok',
  add column if not exists pricing_version text,
  add column if not exists counts_toward_cap boolean not null default false;

alter table public.ai_usage_ledger
  drop constraint if exists ai_usage_ledger_kind_check,
  drop constraint if exists ai_usage_ledger_cost_status_check,
  drop constraint if exists ai_usage_ledger_status_check,
  drop constraint if exists ai_usage_ledger_cached_tokens_check,
  drop constraint if exists ai_usage_ledger_reasoning_tokens_check,
  drop constraint if exists ai_usage_ledger_extra_reasoning_tokens_check,
  drop constraint if exists ai_usage_ledger_characters_check,
  drop constraint if exists ai_usage_ledger_audio_seconds_check,
  drop constraint if exists ai_usage_ledger_image_count_check,
  drop constraint if exists ai_usage_ledger_provider_cost_usd_check;

alter table public.ai_usage_ledger
  add constraint ai_usage_ledger_kind_check check (kind in ('legacy', 'text', 'image', 'image_edit', 'tts', 'quota')),
  add constraint ai_usage_ledger_cost_status_check check (cost_status in ('legacy', 'estimated', 'unknown', 'failed')),
  add constraint ai_usage_ledger_status_check check (status in ('ok', 'error', 'timeout')),
  add constraint ai_usage_ledger_cached_tokens_check check (cached_tokens is null or cached_tokens >= 0),
  add constraint ai_usage_ledger_reasoning_tokens_check check (reasoning_tokens is null or reasoning_tokens >= 0),
  add constraint ai_usage_ledger_extra_reasoning_tokens_check check (extra_reasoning_tokens >= 0),
  add constraint ai_usage_ledger_characters_check check (characters is null or characters >= 0),
  add constraint ai_usage_ledger_audio_seconds_check check (audio_seconds is null or audio_seconds >= 0),
  add constraint ai_usage_ledger_image_count_check check (image_count is null or image_count >= 0),
  add constraint ai_usage_ledger_provider_cost_usd_check check (provider_cost_usd is null or provider_cost_usd >= 0);

create index if not exists ai_usage_ledger_dynasty_period_idx
  on public.ai_usage_ledger (dynasty_id, period_key);

alter table public.ai_usage_ledger enable row level security;
revoke all on table public.ai_usage_ledger from anon, authenticated;
grant select, insert, update, delete on table public.ai_usage_ledger to service_role;

/* Existing Portal Scout rows stay legacy and count toward the daily cap.
   January 2027 grok-4.3 rows with zero stored cost are priced at standard grok-4.3 rates. */
update public.ai_usage_ledger
set counts_toward_cap = true
where feature = 'portal_scout';

update public.ai_usage_ledger
set estimated_cost_usd = round(((prompt_tokens * 1.25) + (completion_tokens * 2.50)) / 1000000.0, 6),
    pricing_version = '2027-01-02'
where feature = 'portal_scout'
  and model = 'grok-4.3'
  and estimated_cost_usd = 0
  and created_at >= ('2027-01-01'::timestamp at time zone 'America/New_York')
  and created_at < ('2027-02-01'::timestamp at time zone 'America/New_York');

create table if not exists public.project_fund_ledger (
  id bigint generated always as identity primary key,
  entry_date date not null,
  entry_kind text not null default 'contribution' check (entry_kind in ('contribution', 'expense')),
  contributor_type text check (contributor_type in ('donor', 'owner')),
  contributor_name text,
  category text,
  amount_usd numeric(12, 2) not null check (amount_usd > 0),
  note text,
  source_key text unique,
  created_at timestamptz not null default now(),
  constraint project_fund_ledger_contribution_check check (
    entry_kind <> 'contribution' or contributor_type is not null
  ),
  constraint project_fund_ledger_expense_check check (
    entry_kind <> 'expense' or (category is not null and contributor_type is null)
  )
);

alter table public.project_fund_ledger enable row level security;
revoke all on table public.project_fund_ledger from anon, authenticated;
grant select, insert, update, delete on table public.project_fund_ledger to service_role;

create table if not exists public.project_fund_recurring (
  name text primary key,
  entry_kind text not null check (entry_kind in ('contribution', 'expense')),
  contributor_type text check (contributor_type in ('donor', 'owner')),
  category text,
  amount_usd numeric(12, 2) not null check (amount_usd > 0),
  day_of_month integer not null check (day_of_month between 1 and 31),
  start_date date not null,
  end_date date,
  active boolean not null default true,
  constraint project_fund_recurring_contribution_check check (
    entry_kind <> 'contribution' or contributor_type is not null
  ),
  constraint project_fund_recurring_expense_check check (
    entry_kind <> 'expense' or (category is not null and contributor_type is null)
  )
);

alter table public.project_fund_recurring enable row level security;
revoke all on table public.project_fund_recurring from anon, authenticated;
grant select, insert, update, delete on table public.project_fund_recurring to service_role;

insert into public.project_fund_recurring
  (name, entry_kind, contributor_type, category, amount_usd, day_of_month, start_date, end_date, active)
values
  ('dynasty_api', 'expense', null, 'Dynasty API', 12.00, 23, '2026-12-23', null, true),
  ('grok_premium', 'contribution', 'owner', null, 32.26, 9, '2026-12-09', null, true)
on conflict (name) do nothing;

create or replace view public.ai_usage_daily as
select
  (created_at at time zone 'America/New_York')::date as usage_date,
  feature,
  count(*) as calls,
  coalesce(sum(prompt_tokens + completion_tokens + extra_reasoning_tokens), 0) as tokens,
  coalesce(sum(characters), 0) as characters,
  coalesce(sum(estimated_cost_usd), 0) as cost_usd
from public.ai_usage_ledger
where kind <> 'quota'
group by 1, 2;

revoke all on table public.ai_usage_daily from anon, authenticated;
grant select on table public.ai_usage_daily to service_role;

create or replace function public.ai_usage_monthly(p_month text default null) returns jsonb
language plpgsql stable set search_path = public, pg_temp as $fn$
declare m date; a timestamptz; b timestamptz; result jsonb;
begin
  if p_month is null then
    m := (date_trunc('month', now() at time zone 'America/New_York') - interval '1 month')::date;
  else
    if p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then raise exception 'Month must be YYYY-MM'; end if;
    m := to_date(p_month || '-01', 'YYYY-MM-DD');
  end if;
  a := m::timestamp at time zone 'America/New_York';
  b := (m + interval '1 month')::timestamp at time zone 'America/New_York';
  with u as (select * from public.ai_usage_ledger where created_at >= a and created_at < b and kind <> 'quota'), f as (
    select feature, count(*) as calls, sum(prompt_tokens) as input_tokens, sum(completion_tokens) as output_tokens,
      sum(cached_tokens) as cached_tokens, sum(reasoning_tokens) as reasoning_tokens,
      sum(prompt_tokens + completion_tokens + extra_reasoning_tokens) as total_tokens, sum(estimated_cost_usd) as cost_usd
    from u group by feature
  ), v as (select provider, sum(characters) as characters, sum(audio_seconds) as audio_seconds, sum(estimated_cost_usd) as cost_usd from u where kind = 'tts' group by provider)
  select jsonb_build_object(
    'month', to_char(m, 'YYYY-MM'), 'timezone', 'America/New_York',
    'features', coalesce((select jsonb_agg(to_jsonb(f) order by f.cost_usd desc, f.feature) from f), '[]'::jsonb),
    'voice', jsonb_build_object(
      'cost_usd', coalesce((select sum(cost_usd) from v), 0),
      'providers', coalesce((select jsonb_agg(to_jsonb(v) order by v.provider) from v), '[]'::jsonb)),
    'total', (select jsonb_build_object('calls', count(*), 'input_tokens', coalesce(sum(prompt_tokens),0),
      'output_tokens', coalesce(sum(completion_tokens),0), 'cached_tokens', coalesce(sum(cached_tokens),0),
      'reasoning_tokens', coalesce(sum(reasoning_tokens),0),
      'total_tokens', coalesce(sum(prompt_tokens + completion_tokens + extra_reasoning_tokens),0),
      'cost_usd', coalesce(sum(estimated_cost_usd),0),
      'unknown_cost_calls', count(*) filter (where cost_status = 'unknown'),
      'provider_reported_cost_usd', sum(provider_cost_usd),
      'provider_reported_calls', count(provider_cost_usd)) from u)
  ) into result;
  return result; end $fn$;

create or replace function public.project_fund_monthly(p_month text default null) returns jsonb
language plpgsql volatile set search_path = public, pg_temp as $fn$
declare m date; month_cursor date; due date; rec record;
begin
  if p_month is null then
    m := (date_trunc('month', now() at time zone 'America/New_York') - interval '1 month')::date;
  else
    if p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then raise exception 'Month must be YYYY-MM'; end if;
    m := to_date(p_month || '-01', 'YYYY-MM-DD');
  end if;

  for rec in
    select * from public.project_fund_recurring where active
  loop
    month_cursor := date_trunc('month', rec.start_date)::date;
    while month_cursor <= m loop
      due := month_cursor + (least(rec.day_of_month, extract(day from (month_cursor + interval '1 month' - interval '1 day'))::integer) - 1);
      if due >= rec.start_date and (rec.end_date is null or due <= rec.end_date) and due <= (now() at time zone 'America/New_York')::date then
        insert into public.project_fund_ledger (
          entry_date, entry_kind, contributor_type, category, amount_usd, note, source_key
        ) values (
          due,
          rec.entry_kind,
          rec.contributor_type,
          rec.category,
          rec.amount_usd,
          'Recurring ' || rec.name,
          'recurring:' || rec.name || ':' || to_char(month_cursor, 'YYYY-MM')
        )
        on conflict (source_key) do nothing;
      end if;
      month_cursor := (month_cursor + interval '1 month')::date;
    end loop;
  end loop;

  return (
    with f as (select coalesce(sum(amount_usd) filter (where entry_kind = 'contribution' and contributor_type = 'donor'),0) as donor,
        coalesce(sum(amount_usd) filter (where entry_kind = 'contribution' and contributor_type = 'owner'),0) as owner,
        coalesce(sum(amount_usd) filter (where entry_kind = 'expense'),0) as expenses
      from public.project_fund_ledger), ai as (select coalesce(sum(estimated_cost_usd),0) as cost from public.ai_usage_ledger where kind <> 'quota')
    select jsonb_build_object(
      'donor_funds', jsonb_build_object('total_usd', f.donor, 'donor_names', coalesce((
        select jsonb_agg(d.name order by d.name)
        from (select distinct coalesce(contributor_name,'Unnamed donor') as name
          from public.project_fund_ledger where entry_kind = 'contribution' and contributor_type = 'donor') d), '[]'::jsonb)),
      'owner_out_of_pocket_usd', f.owner,
      'manual_expenses_usd', f.expenses,
      'donor_balance_before_tracked_ai_usd', f.donor - f.expenses,
      'tracked_ai_all_time_usd', ai.cost,
      'estimated_donor_balance_usd', f.donor - f.expenses - ai.cost,
      'ai_usage', public.ai_usage_monthly(p_month)
    ) from f cross join ai
  );
end $fn$;

revoke all on function public.ai_usage_monthly(text) from public, anon, authenticated;
revoke all on function public.project_fund_monthly(text) from public, anon, authenticated;
grant execute on function public.ai_usage_monthly(text) to service_role;
grant execute on function public.project_fund_monthly(text) to service_role;
