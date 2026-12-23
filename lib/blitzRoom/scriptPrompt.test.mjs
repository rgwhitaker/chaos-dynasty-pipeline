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

const bible = loadTs("./characterBible.ts");
const disclosure = loadTs("./disclosure.ts");
const validateCopy = loadTs("../commentary/validateCopy.ts", { "@/lib/blitzRoom/characterBible": bible });
const scriptPrompt = loadTs("./scriptPrompt.ts", { "./characterBible": bible, "./disclosure": disclosure });
const scriptValidate = loadTs("./scriptValidate.ts", {
  "@/lib/commentary/validateCopy": validateCopy,
  "./disclosure": disclosure,
  "./scriptPrompt": scriptPrompt,
});
const qualityGate = loadTs("./qualityGate.ts", {
  "./characterBible": bible,
  "./disclosure": disclosure,
  "./scriptPrompt": scriptPrompt,
  "./scriptValidate": scriptValidate,
  "@/lib/commentary/validateCopy": validateCopy,
});
const critic = loadTs("./continuityCritic.ts", {
  "./characterBible": bible,
  "./disclosure": disclosure,
  "./qualityGate": qualityGate,
  "./scriptValidate": scriptValidate,
});

function packetFor(mode) {
  return { mode, weekLabel: mode === "preseason_pilot" ? "Preseason" : "Week 3", seasonYear: 2026, memory: {}, allowedNumbers: [], lastWeek: { completedGames: 0, results: [] }, vinny: {} };
}

const SPEAKERS = ["moe", "ice", "vinny", "dev"];

/** Builds a draft with the given content turns, words spread evenly, and the appended disclosure. */
function draftWith(turnCount, totalWords, showNotesCount) {
  const turns = [];
  let remaining = totalWords;
  for (let i = 0; i < turnCount; i += 1) {
    const words = Math.floor(remaining / (turnCount - i));
    remaining -= words;
    turns.push({
      speaker: SPEAKERS[i % 4],
      segment: i < 4 ? "intro" : "rounds",
      text: Array.from({ length: words }, (_, k) => "word" + k).join(" "),
    });
  }
  return disclosure.appendDisclosureTurn({
    title: "The Chaos Blitz Room",
    summary: "Summary.",
    showNotes: Array.from({ length: showNotesCount }, (_, i) => "Note " + (i + 1)),
    turns,
  });
}

const noDash = (text) => {
  assert.ok(!text.includes("-" + "-"), "prompt must not contain double hyphens");
  assert.ok(!text.includes("\u2014"), "prompt must not contain em dashes");
};

test("pilot system prompt gives per segment turn budgets aimed at 450 to 550 words and 28 to 36 turns", () => {
  const sys = scriptPrompt.buildBlitzScriptSystemPrompt(packetFor("preseason_pilot"));
  assert.match(sys, /\[SEGMENT PLAN\]/);
  assert.match(sys, /segment "intro".*Write 6 to 8 turns, about 95 to 115 words/);
  assert.match(sys, /segment "rounds".*Write 10 to 13 turns, about 165 to 200 words/);
  assert.match(sys, /segment "vinny".*Write 7 to 9 turns, about 110 to 135 words/);
  assert.match(sys, /segment "close".*Write 5 to 6 turns, about 80 to 100 words/);
  assert.match(sys, /Total target: 28 to 36 turns and 450 to 550 spoken words/);
  assert.match(sys, /Hard gate window: 16 to 48 turns and 350 to 720 words/);
  assert.match(sys, /Each main host take is 2 full conversational sentences of 20 to 30 words/);
  assert.match(sys, /snappy 5 to 10 word reactions, interruptions, and pile ons/);
  assert.match(sys, /Do not write the whole script as ultra short turns of about 7 words/);
  const user = scriptPrompt.buildBlitzScriptUserPrompt(packetFor("preseason_pilot"));
  assert.match(user, /Aim for 450 to 550 spoken words across 28 to 36 turns/);
  assert.match(sys, /pile ons/);
  assert.match(sys, /do not write padded monologues/);
  noDash(sys);

  const plan = scriptPrompt.MODE_WRITING_TARGETS.preseason_pilot;
  const minTurns = plan.segments.reduce((s, x) => s + x.minTurns, 0);
  const maxTurns = plan.segments.reduce((s, x) => s + x.maxTurns, 0);
  const minWords = plan.segments.reduce((s, x) => s + x.minWords, 0);
  const maxWords = plan.segments.reduce((s, x) => s + x.maxWords, 0);
  assert.equal(minTurns, 28, "pilot segment turns sum to 28 at minimum");
  assert.equal(maxTurns, 36, "pilot segment turns sum to 36 at maximum");
  assert.ok(minWords >= 450 && maxWords <= 550, "pilot segment words sum inside 450 to 550");
});

