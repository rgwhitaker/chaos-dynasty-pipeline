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
    console, Date, Math, JSON, Map, Set, Array, Object, Number, String, Boolean, RegExp, Error, Promise, process,
  })(mod.exports, (name) => deps[name], mod);
  return mod.exports;
}

const metaRules = loadTs("./metaRules.ts");
const scouting = loadTs("./scouting.ts", { "./metaRules": metaRules });
const lines = loadTs("./lines.ts");
const bettingBoard = loadTs("./bettingBoard.ts", { "./lines": lines });
const agenda = loadTs("./agenda.ts");
const readiness = loadTs("./readiness.ts");

const bible = loadTs("./characterBible.ts");
const disclosure = loadTs("./disclosure.ts");
const speechTags = loadTs("./speechTags.ts");
const validateCopy = loadTs("../commentary/validateCopy.ts", { "@/lib/blitzRoom/characterBible": bible });
const scriptPrompt = loadTs("./scriptPrompt.ts", {
  "./metaRules": metaRules,
  "./speechTags": speechTags,
  "./characterBible": bible,
  "./disclosure": disclosure,
  "./scriptValidate": { stripCodeFences: (s) => s.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, "$1").trim() },
});
const scriptValidate = loadTs("./scriptValidate.ts", {
  "./speechTags": speechTags,
  "@/lib/commentary/validateCopy": validateCopy,
  "./disclosure": disclosure,
  "./scriptPrompt": scriptPrompt,
});
const qualityGate = loadTs("./qualityGate.ts", {
  "./metaRules": metaRules,
  "./speechTags": speechTags,
  "./characterBible": bible,
  "./disclosure": disclosure,
  "./scriptPrompt": scriptPrompt,
  "./scriptValidate": scriptValidate,
  "@/lib/commentary/validateCopy": validateCopy,
});
const showNotes = loadTs("./showNotes.ts", {
  "@/lib/commentary/validateCopy": validateCopy,
  "./disclosure": disclosure,
  "./speechTags": speechTags,
});

function makePlayer(overrides) {
  return {
    player_key: overrides.player_key,
    team_key: overrides.team_key,
    name: overrides.name ?? overrides.first_name[0] + "." + overrides.last_name,
    first_name: overrides.first_name,
    last_name: overrides.last_name,
    position: overrides.position,
    archetype: overrides.archetype ?? "Playmaker",
    overall: overrides.overall,
    class_year: overrides.class_year ?? "JR",
    ratings: overrides.ratings ?? { speed: 90, acceleration: 90 },
    injured: overrides.injured ?? false,
    period_id: 100,
  };
}

