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
    return query select v_previous_period_key, v_previous_week, false, false,
      current_state.dynasty_id, current_state.current_week, current_state.deadline,
      current_state.week_started_at, current_state.game_schedule,
      current_state.game_schedule_updated_at, current_state.api_period_key;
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

  return query select v_previous_period_key, v_previous_week,
    v_previous_period_key is null,
    v_previous_period_key is not null and v_previous_period_key is distinct from p_period_key,
    current_state.dynasty_id, current_state.current_week, current_state.deadline,
    current_state.week_started_at, current_state.game_schedule,
    current_state.game_schedule_updated_at, current_state.api_period_key;
end;
$$;
