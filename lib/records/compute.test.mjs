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
  const req = (name) => {
    if (name in deps) return deps[name];
    throw new Error("Unexpected import: " + name);
  };
  vm.runInNewContext("(function(exports, require, module) {" + compiled + "\n})", {
    console, Date, Math, JSON, Map, Set, Array, Object, Number, String, Boolean, RegExp, structuredClone,
  })(mod.exports, req, mod);
  return mod.exports;
}

const weekSchedule = loadTs("../weekSchedule.ts");
const seasonLabels = loadTs("../season/labels.ts", { "@/lib/weekSchedule": weekSchedule });
const typesMod = loadTs("./types.ts");
const statKeysMod = loadTs("./statKeys.ts");
const dynastyScopeMod = loadTs("./dynastyScope.ts");
const overtimeMod = loadTs("../dynasty/overtime.ts");
const computeMod = loadTs("./compute.ts", {
  "@/lib/dynasty/overtime": overtimeMod,
  "./dynastyScope": dynastyScopeMod,
  "@/lib/weekSchedule": weekSchedule,
  "@/lib/season/labels": seasonLabels,
  "./types": typesMod,
  "./statKeys": statKeysMod,
});

const MEMBERS = [
  { user_id: 1, user_name: "RibFalcon", team_key: 101, team_name: "Alabama" },
  { user_id: 2, user_name: "Buckeye3333", team_key: 102, team_name: "Ohio State" },
  { user_id: 99, user_name: "pc-sync-01", team_key: 999, team_name: "Sync U" },
];

function mkGame(overrides) {
  return {
    key: 1,
    season: 2026,
    week: 1,
    displayed_week: "Week 1",
    date: "2026-09-05",
    matchup: "A vs B",
    result: "Final",
    played: true,
    kind: "user_vs_user",
    has_box_score: false,
    updated_at: "2026-09-05T00:00:00Z",
    home: { team: "Alabama", team_key: 101, score: 35, user_id: 1, user_name: "RibFalcon", rank_at_game: 5 },
    away: { team: "Ohio State", team_key: 102, score: 21, user_id: 2, user_name: "Buckeye3333", rank_at_game: 2 },
    ...overrides,
  };
}

test("excludes pc-sync-01 from streaks, H2H, recruiting, and draft records", () => {
  const candidates = computeMod.computeRecordCandidates({
    leagueId: 42,
    currentSeason: 2026,
    currentWeekLabel: "Week 5",
    apiPeriodKey: "42:2026:5",
    members: MEMBERS,
    games: [
      mkGame({
        key: 10,
        home: { team: "Sync U", team_key: 999, score: 99, user_id: 99, user_name: "pc-sync-01" },
        away: { team: "CPU", team_key: 500, score: 0, user_id: -1 },
        kind: "user_vs_cpu",
      }),
    ],
    recruitingClasses: [
      {
        rank: 1, conference_rank: 1, team_key: 999, name: "Sync U", nickname: "Sync", conference: "IND",
        class_year: 2026, points: 350, commits: { five_star: 8, four_star: 10, three_star: 0, two_star: 0, one_star: 0, total: 18 },
        nil_committed: 0, prestige_stars: 5, user_team: true,
      },
    ],
    draftResults: [
      { round: 1, player_key: 77, first_name: "Bot", last_name: "Sync", position: "QB", overall: 99, team_key: 999, team_name: "Sync U", user_team: true },
    ],
  });

  assert.equal(candidates.length, 0);
});

