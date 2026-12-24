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
const computeMod = loadTs("./compute.ts", {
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
