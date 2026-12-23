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
  over_under numeric(4,1) not null,
  picked_side text not null check (picked_side in ('home', 'away')),
  picked_ou text not null check (picked_ou in ('over', 'under')),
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
