import assert from "node:assert/strict";
import test from "node:test";
import { createTsLoader } from "../season/testLoader.mjs";

function side(team, teamKey, userId, userName) {
  return { team, team_key: teamKey, score: 0, user_id: userId, user_name: userName };
}

function game(key, week, away, home) {
  return {
    key,
    season: 2026,
    week,
    displayed_week: "Week " + week,
    date: "2026-09-01",
    matchup: away.team + " at " + home.team,
    result: "",
    played: false,
    home,
    away,
    kind: "user_vs_user",
    has_box_score: false,
    updated_at: "",
  };
}

const coaches = [
  { memberUserId: 1, teamKey: 10, coachName: "Kevin", teamName: "Ohio State", elo: 1500, record: "1-0" },
  { memberUserId: 2, teamKey: 20, coachName: "Derek", teamName: "Georgia", elo: 1520, record: "1-0" },
  { memberUserId: 3, teamKey: 30, coachName: "JPATT", teamName: "Texas", elo: 1505, record: "1-0" },
  { memberUserId: 4, teamKey: 40, coachName: "Rob", teamName: "Alabama", elo: 1490, record: "1-0" },
];

const games = [
  game(101, 1, side("Georgia", 20, 2, "Derek"), side("Ohio State", 10, 1, "Kevin")),
  game(102, 1, side("Texas", 30, 3, "JPATT"), side("Alabama", 40, 4, "Rob")),
  game(201, 2, side("Alabama", 40, 4, "Rob"), side("Georgia", 20, 2, "Derek")),
  game(202, 2, side("Ohio State", 10, 1, "Kevin"), side("Texas", 30, 3, "JPATT")),
  game(301, 3, side("Texas", 30, 3, "JPATT"), side("Ohio State", 10, 1, "Kevin")),
  game(302, 3, side("Georgia", 20, 2, "Derek"), side("Alabama", 40, 4, "Rob")),
];

function setup(options = {}) {
  const calls = { sportsbook: 0, upsert: 0, listSeason: 0, previewWeeks: [], schedule: 0 };
  const rows = new Map();
  const store = {
    async get(d, s, w) { return rows.get(w) ?? null; },
    async listSeason() {
      calls.listSeason += 1;
      return [...rows.values()].sort((a, b) => b.weekIndex - a.weekIndex);
    },
    async upsert(row) {
      calls.upsert += 1;
      rows.set(row.weekIndex, { ...row, updatedAt: "" });
    },
  };
  const loader = createTsLoader({
    "@/lib/website/dashboardData": {
      loadScheduleData: async () => {
        calls.schedule += 1;
        return {
          nav: { weekLabel: "Week 1", syncKind: "Weekly", leagueName: "Chaos", seasonYear: 2026 },
          coaches,
          games: [],
          weeks: [],
          synced: true,
        };
      },
      loadCurrentPeriodKey: async () => "period",
      teamAccentColor: () => "#000000",
    },
    "@/bot/dynastyStatus": {
      getDynastyStatusSnapshot: async () => ({ response: { league_id: 1 }, links: [] }),
      getDynastyApiClient: () => ({
        listStandings: async () => ({ data: [] }),
        listSchedule: async () => ({ data: games }),
        getGame: async () => { throw new Error("no box score"); },
      }),
    },
    "@/lib/website/sportsbookSources": {
      loadSportsbookPageData: async () => {
        calls.sportsbook += 1;
        return null;
      },
    },
    "./store": { getGameOfTheWeekStore: () => store },
    "@/bot/store/matchupPreviewStore": {
      getMatchupPreviewStore: () => ({
        listForWeek: async (season, week) => { calls.previewWeeks.push(week); return []; },
      }),
    },
    "@/bot/store/recordBookStore": { getRecordBookStore: () => ({ listRecords: async () => [] }) },
    "@/bot/store/dynastyMemberLinks": { getDynastyMemberLinkStore: () => ({ listForLeague: async () => [] }) },
    "@/bot/seasonContext": {
      getSeasonContextService: () => ({ getActiveSeasonContext: async () => ({ weekIndex: options.week ?? 2 }) }),
    },
    "@/lib/season": { isSeasonContextReadsEnabled: () => true },
    "@/lib/supabase/service": {
      hasSupabaseServiceCredentials: () => true,
      getSupabaseServiceClient: () => { throw new Error("no supabase in tests"); },
    },
  });
  const service = loader.load("lib/gameOfTheWeek/service.ts");
  const cache = loader.load("lib/website/periodCache.ts");
  cache.resetPeriodCacheForTests();
  return { service, store, rows, calls, cache };
}

