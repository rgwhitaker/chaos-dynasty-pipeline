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

const packet = { mode: "preseason_pilot", weekLabel: "Preseason", seasonYear: 2026, memory: { episodes: [] }, vinny: {} };
const script = { title: "t", summary: "s", showNotes: ["a", "b", "c"], turns: [{ speaker: "moe", text: "Listen." }] };

test("Stage B critic prompt explains turn based stitched TTS and calibrates the banter rubric", () => {
  const { systemPrompt } = critic.buildContinuityCriticPrompt(script, packet);
  assert.match(systemPrompt, /turn based stitched TTS JSON/);
  assert.match(systemPrompt, /simultaneous overlapping audio cannot exist in this format/);
  assert.match(systemPrompt, /varied turn order that is not a rigid round robin/);
  assert.match(systemPrompt, /short 2 to 6 word cut ins, reactions, and pile ons/);
  assert.match(systemPrompt, /direct host to host pushback, ideally using each other's names/);
  assert.match(systemPrompt, /conversational rhythm/);
  assert.match(systemPrompt, /Never fail a script solely for being turn based sequential JSON or for lacking simultaneous overlapping audio/);
  assert.ok(!systemPrompt.includes("-" + "-"));
  assert.ok(!systemPrompt.includes("\u2014"));
});

test("Stage B critic keeps the other checks and JSON schema strict and unchanged", () => {
  const { systemPrompt, userPrompt } = critic.buildContinuityCriticPrompt(script, packet);
  assert.match(systemPrompt, /1\. Character bible tone fidelity for all 4 hosts \(moe, ice, vinny, dev\)\./);
  assert.match(systemPrompt, /2\. Natural banter, rhythm, and realistic interruptions rather than polite turn-taking monologues\./);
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
  assert.equal(parsed.passed, false, "any banter issue still fails Stage B");
});