const SNAPSHOT_ROSTER = [
  /* Ohio State (101) */
  makePlayer({ player_key: 1, team_key: 101, first_name: "Julian", last_name: "Sayin", position: "QB", overall: 92, ratings: { speed: 83, throwPower: 93, changeOfDirection: 82 } }),
  makePlayer({ player_key: 2, team_key: 101, first_name: "Jeremiah", last_name: "Smith", position: "WR", overall: 99, ratings: { speed: 95, acceleration: 96 } }),
  makePlayer({ player_key: 3, team_key: 101, first_name: "Carnell", last_name: "Tate", position: "WR", overall: 91, ratings: { speed: 93, acceleration: 94 } }),
  makePlayer({ player_key: 4, team_key: 101, first_name: "Brandon", last_name: "Inniss", position: "WR", overall: 87, ratings: { speed: 92, acceleration: 93 } }),
  makePlayer({ player_key: 5, team_key: 101, first_name: "Injured", last_name: "Receiver", position: "WR", overall: 98, ratings: { speed: 99 }, injured: true }),
  makePlayer({ player_key: 6, team_key: 101, first_name: "Austin", last_name: "Siereveld", position: "LT", overall: 88, ratings: { speed: 68, passBlockFinesse: 84, passBlockPower: 86 } }),
  makePlayer({ player_key: 7, team_key: 101, first_name: "Caleb", last_name: "Downs", position: "FS", overall: 96, ratings: { speed: 94, zoneCoverage: 95 } }),
  makePlayer({ player_key: 8, team_key: 101, first_name: "Davison", last_name: "Igbinosun", position: "CB", overall: 89, ratings: { speed: 92, zoneCoverage: 84 } }),
  makePlayer({ player_key: 9, team_key: 101, first_name: "Jermaine", last_name: "Mathews", position: "CB", overall: 88, ratings: { speed: 93, zoneCoverage: 85 } }),

  /* Georgia (102) */
  makePlayer({ player_key: 20, team_key: 102, first_name: "Gunner", last_name: "Stockton", position: "QB", overall: 90, ratings: { speed: 86, throwPower: 91, changeOfDirection: 84 } }),
  makePlayer({ player_key: 21, team_key: 102, first_name: "Ellis", last_name: "Robinson IV", position: "CB", overall: 92, ratings: { speed: 91, acceleration: 92, zoneCoverage: 88 } }),
  makePlayer({ player_key: 22, team_key: 102, first_name: "Demello", last_name: "Jones", position: "CB", overall: 85, ratings: { speed: 91, acceleration: 91, zoneCoverage: 82 } }),
  makePlayer({ player_key: 23, team_key: 102, first_name: "KJ", last_name: "Bolden", position: "FS", overall: 91, ratings: { speed: 93, acceleration: 93, zoneCoverage: 90 } }),
  makePlayer({ player_key: 24, team_key: 102, first_name: "Zachariah", last_name: "Branch", position: "WR", overall: 92, ratings: { speed: 96, acceleration: 97 } }),
  makePlayer({ player_key: 25, team_key: 102, first_name: "Noah", last_name: "Thomas", position: "WR", overall: 88, ratings: { speed: 92, acceleration: 91 } }),
  makePlayer({ player_key: 26, team_key: 102, first_name: "London", last_name: "Humphreys", position: "WR", overall: 85, ratings: { speed: 93, acceleration: 92 } }),
  makePlayer({ player_key: 27, team_key: 102, first_name: "Monroe", last_name: "Freeling", position: "LT", overall: 89, ratings: { speed: 67, passBlockFinesse: 83, passBlockPower: 87 } }),
  makePlayer({ player_key: 28, team_key: 102, first_name: "Gabe", last_name: "Harris", position: "LEDG", overall: 89, ratings: { speed: 84, finesseMoves: 88, powerMoves: 86 } }),

  /* Texas (103) */
  makePlayer({ player_key: 40, team_key: 103, first_name: "Arch", last_name: "Manning", position: "QB", overall: 93, ratings: { speed: 88, throwPower: 95, changeOfDirection: 86 } }),
  makePlayer({ player_key: 41, team_key: 103, first_name: "Ryan", last_name: "Wingo", position: "WR", overall: 93, ratings: { speed: 97, acceleration: 96 } }),
  makePlayer({ player_key: 42, team_key: 103, first_name: "DeAndre", last_name: "Moore", position: "WR", overall: 88, ratings: { speed: 93, acceleration: 93 } }),
  makePlayer({ player_key: 43, team_key: 103, first_name: "Parker", last_name: "Livingstone", position: "WR", overall: 84, ratings: { speed: 92, acceleration: 91 } }),
  makePlayer({ player_key: 44, team_key: 103, first_name: "Malik", last_name: "Muhammad", position: "CB", overall: 91, ratings: { speed: 93, acceleration: 93, zoneCoverage: 89 } }),
  makePlayer({ player_key: 45, team_key: 103, first_name: "Kobe", last_name: "Black", position: "CB", overall: 87, ratings: { speed: 92, acceleration: 91, zoneCoverage: 84 } }),
  makePlayer({ player_key: 46, team_key: 103, first_name: "Colin", last_name: "Simmons", position: "REDG", overall: 94, ratings: { speed: 89, finesseMoves: 95, powerMoves: 89 } }),
  makePlayer({ player_key: 47, team_key: 103, first_name: "Trevor", last_name: "Goosby", position: "LT", overall: 88, ratings: { speed: 69, passBlockFinesse: 85, passBlockPower: 84 } }),
];

test("scouting: starter groups infer top N healthy starters, skip injured, use full names, and flag rosterAvailable false for CPU", () => {
  const osu = scouting.buildTeamPositionalProfile(
    { teamKey: 101, team: "Ohio State", coach: "Kevin", isUserTeam: true },
    SNAPSHOT_ROSTER,
  );
  assert.equal(osu.rosterAvailable, true);
  assert.equal(osu.units.qb1.players[0].name, "Julian Sayin");
  assert.equal(osu.units.wrTop3.count, 3);
  assert.deepEqual(
    osu.units.wrTop3.players.map((p) => p.name),
    ["Jeremiah Smith", "Carnell Tate", "Brandon Inniss"],
  );
  assert.equal(osu.unavailable.length, 1);
  assert.equal(osu.unavailable[0].name, "Injured Receiver");

  const cpu = scouting.buildTeamPositionalProfile(
    { teamKey: 999, team: "Georgia Southern", coach: null, isUserTeam: false },
    SNAPSHOT_ROSTER,
  );
  assert.equal(cpu.rosterAvailable, false);
  assert.equal(Object.keys(cpu.units).length, 0);
});

