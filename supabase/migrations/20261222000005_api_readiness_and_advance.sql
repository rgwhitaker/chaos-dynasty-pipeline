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

create table if not exists public.dynasty_ready_declarations (
  league_id integer not null,
  period_key text not null,
  member_user_id integer not null,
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

alter table public.dynasty_ready_declarations enable row level security;
alter table public.dynasty_early_advances enable row level security;
alter table public.dynasty_advance_notifications enable row level security;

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
