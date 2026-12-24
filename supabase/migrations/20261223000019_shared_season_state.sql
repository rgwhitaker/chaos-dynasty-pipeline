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
