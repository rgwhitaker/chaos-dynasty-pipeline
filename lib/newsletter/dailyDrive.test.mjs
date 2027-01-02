const aiUsageMeteringStub = {
  meteredFetch: async (_usage, _info, send) => send(),
  withMeteredStream: async (_usage, _info, run) => run({ capture() {}, fail() {} }),
  withAiUsageScope: (_scope, fn) => fn(),
};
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
  vm.runInNewContext(`(function(exports, require, module) {${compiled}\n})`, {
    console, process, Buffer, Date, Math, JSON, Map, Set, Array, Object, Number, String, Boolean, RegExp, Error, Promise, structuredClone, setTimeout, clearTimeout,
  })(mod.exports, (name) => {
    if (name in deps) return deps[name];
    if (name === "@/lib/ai/metering") return aiUsageMeteringStub;
    throw new Error(`Unexpected import: ${name}`);
  }, mod);
  return mod.exports;
}

const packet = {
  version: 1,
  leagueId: 5659488,
  season: 2026,
  periodId: 4340,
  periodText: "2026 Wk 2",
  editionLabel: "Week 1",
  editionKind: "weekly",
  recap: { season: 2026, stage: 0, week: 1, weekLabel: "Week 0" },
  teams: [
    { teamKey: 1, teamName: "Clemson", ownerName: "Tony", registered: true },
    { teamKey: 2, teamName: "Georgia Southern", registered: false },
  ],
  results: {
    games: [],
    upsets: [],
    userVsCpu: [{
      gameKey: 1,
      weekLabel: "Week 0",
      kind: "user_vs_cpu",
      home: { team: { teamKey: 1, teamName: "Clemson", ownerName: "Tony", registered: true }, score: 49 },
      away: { team: { teamKey: 2, teamName: "Georgia Southern", registered: false }, score: 43 },
      winnerTeamKey: 1,
      margin: 6,
    }],
  },
  rumors: [{
    headline: "Questions growing around Khalid Hood and Clemson",
    text: "Tennessee senses an opening with Khalid Hood.",
    recruitName: "Khalid Hood",
    subjectTeamName: "Clemson",
    subjectCoachName: "Tony",
    rivalTeamName: "Tennessee",
    heatScore: 76,
  }],
  omitted: [],
  generatedAt: "2026-12-26T00:00:00Z",
};

function loadGrok(generateNarrative) {
  return loadTs("../grok/newspaper.ts", {
    "@/lib/grok/client": { generateNarrative },
    "@/lib/newsletter/render": loadTs("./render.ts", { "@/lib/newsletter/packet": {} }),
  });
}

test("grounding rejects invented numbers and names, and accepts packet facts", () => {
  const grok = loadGrok(async () => "{}");
  const ok = grok.findEditorialGroundingViolations({
    headline: "Clemson Holds Off Georgia Southern",
    subhead: "Tony wins 49 to 43 in Week 0",
    sections: { rumors: "Khalid Hood and Clemson lead the chatter." },
    storylineCallouts: [],
  }, packet);
  assert.equal(ok.length, 0, ok.join(" | "));
  const bad = grok.findEditorialGroundingViolations({
    headline: "Oregon Rolls 77 to 3",
    subhead: "Week 0",
    sections: {},
    storylineCallouts: [],
  }, packet);
  assert.ok(bad.some((v) => v.includes("77")));
});

test("banned words, letter grades, dashes, and the sync account are rejected", () => {
  const grok = loadGrok(async () => "{}");
  const cases = [
    "Tony likes the playing style at Clemson",
    "Clemson misses the deal breaker",
    "Clemson earned a B+ grade",
    "Clemson wins \u2014 again",
    "Clemson wins -- again",
    "pc-sync-01 wins",
    "Coverage of 2026 Wk 2",
  ];
  for (const headline of cases) {
    const violations = grok.findEditorialGroundingViolations({
      headline,
      subhead: "Week 0",
      sections: {},
      storylineCallouts: [],
    }, packet);
    assert.ok(violations.length > 0, headline);
  }
});

test("Grok failure is logged and fallback copy is used", async () => {
  const errors = [];
  const original = console.error;
  console.error = (...args) => errors.push(args.join(" "));
  try {
    const grok = loadGrok(async () => { throw new Error("xai down"); });
    const result = await grok.generateNewsletterEditorial(packet);
    assert.equal(result.model, "fallback");
    assert.ok(result.editorial.headline.length > 0);
    assert.ok(errors.some((e) => /Daily Drive Grok editorial failed/.test(e)));
  } finally {
    console.error = original;
  }
});

test("rendered recap has no em dashes and includes Rumor Mill highlights", () => {
  const render = loadTs("./render.ts", { "@/lib/newsletter/packet": {} });
  const editorial = render.buildFallbackEditorial(packet);
  const sections = render.renderNewsletterSections(packet, editorial);
  assert.match(sections.rumors, /Khalid Hood/);
  const all = JSON.stringify(sections) + JSON.stringify(editorial);
  assert.equal(all.includes("\u2014"), false);
  assert.equal(all.includes("--"), false);
});

test("scheduler starts the Daily Drive even when organic pacing is on, and does not await it before Blitz", () => {
  const source = readFileSync(new URL("../../bot/scheduler.ts", import.meta.url), "utf8");
  const call = source.indexOf("runScheduledNewsletter(client, snapshot)");
  const organic = source.indexOf("if (!isOrganicPacingEnabled())");
  const blitz = source.indexOf("await runBlitzRoomWorker(client);", call);
  assert.ok(call > 0 && organic > call, "Daily Drive runs before the organic pacing guard");
  assert.ok(source.includes("void runStep(\"Failed to process the weekly Daily Drive edition\""));
  assert.ok(blitz > call);
});

test("gate release starts the Daily Drive after the Rumor Mill without awaiting it", () => {
  const source = readFileSync(new URL("../../bot/syncGate.ts", import.meta.url), "utf8");
  const rumors = source.indexOf("Rumor Mill generation on gate release failed");
  const drive = source.indexOf("processScheduledNewsletter(client, snapshot)");
  assert.ok(rumors > 0 && drive > rumors);
  assert.ok(source.includes("void import(\"@/bot/newsletter\")"));
});

test("fallback editorial uses in-game week labels instead of raw API period text", () => {
  const render = loadTs("./render.ts", { "@/lib/newsletter/packet": {} });
  const editorial = render.buildFallbackEditorial({ ...packet, recap: undefined, results: undefined });
  const text = JSON.stringify(editorial);
  assert.equal(/\d{4}\s+Wk/i.test(text), false);
  assert.match(text, /Week 1/);
});