test("computes multi-season PvP, overall, ranked, home streaks and resets on loss", () => {
  const games = [
    mkGame({ key: 1, season: 2026, week: 1, displayed_week: "2026 REG Wk 2" }),
    mkGame({ key: 2, season: 2026, week: 2, displayed_week: "2026 REG Wk 3" }),
    mkGame({ key: 3, season: 2026, week: 3, displayed_week: "2026 REG Wk 4" }),
    /* RibFalcon loses week 4 */
    mkGame({
      key: 4, season: 2026, week: 4, displayed_week: "2026 REG Wk 5",
      home: { team: "Alabama", team_key: 101, score: 17, user_id: 1, user_name: "RibFalcon", rank_at_game: 1 },
      away: { team: "Ohio State", team_key: 102, score: 24, user_id: 2, user_name: "Buckeye3333", rank_at_game: 3 },
    }),
    mkGame({ key: 5, season: 2027, week: 1, displayed_week: "Week 1" }),
  ];

  const candidates = computeMod.computeRecordCandidates({
    leagueId: 42,
    currentSeason: 2027,
    currentWeekLabel: "Week 1",
    apiPeriodKey: "42:2027:2",
    members: MEMBERS,
    games,
  });

  const byKey = new Map(candidates.map((c) => [c.recordKey, c]));
  assert.equal(byKey.get("streak_pvp_wins")?.value, 3);
  assert.equal(byKey.get("streak_pvp_wins")?.weekLabel, "Week 3");
  assert.equal(byKey.get("streak_ranked_wins")?.value, 3);
  assert.equal(byKey.get("streak_home_wins")?.value, 3);
  assert.equal(byKey.get("h2h_win_streak")?.value, 3);
  assert.equal(byKey.get("h2h_series_lead")?.value, 3);
});

test("sums /v1/careers ONLY for user_controlled === true seasons", () => {
  const candidates = computeMod.computeRecordCandidates({
    leagueId: 42,
    currentSeason: 2027,
    currentWeekLabel: "Week 12",
    apiPeriodKey: "42:2027:13",
    members: MEMBERS,
    careers: [
      {
        player_key: 555,
        team_key: 101,
        first_name: "Jalen",
        last_name: "Milroe",
        position: "QB",
        jersey: 4,
        overall: 95,
        career_year: 2027,
        roster_season: 2027,
        period_id: 13,
        seasons: [
          { season: 2025, school: "CPU State", user_controlled: false, games_played: 12, stats: { passYards: 4000, passTDs: 40 } },
          { season: 2026, school: "Alabama", user_controlled: true, games_played: 12, stats: { passYards: 3200, passTDs: 31 } },
          { season: 2027, school: "Alabama", user_controlled: true, games_played: 12, stats: { passYards: 3500, passTDs: 35 } },
        ],
      },
    ],
  });

  const byKey = new Map(candidates.map((c) => [c.recordKey, c]));
  assert.equal(byKey.get("career_pass_yards")?.value, 6700);
  assert.equal(byKey.get("career_pass_yards")?.userSeasonCount, 2);
  assert.equal(byKey.get("career_pass_tds")?.value, 66);
});

test("computes poll upsets, Elo upsets, Peak Elo, and gracefully skips missing box scores", () => {
  const candidates = computeMod.computeRecordCandidates({
    leagueId: 42,
    currentSeason: 2026,
    currentWeekLabel: "Week 6",
    apiPeriodKey: "42:2026:7",
    members: MEMBERS,
    games: [
      mkGame({
        key: 20,
        has_box_score: false,
        home: { team: "Alabama", team_key: 101, score: 28, user_id: 1, user_name: "RibFalcon", rank_at_game: 0 },
        away: { team: "Ohio State", team_key: 102, score: 24, user_id: 2, user_name: "Buckeye3333", rank_at_game: 3 },
      }),
    ],
    boxScoreGames: [
      mkGame({ key: 20, has_box_score: false, box_score: undefined }),
    ],
    eloCoaches: [
      { discordUserId: "d1", memberUserId: 1, userName: "RibFalcon", coachName: "Rob", confirmed: true, active: true },
      { discordUserId: "d2", memberUserId: 2, userName: "Buckeye3333", coachName: "Kevin", confirmed: true, active: true },
    ],
    eloHistory: [
      {
        sequence: 1, season: 2026, stage: 0, week: 6, gameKey: "20", weekLabel: "Week 6",
        playerKey: "discord:d1", opponentKey: "discord:d2",
        result: "win", winProbability: 0.16, ratingBefore: 1480, ratingAfter: 1625,
      },
    ],
  });

  const byKey = new Map(candidates.map((c) => [c.recordKey, c]));
  assert.equal(byKey.get("upset_poll_rank")?.value, 23);
  assert.equal(byKey.get("upset_elo")?.value, 0.16);
  assert.equal(byKey.get("elo_peak")?.value, 1625);
  assert.equal(byKey.get("sg_pass_yards"), undefined);
});

/* Dynasty only filter regression tests */

const DYNASTY_MEMBERS = [
  ...MEMBERS,
  { user_id: 3, user_name: "JPATT", team_key: 103, team_name: "Georgia" },
];

