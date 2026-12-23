create table if not exists public.matchup_preview_claims (
  matchup_id text primary key,
  claim_token text not null,
  lease_until timestamptz not null
);

alter table public.matchup_preview_claims enable row level security;
grant select, insert, update, delete on public.matchup_preview_claims to service_role;

create or replace function public.claim_matchup_preview(p_matchup_id text, p_claim_token text)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  claimed boolean;
begin
  insert into public.matchup_preview_claims (matchup_id, claim_token, lease_until)
  values (p_matchup_id, p_claim_token, now() + interval '10 minutes')
  on conflict (matchup_id) do update
    set claim_token = excluded.claim_token,
        lease_until = excluded.lease_until
    where matchup_preview_claims.lease_until < now()
  returning true into claimed;
  return coalesce(claimed, false);
end;
$$;

create or replace function public.release_matchup_preview_claim(p_matchup_id text, p_claim_token text)
returns void language sql security definer set search_path = public as $$
  delete from public.matchup_preview_claims
    where matchup_id = p_matchup_id and claim_token = p_claim_token;
$$;

revoke all on function public.claim_matchup_preview(text, text) from public, anon, authenticated;
grant execute on function public.claim_matchup_preview(text, text) to service_role;
revoke all on function public.release_matchup_preview_claim(text, text) from public, anon, authenticated;
grant execute on function public.release_matchup_preview_claim(text, text) to service_role;
