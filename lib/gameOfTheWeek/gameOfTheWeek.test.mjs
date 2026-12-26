import assert from "node:assert/strict";
import test from "node:test";
import { createTsLoader } from "../season/testLoader.mjs";

const loader = createTsLoader();
const selection = loader.load("lib/gameOfTheWeek/selection.ts");
const storeMod = loader.load("lib/gameOfTheWeek/store.ts");
const {
  selectGameOfTheWeek,
  resolveOverride,
  nextAutoState,
  weekLabelFor,
  classifyTier,
} = selection;
const { MemoryGameOfTheWeekStore } = storeMod;

function side(teamName, opts = {}) {
  return {
    teamKey: opts.teamKey ?? Math.abs(teamName.length * 7 + teamName.charCodeAt(0)),
    teamName,
    memberUserId: opts.member ?? null,
    coachName: opts.coach ?? null,
    rank: opts.rank ?? null,
    elo: opts.elo ?? null,
    record: opts.record ?? null,
    score: null,
  };
}

function game(gameKey, away, home, opts = {}) {
  return {
    gameKey,
    weekIndex: opts.weekIndex ?? 2,
    played: false,
    home,
    away,
    spreadHome: opts.spreadHome ?? null,
    recordStakes: opts.recordStakes ?? 0,
    rivalry: opts.rivalry ?? false,
  };
}

test("coach vs coach wins over ranked member games, closest Elo first", () => {
  const games = [
    game(1, side("Oklahoma", { rank: 10 }), side("Ohio State", { member: 1, coach: "Kevin", rank: 1 })),
    game(2, side("Georgia", { member: 2, coach: "Derek", elo: 1520 }), side("Texas", { member: 3, coach: "JPATT", elo: 1500 }), { spreadHome: 3 }),
    game(3, side("Texas", { member: 3, coach: "JPATT", elo: 1505 }), side("Ohio State", { member: 1, coach: "Kevin", elo: 1500 }), { spreadHome: 1 }),
  ];
  const pick = selectGameOfTheWeek(games);
  assert.equal(pick.gameKey, 3);
  assert.equal(pick.tier, "coach_vs_coach");
});

test("coach vs coach tie on Elo falls back to the closest line, then game key", () => {
  const games = [
    game(9, side("Georgia", { member: 2, coach: "Derek", elo: 1500 }), side("Texas", { member: 3, coach: "JPATT", elo: 1500 }), { spreadHome: 6.5 }),
    game(8, side("Alabama", { member: 4, coach: "Rob", elo: 1500 }), side("Oregon", { member: 5, coach: "Al", elo: 1500 }), { spreadHome: 2.5 }),
  ];
  assert.equal(selectGameOfTheWeek(games).gameKey, 8);
  const noLines = games.map((g) => ({ ...g, spreadHome: null }));
  assert.equal(selectGameOfTheWeek(noLines).gameKey, 8);
});

test("ranked member vs ranked opponent is next, best combined rank wins", () => {
  const games = [
    game(10, side("Iowa", { rank: 18 }), side("Alabama", { member: 4, coach: "Rob", rank: 13 })),
    game(11, side("Oklahoma", { rank: 10 }), side("Ohio State", { member: 1, coach: "Kevin", rank: 1 })),
    game(12, side("Clemson", { member: 6, coach: "Tony" }), side("LSU", { rank: 11 })),
    game(13, side("Wake Forest"), side("Miami", { member: 7, coach: "Grice" }), { recordStakes: 5 }),
  ];
  const pick = selectGameOfTheWeek(games);
  assert.equal(pick.gameKey, 11);
  assert.equal(pick.tier, "ranked_vs_ranked");
  assert.match(pick.reason, /No coach vs coach/);
});

test("otherwise the highest stakes member game wins", () => {
  const games = [
    game(20, side("Wake Forest"), side("Clemson", { member: 6, coach: "Tony" })),
    game(21, side("Louisville"), side("Alabama", { member: 4, coach: "Rob" }), { recordStakes: 2, rivalry: true }),
    game(22, side("Florida"), side("Miami", { member: 7, coach: "Grice" }), { rivalry: true }),
  ];
  const pick = selectGameOfTheWeek(games);
  assert.equal(pick.gameKey, 21);
  assert.equal(pick.tier, "member_game");
});