function row(weekIndex, gameKey, extra = {}) {
  return {
    dynastyId: "default",
    seasonYear: 2026,
    weekIndex,
    gameKey,
    autoGameKey: gameKey,
    tier: "member_game",
    reason: "Stored pick.",
    commissionerOverride: false,
    overriddenBy: null,
    overriddenAt: null,
    ...extra,
  };
}

test("light GOTW loader matches the full page featured game for the current week", async () => {
  const a = setup();
  await a.store.upsert(row(1, 101));
  await a.store.upsert(row(2, 202));
  a.calls.upsert = 0;
  const full = (await a.service.loadGameOfTheWeekPageData()).featured;
  const light = await a.service.loadCurrentGameOfTheWeekLight();
  assert.equal(full.gameKey, 202);
  assert.equal(light.gameKey, full.gameKey);
  assert.equal(light.weekIndex, full.weekIndex);
  assert.equal(light.matchup, full.matchup);
  assert.equal(light.reason, full.reason);
  assert.equal(a.calls.upsert, 0);
});

test("light GOTW loader matches the fallback when the current week has no stored row", async () => {
  const a = setup({ week: 3 });
  await a.store.upsert(row(1, 101));
  await a.store.upsert(row(2, 201));
  const full = (await a.service.loadGameOfTheWeekPageData()).featured;
  const b = setup({ week: 3 });
  await b.store.upsert(row(1, 101));
  await b.store.upsert(row(2, 201));
  b.calls.upsert = 0;
  const light = await b.service.loadCurrentGameOfTheWeekLight();
  assert.ok(full);
  assert.equal(light.gameKey, full.gameKey);
  assert.equal(light.weekIndex, full.weekIndex);
  assert.equal(b.calls.upsert, 0, "light loader never writes");
});

test("light GOTW loader matches a Commissioner override", async () => {
  const a = setup();
  await a.store.upsert(row(1, 101));
  await a.store.upsert(row(2, 201, { commissionerOverride: true, reason: "Picked by the Commissioner." }));
  const full = (await a.service.loadGameOfTheWeekPageData()).featured;
  const light = await a.service.loadCurrentGameOfTheWeekLight();
  assert.equal(full.gameKey, 201);
  assert.equal(full.commissionerOverride, true);
  assert.equal(light.gameKey, full.gameKey);
  assert.equal(light.commissionerOverride, true);
  assert.equal(light.reason, full.reason);
});

test("light GOTW loader skips the sportsbook, archive views and writes", async () => {
  const a = setup();
  await a.store.upsert(row(1, 101));
  await a.store.upsert(row(2, 202));
  a.calls.upsert = 0;
  a.calls.previewWeeks = [];
  const light = await a.service.loadCurrentGameOfTheWeekLight();
  assert.equal(light.gameKey, 202);
  assert.equal(a.calls.sportsbook, 0);
  assert.equal(a.calls.upsert, 0);
  assert.equal(a.calls.listSeason, 1);
  assert.deepEqual([...new Set(a.calls.previewWeeks)], [2]);
});

test("period cache returns the cached value, reloads after a bump, and reloads on period change", async () => {
  const cache = createTsLoader().load("lib/website/periodCache.ts");
  cache.resetPeriodCacheForTests();
  let loads = 0;
  const load = async () => ++loads;
  assert.equal((await cache.getOrLoad("x", "p1", load)).value, 1);
  assert.equal((await cache.getOrLoad("x", "p1", load)).value, 1);
  cache.bumpPeriodCacheGeneration("test");
  assert.equal((await cache.getOrLoad("x", "p1", load)).value, 2);
  assert.equal((await cache.getOrLoad("x", "p2", load)).value, 3);
  assert.equal((await cache.getOrLoad("x", "p2", load)).value, 3);
});

test("period cache serves the last good value for the same period when a load fails", async () => {
  const cache = createTsLoader().load("lib/website/periodCache.ts");
  cache.resetPeriodCacheForTests();
  await cache.getOrLoad("r", "p1", async () => "good");
  cache.bumpPeriodCacheGeneration("release");
  const stale = await cache.getOrLoad("r", "p1", async () => "bad", (v) => v === "bad");
  assert.equal(stale.value, "good");
  assert.equal(stale.stale, true);
  const other = await cache.getOrLoad("r", "p9", async () => "bad", (v) => v === "bad");
  assert.equal(other.value, "bad");
  assert.equal(other.stale, false);
});
