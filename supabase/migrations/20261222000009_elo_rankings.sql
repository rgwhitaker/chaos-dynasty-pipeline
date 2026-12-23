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