test("games with no league coach, including the sync account, are never picked", () => {
  const syncOnly = game(30, side("FCS Northwest"), side("North Dakota State"));
  assert.equal(classifyTier(syncOnly), null);
  assert.equal(selectGameOfTheWeek([syncOnly]), null);
  const pick = selectGameOfTheWeek([syncOnly, game(31, side("Rutgers"), side("Oregon", { member: 5, coach: "Al" }))]);
  assert.equal(pick.gameKey, 31);
});

test("selection is deterministic regardless of input order", () => {
  const games = [
    game(40, side("Michigan", { rank: 14 }), side("Texas", { member: 3, coach: "JPATT", rank: 7 })),
    game(41, side("Utah", { rank: 19 }), side("Oregon", { member: 5, coach: "Al", rank: 2 })),
    game(42, side("Iowa", { rank: 18 }), side("Alabama", { member: 4, coach: "Rob", rank: 13 })),
  ];
  const a = selectGameOfTheWeek(games);
  const b = selectGameOfTheWeek([...games].reverse());
  assert.deepEqual(a, b);
  assert.equal(a.gameKey, 40);
});

test("Commissioner override accepts only member games of the week and null clears it", () => {
  assert.deepEqual(resolveOverride(11, [10, 11]), { ok: true, gameKey: 11, clear: false });
  assert.equal(resolveOverride(99, [10, 11]).ok, false);
  assert.equal(resolveOverride(-1, [10]).ok, false);
  assert.deepEqual(resolveOverride(null, [10]), { ok: true, gameKey: 0, clear: true });
});

test("automatic selection never replaces a Commissioner override", async () => {
  const store = new MemoryGameOfTheWeekStore();
  await store.upsert({
    dynastyId: "default",
    seasonYear: 2026,
    weekIndex: 2,
    gameKey: 10,
    autoGameKey: 11,
    tier: "member_game",
    reason: "Picked by the Commissioner.",
    commissionerOverride: true,
    overriddenBy: "rob",
    overriddenAt: new Date().toISOString(),
  });
  const existing = await store.get("default", 2026, 2);
  const next = nextAutoState(existing, { gameKey: 11, tier: "ranked_vs_ranked", reason: "auto" });
  assert.equal(next.gameKey, 10);
  assert.equal(next.keepOverride, true);
  const fresh = nextAutoState(null, { gameKey: 11, tier: "ranked_vs_ranked", reason: "auto" });
  assert.equal(fresh.gameKey, 11);
  await store.upsert({ ...existing, gameKey: 12, commissionerOverride: true });
  const rows = await store.listSeason("default", 2026);
  assert.equal(rows.length, 1, "one row per period");
  assert.equal(rows[0].gameKey, 12);
});

test("week labels use in game numbering, API week 2 shows as Week 1", () => {
  assert.equal(weekLabelFor(1), "Week 0");
  assert.equal(weekLabelFor(2), "Week 1");
  assert.equal(weekLabelFor(3), "Week 2");
});

test("reasons never contain double hyphens or em dashes", () => {
  const picks = [
    selectGameOfTheWeek([game(1, side("Georgia", { member: 2, coach: "Derek", elo: 1500 }), side("Texas", { member: 3, coach: "JPATT", elo: 1500 }))]),
    selectGameOfTheWeek([game(2, side("Oklahoma", { rank: 10 }), side("Ohio State", { member: 1, coach: "Kevin", rank: 1 }))]),
    selectGameOfTheWeek([game(3, side("Florida"), side("Miami", { member: 7, coach: "Grice" }), { rivalry: true })]),
  ];
  for (const p of picks) {
    assert.doesNotMatch(p.reason, /--|\u2014/);
    assert.doesNotMatch(p.reason, /pc-sync-01/);
  }
});
