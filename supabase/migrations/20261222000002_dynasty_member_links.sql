create table if not exists public.dynasty_member_links (
  discord_user_id text primary key,
  league_id integer not null,
  member_user_id integer not null,
  team_key integer not null,
  updated_at timestamptz not null default now(),
  unique (league_id, member_user_id)
);

alter table public.dynasty_member_links enable row level security;