test("every mode segment plan stays inside its unchanged gate budgets", () => {
  for (const mode of ["regular", "postseason", "preseason", "preseason_pilot"]) {
    const sys = scriptPrompt.buildBlitzScriptSystemPrompt(packetFor(mode));
    assert.match(sys, /\[SEGMENT PLAN\]/, mode);
    const plan = scriptPrompt.MODE_WRITING_TARGETS[mode];
    const budget = scriptPrompt.MODE_BUDGETS[mode];
    assert.ok(plan.targetMinWords >= budget.minWords && plan.targetMaxWords <= budget.maxWords, mode + " word target");
    assert.ok(plan.targetMinTurns >= budget.minTurns && plan.targetMaxTurns <= budget.maxTurns, mode + " turn target");
    assert.ok(plan.segments.reduce((s, x) => s + x.maxTurns, 0) <= budget.maxTurns, mode + " segment max turns");
    noDash(sys);
  }
  const regular = scriptPrompt.buildBlitzScriptSystemPrompt(packetFor("regular"));
  assert.match(regular, /segment "cold_open"/);
  assert.match(regular, /Total target: 24 to 30 turns and 440 to 560 spoken words/);
});

test("pilot maxTurns is raised to 48 while word, runtime, and other mode limits stay unchanged", () => {
  const pilot = scriptPrompt.MODE_BUDGETS.preseason_pilot;
  assert.equal(pilot.minWords, 350);
  assert.equal(pilot.maxWords, 720);
  assert.equal(pilot.minTurns, 16);
  assert.equal(pilot.maxTurns, 48);
  assert.equal(pilot.minDurationSec, 120);
  assert.equal(pilot.maxDurationSec, 310);
  assert.equal(scriptPrompt.MODE_BUDGETS.regular.minWords, 380);
  assert.equal(scriptPrompt.MODE_BUDGETS.regular.maxTurns, 32);
  assert.equal(scriptPrompt.MODE_BUDGETS.postseason.maxTurns, 32);
  assert.equal(scriptPrompt.MODE_BUDGETS.preseason.maxTurns, 20);
  assert.equal(critic.MAX_QUALITY_GATE_ATTEMPTS, 3);
});

test("initial prompts explicitly require 3 to 5 show notes", () => {
  for (const mode of ["regular", "postseason", "preseason", "preseason_pilot"]) {
    const sys = scriptPrompt.buildBlitzScriptSystemPrompt(packetFor(mode));
    const user = scriptPrompt.buildBlitzScriptUserPrompt(packetFor(mode));
    assert.match(sys, /return 3 to 5 show notes in showNotes, never fewer than 3 and never more than 5/);
    assert.match(sys, /"showNotes": string\[\] \(3 to 5 bullets\)/);
    assert.match(user, /with 3 to 5 show notes/);
    assert.doesNotMatch(user, /Revision targets/);
  }
});

