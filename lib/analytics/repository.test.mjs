import assert from "node:assert/strict";
import test from "node:test";
import { createTsLoader } from "../season/testLoader.mjs";

const loader = createTsLoader({
  "@/lib/supabase/service": {
    getSupabaseServiceClient: () => { throw new Error("mock client required"); },
  },
});
const { createAnalyticsRepository } = loader.load("lib/analytics/repository.ts");

function createFakeSupabase() {
  const tables = {
    dynasty_team_roster_analytics: [],
    dynasty_matchup_speed_analytics: [],
    dynasty_team_season_analytics: [],
    dynasty_player_season_analytics: [],
    dynasty_analytics_runs: [],
  };
  const upsertConflicts = [];

  function matchesFilters(row, filters) {
    return filters.every(([col, op, val]) => {
      if (op === "eq") return row[col] === val;
      if (op === "in") return val.includes(row[col]);
      return true;
    });
  }

  return {
    tables,
    upsertConflicts,
    from(table) {
      return {
        upsert(rows, opts) {
          upsertConflicts.push({ table, onConflict: opts.onConflict });
          const cols = opts.onConflict.split(",");
          for (const row of rows) {
            const idx = tables[table].findIndex((existing) =>
              cols.every((c) => existing[c] === row[c]),
            );
            if (idx >= 0) tables[table][idx] = { ...row };
            else tables[table].push({ ...row });
          }
          return Promise.resolve({ data: rows, error: null });
        },
        select() {
          const filters = [];
          const q = {
            eq(col, val) { filters.push([col, "eq", val]); return q; },
            then(resolve) {
              const out = tables[table].filter((r) => matchesFilters(r, filters));
              resolve({ data: out, error: null });
            },
          };
          return q;
        },
        delete() {
          const filters = [];
          const q = {
            eq(col, val) { filters.push([col, "eq", val]); return q; },
            in(col, val) { filters.push([col, "in", val]); return q; },
            then(resolve) {
              tables[table] = tables[table].filter((r) => !matchesFilters(r, filters));
              resolve({ data: null, error: null });
            },
          };
          return q;
        },
      };
    },
  };
}

test("repository upserts using primary key conflict targets, is idempotent on rerun, and deletes stale slice keys", async () => {
  const fakeDb = createFakeSupabase();
  const repo = createAnalyticsRepository(fakeDb);

  const snapshot1 = {
    dynastyId: "default",
    seasonNumber: 1,
    seasonYear: 2026,
    weekIndex: 1,
    rosterRows: [
      { dynasty_id: "default", season_number: 1, week_index: 1, team_id: 100, team_name: "Ohio State" },
      { dynasty_id: "default", season_number: 1, week_index: 1, team_id: 200, team_name: "Georgia" },
    ],
    matchupRows: [
      { dynasty_id: "default", season_number: 1, week_index: 1, game_key: 1, offense_team_id: 100 },
    ],
    teamSeasonRows: [
      { dynasty_id: "default", season_number: 1, week_index: 1, team_id: 100 },
    ],
    playerRows: [
      { dynasty_id: "default", season_number: 1, week_index: 1, player_key: 55 },
    ],
    warnings: [],
  };

  await repo.persistSnapshot(snapshot1);
  assert.equal(fakeDb.tables.dynasty_team_roster_analytics.length, 2);
  assert.equal(
    fakeDb.upsertConflicts.find((c) => c.table === "dynasty_team_roster_analytics").onConflict,
    "dynasty_id,season_number,week_index,team_id",
  );
  assert.equal(
    fakeDb.upsertConflicts.find((c) => c.table === "dynasty_matchup_speed_analytics").onConflict,
    "dynasty_id,season_number,week_index,game_key,offense_team_id",
  );

  /* Rerun with same snapshot produces identical rows. */
  await repo.persistSnapshot(snapshot1);
  assert.equal(fakeDb.tables.dynasty_team_roster_analytics.length, 2);

  /* Rerun with team 200 removed and player 55 removed deletes stale keys in that slice. */
  const snapshot2 = {
    ...snapshot1,
    rosterRows: [snapshot1.rosterRows[0]],
    playerRows: [],
  };
  await repo.persistSnapshot(snapshot2);
  assert.equal(fakeDb.tables.dynasty_team_roster_analytics.length, 1);
  assert.equal(fakeDb.tables.dynasty_team_roster_analytics[0].team_id, 100);
  assert.equal(fakeDb.tables.dynasty_player_season_analytics.length, 0);
});
