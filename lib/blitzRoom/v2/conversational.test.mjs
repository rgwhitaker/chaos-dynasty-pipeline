import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { createTsLoader } from "./testLoader.mjs";

const loader = createTsLoader();
const ROOT = loader.REPO_ROOT;
const screenplay = loader.load(join(ROOT, "lib/blitzRoom/v2/screenplay.ts"));
const spoken = loader.load(join(ROOT, "lib/blitzRoom/v2/spokenNumbers.ts"));
const names = loader.load(join(ROOT, "lib/blitzRoom/v2/playerNameMap.ts"));
const boxScore = loader.load(join(ROOT, "lib/blitzRoom/v2/boxScore.ts"));
const claims = loader.load(join(ROOT, "lib/blitzRoom/v2/claims.ts"));
const talking = loader.load(join(ROOT, "lib/blitzRoom/v2/talkingPoints.ts"));
const writer = loader.load(join(ROOT, "lib/blitzRoom/v2/writer.ts"));
const briefMod = loader.load(join(ROOT, "lib/blitzRoom/v2/brief.ts"));

const roster = [
  { team_key: 1, name: "B.Jackson", first_name: "Bo", last_name: "Jackson" },
  { team_key: 2, name: "J.Smith", first_name: "Jeremiah", last_name: "Smith" },
  { team_key: 2, name: "J.Smith", first_name: "James", last_name: "Smith" },
  { team_key: 1, name: "A.Manning", first_name: "Arch", last_name: "Manning" },
  { team_key: 2, name: "J.Sayin", first_name: "Julian", last_name: "Sayin" },
];

test("parseScreenplay maps markers to segments and topics, keeps Vinny on vinny, rejects unknown speakers", () => {
  const raw = ["```", "TITLE: Test", "## INTRO", "MOE: Welcome in.", "ICE: Hey Moe.", "## DEEP DIVE", "MOE: Week three was wild.", "## BIT tape_room", "DEV: Let me pull it up.", "## PREVIEW", "ICE: Clemson at Miami.", "## VINNY", "VINNY: Here is the board.", "## CLOSE", "MOE: Good night.", "```"].join("\n");
  const p = screenplay.parseScreenplay(raw);
  assert.ok(p.script);
  assert.equal(p.script.title, "Test");
  assert.deepEqual(p.script.turns.map((t) => t.segment), ["intro", "intro", "rounds", "rounds", "rounds", "vinny", "close"]);
  assert.deepEqual(p.topics, ["intro", "intro", "pvp_deep_dive", "bit:tape_room", "pvp_preview", "vinny", "close"]);
  const bad = screenplay.parseScreenplay("## INTRO\nMOE: Hi.\nBOB: Who am I?");
  assert.equal(bad.script, null);
  assert.match(bad.parseError, /Unknown speakers/);
  const truncated = screenplay.parseScreenplay("## INTRO\nMOE: Welcome in.\nICE: Glad to be");
  assert.equal(truncated.script.turns.length, 2);
});

test("player name mapping: initials map to full names, ambiguous falls back to last name", () => {
  const idx = boxScore.buildRosterNameIndex(roster);
  assert.equal(boxScore.mapShortPlayerName("B.Jackson", 1, idx), "Bo Jackson");
  assert.equal(boxScore.mapShortPlayerName("J.Smith", 2, idx), "Smith");
  const resolver = names.createInitialNameResolver(roster);
  const sheet = { topPlayers: { away: [{ shortName: "B.Jackson", fullName: "B.Jackson", statLine: "B.Jackson: 20 carries", teamKey: 1 }] }, records: [{ holder: "J.Smith" }], playerNames: ["A.Manning", "J.Sayin"] };
  const out = names.replaceInitialPlayerNames(sheet, resolver);
  assert.equal(names.countInitialPlayerNames(out), 0);
  assert.equal(out.topPlayers.away[0].fullName, "Bo Jackson");
  assert.equal(out.records[0].holder, "Smith");
  assert.deepEqual(out.playerNames, ["Arch Manning", "Julian Sayin"]);
});

test("spoken number normalization matches digits", () => {
  assert.equal(spoken.normalizeSpokenNumbers("forty five"), "45");
  assert.equal(spoken.normalizeSpokenNumbers("two eighty four"), "284");
  assert.equal(spoken.normalizeSpokenNumbers("three"), "3");
  assert.equal(spoken.normalizeSpokenNumbers("a hundred and twelve"), "112");
});

