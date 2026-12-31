/*
  20261231000041_blitz_rushmore.sql
  Mount Rushmore results for the Blitz Room. One row per delivered Rushmore episode:
  the topic, the code lottery order, and the winner Dev declared, or null when the
  writer left the winner tag out or wrote an invalid one.
*/

create table if not exists public.dynasty_blitz_rushmore (
  id uuid primary key default gen_random_uuid(),
  episode_id uuid references public.dynasty_blitz_episodes (id),
  league_id text,
  topic text,
  lottery_order text[],
  winner text null,
  created_at timestamptz default now()
);

alter table public.dynasty_blitz_rushmore enable row level security;

revoke all on table public.dynasty_blitz_rushmore from anon, authenticated;

grant select, insert, update, delete on table public.dynasty_blitz_rushmore to service_role;