function baseInput(overrides) {
  return {
    leagueId: 42,
    currentSeason: 2026,
    dynastyStartYear: 2026,
    currentWeekLabel: "Week 3",
    apiPeriodKey: "42:2026:4",
    members: DYNASTY_MEMBERS,
    ...overrides,
  };
}

function historyTeam(name, teamKey, user) {
  return user ? { name, team_key: teamKey, user } : { name, team_key: teamKey };
}

function alabamaNatties() {
  const years = [1925, 1926, 1930, 1934, 1941, 1961, 1964, 1965, 1973, 1978, 1979, 1992, 2009, 2011, 2015, 2020];
  return years.map((season) => ({
    kind: "national_championship", title: "National Championships", season, conference: "SEC",
    team: historyTeam("Alabama", 101),
  }));
}

function ohioStateHeismans() {
  const rows = [
    [1944, "Les Horvath"], [1950, "Vic Janowicz"], [1955, "Howard Cassady"], [1974, "Archie Griffin"],
    [1975, "Archie Griffin"], [1995, "Eddie George"], [2006, "Troy Smith"],
  ];
  return rows.map(([season, name]) => ({
    kind: "award", title: "Heisman Trophy", season, conference: "Big Ten", name, position: "QB",
    team: historyTeam("Ohio State", 102),
  }));
}

function keysOf(candidates) {
  return new Set(candidates.map((c) => c.recordKey));
}

test("1. Alabama real history national titles before 2026 produce no natty_titles candidate", () => {
  const rows = alabamaNatties();
  assert.equal(rows.length, 16);
  const candidates = computeMod.computeRecordCandidates(baseInput({ history: rows }));
  assert.equal(keysOf(candidates).has("natty_titles"), false);
  /* Same rows credited by user name are also rejected */
  const byUser = computeMod.computeRecordCandidates(baseInput({
    history: rows.map((r) => ({ ...r, team: historyTeam("Alabama", 101, "RibFalcon") })),
  }));
  assert.equal(keysOf(byUser).has("natty_titles"), false);
});

test("2. Ohio State real Heisman winners before 2026 (including Troy Smith 2006) produce no heisman_wins candidate", () => {
  const rows = ohioStateHeismans();
  assert.equal(rows.length, 7);
  const candidates = computeMod.computeRecordCandidates(baseInput({ history: rows }));
  assert.equal(keysOf(candidates).has("heisman_wins"), false);
});

test("3. Real conference titles before 2026 produce no conf_titles candidate", () => {
  const candidates = computeMod.computeRecordCandidates(baseInput({
    history: [2008, 2012, 2014, 2015, 2016, 2018, 2020].map((season) => ({
      kind: "conference_championship", title: "Conference Championships", season, conference: "SEC",
      team: historyTeam("Alabama", 101),
    })),
  }));
  assert.equal(keysOf(candidates).has("conf_titles"), false);
});

test("4. Missing or bad years on history, career, recruiting, and draft rows produce no candidate", () => {
  for (const bad of [undefined, null, "abc", 0]) {
    const candidates = computeMod.computeRecordCandidates(baseInput({
      history: [
        { kind: "national_championship", title: "National Championships", season: bad, conference: "SEC", team: historyTeam("Alabama", 101) },
        { kind: "conference_championship", title: "Conference Championships", season: bad, conference: "SEC", team: historyTeam("Alabama", 101) },
        { kind: "award", title: "Heisman Trophy", season: bad, conference: "SEC", name: "Someone", team: historyTeam("Alabama", 101) },
      ],
      careers: [{
        player_key: 900, team_key: 101, first_name: "Bad", last_name: "Year", position: "QB",
        seasons: [
          { season: bad, school: "Alabama", user_controlled: true, games_played: 12, stats: { passYards: 5000 } },
          { season: bad, school: "Alabama", user_controlled: true, games_played: 12, stats: { passYards: 5000 } },
        ],
      }],
      recruitingClasses: [{
        rank: 1, conference_rank: 1, team_key: 101, name: "Alabama", nickname: "Tide", conference: "SEC",
        class_year: bad, points: 320, commits: { five_star: 5, four_star: 10, three_star: 0, two_star: 0, one_star: 0, total: 15 },
        nil_committed: 0, prestige_stars: 5, user_team: true,
      }],
      draftResults: [
        { round: 1, player_key: 901, first_name: "Bad", last_name: "Draft", position: "QB", overall: 95, team_key: 101, team_name: "Alabama", user_team: true, season: bad },
      ],
      games: [mkGame({ key: 70, season: bad })],
    }));
    assert.equal(candidates.length, 0, "bad year " + String(bad) + " should produce nothing: " + JSON.stringify(candidates.map((c) => c.recordKey)));
  }
});