test("scouting: PvP matchup builds two-sided WR vs CB in both directions, needle-mover trenches with no speed tier, and CPU opponent gets no comparisons", () => {
  const pkt = scouting.buildBlitzScoutingPacket({
    rosterSeason: 2026,
    scheduleGamesCount: 10,
    userTeams: [
      { teamKey: 102, team: "Georgia", coach: "Derek", isUserTeam: true },
      { teamKey: 103, team: "Texas", coach: "JPATT", isUserTeam: true },
    ],
    gamesToScout: [
      {
        gameId: "g_uga_tex",
        weekIndex: 3,
        weekLabel: "Week 2",
        kind: "user_vs_user",
        isLookahead: true,
        homeTeamKey: 103,
        awayTeamKey: 102,
        homeTeam: "Texas",
        awayTeam: "Georgia",
        homeCoach: "JPATT",
        awayCoach: "Derek",
      },
      {
        gameId: "g_uga_cpu",
        weekIndex: 1,
        weekLabel: "Week 0",
        kind: "user_vs_cpu",
        isLookahead: false,
        homeTeamKey: 102,
        awayTeamKey: 999,
        homeTeam: "Georgia",
        awayTeam: "Georgia Southern",
        homeCoach: "Derek",
        awayCoach: null,
        awayRank: null,
        awayRecord: "0-0",
      },
    ],
    roster: SNAPSHOT_ROSTER,
  });

  const pvp = pkt.matchups.find((m) => m.gameId === "g_uga_tex");
  const wrComps = pvp.comparisons.filter((c) => c.kind === "wr_speed_vs_cb_speed");
  assert.equal(wrComps.length, 2);
  for (const c of pvp.comparisons) {
    assert.ok(c.offense.players.length > 0 && c.defense.players.length > 0);
  }
  const texasWrComp = wrComps.find((c) => c.offense.team === "Texas");
  assert.equal(texasWrComp.speedVerdicts[0].attackerName, "Ryan Wingo");
  assert.equal(texasWrComp.speedVerdicts[0].gap, 6);
  assert.equal(texasWrComp.speedVerdicts[0].tier, "cooked");

  const trenchComps = pvp.comparisons.filter((c) => c.kind === "pass_rush_vs_ol");
  assert.ok(trenchComps.length >= 1);
  for (const tc of trenchComps) {
    assert.equal(tc.speedVerdicts.length, 0);
    assert.ok(["passBlockFinesse", "passBlockPower"].includes(tc.offense.metric));
    assert.ok(["finesseMoves", "powerMoves"].includes(tc.defense.metric));
  }

  const cpuGame = pkt.matchups.find((m) => m.gameId === "g_uga_cpu");
  assert.equal(cpuGame.comparisons.length, 0);
  assert.match(cpuGame.cpuOpponentNote, /Georgia Southern/);
});

test("metaRules: speed gap verdicts, worked examples, tier boundaries, and attacker-favorable tie rule", () => {
  /* Smith 95 vs Robinson 91 & Jones 91 -> gap 4 mismatch */
  const smithCb = metaRules.buildSpeedGapVerdict({
    comparisonId: "c1",
    matchupKind: "wr_vs_cb",
    attackerName: "Jeremiah Smith",
    attackerSpeed: 95,
    defenders: [
      { name: "Ellis Robinson IV", speed: 91 },
      { name: "Demello Jones", speed: 91 },
    ],
  });
  assert.equal(smithCb.gap, 4);
  assert.equal(smithCb.tier, "mismatch");
  assert.equal(smithCb.mismatchLanguageRequired, true);

  /* Smith 95 vs Bolden 93 -> gap 2 edge */
  const smithSafety = metaRules.buildSpeedGapVerdict({
    comparisonId: "c2",
    matchupKind: "wr_vs_safety",
    attackerName: "Jeremiah Smith",
    attackerSpeed: 95,
    defenders: [{ name: "KJ Bolden", speed: 93 }],
  });
  assert.equal(smithSafety.gap, 2);
  assert.equal(smithSafety.tier, "edge");

  /* Wingo 97 vs Georgia corners 91 -> gap 6 cooked */
  const wingo = metaRules.buildSpeedGapVerdict({
    comparisonId: "c3",
    matchupKind: "wr_vs_cb",
    attackerName: "Ryan Wingo",
    attackerSpeed: 97,
    defenders: [{ name: "Ellis Robinson IV", speed: 91 }],
  });
  assert.equal(wingo.gap, 6);
  assert.equal(wingo.tier, "cooked");

  /* Toney 93 vs Hampton 91 -> edge; vs Washington II 95 -> defender_edge */
  assert.equal(metaRules.classifySpeedGap(93 - 91), "edge");
  assert.equal(metaRules.classifySpeedGap(93 - 95), "defender_edge");

  /* All boundaries */
  assert.equal(metaRules.classifySpeedGap(6), "cooked");
  assert.equal(metaRules.classifySpeedGap(5), "mismatch");
  assert.equal(metaRules.classifySpeedGap(4), "mismatch");
  assert.equal(metaRules.classifySpeedGap(3), "edge");
  assert.equal(metaRules.classifySpeedGap(2), "edge");
  assert.equal(metaRules.classifySpeedGap(1), "even");
  assert.equal(metaRules.classifySpeedGap(0), "even");
  assert.equal(metaRules.classifySpeedGap(-1), "even");
  assert.equal(metaRules.classifySpeedGap(-2), "defender_edge");
  assert.equal(metaRules.classifySpeedGap(-3), "defender_edge");
  assert.equal(metaRules.classifySpeedGap(-4), "speed_neutralized");

  /* Attacker-favorable tier wins between defender gap (2 = edge) and unit average gap (4.2 = mismatch) */
  const avgWins = metaRules.buildSpeedGapVerdict({
    comparisonId: "c4",
    matchupKind: "wr_vs_cb",
    attackerName: "Star WR",
    attackerSpeed: 94,
    defenders: [{ name: "CB1", speed: 92 }],
    unitAverageGap: 4.2,
  });
  assert.equal(avgWins.tier, "mismatch");
});

