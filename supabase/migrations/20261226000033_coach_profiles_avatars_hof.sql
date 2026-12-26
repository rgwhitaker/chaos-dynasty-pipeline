/* Canonical Coach Profiles, AI Coach Avatars, and Cross-Version Chaos Hall of Fame.
   These tables live outside dynasty-scoped tables so coach identities, tenure histories,
   avatars, and Hall of Fame plaques persist across July 2027 wipes and future CFB versions. */

create table if not exists public.coaches (
  id uuid primary key default gen_random_uuid(),
  discord_user_id text not null unique,
  slug text not null unique,
  display_name text not null,
  gamertag text,
  avatar_url text,
  avatar_storage_path text,
  avatar_updated_at timestamptz,
  bio text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.coach_tenures (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.coaches(id) on delete cascade,
  game_version text not null,
  dynasty_id text not null,
  league_id integer,
  member_user_id bigint,
  team_key integer,
  school_name text not null,
  school_slug text,
  start_season_year integer not null,
  end_season_year integer,
  is_active boolean not null default true,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (coach_id, game_version, dynasty_id, school_name, start_season_year)
);

create index if not exists idx_coach_tenures_coach_active
  on public.coach_tenures (coach_id, is_active desc, start_season_year desc);

create index if not exists idx_coach_tenures_league_member
  on public.coach_tenures (league_id, member_user_id);

create table if not exists public.coach_avatar_generations (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.coaches(id) on delete cascade,
  requested_by_discord_id text not null,
  source_storage_path text,
  status text not null default 'generated'
    check (status in ('generated', 'selected', 'discarded', 'failed')),
  model text not null,
  approach text not null
    check (approach in ('image_edit', 'vision_fallback')),
  options_json jsonb not null default '[]'::jsonb,
  selected_index integer,
  image_count integer not null default 0,
  estimated_cost_usd numeric(8,4) not null default 0,
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_coach_avatar_generations_rate_limit
  on public.coach_avatar_generations (coach_id, created_at desc);

create table if not exists public.hall_of_fame_inductees (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.coaches(id) on delete cascade,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected')),
  source text not null default 'auto_proposal'
    check (source in ('auto_proposal', 'commissioner_manual')),
  game_version text not null,
  dynasty_id text,
  season_year integer,
  years_label text not null,
  schools_json jsonb not null default '[]'::jsonb,
  criterion_key text not null,
  criterion_label text not null,
  headline text not null,
  achievements_json jsonb not null default '[]'::jsonb,
  citation text,
  snapshot_avatar_url text,
  snapshot_display_name text not null,
  proposed_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by_discord_id text,
  review_note text,
  idempotency_key text unique
);

create index if not exists idx_hof_inductees_status_version
  on public.hall_of_fame_inductees (status, game_version, proposed_at desc);

alter table public.coaches enable row level security;
alter table public.coach_tenures enable row level security;
alter table public.coach_avatar_generations enable row level security;
alter table public.hall_of_fame_inductees enable row level security;

grant select, insert, update, delete on
  public.coaches,
  public.coach_tenures,
  public.coach_avatar_generations,
  public.hall_of_fame_inductees
  to service_role;

/* Create storage buckets: private for uploaded source photos, public for chosen 512px WebP avatars. */
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('coach-avatar-sources', 'coach-avatar-sources', false, 6291456, array['image/jpeg', 'image/png', 'image/webp']),
  ('coach-avatars', 'coach-avatars', true, 2097152, array['image/webp', 'image/png', 'image/jpeg'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

/* Seed canonical coaches for the 7 league members (pc-sync-01 is never a coach). */
insert into public.coaches (discord_user_id, slug, display_name, gamertag)
values
  ('223514170543308800', 'rob', 'Rob', 'RibFalcon'),
  ('749815094547841034', 'al', 'Al', 'Alonius38'),
  ('1391142587934703717', 'tony', 'Tony', 'vAutoBoard'),
  ('1262477200737828877', 'kevin', 'Kevin', 'Buckeye3333'),
  ('368190541781008384', 'grice', 'Grice', 'Dodgerblue2544'),
  ('673571562334453796', 'derek', 'Derek', 'HookJamORWeasel'),
  ('356284036358078465', 'jpatt', 'JPATT', 'I Jpatt I')
on conflict (discord_user_id) do update
  set display_name = coalesce(public.coaches.display_name, excluded.display_name),
      gamertag = coalesce(public.coaches.gamertag, excluded.gamertag),
      updated_at = now();

/* Seed the 7 active CFB 27 tenures for dynasty default, league 5659488. */
with seed_tenures (discord_user_id, member_user_id, team_key, school_name, school_slug) as (
  values
    ('223514170543308800', 169583228::bigint, 832438274, 'Alabama', 'alabama'),
    ('749815094547841034', 169580312::bigint, 832438364, 'Oregon', 'oregon'),
    ('1391142587934703717', 1005453896963::bigint, 832438293, 'Clemson', 'clemson'),
    ('1262477200737828877', 246579300::bigint, 832438359, 'Ohio State', 'ohio-state'),
    ('368190541781008384', 2000474752::bigint, 832438337, 'Miami', 'miami'),
    ('673571562334453796', 170550045::bigint, 832438312, 'Georgia', 'georgia'),
    ('356284036358078465', 181907280::bigint, 832438384, 'Texas', 'texas')
)
insert into public.coach_tenures (
  coach_id, game_version, dynasty_id, league_id, member_user_id, team_key,
  school_name, school_slug, start_season_year, end_season_year, is_active
)
select
  c.id, 'CFB 27', 'default', 5659488, s.member_user_id, s.team_key,
  s.school_name, s.school_slug, 2026, null, true
from seed_tenures s
join public.coaches c on c.discord_user_id = s.discord_user_id
on conflict (coach_id, game_version, dynasty_id, school_name, start_season_year) do update
  set league_id = excluded.league_id,
      member_user_id = excluded.member_user_id,
      team_key = excluded.team_key,
      school_slug = excluded.school_slug,
      updated_at = now();