test("5. School name fallback cannot bypass the dynasty floor for pre 2026 rows", () => {
  const candidates = computeMod.computeRecordCandidates(baseInput({
    history: [
      { kind: "national_championship", title: "National Championships", season: 2020, conference: "SEC", team: { name: "Alabama", team_key: 0 } },
      { kind: "award", title: "Heisman Trophy", season: 2006, conference: "Big Ten", name: "Troy Smith", team: { name: "Ohio State", team_key: 0 } },
      { kind: "conference_championship", title: "Conference Championships", season: 2019, conference: "SEC", team: { name: "Georgia", team_key: 0 } },
    ],
  }));
  assert.equal(candidates.length, 0);
});

test("6. Career floor: user controlled seasons 2024, 2025, 2026 sum only 2026 and userSeasonCount is 1", () => {
  const candidates = computeMod.computeRecordCandidates(baseInput({
    currentSeason: 2026,
    careers: [{
      player_key: 910, team_key: 101, first_name: "Return", last_name: "Senior", position: "QB",
      seasons: [
        { season: 2024, school: "Alabama", user_controlled: true, games_played: 12, stats: { passYards: 3000, passTDs: 20 } },
        { season: 2025, school: "Alabama", user_controlled: true, games_played: 12, stats: { passYards: 3100, passTDs: 22 } },
        { season: 2026, school: "Alabama", user_controlled: true, games_played: 12, stats: { passYards: 1500, passTDs: 11 } },
      ],
    }],
  }));
  const byKey = new Map(candidates.map((c) => [c.recordKey, c]));
  assert.equal(byKey.get("career_pass_yards")?.value, 1500);
  assert.equal(byKey.get("career_pass_yards")?.userSeasonCount, 1);
  assert.equal(byKey.get("career_pass_tds")?.value, 11);
});

test("7. Preseason All American teams are ignored; final teams yield candidates", () => {
  const player = (key) => ({ player_key: key, first_name: "P", last_name: String(key), position: "WR", overall: 90, team_key: 101, team_name: "Alabama" });
  const preseasonOnly = computeMod.computeRecordCandidates(baseInput({
    allAmericansBySeason: [{
      season: 2026,
      teams: [
        { team: "Preseason 1st Team All-American", conference: "", players: [player(1), player(2)] },
        { team: "Preseason 2nd Team All-American", conference: "", players: [player(3)] },
      ],
    }],
  }));
  assert.equal(preseasonOnly.filter((c) => c.recordKey.startsWith("all_americans_")).length, 0);

  const finalBatch = computeMod.computeRecordCandidates(baseInput({
    allAmericansBySeason: [{
      season: 2026,
      teams: [
        { team: "Preseason 1st Team All-American", conference: "", players: [player(9)] },
        { team: "1st Team All-American", conference: "", players: [player(1), player(2)] },
        { team: "2nd Team All-American", conference: "", players: [player(2), player(3)] },
      ],
    }],
  }));
  const byKey = new Map(finalBatch.map((c) => [c.recordKey, c]));
  assert.equal(byKey.get("all_americans_season")?.value, 3);
  assert.equal(byKey.get("all_americans_career")?.value, 3);

  const preDynastyFinal = computeMod.computeRecordCandidates(baseInput({
    allAmericansBySeason: [{ season: 2025, teams: [{ team: "1st Team All-American", conference: "", players: [player(1)] }] }],
  }));
  assert.equal(preDynastyFinal.filter((c) => c.recordKey.startsWith("all_americans_")).length, 0);
});