const sheet = {
  allowedNumbers: ["45", "42", "284", "4", "3", "234", "6", "122", "2", "17"],
  allowedNames: ["Texas", "Ohio State", "JPATT", "Kevin", "Arch Manning", "Bo Jackson", "Julian Sayin", "Raleek Brown"],
  playerNames: ["Arch Manning", "Bo Jackson", "Julian Sayin", "Raleek Brown", "Smith"],
  coaches: [
    { preferredName: "JPATT", team: "Texas" },
    { preferredName: "Kevin", team: "Ohio State" },
  ],
};

function scriptOf(lines) {
  return { title: "t", summary: "s", showNotes: [], turns: lines.map(([speaker, text]) => ({ speaker, text, segment: "rounds" })) };
}

test("claim extraction returns at least 10 claims and flags a planted fake stat and fake player name", () => {
  const script = scriptOf([
    ["moe", "JPATT's Texas beat Kevin's Ohio State forty five to forty two in overtime."],
    ["ice", "Bo Jackson ran for two eighty four yards and four touchdowns."],
    ["moe", "And Julian Sayin threw three picks."],
    ["dev", "Smith caught six passes for two thirty four yards."],
    ["ice", "Raleek Brown ran for one twenty two yards and two touchdowns."],
    ["moe", "Texas was ranked seventeen going in."],
    ["ice", "Zorblax Quindle ran for nine hundred ninety nine yards."],
  ]);
  const topics = script.turns.map(() => "pvp_deep_dive");
  const rep = claims.extractDeterministicClaims(script, topics, sheet);
  assert.ok(rep.claims.length >= 10, "claims " + rep.claims.length);
  assert.ok(rep.issues.some((i) => i.kind === "unverified_stat" && i.quote === "999"), JSON.stringify(rep.issues));
  assert.ok(rep.issues.some((i) => i.kind === "unverified_name" && /Zorblax Quindle/.test(i.quote)), JSON.stringify(rep.issues));
  assert.ok(rep.claims.some((c) => c.quote === "45" && c.verified));
  assert.ok(rep.claims.some((c) => c.quote === "284" && c.verified));
});

test("talking points validation drops numbers or names not in the sheet", () => {
  const items = [
    { id: "a", section: "deep_dive", angle: "Bo Jackson ran for two eighty four yards.", numbers: ["284"], players: ["Bo Jackson"], source: "x" },
    { id: "b", section: "deep_dive", angle: "Bo Jackson ran for nine hundred ninety nine yards.", numbers: [], players: [], source: "x" },
    { id: "c", section: "deep_dive", angle: "Zorblax Quindle caught six passes.", numbers: [], players: [], source: "x" },
    { id: "d", section: "deep_dive", angle: "B.Jackson ran for two eighty four yards.", numbers: [], players: [], source: "x" },
  ];
  const v = talking.validateTalkingPoints(items, sheet);
  assert.deepEqual(v.kept.map((k) => k.id), ["a"]);
  assert.equal(v.dropped.length, 3);
});

test("writer prompt uses screenplay, conversation rules, and rhythm example, without raw fact sheet", () => {
  const brief = briefMod.loadShowrunnerBrief("week");
  const prompts = writer.buildWriterPrompts({
    brief,
    sheet,
    mode: "week",
    model: "grok-4.7-latest",
    reasoningEffort: "low",
    material: { talkingPointsText: "1. Bo Jackson ran for two eighty four yards.", bitsPlanText: "The Tape Room", vinnyBoardText: "board", standingsText: "JPATT" },
  });
  assert.match(prompts.system, /MOE: line/);
  assert.match(prompts.system, /At least a third of turns are short reactions/);
  assert.match(prompts.system, /never reuse its wording/);
  assert.match(prompts.system, /I'm still mad about it/);
  assert.match(prompts.user, /850 to 1,150 words/);
  assert.doesNotMatch(prompts.user, /Fact sheet JSON/);
  assert.doesNotMatch(prompts.user, /65 percent/);
  assert.match(brief, /sharp, dry, and quick/);
  assert.match(brief, /never a stat dump/);
  assert.match(brief, /about 5 to 7 minutes/);
});
