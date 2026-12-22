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

        select * into sync_result
          from public.sync_dynasty_api_period(
            'api-test', 'league:2027:8', 1,
            '2026-12-25T12:00:00Z', '2026-12-23T12:00:00Z'
          );
        if sync_result.initialized or sync_result.period_changed
          or sync_result.current_week <> 1 then
          raise exception 'same-period week-index correction changed or failed to update the period';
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
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
