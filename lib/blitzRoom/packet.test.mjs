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
    console, Date, Math, JSON, Map, Set, Array, Object, Number, String, Boolean, RegExp, Error,
  })(mod.exports, (name) => deps[name], mod);
  return mod.exports;
}

const coachName = loadTs("../dynasty/coachName.ts");
const weekSchedule = loadTs("../weekSchedule.ts");
const elo = loadTs("../elo.ts");
const bible = loadTs("./characterBible.ts");
const validateCopy = loadTs("../commentary/validateCopy.ts", { "@/lib/blitzRoom/characterBible": bible });
const lines = loadTs("./lines.ts");
const memory = loadTs("./memory.ts", { "@/lib/commentary/validateCopy": validateCopy });
const mode = loadTs("./mode.ts", { "@/lib/elo": elo, "@/lib/weekSchedule": weekSchedule });
const playerInsightsMod = loadTs("./playerInsights.ts");
const seasonLabels = loadTs("../season/labels.ts", { "@/lib/weekSchedule": weekSchedule });
const seasonPhase = loadTs("../season/phase.ts", { "@/lib/elo": elo, "@/lib/weekSchedule": weekSchedule, "./labels": seasonLabels });
const metaRulesPkt = loadTs("./metaRules.ts");
const scoutingMod = loadTs("./scouting.ts", { "./metaRules": metaRulesPkt });
const bettingBoardMod = loadTs("./bettingBoard.ts", { "./lines": lines });
const agendaMod = loadTs("./agenda.ts");
const readinessMod = loadTs("./readiness.ts");
const packetMod = loadTs("./packet.ts", {
  "@/lib/season/phase": seasonPhase,
  "./scouting": scoutingMod,
  "./bettingBoard": bettingBoardMod,
  "./agenda": agendaMod,
  "./readiness": readinessMod,
  "./playerInsights": playerInsightsMod,
  "@/lib/dynasty/coachName": coachName,
  "@/lib/weekSchedule": weekSchedule,
  "./lines": lines,
  "./memory": memory,
  "./mode": mode,
});

const MEMBERS = [
  { user_id: 1, user_name: "RibFalcon", team_key: 101, team_name: "Alabama" },
  { user_id: 2, user_name: "Alonius38", team_key: 102, team_name: "Oregon" },
  { user_id: 99, user_name: "pc-sync-01", team_key: 999, team_name: "Akron" },
];
const LINKS = [
  { memberUserId: 1, teamKey: 101, displayName: "Rob" },
  { memberUserId: 2, teamKey: 102, displayName: "Al" },
];
const STANDINGS = [
  { team_key: 101, name: "Alabama", overall: 91, offense: 92, defense: 90, rank: 2, record: "3-0", wins: 3, losses: 0, points_for: 105, points_against: 45 },
  { team_key: 102, name: "Oregon", overall: 89, offense: 90, defense: 88, rank: 5, record: "2-1", wins: 2, losses: 1, points_for: 90, points_against: 60 },
  { team_key: 201, name: "Georgia", overall: 93, offense: 91, defense: 94, rank: 1, record: "3-0", wins: 3, losses: 0, points_for: 110, points_against: 30 },
];

test("packet excludes pc-sync-01, uses preferred display names, and yields opening_futures when schedule is unsynced in pilot", () => {
  const pkt = packetMod.buildBlitzEpisodePacket({
    seasonYear: 2026,
    weekIndex: 0,
    previousWeekIndex: null,
    isPilot: true,
    members: MEMBERS,
    links: LINKS,
    standings: STANDINGS,
    eloRankings: [],
    completedLastWeekGames: [],
    upcomingGames: [],
  });

  assert.equal(pkt.mode, "preseason_pilot");
  assert.equal(pkt.weekLabel, "Preseason Setup");
  assert.deepEqual(pkt.coaches.map((c) => c.name), ["Rob", "Al"]);
  assert.ok(!pkt.coaches.some((c) => c.name.includes("pc-sync-01")));
  assert.equal(pkt.lastWeek.completedGames, 0);
  assert.equal(pkt.vinny.boardKind, "opening_futures");
  assert.equal(pkt.vinny.futures.length, 2);
});

test("zero-PvP regular week produces cpu_chalk spotlight without inventing PvP games and handles null box_score safely", () => {
  const pkt = packetMod.buildBlitzEpisodePacket({
    seasonYear: 2026,
    weekIndex: 4,
    previousWeekIndex: 3,
    members: MEMBERS,
    links: LINKS,
    standings: STANDINGS,
    eloRankings: [
      { memberUserId: 1, teamKey: 101, name: "Rob", rating: 1580, games: 3, rank: 1, ratingChange: 25 },
      { memberUserId: 2, teamKey: 102, name: "Al", rating: 1520, games: 3, rank: 2, ratingChange: -12 },
    ],
    completedLastWeekGames: [
      {
        key: "g-301",
        season: 2026,
        weekIndex: 3,
        played: true,
        home: { team: "Alabama", team_key: 101, score: 31, user_id: 1, user_name: "RibFalcon" },
        away: { team: "Akron", team_key: 999, score: 10, user_id: 99, user_name: "pc-sync-01" },
        box_score: null,
      },
    ],
    upcomingGames: [
      {
        key: "g-401",
        season: 2026,
        weekIndex: 4,
        played: false,
        home: { team: "Alabama", team_key: 101, user_id: 1, user_name: "RibFalcon" },
        away: { team: "Georgia", team_key: 201, rank_at_game: 1 },
      },
    ],
  });

  assert.equal(pkt.mode, "regular");
  assert.equal(pkt.weekLabel, "Week 3");
  assert.equal(pkt.vinny.boardKind, "cpu_chalk");
  assert.equal(pkt.vinny.upcomingPvp.length, 0);
  assert.ok(pkt.vinny.cpuSpotlight);
  assert.equal(pkt.vinny.cpuSpotlight.cpuTeamName, "Georgia");
  assert.equal(pkt.lastWeek.results[0].isPvp, false);
});
