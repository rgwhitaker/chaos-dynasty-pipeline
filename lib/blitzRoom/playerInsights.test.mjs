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

const insights = loadTs("./playerInsights.ts");
const coachName = loadTs("../dynasty/coachName.ts");
const weekSchedule = loadTs("../weekSchedule.ts");
const elo = loadTs("../elo.ts");
const lines = loadTs("./lines.ts");
const bible = loadTs("./characterBible.ts");
const validateCopy = loadTs("../commentary/validateCopy.ts", { "@/lib/blitzRoom/characterBible": bible });
const memory = loadTs("./memory.ts", { "@/lib/commentary/validateCopy": validateCopy });
const mode = loadTs("./mode.ts", { "@/lib/elo": elo, "@/lib/weekSchedule": weekSchedule });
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
  "@/lib/dynasty/coachName": coachName,
  "@/lib/weekSchedule": weekSchedule,
  "./lines": lines,
  "./memory": memory,
  "./mode": mode,
  "./playerInsights": insights,
});
const metaRules = loadTs("./metaRules.ts");
const scriptPrompt = loadTs("./scriptPrompt.ts", {
  "./metaRules": metaRules,
  "./speechTags": loadTs("./speechTags.ts"),
  "./characterBible": bible,
  "./disclosure": loadTs("./disclosure.ts"),
  "./scriptValidate": { stripCodeFences: (s) => s.trim() },
});
const critic = loadTs("./continuityCritic.ts", {
  "./characterBible": bible,
  "./scriptValidate": { stripCodeFences: (s) => s.trim() },
});

let key = 1;
const P = (team_key, name, position, overall, speed) => ({
  player_key: key++, team_key, name, position, overall, ratings: speed === undefined ? {} : { speed },
});

const ROSTER = [
  P(101, "Jalen Rocket", "QB", 90, 95),
  P(101, "Marcus Bolt", "WR", 88, 97),
  P(101, "Trey Workhorse", "RB", 86, 90),
  P(101, "Deon Lockdown", "CB", 89, 94),
  P(101, "Big Wall", "LT", 84, 70),
  P(101, "Rush Edge", "LEDG", 87, 80),
  P(102, "Pocket Passer", "QB", 91, 78),
  P(102, "Slow Hands", "WR", 85, 86),
  P(102, "Speedy Corner", "CB", 90, 96),
  P(102, "Brick Wall", "RT", 90, 68),
  P(102, "Sack Man", "DT", 84, 75),
];
const TEAMS = [
  { coach: "Rob", team: "Alabama", teamId: 101 },
  { coach: "Al", team: "Oregon", teamId: 102 },
];

test("roster spotlight picks starting QB, top playmaker, top defender, and speed outlier", () => {
  const spot = insights.buildTeamSpotlight(TEAMS[0], ROSTER);
  assert.equal(spot.qb.name, "Jalen Rocket");
  assert.equal(spot.qb.trait, "speed");
  assert.equal(spot.qb.traitValue, 95);
  assert.equal(spot.playmaker.name, "Marcus Bolt");
  assert.equal(spot.defender.name, "Deon Lockdown");
  assert.equal(insights.buildTeamSpotlight({ coach: "X", team: "Nope", teamId: 555 }, ROSTER), null);
});

test("speed outlier surfaces a burner who is not the QB or playmaker", () => {
  const roster = [...ROSTER, P(101, "Kenny Burner", "WR", 79, 99)];
  const spot = insights.buildTeamSpotlight(TEAMS[0], roster);
  assert.equal(spot.speedOutlier.name, "Kenny Burner");
  assert.equal(spot.speedOutlier.traitValue, 99);
});

test("unit and speed matchups compare fastest WR to top CB, pass rush to O line, offense to defense", () => {
  const m = insights.buildUnitSpeedMatchup("upcoming_pvp", TEAMS[0], TEAMS[1], ROSTER);
  assert.equal(m.kind, "upcoming_pvp");
  assert.match(m.notes[0], /Alabama fastest WR Marcus Bolt speed 97 versus Oregon top CB Speedy Corner speed 96/);
  assert.match(m.notes[1], /Oregon fastest WR Slow Hands speed 86 versus Alabama top CB Deon Lockdown speed 94/);
  assert.ok(m.notes.some((n) => /pass rush \d+ versus Oregon O line \d+/.test(n)));
  assert.ok(m.notes.some((n) => /offense \d+ versus Oregon defense \d+/.test(n)));
  assert.equal(insights.buildUnitSpeedMatchup("upcoming_pvp", TEAMS[0], TEAMS[1], []), null);
});