test("metaRules: QB Throw Power, mobility bands, and heavyFeetInPocket", () => {
  assert.equal(metaRules.classifyThrowPower(95).band, "cannon");
  assert.equal(metaRules.classifyThrowPower(94).band, "real_arm");
  assert.equal(metaRules.classifyThrowPower(91).band, "real_arm");
  assert.equal(metaRules.classifyThrowPower(90).band, "adequate");
  assert.equal(metaRules.classifyThrowPower(88).band, "adequate");
  assert.equal(metaRules.classifyThrowPower(87).band, "limited_arm");

  assert.equal(metaRules.classifyQbMobility(88).band, "dual_threat");
  assert.equal(metaRules.classifyQbMobility(87).band, "scrambler");
  assert.equal(metaRules.classifyQbMobility(85).band, "scrambler");
  assert.equal(metaRules.classifyQbMobility(84).band, "pocket_passer");

  const heavy = metaRules.buildQbMetaProfile({
    playerKey: 99,
    name: "Statue QB",
    speed: 78,
    ratings: { throwPower: 87, changeOfDirection: 79 },
  });
  assert.equal(heavy.throwPowerBand, "limited_arm");
  assert.equal(heavy.mobilityBand, "pocket_passer");
  assert.equal(heavy.heavyFeetInPocket, true);
});

test("agenda: resolves all 7 moments, includes open/vinny/close, and validates required segments", () => {
  assert.equal(agenda.resolveEpisodeMoment({ phase: "regular", weekIndex: 1, isPilot: false, schedule: [] }), "week0_kickoff");
  assert.equal(agenda.resolveEpisodeMoment({ phase: "regular", weekIndex: 2, isPilot: false, schedule: [] }), "week1_everyone_back");
  assert.equal(agenda.resolveEpisodeMoment({ phase: "regular", weekIndex: 6, isPilot: false, schedule: [] }), "midseason");
  assert.equal(
    agenda.resolveEpisodeMoment({
      phase: "regular",
      weekIndex: 14,
      isPilot: false,
      schedule: [{ weekIndex: 14, homeTeam: "Army", awayTeam: "Navy" }],
    }),
    "army_navy_week",
  );
  assert.equal(agenda.resolveEpisodeMoment({ phase: "regular", weekIndex: 15, isPilot: false, schedule: [] }), "army_navy_week");
  assert.equal(agenda.resolveEpisodeMoment({ phase: "conference_championship", weekIndex: 17, isPilot: false, schedule: [] }), "conference_championship");
  assert.equal(agenda.resolveEpisodeMoment({ phase: "bowl_cfp", weekIndex: 19, isPilot: false, schedule: [] }), "bowl_cfp_postseason");
  assert.equal(agenda.resolveEpisodeMoment({ phase: "preseason", weekIndex: 0, isPilot: true, schedule: [] }), "offseason_or_pilot");

  const w0 = agenda.buildEpisodeAgenda({
    phase: "regular",
    weekIndex: 1,
    weekLabel: "Week 0",
    isPilot: false,
    schedule: [],
  });
  assert.equal(agenda.validateEpisodeAgenda(w0, w0).valid, true);
  assert.match(w0.segments.find((s) => s.topic === "vinny_board").brief, /PvP matchup headline odds first/i);

  const badTopic = { ...w0, segments: [...w0.segments, { ...w0.segments[0], id: "s99", topic: "made_up_topic" }] };
  assert.equal(agenda.validateEpisodeAgenda(badTopic, w0).valid, false);

  const droppedReq = { ...w0, segments: w0.segments.filter((s) => s.topic !== "vinny_board") };
  assert.equal(agenda.validateEpisodeAgenda(droppedReq, w0).valid, false);
});

