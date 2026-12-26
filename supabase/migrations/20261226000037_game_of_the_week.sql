/* 20261226000037_game_of_the_week.sql
   One featured Game of the Week per period, with an optional Commissioner override. */

create table if not exists public.game_of_the_week (
  dynasty_id text not null,
  season_year integer not null,
  week_index integer not null,
  game_key bigint not null,
  auto_game_key bigint,
  selection_tier text not null check (selection_tier in ('coach_vs_coach', 'ranked_vs_ranked', 'member_game')),
  selection_reason text not null default '',
  commissioner_override boolean not null default false,
  overridden_by text,
  overridden_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (dynasty_id, season_year, week_index)
);

alter table public.game_of_the_week enable row level security;

revoke all on table public.game_of_the_week from anon, authenticated;

grant select, insert, update, delete on table public.game_of_the_week to service_role;