test("pilot revision prompt reports exact word shortfall, runtime gap, and show notes delta with banter expansion", () => {
  const packet = packetFor("preseason_pilot");
  const prev = draftWith(14, 250, 2);
  const stats = scriptPrompt.measurePreviousDraft(prev);
  assert.equal(stats.words, 250);
  assert.equal(stats.turns, 14);
  assert.equal(stats.showNotes, 2);
  assert.equal(stats.estimatedDurationSec, qualityGate.estimateEpisodeDurationSec(prev));

  const gate = qualityGate.runDeterministicQualityGate(prev, packet);
  assert.equal(gate.passed, false);
  assert.ok(gate.failures.some((f) => f.code === "word_budget"));

  const user = scriptPrompt.buildBlitzScriptUserPrompt(packet, gate.failures, prev);
  assert.match(user, /The previous draft failed the quality gate/);
  assert.match(user, /\[word_budget\]: Word count 250 outside 350 to 720/);
  assert.match(user, /Previous draft measured 250 spoken words across 14 turns, estimated runtime \d+s, and 2 show notes/);
  assert.match(user, /Word target: 450 to 550 spoken words \(gate window 350 to 720\)/);
  assert.match(user, /Shortfall: 200 words below the 450 word target, and 100 words below the 350 word minimum/);
  assert.match(user, new RegExp("Runtime shortfall: estimated " + stats.estimatedDurationSec + "s is " + (120 - stats.estimatedDurationSec) + "s below the 120s minimum"));
  assert.match(user, /Average turn length in the previous draft: 17.9 words per turn/);
  assert.match(user, /Expand, do not trim: about 200 more spoken words are needed/);
  assert.match(user, /grow the main host takes into 2 full conversational sentences of 20 to 30 words each/);
  assert.match(user, /Do not fill the gap with more ultra short turns of about 7 words/);
  assert.match(user, /moe fire a hot take, ice answer with a packet number, vinny put a price on it, and dev pull a receipt/);
  assert.match(user, /never pad with monologues/);
  assert.match(user, /Show notes: previous draft had 2; 3 to 5 are required\. Add 1 more grounded bullet\./);
  assert.match(user, /Segment plan to follow/);
  noDash(user);
});

test("revision prompt reports excess when a draft runs long and flags too many show notes", () => {
  const packet = packetFor("preseason_pilot");
  const prev = draftWith(28, 560, 6);
  const user = scriptPrompt.buildBlitzScriptUserPrompt(packet, [{ code: "show_notes_count", stage: "stage_a", detail: "Show notes should contain 3 to 5 bullets." }], prev);
  assert.match(user, /Excess: 10 words above the 550 word target\./);
  assert.match(user, /do not drop below 450 words/);
  assert.match(user, /Show notes: previous draft had 6; 3 to 5 are required\. Remove 1\./);
});

test("regular revision prompt near the turn cap adds reactions without exceeding max turns", () => {
  const packet = packetFor("regular");
  const prev = draftWith(31, 300, 4);
  const user = scriptPrompt.buildBlitzScriptUserPrompt(packet, [{ code: "word_budget", stage: "stage_a", detail: "Word count 300 outside 380 to 620." }], prev);
  assert.match(user, /only 1 more turns fit under the 32 turn maximum/);
  assert.match(user, /Show notes: previous draft had 4, inside the required 3 to 5/);
});

test("pilot revision prompt for the live 29 turn, 280 word dry run draft asks for fuller 2 sentence takes", () => {
  const packet = packetFor("preseason_pilot");
  const prev = draftWith(29, 280, 4);
  assert.equal(prev.turns.length, 30, "stored script has 29 content turns plus the appended disclosure turn");
  const gate = qualityGate.runDeterministicQualityGate(prev, packet);
  assert.ok(!gate.failures.some((f) => f.code === "turn_budget"), "29 content turns now fit under the 48 turn ceiling");
  assert.ok(gate.failures.some((f) => f.code === "word_budget"));
  const user = scriptPrompt.buildBlitzScriptUserPrompt(packet, gate.failures, prev);
  assert.match(user, /Previous draft measured 280 spoken words across 29 turns/);
  assert.match(user, /Shortfall: 170 words below the 450 word target, and 70 words below the 350 word minimum/);
  assert.match(user, /Average turn length in the previous draft: 9.7 words per turn/);
  assert.match(user, /main takes of 2 full conversational sentences \(20 to 30 words\) interspersed with snappy 5 to 10 word reactions/);
  assert.match(user, /until the script has 28 to 36 turns/);
  noDash(user);
});

test("parser and Stage A keep every turn: no hidden clamp at 30 turns", () => {
  const turns = Array.from({ length: 40 }, (_, i) => ({ speaker: ["moe", "ice", "vinny", "dev"][i % 4], text: "Short reaction here.", segment: "rounds" }));
  const parsed = scriptValidate.parseBlitzScriptJson(JSON.stringify({ title: "t", summary: "s", showNotes: ["a", "b", "c"], turns }));
  assert.equal(parsed.turns.length, 40);
  const withDisclosure = disclosure.appendDisclosureTurn(parsed);
  assert.equal(withDisclosure.turns.length, 41);

  const packet = packetFor("preseason_pilot");
  const ok = qualityGate.runDeterministicQualityGate(draftWith(44, 460, 4), packet);
  assert.ok(!ok.failures.some((f) => f.code === "turn_budget"), "44 content turns pass the pilot turn budget: " + JSON.stringify(ok.failures));
  const tooMany = qualityGate.runDeterministicQualityGate(draftWith(49, 460, 4), packet);
  assert.ok(tooMany.failures.some((f) => f.code === "turn_budget" && /outside 16 to 48/.test(f.detail)));
});

