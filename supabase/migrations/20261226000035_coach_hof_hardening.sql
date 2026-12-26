/* Coach profiles, avatars and Hall of Fame hardening.
   1. Revoke anon and authenticated access on the four coach and Hall of Fame tables.
   2. Block deletes on coaches so Hall of Fame plaques, tenures and avatars are never cascaded away. */

revoke all on table public.coaches from anon, authenticated;
revoke all on table public.coach_tenures from anon, authenticated;
revoke all on table public.coach_avatar_generations from anon, authenticated;
revoke all on table public.hall_of_fame_inductees from anon, authenticated;

create or replace function public.prevent_coaches_delete()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  raise exception 'Deleting rows from coaches is blocked so Hall of Fame history is preserved.';
end;
$$;

drop trigger if exists coaches_block_delete on public.coaches;
create trigger coaches_block_delete
  before delete on public.coaches
  for each row
  execute function public.prevent_coaches_delete();

drop trigger if exists coaches_block_truncate on public.coaches;
create trigger coaches_block_truncate
  before truncate on public.coaches
  for each statement
  execute function public.prevent_coaches_delete();
