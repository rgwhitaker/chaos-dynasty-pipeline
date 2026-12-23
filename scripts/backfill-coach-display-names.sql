-- Idempotent backfill for the 6 currently registered coaches (league 5659488).
-- Run manually against live Supabase AFTER migration 20261223000013 is applied.
-- Only fills rows that have no display name yet; never overwrites a manual change.
-- JPATT is intentionally excluded until registered in-game.
update public.dynasty_member_links as l
set display_name = v.display_name,
    updated_at   = now()
from (values
  (169583228::bigint,    'Rob'),    -- RibFalcon, Alabama
  (169580312::bigint,    'Al'),     -- Alonius38, Oregon
  (1005453896963::bigint,'Tony'),   -- vAutoBoard, Clemson
  (246579300::bigint,    'Kevin'),  -- Buckeye3333, Ohio State
  (2000474752::bigint,   'Grice'),  -- Dodgerblue2544, Miami
  (170550045::bigint,    'Derek')   -- HookJamORWeasel, Georgia
) as v(member_user_id, display_name)
where l.league_id = 5659488
  and l.member_user_id = v.member_user_id
  and l.display_name is null;

-- Verify (expect 6 rows with the names above):
select member_user_id, team_key, display_name
from public.dynasty_member_links
where league_id = 5659488
order by member_user_id;
