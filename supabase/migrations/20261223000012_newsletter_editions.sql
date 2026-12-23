-- The Daily Drive: one stored edition per league + trigger period, with a lease
-- so auto-posting never duplicates across restarts or concurrent ticks.
create table if not exists public.newsletter_editions (
  league_id integer not null,
  season integer not null,
  period_id integer not null,
  period_text text not null,
  edition_kind text not null default 'weekly' check (edition_kind in ('weekly', 'season_preview')),
  recap_season integer,
  recap_stage integer,
  recap_week integer,
  recap_label text,
  status text not null default 'generating' check (status in ('generating', 'published', 'failed')),
  trigger text not null default 'auto' check (trigger in ('auto', 'admin')),
  packet jsonb,
  editorial jsonb,
  sections jsonb,
  model text,
  headline text,
  channel_id text,
  message_id text,
  attempts integer not null default 0,
  last_error text,
  claim_token text,
  lease_until timestamptz,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (league_id, season, period_id)
);

create index if not exists newsletter_editions_published_idx
  on public.newsletter_editions (league_id, published_at desc);

alter table public.newsletter_editions enable row level security;
revoke all on table public.newsletter_editions from anon, authenticated;
grant select, insert, update, delete on public.newsletter_editions to service_role;

-- Claim: succeeds when the edition isn't published yet (or p_force, for an admin
-- regeneration) and nobody holds an unexpired lease. Creates the row if missing.
create or replace function public.claim_newsletter_edition(
  p_league_id integer, p_season integer, p_period_id integer, p_period_text text,
  p_claim_token text, p_trigger text, p_force boolean default false
) returns boolean language plpgsql security definer set search_path = public as $$
declare claimed boolean;
begin
  insert into public.newsletter_editions (league_id, season, period_id, period_text, trigger, claim_token, lease_until, attempts)
  values (p_league_id, p_season, p_period_id, p_period_text, p_trigger, p_claim_token, now() + interval '10 minutes', 1)
  on conflict (league_id, season, period_id) do update
    set claim_token = excluded.claim_token,
        lease_until = excluded.lease_until,
        status = 'generating',
        trigger = excluded.trigger,
        attempts = newsletter_editions.attempts + 1,
        updated_at = now()
    where (newsletter_editions.lease_until is null or newsletter_editions.lease_until < now())
      and (p_force or newsletter_editions.status <> 'published')
      and (p_force or newsletter_editions.attempts < 5)
  returning true into claimed;
  return coalesce(claimed, false);
end;
$$;

create or replace function public.release_newsletter_edition_claim(
  p_league_id integer, p_season integer, p_period_id integer, p_claim_token text, p_error text default null
) returns void language sql security definer set search_path = public as $$
  update public.newsletter_editions
     set claim_token = null, lease_until = null,
         status = case when published_at is null then 'failed' else 'published' end,
         last_error = p_error, updated_at = now()
   where league_id = p_league_id and season = p_season and period_id = p_period_id
     and claim_token = p_claim_token;
$$;

revoke all on function public.claim_newsletter_edition(integer, integer, integer, text, text, text, boolean) from public, anon, authenticated;
grant execute on function public.claim_newsletter_edition(integer, integer, integer, text, text, text, boolean) to service_role;
revoke all on function public.release_newsletter_edition_claim(integer, integer, integer, text, text) from public, anon, authenticated;
grant execute on function public.release_newsletter_edition_claim(integer, integer, integer, text, text) to service_role;
