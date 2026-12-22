alter table public.dynasty_state
  add column if not exists api_period_key text;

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

  if v_previous_period_key is not distinct from p_period_key then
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
    v_previous_period_key is not null,
    current_state.dynasty_id,
    current_state.current_week,
    current_state.deadline,
    current_state.week_started_at,
    current_state.game_schedule,
    current_state.game_schedule_updated_at,
    current_state.api_period_key;
end;
$$;

revoke all on function public.sync_dynasty_api_period(text, text, integer, timestamptz, timestamptz)
  from public, anon, authenticated;
grant execute on function public.sync_dynasty_api_period(text, text, integer, timestamptz, timestamptz)
  to service_role;
