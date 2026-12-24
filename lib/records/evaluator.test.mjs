import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function loadTs(relPath, deps = {}) {
  const source = readFileSync(new URL(relPath, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext("(function(exports, require, module) {" + compiled + "\n})", {
    console, Date, Math, JSON, Map, Set, Array, Object, Number, String, Boolean, RegExp, structuredClone,
  })(mod.exports, (name) => deps[name], mod);
  return mod.exports;
}

const typesMod = loadTs("./types.ts");
const dynastyScopeMod = loadTs("./dynastyScope.ts");
const evalMod = loadTs("./evaluator.ts", { "./types": typesMod, "./dynastyScope": dynastyScopeMod });

function mkCandidate(overrides) {
  return {
    recordKey: "streak_pvp_wins",
    value: 3,
    holderKey: "coach:1",
    holderMemberUserId: 1,
    holderUserName: "RibFalcon",
    holderTeamKey: 101,
    holderTeamName: "Alabama",
    season: 2026,
    weekLabel: "Week 4",
    apiPeriodKey: "42:2026:5",
    matchupContext: "pvp",
    ...overrides,
  };
}

test("Layer 1: Season 1 baseline suppresses ordinary marks but alerts Historic Debuts", () => {
  const res = evalMod.evaluateRecordBatch({
    leagueId: 42,
    season: 2026,
    periodId: 5,
    weekLabel: "Week 4",
    apiPeriodKey: "42:2026:5",
    isFirstSeason: true,
    existingRecords: new Map(),
    candidates: [
      mkCandidate({ recordKey: "streak_pvp_wins", value: 3 }),
      mkCandidate({ recordKey: "sg_pass_yards", value: 520 }),
      mkCandidate({ recordKey: "elo_peak", value: 1620 }),
    ],
  });

  assert.equal(res.upsertedRecords.length, 3);
  const byKey = new Map(res.events.map((e) => [e.recordKey, e]));
  assert.equal(byKey.get("streak_pvp_wins")?.alertStatus, "suppressed_baseline");
  assert.equal(byKey.get("sg_pass_yards")?.alertStatus, "pending");
  assert.equal(byKey.get("elo_peak")?.alertStatus, "pending");
});

test("Layer 2: Minimum sample gates reject 2-game PvP streak and allow 3-game streak", () => {
  const res = evalMod.evaluateRecordBatch({
    leagueId: 42,
    season: 2026,
    periodId: 3,
    weekLabel: "Week 2",
    apiPeriodKey: "42:2026:3",
    existingRecords: new Map(),
    candidates: [
      mkCandidate({ recordKey: "streak_pvp_wins", value: 2 }),
      mkCandidate({ recordKey: "h2h_win_streak", value: 2 }),
      mkCandidate({ recordKey: "h2h_series_lead", value: 3 }),
    ],
  });

  assert.equal(res.upsertedRecords.length, 1);
  assert.equal(res.upsertedRecords[0].recordKey, "h2h_series_lead");
});

test("Layer 3: Anti-spam self-extension suppresses +1 ticks, alerts at cumulative +3, and new holder alerts immediately on +1", () => {
  const baseRow = {
    leagueId: 42,
    recordKey: "streak_pvp_wins",
    category: "streaks",
    scope: "streak",
    comparison: "higher",
    displayLabel: "Longest PvP Win Streak",
    currentValue: 7,
    displayValue: "7 Straight PvP Wins",
    holderKey: "coach:1",
    holderMemberUserId: 1,
    holderUserName: "RibFalcon",
    holderTeamKey: 101,
    holderTeamName: "Alabama",
    season: 2026,
    weekLabel: "Week 7",
    apiPeriodKey: "42:2026:8",
    achievedAt: "2026-10-10T00:00:00Z",
    lastAnnouncedValue: 7,
    tiedHolders: [],
    isBaseline: false,
    metadata: {},
  };

  /* Same holder 7 -> 8: silently updates currentValue, suppresses alert, preserves lastAnnouncedValue = 7 */
  const step8 = evalMod.evaluateRecordBatch({
    leagueId: 42, season: 2026, periodId: 9, weekLabel: "Week 8", apiPeriodKey: "42:2026:9",
    existingRecords: new Map([["streak_pvp_wins", baseRow]]),
    candidates: [mkCandidate({ value: 8, weekLabel: "Week 8", apiPeriodKey: "42:2026:9" })],
  });
  assert.equal(step8.upsertedRecords[0].currentValue, 8);
  assert.equal(step8.upsertedRecords[0].lastAnnouncedValue, 7);
  assert.equal(step8.events[0].alertStatus, "suppressed_self_extension");

  /* Same holder 8 -> 10 (delta +3 from lastAnnouncedValue = 7): fires alert! */
  const step10 = evalMod.evaluateRecordBatch({
    leagueId: 42, season: 2026, periodId: 11, weekLabel: "Week 10", apiPeriodKey: "42:2026:11",
    existingRecords: new Map([["streak_pvp_wins", step8.upsertedRecords[0]]]),
    candidates: [mkCandidate({ value: 10, weekLabel: "Week 10", apiPeriodKey: "42:2026:11" })],
  });
  assert.equal(step10.upsertedRecords[0].currentValue, 10);
  assert.equal(step10.events[0].alertStatus, "pending");
  assert.equal(step10.events[0].eventKind, "extended");

  /* Different holder hits 8 vs previous holder's 7: alerts IMMEDIATELY and populates brokenFrom* */
  const takeover = evalMod.evaluateRecordBatch({
    leagueId: 42, season: 2026, periodId: 9, weekLabel: "Week 8", apiPeriodKey: "42:2026:9",
    existingRecords: new Map([["streak_pvp_wins", baseRow]]),
    candidates: [
      mkCandidate({
        value: 8,
        holderKey: "coach:2",
        holderMemberUserId: 2,
        holderUserName: "Buckeye3333",
        holderTeamKey: 102,
        holderTeamName: "Ohio State",
      }),
    ],
  });
  assert.equal(takeover.events[0].eventKind, "broken");
  assert.equal(takeover.events[0].alertStatus, "pending");
  assert.equal(takeover.upsertedRecords[0].brokenFromValue, 7);
  assert.equal(takeover.upsertedRecords[0].brokenFromUserName, "RibFalcon");
});

test("Priority ranking and weekly cap: 5 simultaneous records -> top 2 pending in regular week, top 3 in Championship week", () => {
  const candidates = [
    mkCandidate({ recordKey: "natty_titles", value: 1 }),
    mkCandidate({ recordKey: "heisman_wins", value: 1 }),
    mkCandidate({ recordKey: "elo_peak", value: 1650 }),
    mkCandidate({ recordKey: "sg_pass_yards", value: 550 }),
    mkCandidate({ recordKey: "mov_overall", value: 56 }),
  ];

  const reg = evalMod.evaluateRecordBatch({
    leagueId: 42, season: 2027, periodId: 9, weekLabel: "Week 8", apiPeriodKey: "42:2027:9",
    existingRecords: new Map(),
    candidates,
  });
  assert.equal(reg.weeklyCap, 2);
  assert.equal(reg.events.filter((e) => e.alertStatus === "pending").length, 2);
  assert.equal(reg.events.filter((e) => e.alertStatus === "rolled_to_digest").length, 3);

  const champ = evalMod.evaluateRecordBatch({
    leagueId: 42, season: 2027, periodId: 18, weekLabel: "National Championship", apiPeriodKey: "42:2027:18",
    existingRecords: new Map(),
    candidates,
  });
  assert.equal(champ.weeklyCap, 3);
  assert.equal(champ.events.filter((e) => e.alertStatus === "pending").length, 3);
  assert.equal(champ.events.filter((e) => e.alertStatus === "rolled_to_digest").length, 2);
});

test("10. Evaluator backstop: a candidate with season 2006 and dynastyStartYear 2026 produces no upsert and no event", () => {
  const res = evalMod.evaluateRecordBatch({
    leagueId: 42, season: 2026, periodId: 1, weekLabel: "Week 0", apiPeriodKey: "42:2026:1",
    isFirstSeason: true,
    dynastyStartYear: 2026,
    existingRecords: new Map(),
    candidates: [
      mkCandidate({ recordKey: "heisman_wins", value: 7, season: 2006, holderTeamName: "Ohio State", holderPlayerName: "Troy Smith" }),
      mkCandidate({ recordKey: "natty_titles", value: 16, season: 2020 }),
      mkCandidate({ recordKey: "conf_titles", value: 3, season: undefined }),
    ],
  });
  assert.equal(res.upsertedRecords.length, 0);
  assert.equal(res.events.length, 0);

  const legit = evalMod.evaluateRecordBatch({
    leagueId: 42, season: 2026, periodId: 20, weekLabel: "National Championship", apiPeriodKey: "42:2026:20",
    isFirstSeason: true,
    dynastyStartYear: 2026,
    existingRecords: new Map(),
    candidates: [mkCandidate({ recordKey: "natty_titles", value: 1, season: 2026 })],
  });
  assert.equal(legit.upsertedRecords.length, 1);
  assert.equal(legit.events.length, 1);
  assert.equal(legit.events[0].alertStatus, "pending");
  assert.equal(legit.events[0].metadata.historicDebut, true);
});
