/* 20261226000034_watch_party.sql
   PvP stream viewing and Watch Party rooms: coach stream channels, live status,
   prediction poll votes, reactions, saved VODs and go live post dedupe. */

create table if not exists public.coach_stream_channels (
  dynasty_id text not null,
  discord_user_id text not null,
  platform text not null check (platform in ('twitch', 'youtube', 'kick')),
  channel_handle text not null,
  channel_url text not null,
  youtube_channel_id text,
  updated_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (dynasty_id, discord_user_id, platform)
);

create table if not exists public.coach_stream_live (
  dynasty_id text not null,
  discord_user_id text not null,
  platform text not null check (platform in ('twitch', 'youtube', 'kick')),
  is_live boolean not null default false,
  source text not null default 'manual' check (source in ('manual', 'twitch', 'youtube', 'kick')),
  title text,
  game_key bigint,
  started_at timestamptz,
  expires_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (dynasty_id, discord_user_id, platform)
);

create table if not exists public.watch_party_votes (
  dynasty_id text not null,
  game_key bigint not null,
  discord_user_id text not null,
  pick text not null check (pick in ('home', 'away')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (dynasty_id, game_key, discord_user_id)
);

create index if not exists watch_party_votes_game_idx
  on public.watch_party_votes (dynasty_id, game_key);

create table if not exists public.watch_party_reactions (
  dynasty_id text not null,
  game_key bigint not null,
  discord_user_id text not null,
  reaction text not null check (reaction in ('fire', 'eyes', 'shock', 'clap')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (dynasty_id, game_key, discord_user_id, reaction)
);

create table if not exists public.watch_party_vods (
  id uuid primary key default gen_random_uuid(),
  dynasty_id text not null,
  game_key bigint not null,
  discord_user_id text not null,
  platform text not null check (platform in ('twitch', 'youtube', 'kick')),
  vod_url text not null,
  video_id text,
  title text,
  created_at timestamptz not null default now(),
  constraint watch_party_vods_unique unique (dynasty_id, game_key, vod_url)
);

create index if not exists watch_party_vods_recent_idx
  on public.watch_party_vods (dynasty_id, created_at desc);

create table if not exists public.watch_party_live_posts (
  dynasty_id text not null,
  game_key bigint not null,
  discord_channel_id text,
  discord_message_id text,
  claimed_at timestamptz not null default now(),
  posted_at timestamptz,
  primary key (dynasty_id, game_key)
);

alter table public.coach_stream_channels enable row level security;
alter table public.coach_stream_live enable row level security;
alter table public.watch_party_votes enable row level security;
alter table public.watch_party_reactions enable row level security;
alter table public.watch_party_vods enable row level security;
alter table public.watch_party_live_posts enable row level security;

revoke all on table public.coach_stream_channels from anon, authenticated;
revoke all on table public.coach_stream_live from anon, authenticated;
revoke all on table public.watch_party_votes from anon, authenticated;
revoke all on table public.watch_party_reactions from anon, authenticated;
revoke all on table public.watch_party_vods from anon, authenticated;
revoke all on table public.watch_party_live_posts from anon, authenticated;

grant select, insert, update, delete on table public.coach_stream_channels to service_role;
grant select, insert, update, delete on table public.coach_stream_live to service_role;
grant select, insert, update, delete on table public.watch_party_votes to service_role;
grant select, insert, update, delete on table public.watch_party_reactions to service_role;
grant select, insert, update, delete on table public.watch_party_vods to service_role;
grant select, insert, update, delete on table public.watch_party_live_posts to service_role;
