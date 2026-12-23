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