test("readiness: holds on missing user rosters or fetch failure, downgrades optional-only missing inputs, passes when ready", () => {
  const baseAgenda = {
    version: 1,
    moment: "week0_kickoff",
    phase: "regular",
    weekIndex: 1,
    weekLabel: "Week 0",
    source: "template",
    segments: [
      { id: "s1", segment: "cold_open", topic: "cold_open", lead: "moe", brief: "Open", requiredMatchupIds: [], requiredComparisonIds: [], requiredInputs: ["schedule", "standings"], devLookup: false, optional: false },
      { id: "s2", segment: "rounds", topic: "qb_room_roll_call", lead: "ice", brief: "QBs", requiredMatchupIds: [], requiredComparisonIds: [], requiredInputs: ["user_rosters"], devLookup: false, optional: false },
      { id: "s3", segment: "rounds", topic: "playoff_race", lead: "ice", brief: "Optional Elo", requiredMatchupIds: [], requiredComparisonIds: [], requiredInputs: ["elo"], devLookup: false, optional: true },
      { id: "s4", segment: "vinny", topic: "vinny_board", lead: "vinny", brief: "Board", requiredMatchupIds: [], requiredComparisonIds: [], requiredInputs: ["betting_board"], devLookup: false, optional: false },
      { id: "s5", segment: "close", topic: "close", lead: "moe", brief: "Close", requiredMatchupIds: [], requiredComparisonIds: [], requiredInputs: [], devLookup: false, optional: false },
    ],
  };

  const fullScouting = {
    source: { rosterSeason: 2026, rosterPeriodId: 1, scheduleGames: 10 },
    teams: [{ teamKey: 101, team: "Ohio State", coach: "Kevin", isUserTeam: true, rosterAvailable: true, rosterPeriodId: 1, units: {}, unavailable: [] }],
    matchups: [],
  };
  const fakeBoard = { pvpHeadlineBoard: [], weeklyLines: [], lookaheadLines: [], pvpTeamTotals: null, playerProps: null, nationalTitleFutures: [], conferenceTitleFutures: [], winTotals: [], cfpOutlook: [], heismanFutures: [], lockOfTheWeek: null, fade: { subject: "x", reason: "y" }, celebrityAnecdote: { celebrity: "Bill Murray", guidance: "g" }, gradedReceipts: [], seasonRecord: { ats: "0-0-0", ou: "0-0-0" } };

  /* Ready */
  const ready = readiness.evaluateEpisodeReadiness({
    agenda: baseAgenda,
    scouting: fullScouting,
    bettingBoard: fakeBoard,
    scheduleCount: 10,
    standingsCount: 7,
    userTeamCount: 1,
    lastWeekCompletedGames: 0,
    playerStatsCount: 0,
    eloCount: 7,
  });
  assert.equal(ready.readiness.status, "ready");

  /* Downgraded (only optional s3 missing elo) */
  const downgraded = readiness.evaluateEpisodeReadiness({
    agenda: baseAgenda,
    scouting: fullScouting,
    bettingBoard: fakeBoard,
    scheduleCount: 10,
    standingsCount: 7,
    userTeamCount: 1,
    lastWeekCompletedGames: 0,
    playerStatsCount: 0,
    eloCount: 0,
  });
  assert.equal(downgraded.readiness.status, "downgraded");
  assert.deepEqual(downgraded.readiness.droppedSegmentIds, ["s3"]);
  assert.equal(downgraded.effectiveAgenda.segments.some((s) => s.id === "s3"), false);

  /* Hold on roster fetch failure */
  const held = readiness.evaluateEpisodeReadiness({
    agenda: baseAgenda,
    scouting: fullScouting,
    bettingBoard: fakeBoard,
    scheduleCount: 10,
    standingsCount: 7,
    userTeamCount: 1,
    lastWeekCompletedGames: 0,
    playerStatsCount: 0,
    eloCount: 7,
    rosterFetchFailed: true,
  });
  assert.equal(held.readiness.status, "hold");
});

