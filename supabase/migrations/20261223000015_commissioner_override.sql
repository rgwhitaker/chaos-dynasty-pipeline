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
