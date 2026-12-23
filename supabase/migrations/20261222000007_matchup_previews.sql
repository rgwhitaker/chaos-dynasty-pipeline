create table if not exists public.matchup_previews (
  id text primary key,
  dynasty_id text not null default 'default',
  season integer not null,
  week integer not null,
  home_team_key integer not null,
  away_team_key integer not null,
  home_team text not null,
  away_team text not null,
  projection jsonb not null,
  head_to_head jsonb,
  generated_at timestamptz not null default now()
);

create index if not exists matchup_previews_dynasty_week_idx
  on public.matchup_previews (dynasty_id, season, week, generated_at desc);

alter table public.matchup_previews enable row level security;
grant select, insert, update, delete on public.matchup_previews to service_role;
