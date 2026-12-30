import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

const binDir = process.env.TEST_POSTGRES_BIN;
const executable = (name) => path.join(binDir, process.platform === "win32" ? `${name}.exe` : name);
const baseline = readFileSync(new URL("../supabase/migrations/20261222000000_baseline.sql", import.meta.url), "utf8");
const gameWeek = readFileSync(new URL("../supabase/migrations/20261222000001_game_week_schedule.sql", import.meta.url), "utf8");
const dynastyMemberLinks = readFileSync(new URL("../supabase/migrations/20261222000002_dynasty_member_links.sql", import.meta.url), "utf8");
const apiWeekDetection = readFileSync(new URL("../supabase/migrations/20261222000003_api_week_detection.sql", import.meta.url), "utf8");
const apiWeekIndexAlignment = readFileSync(new URL("../supabase/migrations/20261222000004_api_week_index_alignment.sql", import.meta.url), "utf8");
const apiReadinessAndAdvance = readFileSync(new URL("../supabase/migrations/20261222000005_api_readiness_and_advance.sql", import.meta.url), "utf8");
const weekAnnouncementRetry = readFileSync(new URL("../supabase/migrations/20261222000006_week_announcement_retry.sql", import.meta.url), "utf8");
const eloRankings = readFileSync(new URL("../supabase/migrations/20261222000009_elo_rankings.sql", import.meta.url), "utf8");
const bigintMemberUserId = readFileSync(new URL("../supabase/migrations/20261223000010_bigint_member_user_id.sql", import.meta.url), "utf8");