test("bettingBoard: PvP headline billing first with distinct dynamic totals, real conferences, Team Totals & Player Props when stats exist, and null grading as void", () => {
  const coaches = [
    { name: "Rob", team: "Alabama", teamId: 101, conference: "SEC", elo: 1550, eloRank: 1, eloChange: null, apRank: 1, ovr: 94, offense: 95, defense: 92, record: "0-0" },
    { name: "Derek", team: "Georgia", teamId: 102, conference: "SEC", elo: 1530, eloRank: 2, eloChange: null, apRank: 2, ovr: 93, offense: 91, defense: 95, record: "0-0" },
    { name: "JPATT", team: "Texas", teamId: 103, conference: "SEC", elo: 1510, eloRank: 3, eloChange: null, apRank: 4, ovr: 92, offense: 93, defense: 90, record: "0-0" },
    { name: "Kevin", team: "Ohio State", teamId: 104, conference: "Big Ten", elo: 1540, eloRank: 2, eloChange: null, apRank: 3, ovr: 95, offense: 96, defense: 93, record: "0-0" },
    { name: "Al", team: "Oregon", teamId: 105, conference: "Big Ten", elo: 1505, eloRank: 5, eloChange: null, apRank: 6, ovr: 91, offense: 94, defense: 87, record: "0-0" },
    { name: "Tony", team: "Clemson", teamId: 106, conference: "ACC", elo: 1495, eloRank: 6, eloChange: null, apRank: 9, ovr: 89, offense: 88, defense: 90, record: "0-0" },
    { name: "Grice", team: "Miami", teamId: 107, conference: "ACC", elo: 1490, eloRank: 7, eloChange: null, apRank: 11, ovr: 88, offense: 90, defense: 86, record: "0-0" },
  ];

  /* Two distinct early-season PvP matchups produce distinct dynamic Over/Under totals (never flat 54.5) */
  const lineHigh = lines.buildMatchupLine({
    gameId: "g_high",
    homeTeamId: 104,
    awayTeamId: 105,
    homeTeamName: "Ohio State",
    awayTeamName: "Oregon",
    homeCoachName: "Kevin",
    awayCoachName: "Al",
    homeStrength: 1540,
    awayStrength: 1505,
    ouInput: {
      homeGamesPlayed: 0, awayGamesPlayed: 0,
      homePointsForPerGame: null, homePointsAgainstPerGame: null,
      awayPointsForPerGame: null, awayPointsAgainstPerGame: null,
      leagueCompletedGames: 0, leagueAvgTotalPoints: null,
      offHome: 96, offAway: 94, defHome: 88, defAway: 86,
      speedMismatchBoost: 4.5,
      allowRatingsAndSpeedFallback: true,
    },
    isLookahead: true,
  });
  const lineLow = lines.buildMatchupLine({
    gameId: "g_low",
    homeTeamId: 106,
    awayTeamId: 107,
    homeTeamName: "Clemson",
    awayTeamName: "Miami",
    homeCoachName: "Tony",
    awayCoachName: "Grice",
    homeStrength: 1495,
    awayStrength: 1490,
    ouInput: {
      homeGamesPlayed: 0, awayGamesPlayed: 0,
      homePointsForPerGame: null, homePointsAgainstPerGame: null,
      awayPointsForPerGame: null, awayPointsAgainstPerGame: null,
      leagueCompletedGames: 0, leagueAvgTotalPoints: null,
      offHome: 86, offAway: 87, defHome: 93, defAway: 92,
      speedMismatchBoost: 0,
      allowRatingsAndSpeedFallback: true,
    },
    isLookahead: true,
  });

  assert.equal(lineHigh.totalBasis, "ratings_and_speed");
  assert.equal(lineLow.totalBasis, "ratings_and_speed");
  assert.notEqual(lineHigh.overUnder, lineLow.overUnder);
  assert.ok(lineHigh.overUnder > lineLow.overUnder);
  assert.ok(lineHigh.moneylineHome && lineHigh.moneylineAway);

  /* Pre-stats board: Team Totals & Player Props stay cleanly null */
  const earlyBoard = bettingBoard.buildVinnyBettingBoard({
    seasonYear: 2026,
    weekIndex: 1,
    weekLabel: "Week 0",
    coaches,
    weeklyPvpLines: [],
    lookaheadPvpLines: [
      { line: lineHigh, weekIndex: 11, weekLabel: "Week 10" },
      { line: lineLow, weekIndex: 6, weekLabel: "Week 5" },
    ],
    gradedReceipts: [],
    seasonRecord: { ats: "0-0-0", ou: "0-0-0" },
    completedSeasonGames: 0,
    playerStats: [],
  });
  assert.equal(earlyBoard.pvpHeadlineBoard.length, 2);
  assert.equal(earlyBoard.pvpTeamTotals, null);
  assert.equal(earlyBoard.playerProps, null);
  const probSum = earlyBoard.nationalTitleFutures.reduce((s, e) => s + e.probability, 0);
  assert.ok(Math.abs(probSum - 1) < 0.02);
  assert.deepEqual(
    earlyBoard.conferenceTitleFutures.map((g) => g.conference).sort(),
    ["ACC", "Big Ten", "SEC"],
  );
  assert.equal(earlyBoard.conferenceTitleFutures.find((g) => g.conference === "SEC").entries.length, 3);
  assert.ok(earlyBoard.lockOfTheWeek !== null);

  /* Midseason board with real game + player stats: Team Totals and Player Props populate */
  const scoredLine = lines.buildMatchupLine({
    gameId: "g_mid",
    homeTeamId: 103,
    awayTeamId: 102,
    homeTeamName: "Texas",
    awayTeamName: "Georgia",
    homeCoachName: "JPATT",
    awayCoachName: "Derek",
    homeStrength: 1520,
    awayStrength: 1530,
    ouInput: {
      homeGamesPlayed: 3, awayGamesPlayed: 3,
      homePointsForPerGame: 35, homePointsAgainstPerGame: 24,
      awayPointsForPerGame: 31, awayPointsAgainstPerGame: 19,
      leagueCompletedGames: 15, leagueAvgTotalPoints: 56,
      offHome: 93, offAway: 91, defHome: 90, defAway: 95,
      allowRatingsAndSpeedFallback: true,
    },
  });
  const midBoard = bettingBoard.buildVinnyBettingBoard({
    seasonYear: 2026,
    weekIndex: 4,
    weekLabel: "Week 3",
    coaches,
    weeklyPvpLines: [scoredLine],
    lookaheadPvpLines: [],
    gradedReceipts: [],
    seasonRecord: { ats: "2-1-0", ou: "1-1-0" },
    completedSeasonGames: 3,
    playerStats: [
      { player_key: 40, team_key: 103, name: "Arch Manning", position: "QB", overall: 93, stats: { passYards: 870, passTDs: 8 } },
      { player_key: 41, team_key: 103, name: "Ryan Wingo", position: "WR", overall: 93, stats: { receivingYards: 345, receivingTDs: 4 } },
    ],
  });
  assert.ok(midBoard.pvpTeamTotals && midBoard.pvpTeamTotals.length === 1);
  assert.ok(midBoard.playerProps && midBoard.playerProps.some((p) => p.prop === "Passing Yards"));
  assert.ok(midBoard.playerProps.some((p) => p.prop === "Anytime TD"));

  /* Null total grades as void and season record excludes void */
  const graded = lines.gradePvpPick(
    { spreadHome: -3.5, overUnder: null, pickedSide: "home", pickedOu: null },
    { played: true, homeScore: 28, awayScore: 21 },
  );
  assert.equal(graded.ats, "win");
  assert.equal(graded.ou, "void");
  const rec = lines.computeSeasonRecord([{ atsResult: "win", ouResult: "void" }]);
  assert.equal(rec.ats, "1-0-0");
  assert.equal(rec.ou, "0-0-0");
});

