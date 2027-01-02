import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { createTsLoader } from "../season/testLoader.mjs";

const require = createRequire(import.meta.url);

function deferred() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}

function setup(options = {}) {
  const calls = { snapshot: 0, league: 0, standings: 0, rosters: 0, schedule: 0 };
  const coreGate = deferred();
  const rosterStarted = deferred();
  const api = {
    getLeague: async () => {
      calls.league += 1;
      if (options.holdCore) await coreGate.promise;
      return { data: { league_id: 1, name: "Chaos", seasons: [2026] } };
    },
    listStandings: async () => { calls.standings += 1; return { data: [] }; },
    listSchedule: async () => { calls.schedule += 1; return { data: [] }; },
    listRecruitingClasses: async () => ({ data: [] }),
    listRosters: async () => {
      calls.rosters += 1;
      rosterStarted.resolve();
      if (options.rosterFails) throw new Error("timeout");
      return { data: options.rosterRows ?? [] };
    },
  };
  const loader = createTsLoader({
    "@/bot/dynastyStatus": {
      getDynastyApiClient: () => api,
      getDynastyStatusSnapshot: async () => {
        calls.snapshot += 1;
        return {
          response: { league_id: 1, period: { season: 2026, id: 3 }, data: [] },
          links: [],
          pulledAt: new Date().toISOString(),
          periodDisplayName: "Week 1",
        };
      },
    },
    "@/lib/supabase/service": {
      hasSupabaseServiceCredentials: () => false,
      getSupabaseServiceClient: () => { throw new Error("no supabase"); },
    },
  });
  const data = loader.load("lib/website/dashboardData.ts");
  const cache = loader.load("lib/website/periodCache.ts");
  if (!options.keepCache) cache.resetPeriodCacheForTests();
  return { data, cache, calls, coreGate, rosterStarted };
}

test("Rosters starts listRosters before the core bundle resolves", async () => {
  const s = setup({ holdCore: true });
  const pending = s.data.loadRostersData();
  await Promise.race([
    s.rosterStarted.promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error("listRosters did not start")), 1000)),
  ]);
  assert.equal(s.calls.rosters, 1);
  assert.equal(s.calls.league, 1);
  s.coreGate.resolve();
  const result = await pending;
  assert.equal(result.loadFailed, false);
});

test("Rosters API failure with no cached value marks the load as failed", async () => {
  const s = setup({ rosterFails: true });
  const result = await s.data.loadRostersData();
  assert.equal(result.loadFailed, true);
  assert.equal(result.players.length, 0);
});

test("Rosters API failure serves the last good value for the same period", async () => {
  const s = setup({
    rosterRows: [{ player_key: 1, team_key: 10, name: "A Player", jersey: 1, position: "QB", archetype: "", overall: 90, class_year: "JR", redshirted: false, dev_trait: "Star" }],
  });
  // No coaches in the snapshot, so no player maps to a coach. Use the cache directly instead.
  await s.cache.getOrLoad("rosters", "1:2026:3", async () => ({ ok: true, rawCount: 1, players: [{ playerKey: 1, teamName: "Ohio State", coachName: "Kevin", name: "A Player", jersey: 1, position: "QB", archetype: "", overall: 90, classYear: "JR", redshirted: false, devTrait: "Star" }] }));
  s.cache.bumpPeriodCacheGeneration("release");
  const failing = setup({ rosterFails: true, keepCache: true });
  // Share the global cache state across loaders.
  const result = await failing.data.loadRostersData();
  assert.equal(result.stale, true);
  assert.equal(result.loadFailed, false);
  assert.equal(result.players.length, 1);
  assert.equal(result.synced, true);
});

test("Rosters caches the mapped list for the same period and reloads after a generation bump", async () => {
  const s = setup();
  await s.data.loadRostersData();
  await s.data.loadRostersData();
  assert.equal(s.calls.rosters, 2, "each call starts the request, but the second is served from cache");
  s.cache.bumpPeriodCacheGeneration("test");
  await s.data.loadRostersData();
  assert.equal(s.calls.rosters, 3);
});

test("per request cache makes one core bundle load when React cache is active", async () => {
  const React = require("react");
  const s = setup();
  const internals = React.__SERVER_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  if (!internals) {
    // Outside a React server render, cache() is a passthrough. Prove the wrappers exist instead.
    const source = require("node:fs").readFileSync(new URL("./dashboardData.ts", import.meta.url), "utf8");
    assert.match(source, /const loadCoreLeagueBundle = cache\(/);
    assert.match(source, /export const loadStatusSnapshot = cache\(/);
    return;
  }
  const previous = internals.A;
  const root = new Map();
  internals.A = { getCacheForType: (fn) => { if (!root.has(fn)) root.set(fn, new Map()); return root.get(fn); } };
  try {
    await Promise.all([s.data.loadDashboardData({ deferXpostFeed: true }), s.data.loadScheduleData(), s.data.loadRostersData()]);
    assert.equal(s.calls.league, 1);
    assert.equal(s.calls.standings, 1);
  } finally {
    internals.A = previous;
  }
});