test("migrations preserve existing data and align the calendar with API week indices", { skip: !binDir }, () => {
  const root = mkdtempSync(path.join(process.env.TEST_MIGRATION_TMPDIR || tmpdir(), "chaos-migration-"));
  const data = path.join(root, "data");
  try {
    const init = spawnSync(executable("initdb"), ["-D", data, "-U", "postgres", "--auth=trust", "--no-instructions"], {
      encoding: "utf8", timeout: 120000,
    });
    assert.equal(init.status, 0, `${init.stdout}\n${init.stderr}\n${init.error ?? ""}`);

    function sql(input, expectError = false) {
      const result = spawnSync(executable("postgres"), ["--single", "-j", "-D", data, "postgres"], {
        input: input.replace(/^[\t ]*\r?\n/gm, ""),
        encoding: "utf8", timeout: 120000, maxBuffer: 8 * 1024 * 1024,
      });
      const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
      if (expectError) {
        assert.match(output, /ERROR:\s+Existing application schema detected/);
      } else {
        assert.equal(result.status, 0, `${output}\n${result.error ?? ""}`);
        assert.doesNotMatch(output, /ERROR:|FATAL:/);
        assert.match(output, /MIGRATION_TEST_PASSED/);
      }
    }

    sql(`
      create role anon; create role authenticated; create role service_role;
      ${baseline}
      insert into public.teams(id, dynasty_id, name) values ('a', 'test', 'A'), ('b', 'test', 'B'), ('c', 'other', 'C');
      insert into public.dynasty_state(dynasty_id, current_week) values ('test', 3);
      insert into public.team_ready_states(week, team_id, is_ready) values (3, 'a', true), (3, 'b', true), (3, 'c', true);
      select 'MIGRATION_TEST_PASSED';
    `);
    sql(baseline, true);
    sql(`
      ${gameWeek}
      do $test$
      begin
        if (select count(*) from public.teams) <> 3 then raise exception 'existing teams changed'; end if;
        if (select week_started_at from public.dynasty_state where dynasty_id = 'test') is not null then
          raise exception 'existing week start was inferred';
        end if;
        perform public.set_week_game_schedule('test', 3, null, '{}'::jsonb, '{"a":"b","b":"a"}'::jsonb, array['a','b']);
        if exists (select 1 from public.team_ready_states where team_id in ('a','b')) then
          raise exception 'affected readiness was not reset';
        end if;
        if not exists (select 1 from public.team_ready_states where team_id = 'c' and is_ready) then
          raise exception 'other dynasty readiness changed';
        end if;
        begin
          perform public.set_week_game_schedule('test', 3, null, '{}'::jsonb, '{}'::jsonb, array['a']);
          raise exception 'stale schedule update was accepted';
        exception when others then
          if sqlerrm <> 'Week or schedule changed; refresh and try again' then raise; end if;
        end;
        if (select game_schedule from public.dynasty_state where dynasty_id = 'test') <> '{"a":"b","b":"a"}'::jsonb then
          raise exception 'stale update changed schedule';
        end if;
        if has_function_privilege('anon', 'public.set_week_game_schedule(text,integer,timestamptz,jsonb,jsonb,text[])', 'execute') then
          raise exception 'anonymous user can execute schedule function';
        end if;
      end;
      $test$;
      select 'MIGRATION_TEST_PASSED';
    `);
    sql(`${gameWeek}\nselect 'MIGRATION_TEST_PASSED';`);
    sql(`
      ${dynastyMemberLinks}
      ${apiWeekDetection}
      ${apiWeekIndexAlignment}
      create role migration_owner;
      grant usage, create on schema public to migration_owner;
      alter function public.sync_dynasty_api_period(text, text, integer, timestamptz, timestamptz) owner to migration_owner;
      set role migration_owner;
      do $test$
      begin
        begin
          execute 'alter function public.sync_dynasty_api_period(text, text, integer, timestamptz, timestamptz) set plpgsql.variable_conflict = ''use_column''';
        exception when insufficient_privilege then
          return;
        end;
        raise exception 'migration role unexpectedly changed the restricted setting';
      end;
      $test$;
      ${apiReadinessAndAdvance}
      ${weekAnnouncementRetry}
      reset role;
      alter role service_role bypassrls;
      set role service_role;
      select count(*) from public.claim_week_announcement('no-such-dynasty', 'test');
      reset role;
      do $test$
      declare
        sync_result record;
      begin
        select * into sync_result
          from public.sync_dynasty_api_period(
            'api-test', 'league:2027:8', 2,
            '2026-12-24T12:00:00Z', '2026-12-22T12:00:00Z'
          );
        if not sync_result.initialized or sync_result.period_changed
          or sync_result.current_week <> 2 then
          raise exception 'first API sync was not initialized silently';
        end if;
        if exists (select 1 from public.dynasty_week_announcements where dynasty_id = 'api-test') then
          raise exception 'initial sync enqueued an announcement';
        end if;

        select * into sync_result
          from public.sync_dynasty_api_period(
            'api-test', 'league:2027:8', 1,
            '2026-12-25T12:00:00Z', '2026-12-23T12:00:00Z'
          );
        if sync_result.initialized or sync_result.period_changed
          or sync_result.current_week <> 1 then
          raise exception 'same-period week-index correction changed or failed to update the period';
        end if;
        if exists (select 1 from public.dynasty_week_announcements where dynasty_id = 'api-test') then
          raise exception 'index correction enqueued an announcement';
        end if;

        select * into sync_result
          from public.sync_dynasty_api_period(
            'api-test', 'league:2027:8', 1,
            '2026-12-26T12:00:00Z', '2026-12-24T12:00:00Z'
          );
        if sync_result.period_changed
          or sync_result.week_started_at <> '2026-12-23T12:00:00Z'::timestamptz then
          raise exception 'unchanged API period reset its calendar state';
        end if;

        select * into sync_result
          from public.sync_dynasty_api_period(
            'api-test', 'league:2027:9', 2,
            '2026-12-27T12:00:00Z', '2026-12-25T12:00:00Z'
          );
        if sync_result.initialized or not sync_result.period_changed
          or sync_result.previous_week <> 1 or sync_result.current_week <> 2 then
          raise exception 'changed API period did not report the week transition';
        end if;
        if not exists (
          select 1 from public.dynasty_week_announcements
          where dynasty_id = 'api-test' and period_key = 'league:2027:9'
            and previous_week = 1 and current_week = 2 and attempts = 0
        ) then raise exception 'period change was not enqueued'; end if;
        begin
          perform public.sync_dynasty_api_period(
            'api-test', 'league:2027:10', 3,
            '2026-12-28T12:00:00Z', '2026-12-26T12:00:00Z'
          );
          raise exception 'rollback-test';
        exception when others then
          if sqlerrm <> 'rollback-test' then raise; end if;
        end;
        if exists (select 1 from public.dynasty_week_announcements where period_key = 'league:2027:10')
          or (select api_period_key from public.dynasty_state where dynasty_id = 'api-test') <> 'league:2027:9' then
          raise exception 'week sync and outbox did not roll back together';
        end if;
      end;
      $test$;
      select 'MIGRATION_TEST_PASSED';
    `);
    sql(`
      do $test$
      declare
        claimed record;
        i integer;
      begin
        if has_function_privilege('anon', 'public.claim_week_announcement(text,text)', 'execute')
          or not has_table_privilege('service_role', 'public.dynasty_week_announcements', 'select,insert,update,delete') then
          raise exception 'queue permissions are incorrect';
        end if;
        for i in 1..3 loop
          select * into claimed from public.claim_week_announcement('api-test', 'token-' || i);
          if claimed.attempts <> i or claimed.status <> 'pending' then
            raise exception 'incorrect attempt %: %', i, claimed;
          end if;
          if exists (select 1 from public.claim_week_announcement('api-test', 'other')) then
            raise exception 'active lease allowed duplicate claim';
          end if;
          if public.finish_week_announcement('api-test', 'league:2027:9', 'wrong', true) then
            raise exception 'incorrect lease token accepted';
          end if;
          if not public.finish_week_announcement('api-test', 'league:2027:9', 'token-' || i, false) then
            raise exception 'valid lease token rejected';
          end if;
          if i < 3 then
            if exists (select 1 from public.claim_week_announcement('api-test', 'early')) then
              raise exception 'retry claimed before one minute';
            end if;
            update public.dynasty_week_announcements set next_attempt_at = now() - interval '1 second'
              where dynasty_id = 'api-test';
          end if;
        end loop;
        select * into claimed from public.claim_week_announcement('api-test', 'escalation');
        if claimed.status <> 'escalating' or claimed.attempts <> 3 then
          raise exception 'third failure did not escalate';
        end if;
        perform public.finish_week_announcement('api-test', 'league:2027:9', 'escalation', false);
        if exists (select 1 from public.claim_week_announcement('api-test', 'early-dm')) then
          raise exception 'DM retry claimed before one minute';
        end if;
        update public.dynasty_week_announcements set next_attempt_at = now() - interval '1 second' where dynasty_id = 'api-test';
        perform public.claim_week_announcement('api-test', 'dm-retry');
        perform public.finish_week_announcement('api-test', 'league:2027:9', 'dm-retry', true);
        if exists (select 1 from public.claim_week_announcement('api-test', 'after-success')) then
          raise exception 'completed escalation claimed again';
        end if;
        insert into public.dynasty_week_announcements(dynasty_id, period_key, previous_week, current_week, attempts, lease_token, lease_until)
          values ('crash', '123:2027:10', 2, 3, 3, 'expired', now() - interval '1 second');
        select * into claimed from public.claim_week_announcement('crash', 'recovered');
        if claimed.status <> 'escalating' or claimed.attempts <> 3 then
          raise exception 'crashed third attempt did not escalate';
        end if;
        if public.finish_week_announcement('crash', '123:2027:10', 'expired', true) then
          raise exception 'stale lease completed';
        end if;
      end;
      $test$;
      select 'MIGRATION_TEST_PASSED';
    `);
    sql(`
      ${apiReadinessAndAdvance}
      do $test$
      begin
        if not public.claim_dynasty_advance_notification(123, '123:2033:8', 'announcement') then
          raise exception 'first claim was rejected';
        end if;
        if public.claim_dynasty_advance_notification(123, '123:2033:8', 'announcement') then
          raise exception 'active claim was duplicated';
        end if;
        update public.dynasty_advance_notifications set lease_until = now() - interval '1 minute';
        if not public.claim_dynasty_advance_notification(123, '123:2033:8', 'announcement') then
          raise exception 'expired claim was not retried';
        end if;
        update public.dynasty_advance_notifications set sent_at = now(), lease_until = null;
        if public.claim_dynasty_advance_notification(123, '123:2033:8', 'announcement') then
          raise exception 'completed notification was duplicated';
        end if;
        if has_function_privilege('anon', 'public.claim_dynasty_advance_notification(integer,text,text)', 'execute') then
          raise exception 'anonymous user can claim advance notifications';
        end if;
      end;
      $test$;
      select 'MIGRATION_TEST_PASSED';
    `);
    sql(`
      ${eloRankings}
      set role service_role;
      do $test$
      declare
        state jsonb := '{"kFactor":24,"backfilledAt":"2026-12-22T00:00:00Z","syncedSeasons":[2027],"members":[]}';
        coaches jsonb := '[{"discordUserId":"d1","memberUserId":1,"userName":"One","coachName":"Smith","confirmed":true,"active":true}]';
        games jsonb := '[{"gameKey":"schedule:2027:1","source":"schedule","season":2027,"stage":0,"week":1,"weekLabel":"Week 1","sideOne":{"team":"A","teamKey":1},"sideTwo":{"team":"B","teamKey":2},"winner":1}]';
        ratings jsonb := '[{"playerKey":"discord:d1","discordUserId":"d1","name":"Smith","rating":1512,"games":1,"wins":1,"losses":0,"ties":0}]';
        history jsonb := '[{"sequence":1,"gameKey":"schedule:2027:1","season":2027,"stage":0,"week":1,"weekLabel":"Week 1","playerKey":"discord:d1","opponentKey":"member:2","result":"win","winProbability":0.5,"ratingBefore":1500,"ratingAfter":1512}]';
        loaded jsonb;
      begin
        if public.load_elo_state(7) is not null or public.load_elo_rankings(null, 20) is not null then
          raise exception 'empty Elo state was not null';
        end if;
        if not public.commit_elo_state(7, 0, state, coaches, games, ratings, history) then
          raise exception 'first Elo commit was rejected';
        end if;
        if public.commit_elo_state(7, 0, state, '[]', '[]', '[]', '[]') then
          raise exception 'stale Elo commit was accepted';
        end if;
        if not public.commit_elo_state(7, 1, state, coaches, games, ratings, history) then
          raise exception 'second Elo commit was rejected';
        end if;
        loaded := public.load_elo_state(7);
        if loaded->'coaches' <> coaches or loaded->'games' <> games then
          raise exception 'Elo state did not round trip: %', loaded;
        end if;
        loaded := public.load_elo_rankings(null, 20);
        if (loaded->>'leagueId')::integer <> 7 or loaded->'ratings' <> ratings or loaded->'history' <> history then
          raise exception 'Elo rankings did not round trip: %', loaded;
        end if;
        if has_function_privilege('anon', 'public.commit_elo_state(integer,bigint,jsonb,jsonb,jsonb,jsonb,jsonb)', 'execute') then
          raise exception 'anonymous user can change Elo ratings';
        end if;
      end;
      $test$;
      select 'MIGRATION_TEST_PASSED';
    `);
    sql(`
      ${bigintMemberUserId}
      ${bigintMemberUserId}
      do $test$
      declare
        links_type text;
        decl_type text;
      begin
        select data_type into links_type
          from information_schema.columns
          where table_schema = 'public' and table_name = 'dynasty_member_links' and column_name = 'member_user_id';
        select data_type into decl_type
          from information_schema.columns
          where table_schema = 'public' and table_name = 'dynasty_ready_declarations' and column_name = 'member_user_id';
        if links_type <> 'bigint' or decl_type <> 'bigint' then
          raise exception 'member_user_id columns were not widened to bigint: %, %', links_type, decl_type;
        end if;
        insert into public.dynasty_member_links (discord_user_id, league_id, member_user_id, team_key)
          values ('discord-clemson', 123, 1005453896963, 145);
        insert into public.dynasty_ready_declarations (league_id, period_key, member_user_id, discord_user_id)
          values (123, '123:2027:8', 1005453896963, 'discord-clemson');
        if not exists (
          select 1 from pg_constraint
          where conrelid = 'public.dynasty_ready_declarations'::regclass and contype = 'p'
        ) or not exists (
          select 1 from pg_constraint
          where conrelid = 'public.dynasty_member_links'::regclass and contype = 'u'
        ) then
          raise exception 'PK or unique constraints missing after bigint migration';
        end if;
      end;
      $test$;
      select 'MIGRATION_TEST_PASSED';
    `);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("20261223000012_newsletter_editions.sql is present, additive, and enables RLS", () => {
  const migrationPath = path.join(process.cwd(), "supabase/migrations/20261223000012_newsletter_editions.sql");
  const sqlText = readFileSync(migrationPath, "utf8");
  assert.match(sqlText, /create table if not exists public\.newsletter_editions/i);
  assert.match(sqlText, /alter table public\.newsletter_editions enable row level security/i);
  assert.match(sqlText, /revoke all on table public\.newsletter_editions from anon, authenticated/i);
  assert.match(sqlText, /create or replace function public\.claim_newsletter_edition/i);
  assert.match(sqlText, /create or replace function public\.release_newsletter_edition_claim/i);
  assert.doesNotMatch(sqlText, /\bdrop\s+table\b/i);
});

test("20261223000013_coach_preferred_display_name.sql is additive, idempotent, schema-only, and backfill script covers 6 coaches excluding JPATT", () => {
  const sqlText = readFileSync(
    new URL("../supabase/migrations/20261223000013_coach_preferred_display_name.sql", import.meta.url),
    "utf8",
  );
  assert.match(sqlText, /alter table public\.dynasty_member_links\s+add column if not exists display_name text/i);
  assert.match(sqlText, /drop constraint if exists dynasty_member_links_display_name_check/i);
  assert.match(sqlText, /add constraint dynasty_member_links_display_name_check check/i);
  assert.match(sqlText, /char_length\(display_name\) between 1 and 32/i);
  assert.match(sqlText, /display_name !~ '\[<>@\]'/i);
  assert.doesNotMatch(sqlText, /\bupdate\s+public\.dynasty_member_links\b/i);

  const schemaText = readFileSync(new URL("../supabase/schema.sql", import.meta.url), "utf8");
  assert.match(schemaText, /display_name text,/i);

  const backfillText = readFileSync(
    new URL("../scripts/backfill-coach-display-names.sql", import.meta.url),
    "utf8",
  );
  for (const name of ["'Rob'", "'Al'", "'Tony'", "'Kevin'", "'Grice'", "'Derek'"]) {
    assert.ok(backfillText.includes(name), `Backfill script missing ${name}`);
  }
  assert.match(backfillText, /and l\.display_name is null/i);
  assert.doesNotMatch(backfillText, /'JPATT'/i);
});

test("20261223000016_discord_feedback_intake.sql creates dynasty_feedback_intake with checks, unique guard, indexes, and RLS", () => {
  const sqlText = readFileSync(
    new URL("../supabase/migrations/20261223000016_discord_feedback_intake.sql", import.meta.url),
    "utf8",
  );
  assert.match(sqlText, /create table if not exists public\.dynasty_feedback_intake/i);
  assert.match(sqlText, /discord_message_id text not null unique/i);
  assert.match(sqlText, /check \(kind in \('suggestion', 'bug'\)\)/i);
  assert.match(sqlText, /'auto_implement_commissioner', 'auto_implement_bug', 'queue_for_rob_approval'/i);
  assert.match(sqlText, /constraint dynasty_feedback_intake_tier_consistency check/i);
  assert.match(sqlText, /create index if not exists dynasty_feedback_intake_status_created_idx/i);
  assert.match(sqlText, /create index if not exists dynasty_feedback_intake_author_created_idx/i);
  assert.match(sqlText, /alter table public\.dynasty_feedback_intake enable row level security/i);
  assert.match(sqlText, /revoke all on table public\.dynasty_feedback_intake from anon, authenticated/i);
  assert.match(sqlText, /grant select, insert, update, delete on public\.dynasty_feedback_intake to service_role/i);
  assert.doesNotMatch(sqlText, /\bdrop\s+table\b/i);

  const schemaText = readFileSync(new URL("../supabase/schema.sql", import.meta.url), "utf8");
  assert.match(schemaText, /create table if not exists public\.dynasty_feedback_intake/i);
});

test("20261223000015_commissioner_override.sql is additive, updates sync_dynasty_api_period, and protects dynasty_commissioner_overrides with RLS", () => {
  const sqlText = readFileSync(
    new URL("../supabase/migrations/20261223000015_commissioner_override.sql", import.meta.url),
    "utf8",
  );
  for (const col of [
    "override_api_period_key",
    "override_week_set",
    "override_deadline_set",
    "override_paused",
    "override_by_discord_id",
    "override_at",
    "override_reason",
    "override_prev_week",
    "override_prev_deadline",
    "override_prev_started_at",
  ]) {
    assert.ok(sqlText.includes(col), `Missing column ${col} in 20261223000015_commissioner_override.sql`);
  }
  assert.match(sqlText, /create table if not exists public\.dynasty_commissioner_overrides/i);
  assert.match(sqlText, /check \(action in \('apply','pause','reset','clear','undo','expire_sync','rebind_sync'\)\)/i);
  assert.match(sqlText, /alter table public\.dynasty_commissioner_overrides enable row level security/i);
  assert.match(sqlText, /revoke all on table public\.dynasty_commissioner_overrides from anon, authenticated/i);
  assert.match(sqlText, /grant select, insert on public\.dynasty_commissioner_overrides to service_role/i);
  assert.match(sqlText, /create or replace function public\.sync_dynasty_api_period/i);
  assert.match(sqlText, /create or replace function public\.apply_commissioner_override/i);
  assert.match(sqlText, /create or replace function public\.clear_commissioner_override/i);
  assert.match(sqlText, /create or replace function public\.undo_commissioner_override/i);
  assert.doesNotMatch(sqlText, /\bdrop\s+table\b/i);

  const schemaText = readFileSync(new URL("../supabase/schema.sql", import.meta.url), "utf8");
  assert.match(schemaText, /create table if not exists public\.dynasty_commissioner_overrides/i);
  assert.match(schemaText, /override_paused boolean not null default false/i);
});

test("20261223000017_league_record_book.sql is additive, enables RLS, defines claim/complete/release RPCs, and has zero double-hyphen comments", () => {
  const sqlText = readFileSync(
    new URL("../supabase/migrations/20261223000017_league_record_book.sql", import.meta.url),
    "utf8",
  );
  assert.match(sqlText, /create table if not exists public\.league_records/i);
  assert.match(sqlText, /create table if not exists public\.league_record_events/i);
  assert.match(sqlText, /create table if not exists public\.league_record_sync_state/i);
  assert.match(sqlText, /alter table public\.league_records enable row level security/i);
  assert.match(sqlText, /alter table public\.league_record_events enable row level security/i);
  assert.match(sqlText, /alter table public\.league_record_sync_state enable row level security/i);
  assert.match(sqlText, /revoke all on table public\.league_records, public\.league_record_events, public\.league_record_sync_state\s+from anon, authenticated/i);
  assert.match(sqlText, /grant select, insert, update, delete on public\.league_records, public\.league_record_events, public\.league_record_sync_state\s+to service_role/i);
  assert.match(sqlText, /create or replace function public\.claim_record_alert/i);
  assert.match(sqlText, /create or replace function public\.complete_record_alert/i);
  assert.match(sqlText, /create or replace function public\.release_record_alert/i);
  assert.doesNotMatch(sqlText, /\bdrop\s+table\b/i);
  assert.doesNotMatch(sqlText, /--/);
  assert.doesNotMatch(sqlText, /\u2014/);

  const schemaText = readFileSync(new URL("../supabase/schema.sql", import.meta.url), "utf8");
  assert.match(schemaText, /create table if not exists public\.league_records/i);
  assert.match(schemaText, /create table if not exists public\.league_record_events/i);
  assert.match(schemaText, /create table if not exists public\.league_record_sync_state/i);
});

test("20261223000018_chaos_blitz_room.sql is additive, enables RLS, defines RPCs, storage bucket, shared view, and has zero double-hyphen comments or em dashes", () => {
  const sqlText = readFileSync(
    new URL("../supabase/migrations/20261223000018_chaos_blitz_room.sql", import.meta.url),
    "utf8",
  );
  for (const tbl of [
    "dynasty_blitz_episodes",
    "dynasty_blitz_pvp_picks",
    "dynasty_blitz_xposts",
    "dynasty_blitz_episode_memory",
    "dynasty_blitz_narratives",
    "dynasty_blitz_host_takes",
  ]) {
    assert.match(sqlText, new RegExp("create table if not exists public\\." + tbl, "i"));
    assert.match(sqlText, new RegExp("alter table public\\." + tbl + " enable row level security", "i"));
  }
  for (const fn of [
    "enqueue_blitz_episode",
    "claim_blitz_episode",
    "finish_blitz_episode",
    "claim_blitz_xpost",
    "complete_blitz_xpost",
    "release_blitz_xpost",
  ]) {
    assert.match(sqlText, new RegExp("create or replace function public\\." + fn, "i"));
  }
  assert.match(sqlText, /chaos-blitz-room-episodes/i);
  assert.match(sqlText, /create or replace view public\.dynasty_commentary_posts/i);
  assert.doesNotMatch(sqlText, /\bdrop\s+table\b/i);
  assert.doesNotMatch(sqlText, /-{2}/);
  assert.doesNotMatch(sqlText, /\u2014/);

  const schemaText = readFileSync(new URL("../supabase/schema.sql", import.meta.url), "utf8");
  assert.match(schemaText, /create table if not exists public\.dynasty_blitz_episodes/i);
  assert.match(schemaText, /create table if not exists public\.dynasty_blitz_episode_memory/i);
  assert.match(schemaText, /create or replace view public\.dynasty_commentary_posts/i);
});

test("20261223000019_shared_season_state.sql defines RLS, service_role grants, single-active index, RPC, and idempotent backfill", () => {
  const sql = readFileSync(
    new URL("../supabase/migrations/20261223000019_shared_season_state.sql", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(sql, /\u002d\u002d/, "SQL must use block comments only, zero double hyphens");
  assert.doesNotMatch(sql, /\u2014/, "SQL must contain zero em dashes");
  assert.match(sql, /create table if not exists public\.dynasty_seasons/i);
  assert.match(sql, /create table if not exists public\.dynasty_season_state/i);
  assert.match(sql, /create table if not exists public\.dynasty_season_transitions/i);
  assert.match(sql, /create unique index if not exists dynasty_seasons_one_active_idx/i);
  assert.match(sql, /alter table public\.dynasty_seasons enable row level security/i);
  assert.match(sql, /alter table public\.dynasty_season_state enable row level security/i);
  assert.match(sql, /alter table public\.dynasty_season_transitions enable row level security/i);
  assert.match(sql, /to service_role/i);
  assert.match(sql, /create or replace function public\.apply_season_transition/i);
  assert.match(sql, /on conflict \(dynasty_id, season_year\) do nothing/i);
});

test("20261223000020_instant_sync_and_organic_pacing.sql is additive, enables RLS, defines RPCs, grants service_role only, and has zero double hyphens or em dashes", () => {
  const sqlText = readFileSync(
    new URL("../supabase/migrations/20261223000020_instant_sync_and_organic_pacing.sql", import.meta.url),
    "utf8",
  );
  for (const tbl of [
    "dynasty_instant_advance_checks",
    "dynasty_week_sync_gates",
    "dynasty_scheduled_drops",
  ]) {
    assert.match(sqlText, new RegExp("create table if not exists public\\." + tbl, "i"));
    assert.match(sqlText, new RegExp("alter table public\\." + tbl + " enable row level security", "i"));
    assert.match(sqlText, new RegExp("grant select, insert, update, delete on public\\." + tbl + " to service_role", "i"));
  }
  for (const fn of [
    "claim_instant_advance_check",
    "finish_instant_advance_check",
    "upsert_week_sync_gate",
    "cancel_stale_scheduled_drops",
    "claim_scheduled_drop",
    "finish_scheduled_drop",
    "release_week_announcement",
  ]) {
    assert.match(sqlText, new RegExp("create or replace function public\\." + fn, "i"));
    assert.match(sqlText, new RegExp("revoke all on function public\\." + fn, "i"));
    assert.match(sqlText, new RegExp("grant execute on function public\\." + fn, "i"));
  }
  assert.doesNotMatch(sqlText, /\bdrop\s+table\b/i);
  assert.doesNotMatch(sqlText, new RegExp("\\u002d\\u002d"));
  assert.doesNotMatch(sqlText, /\u2014/);

  const schemaText = readFileSync(new URL("../supabase/schema.sql", import.meta.url), "utf8");
  assert.match(schemaText, /create table if not exists public\.dynasty_instant_advance_checks/i);
  assert.match(schemaText, /create table if not exists public\.dynasty_week_sync_gates/i);
  assert.match(schemaText, /create table if not exists public\.dynasty_scheduled_drops/i);
});

test("release_week_announcement targets public.dynasty_week_announcements without updated_at", () => {
  for (const rel of [
    "supabase/migrations/20261223000020_instant_sync_and_organic_pacing.sql",
    "supabase/schema.sql",
  ]) {
    const sql = readFileSync(new URL("../" + rel, import.meta.url), "utf8");
    const fnMatch = sql.match(/create or replace function public\.release_week_announcement[\s\S]*?\$\$;/i);
    assert.ok(fnMatch, "release_week_announcement function not found in " + rel);
    const fnBody = fnMatch[0];
    assert.match(fnBody, /update\s+public\.dynasty_week_announcements/i);
    assert.doesNotMatch(fnBody, /update\s+public\.week_announcements\b/i);
    assert.doesNotMatch(fnBody, /\bupdated_at\b/i);
    assert.match(fnBody, /case\s+when\s+status\s*=\s*'pending'/i);
  }
});

test("20261223000022_admin_engineering_board.sql creates dynasty_engineering_tasks with RLS, six statuses, and RPCs", () => {
  const sqlText = readFileSync(
    new URL("../supabase/migrations/20261223000022_admin_engineering_board.sql", import.meta.url),
    "utf8",
  );
  assert.match(sqlText, /create table if not exists public\.dynasty_engineering_tasks/i);
  assert.match(sqlText, /alter table public\.dynasty_engineering_tasks enable row level security/i);
  assert.match(sqlText, /revoke all on table public\.dynasty_engineering_tasks from public, anon, authenticated/i);
  assert.match(sqlText, /grant select, insert, update, delete on table public\.dynasty_engineering_tasks to service_role/i);
  assert.match(
    sqlText,
    /'backlog',\s*'active_kickoff',\s*'in_progress',\s*'in_review',\s*'waiting_on_rob',\s*'done'/,
  );
  for (const fn of ["reorder_engineering_tasks", "claim_engineering_kickoff"]) {
    assert.match(sqlText, new RegExp("create or replace function public\\." + fn, "i"));
    assert.match(sqlText, new RegExp("revoke all on function public\\." + fn, "i"));
    assert.match(sqlText, new RegExp("grant execute on function public\\." + fn, "i"));
  }
  assert.doesNotMatch(sqlText, /\bdrop\s+table\b/i);
  assert.doesNotMatch(sqlText, new RegExp("\\u002d\\u002d"));
  assert.doesNotMatch(sqlText, /[\u2013\u2014]/);

  const schemaText = readFileSync(new URL("../supabase/schema.sql", import.meta.url), "utf8");
  assert.match(schemaText, /create table if not exists public\.dynasty_engineering_tasks/i);
  assert.match(schemaText, /create or replace function public\.reorder_engineering_tasks/i);
  assert.match(schemaText, /create or replace function public\.claim_engineering_kickoff/i);
});

test("20261223000021_blitz_nullable_totals.sql is additive, idempotent, drops not null on over_under and picked_ou, and has zero double hyphens or em dashes", () => {
  const sql = readFileSync(
    new URL("../supabase/migrations/20261223000021_blitz_nullable_totals.sql", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(sql, /\u002d\u002d/, "SQL must use block comments only, zero double hyphens");
  assert.doesNotMatch(sql, /\u2014/, "SQL must contain zero em dashes");
  assert.match(sql, /alter table public\.dynasty_blitz_pvp_picks\s+alter column over_under drop not null/i);
  assert.match(sql, /alter table public\.dynasty_blitz_pvp_picks\s+alter column picked_ou drop not null/i);
  assert.doesNotMatch(sql, /\bdrop\s+table\b/i);

  const schemaText = readFileSync(new URL("../supabase/schema.sql", import.meta.url), "utf8");
  assert.match(schemaText, /over_under numeric\(4,1\),/i);
  assert.match(schemaText, /picked_ou text check \(picked_ou in \('over', 'under'\)\),/i);
});

test("20261223000023_cfb_precalculated_analytics.sql creates 5 RLS service_role tables, revokes anon/authenticated, has zero double hyphens or em dashes, and is mirrored in schema.sql", () => {
  const sqlText = readFileSync(
    new URL("../supabase/migrations/20261223000023_cfb_precalculated_analytics.sql", import.meta.url),
    "utf8",
  );
  const schemaText = readFileSync(
    new URL("../supabase/schema.sql", import.meta.url),
    "utf8",
  );
  const tables = [
    "dynasty_team_roster_analytics",
    "dynasty_matchup_speed_analytics",
    "dynasty_team_season_analytics",
    "dynasty_player_season_analytics",
    "dynasty_analytics_runs",
  ];
  for (const tbl of tables) {
    assert.match(sqlText, new RegExp("create table if not exists public\\." + tbl, "i"));
    assert.match(sqlText, new RegExp("alter table public\\." + tbl + " enable row level security", "i"));
    assert.match(schemaText, new RegExp("create table if not exists public\\." + tbl, "i"));
  }
  assert.match(sqlText, /revoke all on table[\s\S]*from anon, authenticated/i);
  assert.match(sqlText, /grant select, insert, update, delete on public\.dynasty_team_roster_analytics to service_role/i);
  assert.match(sqlText, /grant select, insert, update, delete on public\.dynasty_matchup_speed_analytics to service_role/i);
  assert.match(sqlText, /grant select, insert, update, delete on public\.dynasty_team_season_analytics to service_role/i);
  assert.match(sqlText, /grant select, insert, update, delete on public\.dynasty_player_season_analytics to service_role/i);
  assert.match(sqlText, /grant select, insert on public\.dynasty_analytics_runs to service_role/i);
  assert.doesNotMatch(sqlText, /\bdrop\s+table\b/i);
  assert.doesNotMatch(sqlText, new RegExp("\\u002d\\u002d"));
  assert.doesNotMatch(sqlText, /[\u2013\u2014\u2015]/);
});

test("20261223000024_member_depth_charts.sql creates both RLS tables, revokes anon/authenticated, grants service_role, mirrors schema.sql, and has zero dashes", () => {
  const sqlText = readFileSync(
    new URL("../supabase/migrations/20261223000024_member_depth_charts.sql", import.meta.url),
    "utf8",
  );
  const schemaText = readFileSync(
    new URL("../supabase/schema.sql", import.meta.url),
    "utf8",
  );

  for (const tbl of ["dynasty_member_depth_charts", "dynasty_depth_chart_ai_runs"]) {
    assert.match(sqlText, new RegExp("create table if not exists public\\." + tbl, "i"));
    assert.match(sqlText, new RegExp("alter table public\\." + tbl + " enable row level security", "i"));
    assert.match(schemaText, new RegExp("create table if not exists public\\." + tbl, "i"));
  }
  assert.match(sqlText, /revoke all on table[\s\S]*from anon, authenticated/i);
  assert.match(sqlText, /grant select, insert, update, delete on public\.dynasty_member_depth_charts to service_role/i);
  assert.match(sqlText, /grant select, insert, update, delete on public\.dynasty_depth_chart_ai_runs to service_role/i);
  assert.match(sqlText, /grant usage, select on sequence public\.dynasty_member_depth_charts_id_seq to service_role/i);
  assert.match(sqlText, /grant usage, select on sequence public\.dynasty_depth_chart_ai_runs_id_seq to service_role/i);
  assert.doesNotMatch(sqlText, /\bdrop\s+table\b/i);
  assert.doesNotMatch(sqlText, new RegExp("\\u002d\\u002d"));
  assert.doesNotMatch(sqlText, /[\u2013\u2014\u2015]/);
});

test("20261224000025_depth_chart_previous_order.sql adds 5 nullable snapshot columns, constraints, mirrors schema.sql, and has zero dashes", () => {
  const sqlText = readFileSync(
    new URL("../supabase/migrations/20261224000025_depth_chart_previous_order.sql", import.meta.url),
    "utf8",
  );
  const schemaText = readFileSync(
    new URL("../supabase/schema.sql", import.meta.url),
    "utf8",
  );

  for (const col of [
    "previous_slots_json",
    "previous_is_custom_edited",
    "previous_strategy",
    "previous_reason",
    "previous_saved_at",
  ]) {
    assert.ok(sqlText.includes(col), `Missing column ${col} in 000025`);
    assert.ok(schemaText.includes(col), `Missing column ${col} in schema.sql`);
  }
  assert.match(sqlText, /dynasty_member_depth_charts_previous_strategy_check/i);
  assert.match(sqlText, /dynasty_member_depth_charts_previous_reason_check/i);
  assert.match(sqlText, /dynasty_member_depth_charts_previous_consistency_check/i);
  assert.doesNotMatch(sqlText, /\bdrop\s+table\b/i);
  assert.doesNotMatch(sqlText, new RegExp("\\u002d\\u002d"));
  assert.doesNotMatch(sqlText, /[\u2012\u2013\u2014\u2015]/);
  assert.ok(schemaText.includes(sqlText.trim()), "schema.sql must mirror 000025 byte-identically");
});

test("20261224000026_feedback_intake_reply_context.sql adds reply context and 6 requester columns, checks, indexes, backfill, mirrors schema.sql, and has zero dashes", () => {
  const sqlText = readFileSync(
    new URL("../supabase/migrations/20261224000026_feedback_intake_reply_context.sql", import.meta.url),
    "utf8",
  );
  const schemaText = readFileSync(
    new URL("../supabase/schema.sql", import.meta.url),
    "utf8",
  );

  for (const col of [
    "intake_source",
    "referenced_message_id",
    "referenced_author_discord_id",
    "referenced_author_display_name",
    "referenced_content",
    "referenced_status",
    "commissioner_approved",
    "approved_by_discord_id",
    "requester_discord_user_id",
    "requester_display_name",
    "requester_channel_id",
    "requester_message_id",
    "requester_notified_at",
    "requester_notification_message_id",
  ]) {
    assert.ok(sqlText.includes(col), `Missing column ${col} in 000026`);
    assert.ok(schemaText.includes(col), `Missing column ${col} in schema.sql`);
  }
  assert.match(sqlText, /dynasty_feedback_intake_source_check/i);
  assert.match(sqlText, /dynasty_feedback_intake_referenced_status_check/i);
  assert.match(sqlText, /dynasty_feedback_intake_referenced_message_idx/i);
  assert.match(sqlText, /dynasty_feedback_intake_requester_notice_check/i);
  assert.match(sqlText, /dynasty_feedback_intake_requester_pending_idx/i);
  assert.match(sqlText, /update public\.dynasty_feedback_intake/i);
  assert.doesNotMatch(sqlText, /\bdrop\s+table\b/i);
  assert.doesNotMatch(sqlText, new RegExp("\\u002d\\u002d"));
  assert.doesNotMatch(sqlText, /[\u2012\u2013\u2014\u2015]/);
  assert.ok(schemaText.includes(sqlText.trim()), "schema.sql must mirror 000026 byte-identically");
});

test("20261224000027_feedback_intake_commissioner_directive.sql allows commissioner_directive intake source, mirrors schema.sql, and has zero dashes", () => {
  const sqlText = readFileSync(
    new URL("../supabase/migrations/20261224000027_feedback_intake_commissioner_directive.sql", import.meta.url),
    "utf8",
  );
  const schemaText = readFileSync(new URL("../supabase/schema.sql", import.meta.url), "utf8");
  assert.match(sqlText, /drop constraint if exists dynasty_feedback_intake_source_check/i);
  assert.match(
    sqlText,
    /check \(intake_source in \('prefix', 'commissioner_backlog', 'member_backlog', 'commissioner_directive'\)\)/i,
  );
  assert.doesNotMatch(sqlText, /\bdrop\s+table\b/i);
  assert.doesNotMatch(sqlText, new RegExp("\\u002d\\u002d"));
  assert.doesNotMatch(sqlText, /[\u2012\u2013\u2014\u2015]/);
  assert.ok(schemaText.includes(sqlText.trim()), "schema.sql must mirror 000027 byte-identically");
});

test("20261224000028_season_close_and_period_snapshots.sql creates snapshot and immutable archive tables, mirrors schema.sql, and has zero dashes", () => {
  const sqlText = readFileSync(
    new URL("../supabase/migrations/20261224000028_season_close_and_period_snapshots.sql", import.meta.url),
    "utf8",
  );
  const schemaText = readFileSync(new URL("../supabase/schema.sql", import.meta.url), "utf8");
  assert.match(sqlText, /create table if not exists public\.dynasty_period_snapshots/i);
  assert.match(sqlText, /create table if not exists public\.dynasty_season_archives/i);
  assert.match(sqlText, /prevent_season_archive_mutation/i);
  assert.match(sqlText, /dynasty_season_archives_immutable_trg/i);
  assert.doesNotMatch(sqlText, /\bdrop\s+table\b/i);
  assert.doesNotMatch(sqlText, new RegExp("\\u002d\\u002d"));
  assert.doesNotMatch(sqlText, /[\u2012\u2013\u2014\u2015]/);
  assert.ok(schemaText.includes(sqlText.trim()), "schema.sql must mirror 000028 byte-identically");
});

test("20261224000029_full_roster_storage_index.sql creates the private bucket and storage index table, mirrors schema.sql, and has zero dashes", () => {
  const sqlText = readFileSync(
    new URL("../supabase/migrations/20261224000029_full_roster_storage_index.sql", import.meta.url),
    "utf8",
  );
  const schemaText = readFileSync(new URL("../supabase/schema.sql", import.meta.url), "utf8");
  assert.match(sqlText, /'dynasty-period-snapshots', 'dynasty-period-snapshots', false/);
  assert.match(sqlText, /create table if not exists public\.dynasty_period_storage_objects/i);
  assert.match(sqlText, /unique \(dynasty_id, period_key, endpoint, scope\)/i);
  assert.doesNotMatch(sqlText, /\bdrop\s+table\b/i);
  assert.doesNotMatch(sqlText, new RegExp("\\u002d\\u002d"));
  assert.doesNotMatch(sqlText, /[\u2012\u2013\u2014\u2015]/);
  assert.ok(schemaText.includes(sqlText.trim()), "schema.sql must mirror 000029 byte-identically");
});

test("20261224000030_rumor_mill.sql mirrors schema.sql byte-identically and has zero dashes", () => {
  const sqlText = readFileSync(
    new URL("../supabase/migrations/20261224000030_rumor_mill.sql", import.meta.url),
    "utf8",
  );
  const schemaText = readFileSync(new URL("../supabase/schema.sql", import.meta.url), "utf8");
  assert.doesNotMatch(sqlText, /\bdrop\s+table\b/i);
  assert.doesNotMatch(sqlText, new RegExp("\\u002d\\u002d"));
  assert.doesNotMatch(sqlText, /[\u2012\u2013\u2014\u2015]/);
  assert.ok(schemaText.includes(sqlText.trim()), "schema.sql must mirror 000030 byte-identically");
});

test("20261226000031_pickem_and_survivor.sql mirrors schema.sql byte-identically and has zero dashes", () => {
  const sqlText = readFileSync(
    new URL("../supabase/migrations/20261226000031_pickem_and_survivor.sql", import.meta.url),
    "utf8",
  );
  const schemaText = readFileSync(new URL("../supabase/schema.sql", import.meta.url), "utf8");
  assert.doesNotMatch(sqlText, /\bdrop\s+table\b/i);
  assert.doesNotMatch(sqlText, new RegExp("\\u002d\\u002d"));
  assert.doesNotMatch(sqlText, /[\u2012\u2013\u2014\u2015]/);
  assert.ok(schemaText.includes(sqlText.trim()), "schema.sql must mirror 000031 byte-identically");
});

test("20261226000032_portal_scouting.sql mirrors schema.sql byte-identically and has zero dashes", () => {
  const sqlText = readFileSync(
    new URL("../supabase/migrations/20261226000032_portal_scouting.sql", import.meta.url),
    "utf8",
  );
  const schemaText = readFileSync(new URL("../supabase/schema.sql", import.meta.url), "utf8");
  assert.doesNotMatch(sqlText, /\bdrop\s+table\b/i);
  assert.doesNotMatch(sqlText, new RegExp("\\u002d\\u002d"));
  assert.doesNotMatch(sqlText, /[\u2012\u2013\u2014\u2015]/);
  assert.ok(schemaText.includes(sqlText.trim()), "schema.sql must mirror 000032 byte-identically");
});

test("20261226000033_coach_profiles_avatars_hof.sql mirrors schema.sql byte-identically and has zero dashes", () => {
  const sqlText = readFileSync(
    new URL("../supabase/migrations/20261226000033_coach_profiles_avatars_hof.sql", import.meta.url),
    "utf8",
  );
  const schemaText = readFileSync(new URL("../supabase/schema.sql", import.meta.url), "utf8");
  assert.doesNotMatch(sqlText, /\bdrop\s+table\b/i);
  assert.doesNotMatch(sqlText, new RegExp("\\u002d\\u002d"));
  assert.doesNotMatch(sqlText, /[\u2012\u2013\u2014\u2015]/);
  assert.ok(schemaText.includes(sqlText.trim()), "schema.sql must mirror 000033 byte-identically");
});

test("20261226000034_watch_party.sql mirrors schema.sql byte-identically and has zero dashes", () => {
  const sqlText = readFileSync(
    new URL("../supabase/migrations/20261226000034_watch_party.sql", import.meta.url),
    "utf8",
  );
  const schemaText = readFileSync(new URL("../supabase/schema.sql", import.meta.url), "utf8");
  assert.doesNotMatch(sqlText, /\bdrop\s+table\b/i);
  assert.doesNotMatch(sqlText, new RegExp("\\u002d\\u002d"));
  assert.doesNotMatch(sqlText, /[\u2012\u2013\u2014\u2015]/);
  assert.ok(schemaText.includes(sqlText.trim()), "schema.sql must mirror 000034 byte-identically");
});

test("20261226000035_coach_hof_hardening.sql mirrors schema.sql byte-identically and has zero dashes", () => {
  const sqlText = readFileSync(
    new URL("../supabase/migrations/20261226000035_coach_hof_hardening.sql", import.meta.url),
    "utf8",
  );
  const schemaText = readFileSync(new URL("../supabase/schema.sql", import.meta.url), "utf8");
  assert.doesNotMatch(sqlText, /\bdrop\s+table\b/i);
  assert.doesNotMatch(sqlText, new RegExp("\\u002d\\u002d"));
  assert.doesNotMatch(sqlText, /[\u2012\u2013\u2014\u2015]/);
  assert.ok(schemaText.includes(sqlText.trim()), "schema.sql must mirror 000035 byte-identically");
});

test("20261226000036_ai_usage_ledger.sql creates ai_usage_ledger with RLS, service_role grants, mirrors schema.sql, and has zero dashes", () => {
  const sqlText = readFileSync(
    new URL("../supabase/migrations/20261226000036_ai_usage_ledger.sql", import.meta.url),
    "utf8",
  );
  const schemaText = readFileSync(new URL("../supabase/schema.sql", import.meta.url), "utf8");
  assert.match(sqlText, /create table if not exists public\.ai_usage_ledger/i);
  assert.match(sqlText, /alter table public\.ai_usage_ledger enable row level security/i);
  assert.match(sqlText, /revoke all on table public\.ai_usage_ledger from anon, authenticated/i);
  assert.match(sqlText, /grant select, insert, update, delete on table public\.ai_usage_ledger to service_role/i);
  assert.doesNotMatch(sqlText, /\bdrop\s+table\b/i);
  assert.doesNotMatch(sqlText, new RegExp("\\u002d\\u002d"));
  assert.doesNotMatch(sqlText, /[\u2012\u2013\u2014\u2015]/);
  assert.ok(schemaText.includes(sqlText), "schema.sql must mirror 000036 byte-identically");
});

test("20261226000037_game_of_the_week.sql mirrors schema.sql byte-identically", () => {
  const sqlText = readFileSync(new URL("../supabase/migrations/20261226000037_game_of_the_week.sql", import.meta.url), "utf8");
  const schemaText = readFileSync(new URL("../supabase/schema.sql", import.meta.url), "utf8");
  const next = readFileSync(new URL("../supabase/migrations/20261230000040_pvp_game_scheduler.sql", import.meta.url), "utf8");
  const index = schemaText.indexOf(sqlText);
  assert.ok(index >= 0, "schema.sql must mirror 000037 byte-identically");
  assert.ok(index < schemaText.lastIndexOf(next), "000037 must appear before 000040");
});

test("20261226000038_coaches_poll.sql mirrors schema.sql byte-identically", () => {
  const sqlText = readFileSync(new URL("../supabase/migrations/20261226000038_coaches_poll.sql", import.meta.url), "utf8");
  const schemaText = readFileSync(new URL("../supabase/schema.sql", import.meta.url), "utf8");
  const next = readFileSync(new URL("../supabase/migrations/20261230000040_pvp_game_scheduler.sql", import.meta.url), "utf8");
  const index = schemaText.indexOf(sqlText);
  assert.ok(index >= 0, "schema.sql must mirror 000038 byte-identically");
  assert.ok(index < schemaText.lastIndexOf(next), "000038 must appear before 000040");
});

test("20261226000039_rivalry_renames.sql mirrors schema.sql byte-identically", () => {
  const sqlText = readFileSync(new URL("../supabase/migrations/20261226000039_rivalry_renames.sql", import.meta.url), "utf8");
  const schemaText = readFileSync(new URL("../supabase/schema.sql", import.meta.url), "utf8");
  const next = readFileSync(new URL("../supabase/migrations/20261230000040_pvp_game_scheduler.sql", import.meta.url), "utf8");
  const index = schemaText.indexOf(sqlText);
  assert.ok(index >= 0, "schema.sql must mirror 000039 byte-identically");
  assert.ok(index < schemaText.lastIndexOf(next), "000039 must appear before 000040");
});

test("20261230000040_pvp_game_scheduler.sql creates scheduler tables with RLS, service role only, mirrors schema.sql, and has zero dashes", () => {
  const sqlText = readFileSync(new URL("../supabase/migrations/20261230000040_pvp_game_scheduler.sql", import.meta.url), "utf8");
  const schemaText = readFileSync(new URL("../supabase/schema.sql", import.meta.url), "utf8");
  for (const t of ["coach_timezones", "pvp_game_schedules", "pvp_scheduler_settings"]) {
    assert.match(sqlText, new RegExp("create table if not exists public\\." + t));
    assert.match(sqlText, new RegExp("alter table public\\." + t + " enable row level security"));
    assert.match(sqlText, new RegExp("revoke all on table public\\." + t + " from anon, authenticated"));
    assert.match(sqlText, new RegExp("grant select, insert, update, delete on table public\\." + t + " to service_role"));
  }
  assert.match(sqlText, /home_availability_mask bigint/);
  assert.doesNotMatch(sqlText, /create table if not exists public\.pvp_game_availability/);
  assert.doesNotMatch(sqlText, /\bdrop\s+table\b/i);
  assert.doesNotMatch(sqlText, new RegExp("\\u002d\\u002d"));
  assert.doesNotMatch(sqlText, /[\u2012\u2013\u2014\u2015]/);
  assert.ok(schemaText.trimEnd().endsWith(sqlText.trim()), "schema.sql must mirror 000040 byte-identically at the end");
});
