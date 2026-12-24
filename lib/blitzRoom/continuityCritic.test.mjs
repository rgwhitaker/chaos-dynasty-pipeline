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

const speechTagsEarly = loadTs("./speechTags.ts");
const bible = loadTs("./characterBible.ts");
const disclosure = loadTs("./disclosure.ts");
const validateCopy = loadTs("../commentary/validateCopy.ts", { "@/lib/blitzRoom/characterBible": bible });
const metaRules = loadTs("./metaRules.ts");
const scriptPrompt = loadTs("./scriptPrompt.ts", {
  "./metaRules": metaRules,
  "./speechTags": speechTagsEarly, "./characterBible": bible, "./disclosure": disclosure });
const scriptValidate = loadTs("./scriptValidate.ts", {
  "./speechTags": speechTagsEarly,
  "@/lib/commentary/validateCopy": validateCopy,
  "./disclosure": disclosure,
  "./scriptPrompt": scriptPrompt,
});
const qualityGate = loadTs("./qualityGate.ts", {
  "./metaRules": metaRules,
  "./speechTags": speechTagsEarly,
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

const packet = { mode: "preseason_pilot", weekLabel: "Preseason", seasonYear: 2026, memory: { episodes: [] }, vinny: {} };
const script = { title: "t", summary: "s", showNotes: ["a", "b", "c"], turns: [{ speaker: "moe", text: "Listen." }] };

test("Stage B critic prompt explains turn based stitched TTS and judges the two cohost conversation", () => {
  const { systemPrompt } = critic.buildContinuityCriticPrompt(script, packet);
  assert.match(systemPrompt, /turn based stitched TTS JSON/);
  assert.match(systemPrompt, /simultaneous overlapping audio cannot exist in this format/);
  assert.match(systemPrompt, /Never fail a script solely for being turn based sequential JSON or for lacking simultaneous overlapping audio/);
  assert.match(systemPrompt, /Conversation rubric \(check 2\)/);
  assert.match(systemPrompt, /two real cohosts, Big Moe and Ice, having a cohesive, organic conversation/);
  assert.match(systemPrompt, /Vinny in his dedicated segment and Dev chiming in when a cohost asks him to look something up/);
  assert.match(systemPrompt, /Do not require equal airtime, a fixed speaking order, rapid fire cut ins, or a minimum number of turns per host\./);
  assert.doesNotMatch(systemPrompt, /round robin|word share/);
  assert.ok(!systemPrompt.includes("-" + "-"));
  assert.ok(!systemPrompt.includes("\u2014"));
});

test("Stage B critic keeps the other checks and JSON schema strict and unchanged", () => {
  const { systemPrompt, userPrompt } = critic.buildContinuityCriticPrompt(script, packet);
  assert.match(systemPrompt, /1\. Character bible tone fidelity for all 4 hosts \(moe, ice, vinny, dev\)\./);
  assert.match(systemPrompt, /2\. Conversation quality:/);
  assert.match(systemPrompt, /3\. Callback accuracy against injected prior episode memory and Vinny's betting ledger\./);
  assert.match(systemPrompt, /All other checks stay strict: character voice and tone fidelity, anti-slop, and callback continuity\./);
  assert.match(systemPrompt, /\[CHARACTER BIBLE\]/);
  assert.match(systemPrompt, /\[ANTI-SLOP BLACKLIST\]/);
  assert.ok(systemPrompt.includes('Return ONLY JSON: {"passed": boolean, "toneFidelity"'));
  assert.match(userPrompt, /Packet memory:/);

  const parsed = critic.parseCriticResponse(JSON.stringify({
    passed: true,
    toneFidelity: [],
    banterQuality: [{ issue: "rigid turn order" }],
    callbackAccuracy: [],
  }));
  assert.equal(parsed.passed, false, "any conversation issue still fails Stage B");
});

test("Stage B critic accepts a natural show open and sparingly used allowed speech tags", () => {
  const { systemPrompt } = critic.buildContinuityCriticPrompt(script, packet);
  assert.match(systemPrompt, /a real podcast style open is expected and must never be treated as slop or a banned greeting/);
  assert.match(systemPrompt, /Still flag generic AI filler such as buckle up, without further ado, folks, or welcome back to another exciting episode\./);
  assert.match(systemPrompt, /The inline speech tags \[laugh\], \[chuckle\], \[sigh\], and \[pause\] are valid voice engine directions/);
  assert.match(systemPrompt, /natural spoken laughs and reactions, casual hesitations, light self corrections/);
});

test("v3: Stage B fails laundry list odds and flags obvious surface Dev lookups", () => {
  const { systemPrompt } = critic.buildContinuityCriticPrompt(script, packet);
  assert.match(systemPrompt, /Vinny should pick just 2 or 3 sharp conversational angles/);
  assert.match(systemPrompt, /FAIL the script if Vinny, or any host, reads a laundry list of odds or strings together 4 or more team numbers, odds, or win totals in one monologue/);
  assert.match(systemPrompt, /Dev should only be asked for deeper, non obvious stats from the league packet that settle a specific claim or disagreement between Moe and Ice/);
  assert.match(systemPrompt, /\(b\) a host asks Dev for obvious headline info like who is number 1/);
  assert.ok(!systemPrompt.includes("-" + "-"));
  assert.ok(!systemPrompt.includes("\u2014"));
});

test("v4: Stage B makes spoken human soul the number one bar and fails robotic labels, Vinny monologues, missing schtick, and bad Dev lookups", () => {
  const { systemPrompt } = critic.buildContinuityCriticPrompt(script, packet);
  assert.match(systemPrompt, /Number one pass or fail bar: does this sound like real human sports radio hosts with soul, humor, and natural spoken rhythm, not an AI reading bullet points or prompt labels\? FAIL if it does not\./);
  assert.match(systemPrompt, /FAIL any script where a host says a robotic prompt label or meta term out loud, such as 'bold take', 'hot take', 'sleeper value', 'favorite I trust', 'preseason pilot', 'relative to'/);
  assert.match(systemPrompt, /FAIL the script if Vinny's corner is just a single monologue turn with no real multi turn banter, or if Vinny's celebrity anecdote is missing\./);
  assert.match(systemPrompt, /never attribute|flag any fake quote, endorsement, or defamatory claim attributed to a real person/);
  assert.match(systemPrompt, /STRICTLY FAIL the script if \(a\) a host asks Dev to confirm a number or rank that a host already stated earlier in the episode/);
  assert.match(systemPrompt, /\(c\) Dev's answer does not prove one host right and the other wrong with a roast or vindication reaction turn afterward/);
  assert.match(systemPrompt, /STRICTLY FAIL any preseason_pilot or preseason script that mentions Elo/);
  assert.doesNotMatch(systemPrompt, /Elo versus AP/);
  assert.match(systemPrompt, /Never fail a script for having no speech tags/);
  assert.ok(!systemPrompt.includes("-" + "-"));
  assert.ok(!systemPrompt.includes("\u2014"));
  const regular = critic.buildContinuityCriticPrompt(script, { ...packet, mode: "regular" }).systemPrompt;
  assert.match(regular, /Elo versus AP disconnect/);
});

test("v5: Stage B requires a specific off the wall celebrity anecdote every episode and natural setup, without requiring post razzing", () => {
  const { systemPrompt } = critic.buildContinuityCriticPrompt(script, packet);
  assert.match(systemPrompt, /in every single episode Vinny must tell one wild, off the wall, weirdly specific, totally deadpan celebrity anecdote tied to his football point/);
  assert.match(systemPrompt, /Moe or Ice should tease the story in the setup when welcoming Vinny/);
  assert.match(systemPrompt, /Also FAIL if \(a\) Vinny's anecdote is a flat lazy one liner such as 'I was on the phone with X last week' or 'I had dinner with X'/);
  assert.match(systemPrompt, /or \(b\) the setup or the multi turn banter feels forced, including a forced or nonsensical comeback after the anecdote/);
  assert.match(systemPrompt, /Do not require hosts to razz Vinny after the anecdote\./);
  assert.doesNotMatch(systemPrompt, /subtle host razzing is missing/);
  assert.ok(!systemPrompt.includes("-" + "-"));
  assert.ok(!systemPrompt.includes("\u2014"));
});

test("v6: Dev 4 beat deep stat lookup is optional in preseason and when no game or player stats exist", () => {
  for (const mode of ["preseason_pilot", "preseason"]) {
    const p = { ...packet, mode, lastWeek: { completedGames: 0, results: [] } };
    assert.equal(critic.devLookupOptionalForPacket(p), true);
    const { systemPrompt } = critic.buildContinuityCriticPrompt(script, p);
    assert.match(systemPrompt, /formal 4 beat deep stat Dev lookup is OPTIONAL/);
    assert.match(systemPrompt, /Dev must still appear at least once in the booth/);
    assert.match(systemPrompt, /Never FAIL a script here solely because there was no formal 4 beat deep stat debate/);
    assert.doesNotMatch(systemPrompt, /Every Dev lookup must follow the 4 beat arc/);
  }
  const regularNoStats = { ...packet, mode: "regular", lastWeek: { completedGames: 0, results: [] } };
  assert.equal(critic.devLookupOptionalForPacket(regularNoStats), true);
});

test("v6: strict 4 beat Dev lookup stays required once regular or postseason stats exist", () => {
  for (const mode of ["regular", "postseason"]) {
    const p = { ...packet, mode, lastWeek: { completedGames: 3, results: [{ gameId: "g" }] } };
    assert.equal(critic.devLookupOptionalForPacket(p), false);
    const { systemPrompt } = critic.buildContinuityCriticPrompt(script, p);
    assert.match(systemPrompt, /Every Dev lookup must follow the 4 beat arc/);
    assert.match(systemPrompt, /strict 4 beat deep stat lookup requirement applies/);
    assert.doesNotMatch(systemPrompt, /is OPTIONAL/);
  }
  const usage = { ...packet, mode: "regular", lastWeek: { completedGames: 0, results: [] }, players: { usageLeaders: [{ name: "X" }] } };
  assert.equal(critic.devLookupOptionalForPacket(usage), false);
});

test("v6: Vinny celebrity anecdote stays required and minor odds phrasing is not nitpicked", () => {
  const { systemPrompt } = critic.buildContinuityCriticPrompt(script, packet);
  assert.match(systemPrompt, /in every single episode Vinny must tell one wild, off the wall, weirdly specific, totally deadpan celebrity anecdote/);
  assert.match(systemPrompt, /strings together 4 or more team numbers, odds, or win totals in one monologue/);
  assert.match(systemPrompt, /Do NOT reject a good script over minor odds phrasing/);
  assert.doesNotMatch(systemPrompt, /Week 0/);
});

test("v6: preseason prompts never say Week 0", () => {
  for (const mode of ["preseason_pilot", "preseason"]) {
    const p = { ...packet, mode, coaches: [], lastWeek: { completedGames: 0, results: [] }, recruiting: [], allowedNames: [], allowedNumbers: [] };
    assert.doesNotMatch(scriptPrompt.buildBlitzOutlineSystemPrompt(p), /Week 0/);
    assert.doesNotMatch(scriptPrompt.buildBlitzScriptSystemPrompt(p), /Week 0/);
  }
  assert.equal(scriptPrompt.PLAYER_WEAVING_GUIDANCE.includes("Week 0"), false);
});

test("v6: Vinny anecdote requires a real named celebrity and forbids generic placeholders", () => {
  const { systemPrompt } = critic.buildContinuityCriticPrompt(script, packet);
  assert.match(systemPrompt, /REAL, specific famous person by actual name/);
  assert.match(systemPrompt, /generic unnamed placeholder/);
  assert.match(systemPrompt, /a celebrity chef/);
  assert.match(scriptPrompt.VINNY_SCHTICK_GUIDANCE, /REAL, specific famous person by actual name/);
  assert.match(scriptPrompt.VINNY_SCHTICK_GUIDANCE, /a celebrity chef/);
  const p = { ...packet, mode: "preseason_pilot", coaches: [], lastWeek: { completedGames: 0, results: [] }, recruiting: [], allowedNames: [], allowedNumbers: [] };
  assert.match(scriptPrompt.buildBlitzOutlineSystemPrompt(p), /REAL, specific famous person by actual name/);
  assert.match(scriptPrompt.buildBlitzScriptSystemPrompt(p), /REAL, specific famous person by actual name/);
});