test("preseason insights retire top_team_comparison between non-playing teams and omit usage", () => {
  const res = insights.buildPlayerInsights({ teams: TEAMS, roster: ROSTER, includeUsage: false });
  assert.equal(res.spotlights.length, 2);
  assert.equal(res.matchups, undefined);
  assert.equal(res.usageLeaders, undefined);
});

test("regular season usage leaders and high rated weapon low usage anomaly", () => {
  const stats = [
    { player_key: 3, team_key: 101, name: "Trey Workhorse", position: "RB", overall: 86, stats: { rushAttempts: 22, rushYards: 140, rushTDs: 2 } },
    { player_key: 2, team_key: 101, name: "Marcus Bolt", position: "WR", overall: 88, stats: { receptions: 1, receivingTargets: 2, receivingYards: 9 } },
    { player_key: 1, team_key: 101, name: "Jalen Rocket", position: "QB", overall: 90, stats: { passYards: 250, passTDs: 3 } },
  ];
  const res = insights.buildPlayerInsights({ teams: TEAMS, roster: ROSTER, stats, includeUsage: true });
  assert.ok(res.usageLeaders.length >= 2);
  assert.equal(res.usageLeaders[0].stats.passYards, 250);
  assert.equal(res.lowUsageAnomalies.length, 1);
  assert.equal(res.lowUsageAnomalies[0].name, "Marcus Bolt");
  assert.equal(res.lowUsageAnomalies[0].touches, 3);
  assert.equal(res.lowUsageAnomalies[0].speed, 97);
  const preseason = insights.buildPlayerInsights({ teams: TEAMS, roster: ROSTER, stats, includeUsage: false });
  assert.equal(preseason.usageLeaders, undefined);
});

test("graceful degradation when player data is absent", () => {
  assert.equal(insights.buildPlayerInsights({ teams: TEAMS, roster: [], stats: [], includeUsage: true }), undefined);
  assert.equal(insights.buildPlayerInsights({ teams: TEAMS, roster: null, stats: null, includeUsage: true }), undefined);
});

const MEMBERS = [
  { user_id: 1, user_name: "RibFalcon", team_key: 101, team_name: "Alabama" },
  { user_id: 2, user_name: "Alonius38", team_key: 102, team_name: "Oregon" },
];
const LINKS = [
  { memberUserId: 1, teamKey: 101, displayName: "Rob" },
  { memberUserId: 2, teamKey: 102, displayName: "Al" },
];
const STANDINGS = [
  { team_key: 101, name: "Alabama", overall: 91, offense: 92, defense: 90, rank: 2, record: "0-0" },
  { team_key: 102, name: "Oregon", overall: 90, offense: 91, defense: 89, rank: 3, record: "0-0" },
];
function baseInput(extra = {}) {
  return {
    seasonYear: 2026, weekIndex: 0, previousWeekIndex: null, isPilot: true,
    members: MEMBERS, links: LINKS, standings: STANDINGS,
    eloRankings: [{ memberUserId: 1, name: "Rob", rating: 1500, games: 0, rank: 1 }],
    completedLastWeekGames: [], upcomingGames: [], ...extra,
  };
}

test("packet includes players, allowed names and numbers, omits them without data, and strips Elo in preseason", () => {
  const withPlayers = packetMod.buildBlitzEpisodePacket(baseInput({ playerRosters: ROSTER }));
  assert.ok(withPlayers.players);
  assert.ok(withPlayers.players.spotlights.length === 2);
  assert.ok(withPlayers.allowedNames.includes("Marcus Bolt"));
  assert.ok(withPlayers.allowedNumbers.includes("97"));
  assert.equal(withPlayers.players.usageLeaders, undefined);
  assert.doesNotMatch(scriptPrompt.packetJsonForPrompt(withPlayers), /elo/i);

  const without = packetMod.buildBlitzEpisodePacket(baseInput());
  assert.equal("players" in without, false);
  const empty = packetMod.buildBlitzEpisodePacket(baseInput({ playerRosters: [], playerStats: [] }));
  assert.equal("players" in empty, false);
});

