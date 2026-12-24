import assert from "node:assert/strict";
import test from "node:test";
import { createTsLoader } from "./testLoader.mjs";

const { SupabaseSeasonRepository } = createTsLoader().load("lib/season/repository.ts");

function createFakeClient(row) {
  let capturedTable = null;
  let capturedSelect = null;
  let capturedEq = null;
  const client = {
    from(table) {
      capturedTable = table;
      return {
        select(columns) {
          capturedSelect = columns;
          return {
            eq(col, val) {
              capturedEq = [col, val];
              return {
                async maybeSingle() {
                  return { data: row, error: null };
                },
              };
            },
          };
        },
      };
    },
  };
  return {
    client,
    getCaptured: () => ({ capturedTable, capturedSelect, capturedEq }),
  };
}

test("SupabaseSeasonRepository.getDynastyCalendarOverride selects real dynasty_state columns and derives overrideActive from override_api_period_key", async () => {
  const { client, getCaptured } = createFakeClient({
    current_week: 4,
    deadline: "2026-12-30T01:00:00.000Z",
    override_api_period_key: "123:2026:9",
    override_paused: true,
    override_deadline_set: true,
    api_period_key: "123:2026:8",
  });
  const repo = new SupabaseSeasonRepository(client);
  const snapshot = await repo.getDynastyCalendarOverride("chaostwo");
  const { capturedTable, capturedSelect, capturedEq } = getCaptured();

  assert.equal(capturedTable, "dynasty_state");
  assert.deepEqual(capturedEq, ["dynasty_id", "chaostwo"]);
  const cols = capturedSelect.split(",").map((c) => c.trim());
  assert.deepEqual(cols, [
    "current_week",
    "deadline",
    "override_api_period_key",
    "override_paused",
    "override_deadline_set",
    "api_period_key",
  ]);
  assert.ok(!cols.includes("override_active"));
  assert.equal(snapshot.overrideActive, true);
  assert.equal(snapshot.overridePaused, true);
  assert.equal(snapshot.overrideDeadlineSet, true);
  assert.equal(snapshot.currentWeek, 4);
  assert.equal(snapshot.apiPeriodKey, "123:2026:8");
});

test("SupabaseSeasonRepository.getDynastyCalendarOverride sets overrideActive false when override_api_period_key is null", async () => {
  const { client } = createFakeClient({
    current_week: 0,
    deadline: null,
    override_api_period_key: null,
    override_paused: false,
    override_deadline_set: false,
    api_period_key: "123:2026:1",
  });
  const repo = new SupabaseSeasonRepository(client);
  const snapshot = await repo.getDynastyCalendarOverride("chaostwo");

  assert.equal(snapshot.overrideActive, false);
  assert.equal(snapshot.overridePaused, false);
  assert.equal(snapshot.overrideDeadlineSet, false);
});