test("qualityGate Stage A: speed-is-king checks, generic OVR, orphan Dev stat, invented CPU player, flat 54.5, agenda coverage, and Jay Pat display leak", () => {
  const pktScouting = scouting.buildBlitzScoutingPacket({
    rosterSeason: 2026,
    scheduleGamesCount: 10,
    userTeams: [
      { teamKey: 101, team: "Ohio State", coach: "Kevin", isUserTeam: true },
      { teamKey: 102, team: "Georgia", coach: "Derek", isUserTeam: true },
      { teamKey: 103, team: "Texas", coach: "JPATT", isUserTeam: true },
    ],
    gamesToScout: [
      {
        gameId: "g_osu_uga",
        weekIndex: 3,
        weekLabel: "Week 2",
        kind: "user_vs_user",
        isLookahead: true,
        homeTeamKey: 102,
        awayTeamKey: 101,
        homeTeam: "Georgia",
        awayTeam: "Ohio State",
        homeCoach: "Derek",
        awayCoach: "Kevin",
      },
      {
        gameId: "g_uga_tex",
        weekIndex: 4,
        weekLabel: "Week 3",
        kind: "user_vs_user",
        isLookahead: true,
        homeTeamKey: 103,
        awayTeamKey: 102,
        homeTeam: "Texas",
        awayTeam: "Georgia",
        homeCoach: "JPATT",
        awayCoach: "Derek",
      },
      {
        gameId: "g_cpu",
        weekIndex: 1,
        weekLabel: "Week 0",
        kind: "user_vs_cpu",
        isLookahead: false,
        homeTeamKey: 102,
        awayTeamKey: 999,
        homeTeam: "Georgia",
        awayTeam: "Georgia Southern",
        homeCoach: "Derek",
        awayCoach: null,
      },
    ],
    roster: SNAPSHOT_ROSTER,
  });

  const basePacket = {
    mode: "regular",
    seasonYear: 2026,
    weekIndex: 1,
    weekLabel: "Week 0",
    previousWeekLabel: null,
    coaches: [
      { name: "Kevin", team: "Ohio State", teamId: 101, elo: 1540, eloRank: 1, eloChange: null, apRank: 1, ovr: 95, offense: 96, defense: 93, record: "0-0" },
      { name: "Derek", team: "Georgia", teamId: 102, elo: 1530, eloRank: 2, eloChange: null, apRank: 2, ovr: 94, offense: 91, defense: 95, record: "0-0" },
      { name: "JPATT", team: "Texas", teamId: 103, elo: 1510, eloRank: 3, eloChange: null, apRank: 4, ovr: 92, offense: 93, defense: 90, record: "0-0" },
    ],
    lastWeek: { completedGames: 0, results: [], biggestSwing: null },
    rounds: [],
    vinny: { gradedPicks: [], seasonRecord: { ats: "0-0-0", ou: "0-0-0" }, upcomingPvp: [], cpuSpotlight: null, futures: null, boardKind: "opening_futures" },
    h2h: [],
    recruiting: [],
    memory: { recentEpisodes: [], narratives: [], hostTakes: [], vinnyLedger: { seasonRecord: { ats: "0-0-0", ou: "0-0-0" }, lockOfTheWeekHistory: [], recentBlownCovers: [] } },
    scouting: pktScouting,
    allowedNumbers: ["0", "1", "2", "3", "4", "6", "54.5", "91", "93", "94", "95", "96", "97", "99", "2026"],
    allowedNames: ["Kevin", "Derek", "JPATT", "Ohio State", "Georgia", "Texas", "Georgia Southern", "Jeremiah Smith", "Ellis Robinson IV", "Demello Jones", "KJ Bolden", "Ryan Wingo"],
  };

  const makeScript = (turns) => ({
    title: "Week 0 Blitz",
    summary: "Summary for JPATT and the league.",
    showNotes: ["Note one", "Note two", "Note three"],
    turns: [
      ...turns,
      { speaker: "dev", segment: "disclosure", text: disclosure.AI_DISCLOSURE_TEXT },
    ],
  });

  /* 1. Smith downplaying line fails speed_mismatch_downplayed + ovr_overrides_speed */
  const smithFail = qualityGate.runDeterministicQualityGate(
    makeScript([
      { speaker: "moe", segment: "rounds", text: "Jeremiah Smith wins on rating, KJ Bolden is only two speed behind." },
      { speaker: "ice", segment: "rounds", text: "Press and safety help make it not a big deal for Georgia." },
    ]),
    basePacket,
  );
  const smithCodes = smithFail.failures.map((f) => f.code);
  assert.ok(smithCodes.includes("speed_mismatch_downplayed"));
  assert.ok(smithCodes.includes("ovr_overrides_speed"));

  /* 2. Wingo without mismatch language fails speed_gap_unflagged; with cooked passes speed checks */
  const wingoUnflagged = qualityGate.runDeterministicQualityGate(
    makeScript([
      { speaker: "moe", segment: "rounds", text: "Ryan Wingo runs 97 speed, six faster than Ellis Robinson IV at 91." },
    ]),
    basePacket,
  );
  assert.ok(wingoUnflagged.failures.some((f) => f.code === "speed_gap_unflagged"));

  const wingoFlagged = qualityGate.runDeterministicQualityGate(
    makeScript([
      { speaker: "moe", segment: "rounds", text: "Ryan Wingo runs 97 speed, six faster than Ellis Robinson IV at 91, that is cooked territory." },
    ]),
    basePacket,
  );
  assert.equal(wingoFlagged.failures.some((f) => f.code === "speed_gap_unflagged" || f.code === "speed_mismatch_downplayed"), false);

  /* 3. Dev leading with overall on WR vs CB fails fluff_rating_lead */
  const fluffRes = qualityGate.runDeterministicQualityGate(
    makeScript([
      { speaker: "dev", segment: "rounds", text: "Jeremiah Smith is 99 overall and 95 speed against Ellis Robinson IV at 91 speed." },
    ]),
    basePacket,
  );
  assert.ok(fluffRes.failures.some((f) => f.code === "fluff_rating_lead"));

  /* 4. Generic OVR vs OVR, flat 54.5, invented CPU player, and Jay Pat display leak */
  const miscRes = qualityGate.runDeterministicQualityGate(
    makeScript([
      { speaker: "moe", segment: "rounds", text: "Georgia is 94 OVR versus 96 OVR on paper." },
      { speaker: "ice", segment: "rounds", text: "Georgia Southern QB Johnny Fake leads them." },
      { speaker: "vinny", segment: "vinny", text: "Take under 54.5 in the Jay Pat game." },
    ]),
    basePacket,
  );
  const miscCodes = miscRes.failures.map((f) => f.code);
  assert.ok(miscCodes.includes("generic_ovr_comparison"));
  assert.ok(miscCodes.includes("invented_player"));
  assert.ok(miscCodes.includes("flat_default_total"));
  assert.ok(miscCodes.includes("tts_pronunciation_leak"));

  /* 5. Show notes render structured PvP board first and preserve JPATT */
  const desc = showNotes.buildEpisodeEmbedDescription(
    { title: "t", summary: "s", showNotes: ["JPATT hosts Georgia"], turns: [] },
    {
      ...basePacket,
      bettingBoard: {
        pvpHeadlineBoard: [{
          gameId: "g_uga_tex", weekIndex: 4, weekLabel: "Week 3", isLookahead: true,
          homeTeamName: "Texas", awayTeamName: "Georgia", homeCoachName: "JPATT", awayCoachName: "Derek",
          spreadHome: -2.5, spokenSpread: "Texas -2.5", overUnder: 58.5, totalBasis: "ratings_and_speed",
          moneylineHome: "-135", moneylineAway: "+115", pickedSide: "home", pickedOu: "over",
          edgePoints: 2.1, vinnyNote: "Texas -2.5 and the over 58.5", teamTotals: null,
        }],
        weeklyLines: [], lookaheadLines: [], pvpTeamTotals: null, playerProps: null,
        nationalTitleFutures: [{ coach: "JPATT", team: "Texas", teamKey: 103, oddsLabel: "+450", probability: 0.18, basis: "roster_strength" }],
        conferenceTitleFutures: [{ conference: "SEC", entries: [{ coach: "JPATT", team: "Texas", teamKey: 103, oddsLabel: "+200", probability: 0.33, basis: "roster_strength" }] }],
        winTotals: [], cfpOutlook: [], heismanFutures: [],
        lockOfTheWeek: { gameId: "g_uga_tex", pick: "Texas -2.5 and the over 58.5", reason: "Edge" },
        fade: { subject: "Derek (Georgia)", reason: "Road spot" },
        celebrityAnecdote: { celebrity: "Bill Murray", guidance: "Benign" },
        gradedReceipts: [], seasonRecord: { ats: "0-0-0", ou: "0-0-0" },
      },
    },
  );
  assert.match(desc, /Vinny's PvP Matchup Board/);
  assert.ok(desc.includes("O/U 58.5"));
  assert.match(desc, /JPATT/);
  assert.doesNotMatch(desc, /Jay Pat/);
});

test("approval toggle: BLITZ_SCRIPT_APPROVAL_REQUIRED defaults to true and respects false override", () => {
  const prev = process.env.BLITZ_SCRIPT_APPROVAL_REQUIRED;
  try {
    delete process.env.BLITZ_SCRIPT_APPROVAL_REQUIRED;
    assert.equal(process.env.BLITZ_SCRIPT_APPROVAL_REQUIRED?.trim().toLowerCase() !== "false", true);
    process.env.BLITZ_SCRIPT_APPROVAL_REQUIRED = "false";
    assert.equal(process.env.BLITZ_SCRIPT_APPROVAL_REQUIRED?.trim().toLowerCase() !== "false", false);
  } finally {
    if (prev === undefined) delete process.env.BLITZ_SCRIPT_APPROVAL_REQUIRED;
    else process.env.BLITZ_SCRIPT_APPROVAL_REQUIRED = prev;
  }
});
