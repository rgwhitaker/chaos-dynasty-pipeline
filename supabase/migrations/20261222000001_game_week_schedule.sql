-- Older cycles have no reliable start time. The next advance or /set-week
-- establishes one; never infer it from a manually overridable deadline.
alter table public.dynasty_state
  add column if not exists week_started_at timestamptz,
  add column if not exists game_schedule jsonb not null default '{}'::jsonb,
  add column if not exists game_schedule_updated_at timestamptz;

alter table public.bot_state
  add column if not exists early_advance_notice jsonb;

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
