import assert from "node:assert/strict";
import test from "node:test";
import { createTsLoader } from "../season/testLoader.mjs";

const loader = createTsLoader();
const rec = loader.load("lib/website/sportsbookRecord.ts");
const lines = loader.load("lib/website/sportsbookLines.ts");
const params = loader.load("lib/website/sportsbookParams.ts");

function pick(overrides = {}) {
  return {
    id: "p" + Math.random().toString(36).slice(2),
    stageIndex: 1,
    weekIndex: 2,
    gameId: "g1",
    isLookahead: false,
    isCpuSpotlight: false,
    homeTeamId: 1,
    awayTeamId: 2,
    homeTeamName: "Alabama",
    awayTeamName: "Georgia",
    homeCoachName: "Rob",
    awayCoachName: "Derek",
    spreadHome: -3.5,
    overUnder: 52.5,
    pickedSide: "home",
    pickedOu: "over",
    vinnyNote: null,
    homeScore: 31,
    awayScore: 24,
    atsResult: "win",
    ouResult: "win",
    createdAt: "2026-10-01T12:00:00Z",
    ...overrides,
  };
}

test("record grading: ATS counts win, loss, push; pending and void excluded", () => {
  const rows = [
    pick({ gameId: "a", atsResult: "win", ouResult: "loss" }),
    pick({ gameId: "b", atsResult: "loss", ouResult: "win" }),
    pick({ gameId: "c", atsResult: "push", ouResult: "push" }),
    pick({ gameId: "d", atsResult: "pending", ouResult: "pending" }),
    pick({ gameId: "e", atsResult: "void", ouResult: "void" }),
  ];
  const r = rec.computeSportsbookRecord(rows);
  assert.equal(r.ats, "1-1-1");
  assert.equal(r.ou, "1-1-1");
});

test("record grading: O/U excludes null totals, null picked_ou, void and pending", () => {
  const rows = [
    pick({ gameId: "a", ouResult: "win" }),
    pick({ gameId: "b", overUnder: null, ouResult: "win" }),
    pick({ gameId: "c", pickedOu: null, ouResult: "loss" }),
    pick({ gameId: "d", ouResult: "void" }),
    pick({ gameId: "e", ouResult: "pending" }),
  ];
  const r = rec.computeSportsbookRecord(rows);
  assert.equal(r.ou, "1-0-0");
  assert.equal(r.ats, "5-0-0");
});

test("record grading: lookahead and weekly duplicates for one game count once, weekly wins", () => {
  const rows = [
    pick({ gameId: "a", isLookahead: true, atsResult: "loss", createdAt: "2026-09-20T00:00:00Z" }),
    pick({ gameId: "a", isLookahead: false, atsResult: "win", createdAt: "2026-09-27T00:00:00Z" }),
    pick({ gameId: "b", isLookahead: true, atsResult: "win", createdAt: "2026-09-20T00:00:00Z" }),
    pick({ gameId: "b", isLookahead: true, atsResult: "loss", createdAt: "2026-09-21T00:00:00Z" }),
  ];
  const deduped = rec.dedupeSeasonPicks(rows);
  assert.equal(deduped.length, 2);
  const r = rec.computeSportsbookRecord(rows);
  assert.equal(r.ats, "1-1-0");
});

test("record grading: CPU spotlights and pc-sync-01 games are excluded", () => {
  const rows = [
    pick({ gameId: "a" }),
    pick({ gameId: "b", isCpuSpotlight: true }),
    pick({ gameId: "c", homeTeamId: 99 }),
  ];
  const r = rec.computeSportsbookRecord(rows, { syncTeamIds: new Set([99]) });
  assert.equal(r.ats, "1-0-0");
});

test("raw pick rows preserve null totals", () => {
  const row = rec.mapRawPickRow({ id: "x", over_under: null, picked_ou: null, ats_result: "win", ou_result: "win" });
  assert.equal(row.overUnder, null);
  assert.equal(row.pickedOu, null);
});

test("ledger: newest first, Void when total was null, coach names resolved", () => {
  const rows = [
    pick({ id: "old", gameId: "a", weekIndex: 2 }),
    pick({ id: "new", gameId: "b", weekIndex: 4, overUnder: null, ouResult: "win" }),
    pick({ id: "pend", gameId: "c", weekIndex: 5, atsResult: "pending", ouResult: "pending" }),
  ];
  const ledger = rec.buildSportsbookLedger(rows, {}, { coachForTeam: (id) => (id === 2 ? "JPATT" : "Rob") });
  assert.deepEqual(ledger.map((l) => l.id), ["new", "old"]);
  assert.equal(ledger[0].ouResult, "void");
  assert.equal(ledger[0].matchup, "Georgia (JPATT) at Alabama (Rob)");
  assert.equal(ledger[0].weekLabel, "Week 3");
});

test("dynamic totals vary across rating pairs with zero games, basis ratings_and_speed", () => {
  const base = {
    homeGamesPlayed: 0,
    awayGamesPlayed: 0,
    homePointsForPerGame: null,
    homePointsAgainstPerGame: null,
    awayPointsForPerGame: null,
    awayPointsAgainstPerGame: null,
    leagueCompletedGames: 0,
    leagueAvgTotalPoints: null,
  };
  const results = [
    lines.computeSportsbookOverUnder({ ...base, offHome: 80, offAway: 82, defHome: 84, defAway: 86 }),
    lines.computeSportsbookOverUnder({ ...base, offHome: 90, offAway: 88, defHome: 85, defAway: 83 }),
    lines.computeSportsbookOverUnder({ ...base, offHome: 95, offAway: 93, defHome: 78, defAway: 80 }),
  ];
  const totals = new Set(results.map((r) => r.overUnder));
  assert.ok(totals.size >= 2);
  for (const r of results) {
    assert.equal(r.totalBasis, "ratings_and_speed");
    assert.ok(r.overUnder >= 41.5 && r.overUnder <= 74.5);
  }
});