test("revision prompt without a previous draft still states targets", () => {
  const user = scriptPrompt.buildBlitzScriptUserPrompt(packetFor("preseason_pilot"), [
    { code: "script_parse_failed", stage: "stage_a", detail: "Script generator returned unparseable JSON." },
  ], null);
  assert.match(user, /Aim for 450 to 550 spoken words across 28 to 36 turns, and return 3 to 5 show notes/);
});

test("quality gate loop hands the previous draft to the next generation attempt", async () => {
  const packet = packetFor("preseason_pilot");
  const short = draftWith(14, 292, 2);
  const seen = [];
  const result = await critic.runScriptWithQualityGate({
    packet,
    generateScript: async (attempt, priorFailures, previousScript) => {
      seen.push({ attempt, failures: priorFailures.length, previousScript });
      return short;
    },
    callCritic: null,
  });
  assert.equal(result.passed, false);
  assert.equal(seen.length, 3);
  assert.equal(seen[0].previousScript, null);
  assert.ok(seen[1].failures > 0);
  assert.ok(seen[1].previousScript, "attempt 2 receives the failed draft");
  assert.equal(scriptPrompt.measurePreviousDraft(seen[1].previousScript).words, 292);
  assert.equal(scriptPrompt.measurePreviousDraft(seen[2].previousScript).showNotes, 2);
});

function extractPreviousDraftJson(user) {
  const marker = "Turn indices in the failures above refer to this turns array:\n";
  const at = user.indexOf(marker);
  if (at < 0) return null;
  return JSON.parse(user.slice(at + marker.length).split("\n")[0]);
}

test("revision prompt includes the previous draft JSON without the appended disclosure turn", () => {
  const packet = packetFor("preseason_pilot");
  const prev = draftWith(35, 340, 5);
  assert.equal(prev.turns.length, 36, "35 spoken turns plus disclosure");
  const gate = qualityGate.runDeterministicQualityGate(prev, packet);
  const user = scriptPrompt.buildBlitzScriptUserPrompt(packet, gate.failures, prev);
  const json = extractPreviousDraftJson(user);
  assert.ok(json, "previous draft JSON present");
  assert.equal(json.turns.length, 35);
  assert.ok(json.turns.every((t) => t.segment !== "disclosure"));
  assert.ok(!user.includes(disclosure.AI_DISCLOSURE_TEXT));
  assert.deepEqual(json.showNotes, prev.showNotes);
  assert.equal(json.turns[0].text, prev.turns[0].text);
  assert.match(user, /Edit the previous draft JSON in place\. Do not rewrite the episode from scratch/);
  assert.doesNotMatch(user, /SURGICAL EDIT MODE/);
  noDash(user);
});

test("attempt 2 style draft passing length but failing on Listen up, folks enters surgical edit mode", () => {
  const packet = packetFor("preseason_pilot");
  const prev = draftWith(34, 461, 5);
  prev.turns[0].speaker = "moe";
  prev.turns[0].text = "Listen up, folks.";
  const gate = qualityGate.runDeterministicQualityGate(prev, packet);
  const codes = gate.failures.map((f) => f.code);
  assert.ok(codes.includes("banned_generic_greeting"), JSON.stringify(gate.failures));
  for (const structural of ["word_budget", "turn_budget", "duration_bounds", "show_notes_count"]) {
    assert.ok(!codes.includes(structural), structural + " should pass: " + JSON.stringify(gate.failures));
  }
  assert.equal(scriptPrompt.isSurgicalRevision(gate.failures), true);

  const user = scriptPrompt.buildBlitzScriptUserPrompt(packet, gate.failures, prev);
  const json = extractPreviousDraftJson(user);
  assert.equal(json.turns.length, 34);
  assert.equal(json.turns[0].text, "Listen up, folks.");
  assert.match(user, /SURGICAL EDIT MODE/);
  assert.match(user, /Keep every passing turn intact, verbatim/);
  assert.match(user, /Only rewrite these offending turns: turn 0 \(moe\) \[banned_generic_greeting\]/);
  assert.match(user, /word count, turn count, and runtime stay locked in range/);
  assert.match(user, /Never use folks or any anti-slop phrase in the replacement/);
  assert.doesNotMatch(user, /Expand, do not trim/);
  noDash(user);
});

