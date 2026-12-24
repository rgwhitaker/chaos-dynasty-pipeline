/* DBM-38: Allow nullable totals on dynasty_blitz_pvp_picks when no real Over/Under signal exists */

alter table public.dynasty_blitz_pvp_picks
  alter column over_under drop not null;

alter table public.dynasty_blitz_pvp_picks
  alter column picked_ou drop not null;