test("no flat default: nothing available yields null and basis none", () => {
  const r = lines.computeSportsbookOverUnder({
    homeGamesPlayed: 0,
    awayGamesPlayed: 0,
    homePointsForPerGame: null,
    homePointsAgainstPerGame: null,
    awayPointsForPerGame: null,
    awayPointsAgainstPerGame: null,
    leagueCompletedGames: 3,
    leagueAvgTotalPoints: 51,
    offHome: null,
    offAway: null,
    defHome: null,
    defAway: null,
  });
  assert.equal(r.overUnder, null);
  assert.equal(r.totalBasis, "none");
  assert.equal(lines.totalBasisLabel(r.totalBasis), "Off the board");
});

test("blend: one game weights pace 1/3, four games 2/3, totals within range and end in .5", () => {
  const mk = (n) => ({
    homeGamesPlayed: n,
    awayGamesPlayed: n,
    homePointsForPerGame: 35,
    homePointsAgainstPerGame: 30,
    awayPointsForPerGame: 28,
    awayPointsAgainstPerGame: 21,
    leagueCompletedGames: 0,
    leagueAvgTotalPoints: null,
    offHome: 86,
    offAway: 84,
    defHome: 85,
    defAway: 83,
  });
  const one = lines.computeSportsbookOverUnder(mk(1));
  const four = lines.computeSportsbookOverUnder(mk(4));
  assert.ok(Math.abs(one.blendWeight - 1 / 3) < 1e-9);
  assert.ok(Math.abs(four.blendWeight - 2 / 3) < 1e-9);
  const pace = (35 + 21 + 28 + 30) / 2;
  assert.ok(Math.abs(one.projectedTotal - ((2 / 3) * one.prior + (1 / 3) * pace)) < 0.06);
  for (const r of [one, four]) {
    assert.ok(r.overUnder >= 41.5 && r.overUnder <= 74.5);
    assert.equal(Math.abs(r.overUnder % 1), 0.5);
    assert.equal(r.totalBasis, "team_scoring");
  }
  assert.equal(lines.totalBasisLabel("team_scoring", 1), "Pace blended");
  assert.equal(lines.totalBasisLabel("team_scoring", 4), "Scoring pace");
});

test("speed boost shifts the rating prior within its clamp", () => {
  const mk = (boost) =>
    lines.computeRatingsPrior({ offHome: 85, offAway: 85, defHome: 85, defAway: 85, speedMismatchBoost: boost });
  assert.equal(mk(0), 52);
  assert.equal(mk(3), 55);
  assert.equal(mk(20), 60);
  assert.equal(mk(-20), 48);
});

test("totals clamp to 41.5 through 74.5", () => {
  const hi = lines.computeSportsbookOverUnder({
    homeGamesPlayed: 0, awayGamesPlayed: 0, homePointsForPerGame: null, homePointsAgainstPerGame: null,
    awayPointsForPerGame: null, awayPointsAgainstPerGame: null, leagueCompletedGames: 0, leagueAvgTotalPoints: null,
    offHome: 99, offAway: 99, defHome: 60, defAway: 60, speedMismatchBoost: 8,
  });
  const lo = lines.computeSportsbookOverUnder({
    homeGamesPlayed: 0, awayGamesPlayed: 0, homePointsForPerGame: null, homePointsAgainstPerGame: null,
    awayPointsForPerGame: null, awayPointsAgainstPerGame: null, leagueCompletedGames: 0, leagueAvgTotalPoints: null,
    offHome: 60, offAway: 60, defHome: 99, defAway: 99, speedMismatchBoost: -4,
  });
  assert.equal(hi.overUnder, 74.5);
  assert.equal(lo.overUnder, 41.5);
});

test("repeated season param resolves first value, empty falls back, unknown warns", () => {
  const seasons = [{ seasonYear: 2026 }, { seasonYear: 2025 }];
  assert.equal(params.firstParam(["2026", "2025"]), "2026");
  const a = params.resolveSportsbookScope(["2026", "2025"], seasons, 2026);
  assert.equal(a.seasonYear, 2026);
  const b = params.resolveSportsbookScope([], seasons, 2026);
  assert.equal(b.seasonYear, 2026);
  assert.equal(b.isActiveSeason, true);
  const c = params.resolveSportsbookScope("1999", seasons, 2026);
  assert.equal(c.seasonYear, 2026);
  assert.ok(c.warning);
  const d = params.resolveSportsbookScope("2025", seasons, 2026);
  assert.equal(d.seasonYear, 2025);
  assert.equal(d.isActiveSeason, false);
  const e = params.resolveSportsbookScope("all", seasons, 2026);
  assert.equal(e.note, "Showing the current season.");
});

test("ET timestamps format in America/New_York on both sides of DST", () => {
  assert.equal(params.formatEtTimestamp("2026-07-04T16:30:00Z"), "Jul 4, 12:30 PM ET");
  assert.equal(params.formatEtTimestamp("2026-12-23T02:15:00Z"), "Dec 22, 9:15 PM ET");
  assert.equal(params.formatEtTimestamp(null), null);
});