test("structural failures do not trigger surgical edit mode", () => {
  assert.equal(scriptPrompt.isSurgicalRevision([{ code: "word_budget", stage: "stage_a", detail: "x" }]), false);
  assert.equal(scriptPrompt.isSurgicalRevision([{ code: "banned_generic_greeting", stage: "stage_a", detail: "x" }, { code: "turn_budget", stage: "stage_a", detail: "y" }]), false);
  assert.equal(scriptPrompt.isSurgicalRevision([{ code: "anti_slop", stage: "stage_a", detail: "x" }]), true);
  assert.equal(scriptPrompt.isSurgicalRevision([]), false);
});

test("initial system prompt forbids folks and anti slop phrases, especially in Moe's opener", () => {
  for (const mode of ["regular", "postseason", "preseason", "preseason_pilot"]) {
    const sys = scriptPrompt.buildBlitzScriptSystemPrompt(packetFor(mode));
    assert.match(sys, /Never use the word folks anywhere/);
    assert.match(sys, /especially to Moe's opener: do not open with Listen up, folks/);
    assert.match(sys, /Never use any phrase from the anti-slop blacklist below/);
    noDash(sys);
  }
});

test("initial system prompt forbids rigid round robin order and requires back and forth, name pushback, and short cut ins", () => {
  for (const mode of ["regular", "postseason", "preseason", "preseason_pilot"]) {
    const sys = scriptPrompt.buildBlitzScriptSystemPrompt(packetFor(mode));
    assert.match(sys, /16\. Banter structure: never use a rigid round robin turn order/);
    assert.match(sys, /Do not cycle moe, ice, vinny, dev in a fixed loop/);
    assert.match(sys, /real two host rapid back and forth exchanges, for example moe, then vinny, then moe again, then ice jumps in/);
    assert.match(sys, /push back on each other directly and by name/);
    assert.match(sys, /punchy 2 to 6 word cut ins and pile ons/);
    assert.match(sys, /'No chance, Moe\.'/);
    assert.doesNotMatch(sys, /->/);
    noDash(sys);
  }
});

test("Stage B banter feedback gets a banter revision instead of verbatim surgical lock", () => {
  const packet = packetFor("preseason_pilot");
  const prev = draftWith(36, 507, 4);
  const failures = [
    { code: "critic_banter_quality", stage: "stage_b", detail: "no interruptions; hosts wait for full turns" },
  ];
  const user = scriptPrompt.buildBlitzScriptUserPrompt(packet, failures, prev);
  assert.match(user, /\[critic_banter_quality\]: no interruptions; hosts wait for full turns/);
  assert.match(user, /Previous draft JSON/);
  assert.doesNotMatch(user, /SURGICAL EDIT MODE/);
  assert.match(user, /BANTER REVISION: the Stage B critic flagged banter quality/);
  assert.match(user, /never use a rigid round robin turn order/);
  assert.match(user, /punchy 2 to 6 word cut ins and pile ons/);
  assert.match(user, /You may change which host speaks a turn/);
  noDash(user);

  const banned = scriptPrompt.buildBlitzScriptUserPrompt(packet, [
    { code: "banned_generic_greeting", stage: "stage_a", turnIndex: 0, speaker: "moe", detail: "Contains banned generic greeting" },
  ], prev);
  assert.match(banned, /SURGICAL EDIT MODE/);
  assert.doesNotMatch(banned, /BANTER REVISION/);
});

function draftWithHostWords(hostWords, showNotesCount) {
  const turns = [];
  const remaining = { ...hostWords };
  const order = ["moe", "vinny", "moe", "ice", "moe", "dev"];
  let i = 0;
  while (Object.values(remaining).some((w) => w > 0)) {
    const speaker = order[i % order.length];
    i += 1;
    if (remaining[speaker] <= 0) continue;
    const words = Math.min(remaining[speaker], speaker === "moe" ? 16 : 10);
    remaining[speaker] -= words;
    turns.push({ speaker, segment: turns.length < 4 ? "intro" : "rounds", text: Array.from({ length: words }, (_, k) => "word" + k).join(" ") });
  }
  return disclosure.appendDisclosureTurn({
    title: "The Chaos Blitz Room",
    summary: "Summary.",
    showNotes: Array.from({ length: showNotesCount }, (_, k) => "Note " + (k + 1)),
    turns,
  });
}

test("initial system prompt sets the host word share rule and target shares", () => {
  for (const mode of ["regular", "postseason", "preseason", "preseason_pilot"]) {
    const sys = scriptPrompt.buildBlitzScriptSystemPrompt(packetFor(mode));
    assert.match(sys, /17\. Host word share: no single host may exceed 40 percent of total spoken words/);
    assert.match(sys, /Moe 30 to 35 percent, Ice 22 to 25 percent, Vinny 22 to 25 percent, and Dev 18 to 22 percent/);
    assert.match(sys, /Ice, Vinny, and Dev must each get real 2 sentence takes of their own/);
    noDash(sys);
  }
});

test("speaker_word_cap failure reports per host shares and rebalances from Moe to Dev and Ice", () => {
  const packet = packetFor("preseason_pilot");
  const prev = draftWithHostWords({ moe: 201, vinny: 93, ice: 58, dev: 42 }, 5);
  const shares = scriptPrompt.measureHostWordShares(prev);
  assert.deepEqual(Array.from(shares, (s) => [s.speaker, s.words]), [["moe", 201], ["ice", 58], ["vinny", 93], ["dev", 42]]);
  assert.equal(shares[0].percent, 51);

  const gate = qualityGate.runDeterministicQualityGate(prev, packet);
  assert.ok(gate.failures.some((f) => f.code === "speaker_word_cap" && f.speaker === "moe"), JSON.stringify(gate.failures));
  assert.equal(scriptPrompt.isSurgicalRevision(gate.failures), false);

  const user = scriptPrompt.buildBlitzScriptUserPrompt(packet, gate.failures, prev);
  assert.doesNotMatch(user, /SURGICAL EDIT MODE/);
  assert.match(user, /WORD SHARE REBALANCE/);
  assert.match(user, /Moe 201 words \(51%\), Ice 58 words \(15%\), Vinny 93 words \(24%\), Dev 42 words \(11%\)\. Total 394 spoken words\./);
  assert.match(user, /Over the cap: Moe\. Two quietest hosts: Dev and Ice\./);
  assert.match(user, /Rebalance: trim or reassign about 63 words from Moe/);
  assert.match(user, /give about 32 words each to Dev and Ice as real 2 sentence takes/);
  assert.match(user, /passes the gate minimum but is below the 450 to 550 word target\. Shift words from Moe to Dev and Ice and add about 56 more words as new takes from Dev and Ice, so total spoken words land inside 450 to 550 \(inside the wider 350 to 720 gate window\)/);
  assert.match(user, /Put the added words into the quietest hosts' takes, not the host that is over the word cap\./);
  assert.match(user, /no host may exceed 40 percent of spoken words/);
  noDash(user);
});

function draftWithLongWords(turnCount, totalWords, showNotesCount) {
  const turns = [];
  let remaining = totalWords;
  for (let i = 0; i < turnCount; i += 1) {
    const words = Math.floor(remaining / (turnCount - i));
    remaining -= words;
    turns.push({
      speaker: SPEAKERS[i % 4],
      segment: i < 4 ? "intro" : "rounds",
      text: Array.from({ length: words }, () => "coach").join(" "),
    });
  }
  return disclosure.appendDisclosureTurn({
    title: "The Chaos Blitz Room",
    summary: "Summary.",
    showNotes: Array.from({ length: showNotesCount }, (_, i) => "Note " + (i + 1)),
    turns,
  });
}

test("preseason_pilot accepts 350 to 720 spoken words and 120s to 310s and rejects outside those bounds", () => {
  const packet = packetFor("preseason_pilot");
  const codes = (script) => qualityGate.runDeterministicQualityGate(script, packet).failures.map((f) => f.code);

  const low = draftWith(30, 340, 4);
  assert.ok(codes(low).includes("word_budget"), "340 words rejected");
  const minOk = draftWith(30, 350, 4);
  assert.ok(!codes(minOk).includes("word_budget"), "350 words accepted: " + JSON.stringify(qualityGate.runDeterministicQualityGate(minOk, packet).failures));

  const high = draftWithLongWords(46, 730, 4);
  assert.ok(codes(high).includes("word_budget"), "730 words rejected");
  const maxOk = draftWithLongWords(46, 720, 4);
  const maxRes = qualityGate.runDeterministicQualityGate(maxOk, packet);
  assert.ok(!maxRes.failures.some((f) => f.code === "word_budget"), "720 words accepted");
  assert.ok(!maxRes.failures.some((f) => f.code === "char_cap"), "720 word draft does not trip char_cap: " + JSON.stringify(maxRes.failures));
  assert.ok(maxRes.estimatedDurationSec <= 310, "720 word draft runtime " + maxRes.estimatedDurationSec + "s within 310s");

  assert.equal(scriptPrompt.MODE_BUDGETS.preseason_pilot.minDurationSec, 120);
  assert.equal(scriptPrompt.MODE_BUDGETS.preseason_pilot.maxDurationSec, 310);
  const tooFast = draftWith(30, 200, 4);
  assert.ok(qualityGate.estimateEpisodeDurationSec(tooFast) < 120);
  assert.ok(codes(tooFast).includes("duration_bounds"), "under 120s rejected");
  const slow = draftWithLongWords(48, 715, 4);
  for (const t of slow.turns) t.pause_after_ms = 2000;
  const slowRes = qualityGate.runDeterministicQualityGate(slow, packet);
  assert.ok(slowRes.estimatedDurationSec > 310, "constructed slow draft " + slowRes.estimatedDurationSec + "s");
  assert.ok(slowRes.failures.some((f) => f.code === "duration_bounds"), "over 310s rejected");
  const inRange = draftWith(34, 500, 4);
  const inRes = qualityGate.runDeterministicQualityGate(inRange, packet);
  assert.ok(inRes.estimatedDurationSec >= 120 && inRes.estimatedDurationSec <= 310);
  assert.ok(!inRes.failures.some((f) => f.code === "duration_bounds"));

  for (const mode of ["regular", "postseason"]) {
    assert.equal(scriptPrompt.MODE_BUDGETS[mode].minWords, 380);
    assert.equal(scriptPrompt.MODE_BUDGETS[mode].maxWords, 620);
    assert.equal(scriptPrompt.MODE_BUDGETS[mode].minDurationSec, 135);
  }
  assert.equal(scriptPrompt.maxSpokenCharsForMode("regular"), 4200);
  assert.equal(scriptPrompt.maxSpokenCharsForMode("preseason_pilot"), 6000);
});

test("preseason_pilot prompt targets 450 to 550 words with segment budgets summing inside that window", () => {
  const sys = scriptPrompt.buildBlitzScriptSystemPrompt(packetFor("preseason_pilot"));
  assert.match(sys, /Total target: 28 to 36 turns and 450 to 550 spoken words/);
  const plan = scriptPrompt.MODE_WRITING_TARGETS.preseason_pilot;
  assert.equal(plan.segments.reduce((s, x) => s + x.minWords, 0), 450);
  assert.equal(plan.segments.reduce((s, x) => s + x.maxWords, 0), 550);
});

test("over max words pilot draft gets a targeted excess trim instruction that keeps other turns intact", () => {
  const packet = packetFor("preseason_pilot");
  const prev = draftWith(48, 780, 4);
  const gate = qualityGate.runDeterministicQualityGate(prev, packet);
  assert.ok(gate.failures.some((f) => f.code === "word_budget"));
  const user = scriptPrompt.buildBlitzScriptUserPrompt(packet, gate.failures, prev);
  assert.match(user, /Excess: 780 spoken words is 230 words above the 550 word target ceiling and 280 words above the 500 word target midpoint, and 60 words above the 720 word maximum/);
  assert.match(user, /Trim ONLY about 230 words so the script lands back inside the 450 to 550 word target/);
  assert.match(user, /shortening a few of the longest turns or cutting 2 to 4 redundant turns, and keep every other turn intact, verbatim and in order/);
  assert.match(user, /Never collapse or rewrite the script short: do not drop below 450 words, and never below the 350 word minimum/);
  assert.doesNotMatch(user, /Expand, do not trim/);
  noDash(user);
});