test("8. Recruiting class without class_year and draft pick without season are dropped", () => {
  const candidates = computeMod.computeRecordCandidates(baseInput({
    recruitingClasses: [{
      rank: 1, conference_rank: 1, team_key: 101, name: "Alabama", nickname: "Tide", conference: "SEC",
      points: 320, commits: { five_star: 5, four_star: 10, three_star: 0, two_star: 0, one_star: 0, total: 15 },
      nil_committed: 0, prestige_stars: 5, user_team: true,
    }],
    draftResults: [
      { round: 1, player_key: 901, first_name: "No", last_name: "Season", position: "QB", overall: 95, team_key: 101, team_name: "Alabama", user_team: true },
    ],
  }));
  assert.equal(candidates.length, 0);

  const preDynasty = computeMod.computeRecordCandidates(baseInput({
    recruitingClasses: [{
      rank: 1, conference_rank: 1, team_key: 101, name: "Alabama", nickname: "Tide", conference: "SEC",
      class_year: 2025, points: 320, commits: { five_star: 5, four_star: 10, three_star: 0, two_star: 0, one_star: 0, total: 15 },
      nil_committed: 0, prestige_stars: 5, user_team: true,
    }],
    draftResults: [
      { round: 1, player_key: 901, first_name: "Old", last_name: "Pick", position: "QB", overall: 95, team_key: 101, team_name: "Alabama", user_team: true, season: 2025 },
    ],
  }));
  assert.equal(preDynasty.length, 0);

  const valid = computeMod.computeRecordCandidates(baseInput({
    recruitingClasses: [{
      rank: 2, conference_rank: 1, team_key: 101, name: "Alabama", nickname: "Tide", conference: "SEC",
      class_year: 2026, points: 320, commits: { five_star: 5, four_star: 10, three_star: 0, two_star: 0, one_star: 0, total: 15 },
      nil_committed: 0, prestige_stars: 5, user_team: true,
    }],
    draftResults: [
      { round: 1, player_key: 901, first_name: "New", last_name: "Pick", position: "QB", overall: 95, team_key: 101, team_name: "Alabama", user_team: true, season: 2026 },
    ],
  }));
  const keys = keysOf(valid);
  for (const k of ["recruiting_class_points", "recruiting_class_rank", "recruiting_five_stars", "recruiting_blue_chips", "draft_total_picks", "draft_first_rounders", "draft_highest_ovr"]) {
    assert.equal(keys.has(k), true, k);
  }
});

test("14. Later seasons (2027) count normally when dynastyStartYear is 2026", () => {
  const candidates = computeMod.computeRecordCandidates(baseInput({
    currentSeason: 2027,
    history: [
      { kind: "national_championship", title: "National Championships", season: 2027, conference: "SEC", team: historyTeam("Alabama", 101) },
      { kind: "conference_championship", title: "Conference Championships", season: 2027, conference: "SEC", team: historyTeam("Alabama", 101) },
      { kind: "award", title: "Heisman Trophy", season: 2027, conference: "SEC", name: "Dynasty QB", team: historyTeam("Alabama", 101) },
      ...alabamaNatties(),
    ],
    games: [mkGame({ key: 80, season: 2025 }), mkGame({ key: 81, season: 2027 })],
  }));
  const byKey = new Map(candidates.map((c) => [c.recordKey, c]));
  assert.equal(byKey.get("natty_titles")?.value, 1);
  assert.equal(byKey.get("natty_titles")?.season, 2027);
  assert.equal(byKey.get("conf_titles")?.value, 1);
  assert.equal(byKey.get("heisman_wins")?.value, 1);
  assert.equal(byKey.get("heisman_wins")?.holderPlayerName, "Dynasty QB");
  assert.equal(byKey.get("sg_team_points")?.season, 2027);
});

test("Single season stats are skipped with zero played games in the current season", () => {
  const teamStats = [{ team_key: 101, name: "Alabama", user_controlled: true, stats: { offPoints: 400 } }];
  const none = computeMod.computeRecordCandidates(baseInput({ teamStats, games: [mkGame({ key: 90, played: false })] }));
  assert.equal(keysOf(none).has("ss_team_points"), false);
  const played = computeMod.computeRecordCandidates(baseInput({ teamStats, games: [mkGame({ key: 91 })] }));
  assert.equal(keysOf(played).has("ss_team_points"), true);
});

test("17a. pc-sync-01 history rows stay excluded even in dynasty seasons", () => {
  const candidates = computeMod.computeRecordCandidates(baseInput({
    history: [
      { kind: "national_championship", title: "National Championships", season: 2026, conference: "IND", team: historyTeam("Sync U", 999, "pc-sync-01") },
    ],
  }));
  assert.equal(keysOf(candidates).has("natty_titles"), false);
});
