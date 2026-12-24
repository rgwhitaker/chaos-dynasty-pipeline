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