test("outline and script prompts require natural player weaving, ban roster dumps, and allow Dev player lookups", () => {
  const pkt = packetMod.buildBlitzEpisodePacket(baseInput({ playerRosters: ROSTER }));
  for (const prompt of [scriptPrompt.buildBlitzOutlineSystemPrompt(pkt), scriptPrompt.buildBlitzScriptSystemPrompt(pkt)]) {
    assert.match(prompt, /naturally weave 2 to 4 real player names/);
    assert.match(prompt, /Never rattle off a roster list or read a wall of player ratings/);
    assert.match(prompt, /Dev may pull up a specific player rating, player speed comparison, or player usage stat/);
  }
  const bare = packetMod.buildBlitzEpisodePacket(baseInput());
  assert.doesNotMatch(scriptPrompt.buildBlitzScriptSystemPrompt(bare), /weave 2 to 4 real player names/);
});

test("Stage B critic checks player grounding and fabrication", () => {
  const script = { title: "t", summary: "s", turns: [{ speaker: "moe", text: "hi" }], showNotes: [] };
  const pkt = packetMod.buildBlitzEpisodePacket(baseInput({ playerRosters: ROSTER }));
  const c = critic.buildContinuityCriticPrompt(script, pkt);
  assert.match(c.systemPrompt, /dumps a roster list or reads a wall of player ratings/);
  assert.match(c.systemPrompt, /STRICTLY FAIL the script if any host names a player/);
  assert.match(c.userPrompt, /Marcus Bolt/);
  const bare = critic.buildContinuityCriticPrompt(script, packetMod.buildBlitzEpisodePacket(baseInput()));
  assert.match(bare.systemPrompt, /the packet has no player data/);
});

test("preseason_pilot only gets the full name episode one crew intro, and other modes keep the tighter open", () => {
  const pilot = packetMod.buildBlitzEpisodePacket(baseInput());
  assert.equal(pilot.mode, "preseason_pilot");
  for (const prompt of [scriptPrompt.buildBlitzOutlineSystemPrompt(pilot), scriptPrompt.buildBlitzScriptSystemPrompt(pilot)]) {
    assert.match(prompt, /Episode one crew intro \(preseason_pilot only\)/);
    for (const n of ['Marcus "Big Moe" Tolliver', 'Dana "Ice" Reyes', "Vinny Castellano", 'Devon "Dev" Brooks']) assert.ok(prompt.includes(n), n);
    assert.match(prompt, /never a stiff HR style bio read/);
  }
  const script = { title: "t", summary: "s", turns: [{ speaker: "moe", text: "hi" }], showNotes: [] };
  assert.match(critic.buildContinuityCriticPrompt(script, pilot).systemPrompt, /Episode one crew intro: preseason_pilot/);
  for (const mode of ["regular", "preseason", "postseason"]) {
    const pkt = { ...pilot, mode };
    assert.doesNotMatch(scriptPrompt.buildBlitzOutlineSystemPrompt(pkt), /Episode one crew intro/);
    assert.doesNotMatch(scriptPrompt.buildBlitzScriptSystemPrompt(pkt), /Episode one crew intro/);
    assert.doesNotMatch(critic.buildContinuityCriticPrompt(script, pkt).systemPrompt, /Episode one crew intro/);
  }
});

test("preseason_pilot Stage A ceiling is 850 words, 360 seconds, 7000 chars, and other modes are unchanged", () => {
  const b = scriptPrompt.MODE_BUDGETS;
  assert.equal(b.preseason_pilot.maxWords, 850);
  assert.equal(b.preseason_pilot.maxDurationSec, 360);
  assert.equal(scriptPrompt.maxSpokenCharsForMode("preseason_pilot"), 7000);
  assert.equal(b.regular.maxWords, 620);
  assert.equal(b.postseason.maxWords, 620);
  assert.equal(b.preseason.maxWords, 380);
  assert.equal(scriptPrompt.maxSpokenCharsForMode("regular"), 4200);
  const pilot = packetMod.buildBlitzEpisodePacket(baseInput());
  assert.match(scriptPrompt.buildBlitzScriptSystemPrompt(pilot), /aim for 520 to 720 spoken words/);
});
