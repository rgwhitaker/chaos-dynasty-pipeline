import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createTsLoader } from "./testLoader.mjs";
import { makeMockSources } from "./testMockSources.mjs";
import { parseOfflineCliArgs, validateOfflineCliOptions } from "../../../scripts/blitz-offline.mjs";

const loader = createTsLoader();
const load = (name) => loader.load(join(loader.REPO_ROOT, "lib/blitzRoom/v2", name + ".ts"));
const scoring = load("scoring");
const checks = load("checks");
const numbers = load("numberLimit");
const factCheck = load("factCheck");
const modelClient = load("modelClient");
const orchestrator = load("orchestrator");
const factSheetMod = load("factSheet");

const scriptOf = (texts) => ({
  title: "t",
  summary: "s",
  showNotes: [],
  turns: texts.map((text) => ({ speaker: "ice", text, segment: "rounds" })),
});

function call(req, ok = true) {
  return {
    purpose: req.purpose,
    requestedModel: req.model,
    resolvedModel: req.model,
    reasoningEffort: req.reasoningEffort ?? null,
    reasoningRetriedWithout: false,
    promptTokens: 10,
    completionTokens: 10,
    reasoningTokens: 0,
    costUsd: 0,
    durationMs: 1,
    ok,
    errorClass: null,
    errorMessage: null,
  };
}

test("scoring word count treats contractions and possessives as single words", async () => {
  const script = scriptOf([
    "[laugh] You don't lose that game. It's Kevin's team, and they weren't ready.",
    "I'm still mad, here's the thing.",
  ]);
  script.turns.push({ speaker: "dev", text: "The Chaos Blitz Room is written by AI.", segment: "disclosure" });
  assert.equal(scoring.countSpokenWords(script), 18);
  assert.equal(scoring.countSpokenWords(script), checks.countSpokenWordsExcludingDisclosure(script));

  const sheet = await factSheetMod.buildFactSheet({ mode: "week", seasonYear: 2026, episodeWeekIndex: 6, sources: makeMockSources(), now: new Date() });
  const report = scoring.scoreWeek5Redo({
    newScript: script,
    newTopics: script.turns.map(() => "other"),
    factSheet: sheet,
    factCheckReport: { finalVerdict: "pass", passes: [], finalClaims: [], finalUnverifiedClaims: [], finalIssues: [] },
    totalModelCostUsd: 0,
    deliveredEpisodes: [],
    sampleLines: [],
  });
  assert.equal(report.metrics.find((m) => m.metric === "Length (spoken words)").newValue, 18);
});

const denseSheet = {
  allowedNumbers: ["45", "42", "284", "4", "3", "2"],
  allowedNames: ["Texas", "Ohio State", "Georgia", "Kevin", "Derek", "JPATT", "Arch Manning", "Bo Jackson"],
  playerNames: ["Arch Manning", "Bo Jackson"],
  coaches: [{ preferredName: "Kevin", team: "" }, { preferredName: "Derek", team: "" }],
  pvpHistory: [{ awayTeam: "Georgia", homeTeam: "Texas", awayCoach: "Derek", homeCoach: "JPATT" }],
  otherResults: [{ homeTeam: "Ohio State" }],
};

test("dense turns are rewritten in the same voice, or split without removing numbers, then fact checked", async () => {
  const original = scriptOf([
    "Texas won forty five to forty two.",
    "Look, Arch Manning threw two touchdowns and three picks and ran for four yards.",
    "JPATT's team was four and one, ranked seven. Kevin slid to eight.",
    "Come on.",
  ]);
  const topics = original.turns.map(() => "pvp_deep_dive");
  const requests = [];
  const client = {
    async complete(req) {
      requests.push(req);
      if (req.purpose === "line_rewrite") {
        return {
          content: [
            "1|ICE: Look, Manning threw two touchdowns.",
            "2|ICE: JPATT's team was four and one, ranked seven. Kevin slid to eight, man.",
          ].join("\n"),
          call: call(req),
        };
      }
      return { content: JSON.stringify({ verdict: "pass", issues: [], claims: [] }), call: call(req) };
    },
  };
  const res = await numbers.limitNumbersPerTurn(
    { script: original, topics, brief: "brief", sheet: denseSheet, material: { talkingPointsText: "points", bitsPlanText: "", vinnyBoardText: "", standingsText: "" }, mode: "week", model: "grok-4.3", reasoningEffort: "none" },
    client,
  );
  assert.equal(requests.filter((r) => r.purpose === "line_rewrite").length, 1);
  assert.match(requests[0].system, /same conversational voice/);
  assert.deepEqual(res.script.turns.map((t) => t.text).filter((_, i) => i < 2 || i === 4), [
    "Texas won forty five to forty two.",
    "Look, Manning threw two touchdowns.",
    "Come on.",
  ]);
  assert.equal(res.script.turns.length, 5);
  assert.equal(res.script.turns[2].text + " " + res.script.turns[3].text, "JPATT's team was four and one, ranked seven. Kevin slid to eight, man.");
  assert.equal(res.script.turns[2].speaker, original.turns[2].speaker);
  assert.equal(res.script.turns[3].speaker, original.turns[2].speaker);
  assert.deepEqual(numbers.findDenseTurns(res.script), []);
  assert.equal(res.topics.length, 5);
  assert.deepEqual(res.changedIndexes, [1, 2, 3]);

  const checked = await numbers.recheckNumberLimitedTurns(
    res,
    { claims: [{ turnIndex: 0, quote: "45", kind: "stat", verified: true, factRef: null }, { turnIndex: 1, quote: "old", kind: "stat", verified: true, factRef: null }], issues: [] },
    { sheet: denseSheet, model: "grok-4.3", reasoningEffort: "low" },
    client,
  );
  const fcReq = requests.find((r) => r.purpose === "fact_check");
  const sent = fcReq.user.split("Fact sheet JSON:")[0];
  assert.match(sent, /Look, Manning threw two touchdowns/);
  assert.doesNotMatch(sent, /Come on\./);
  assert.doesNotMatch(sent, /Texas won forty five/);
  assert.ok(!checked.all.claims.some((c) => c.quote === "old"));
  assert.ok(checked.all.claims.some((c) => c.turnIndex === 1 && c.quote === "2"));

  // Failed rewrite splits the original line and preserves every word.
  const three = scriptOf(["Texas ran it forty one times, gained two thirty yards, and won forty five to forty two."]);
  const failed = await numbers.limitNumbersPerTurn(
    { script: three, topics: ["other"], brief: "", sheet: denseSheet, mode: "week", model: "grok-4.3", reasoningEffort: "none" },
    { async complete(req) { return { content: "", call: call(req, false) }; } },
  );
  assert.equal(failed.script.turns.length, 2);
  assert.equal(failed.script.turns.map((t) => t.text).join(" "), three.turns[0].text);
});

test("fact check whitelist allows hosts, coaches, teams and possessive teams, but still flags unknown players", async () => {
  const lines = [
    'Marcus "Big Moe" Tolliver is here.',
    "Thanks, Marcus Tolliver.",
    'Dana "Ice" Reyes agrees.',
    "Thanks, Dana Reyes, and Dana.",
    "Thanks, Vinny Castellano.",
    "Thanks, Dev and Devon Brooks.",
    "Then we saw Derek's Georgia and Kevin's Ohio State.",
    "Then we saw JPATT's Texas.",
    "I talked to Zorblax Quindle.",
    "I talked to Kevin Zorblax.",
  ];
  const script = scriptOf(lines);
  const modelIssues = [
    { turnIndex: 1, severity: "hard", kind: "unverified_name", quote: "Marcus Tolliver", problem: "unknown", suggestedFix: null, removable: true },
    { turnIndex: 6, severity: "hard", kind: "unverified_name", quote: "Derek's Georgia", problem: "unknown", suggestedFix: null, removable: true },
    { turnIndex: 8, severity: "hard", kind: "unverified_name", quote: "Zorblax Quindle", problem: "unknown player", suggestedFix: null, removable: true },
  ];
  const modelClaims = [
    { turnIndex: 2, quote: 'Dana "Ice" Reyes', kind: "name", verified: false, factRef: null },
    { turnIndex: 3, quote: "Dana", kind: "name", verified: false, factRef: null },
    { turnIndex: 6, quote: "Kevin's Ohio State", kind: "name", verified: false, factRef: null },
    { turnIndex: 8, quote: "Zorblax Quindle", kind: "name", verified: false, factRef: null },
  ];
  const out = await factCheck.runFactCheck(
    { sheet: denseSheet, script, topics: lines.map(() => "other"), model: "grok-4.3", reasoningEffort: "low" },
    { async complete(req) { return { content: JSON.stringify({ verdict: "fix", issues: modelIssues, claims: modelClaims }), call: call(req) }; } },
  );
  const flagged = out.issues.filter((i) => i.kind === "unverified_name");
  assert.deepEqual([...new Set(flagged.map((i) => i.turnIndex))].sort((a, b) => a - b), [8, 9], JSON.stringify(flagged));
  const unverified = out.claims.filter((c) => !c.verified).map((c) => c.quote);
  for (const q of ["Marcus Tolliver", 'Dana "Ice" Reyes', "Dana", "Kevin's Ohio State", "Derek's Georgia", "JPATT's Texas", "Vinny Castellano"]) {
    assert.ok(!unverified.includes(q), q + " should be allowed: " + JSON.stringify(unverified));
  }
  assert.ok(unverified.includes("Zorblax Quindle"));
  assert.ok(flagged.some((i) => i.quote.includes("Zorblax")));

  const wl = load("nameWhitelist").buildNameWhitelist(denseSheet);
  for (const n of ["Rob", "Al", "Tony", "Kevin", "Grice", "Derek", "JPATT", "Georgia", "Ohio State"]) assert.ok(wl.isWhitelisted(n), n);
  for (const n of ["Zorblax Quindle", "Derek's Zorblax", "Zorblax's Georgia"]) assert.equal(wl.isWhitelisted(n), false, n);
});

test("model client sends explicit none reasoning and omits the parameter for the model default", async () => {
  const bodies = [];
  const client = modelClient.createV2XaiModelClient({
    apiKey: "test",
    fetchImpl: async (_url, init) => {
      bodies.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ model: "grok-4.3", choices: [{ message: { content: "ok" } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200, headers: { "content-type": "application/json" } });
    },
  });
  const base = { usage: { feature: "blitz_script" }, purpose: "write", model: "grok-4.3", system: "s", user: "u", temperature: 0.9, timeoutMs: 1000 };
  const none = await client.complete({ ...base, reasoningEffort: "none" });
  const def = await client.complete({ ...base, reasoningEffort: "default" });
  assert.equal(bodies[0].reasoning_effort, "none");
  assert.equal(none.call.reasoningEffort, "none");
  assert.equal("reasoning_effort" in bodies[1], false);
  assert.equal(def.call.reasoningEffort, null);
});

test("frozen input reuses saved facts and talking points, never reads sources, and records the writer", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "blitz-frozen-"));
  try {
    const parsed = parseOfflineCliArgs(["-mode", "week", "-week", "5", "-frozen-from", tmp, "-folder", "week5-v2b"]);
    assert.equal(validateOfflineCliOptions(parsed, {}).frozenFrom, tmp);
    assert.throws(() => validateOfflineCliOptions({ ...parsed, out: tmp, folder: undefined, frozenFrom: join(tmp, "week5-redo") }, {}), /Frozen input/);

    const sheet = await factSheetMod.buildFactSheet({ mode: "week", seasonYear: 2026, episodeWeekIndex: 6, sources: makeMockSources(), now: new Date() });
    const frozenDir = join(tmp, "frozen");
    const { mkdirSync } = await import("node:fs");
    mkdirSync(frozenDir);
    const factRaw = JSON.stringify(sheet) + "\n";
    const tpRaw = JSON.stringify({ points: [{ id: "tp1", section: "deep_dive", angle: "Frozen angle about Arch Manning.", numbers: [], players: ["Arch Manning"], source: "test" }], dropped: [], candidateCount: 1, usedModel: true }) + "\n";
    writeFileSync(join(frozenDir, "fact-sheet.json"), factRaw);
    writeFileSync(join(frozenDir, "talking-points.json"), tpRaw);

    const requests = [];
    const filler = Array.from({ length: 900 }, () => "football").join(" ");
    const screenplay = [
      "## INTRO",
      "MOE: Welcome back.",
      "## DEEP DIVE",
      "ICE: Arch Manning threw two picks, gained 284 yards, and scored 4 touchdowns.",
      "MOE: " + filler,
      "## VINNY",
      "VINNY: Here is the board.",
      "## CLOSE",
      "MOE: Good night.",
    ].join("\n");
    const client = {
      async complete(req) {
        requests.push(req);
        let content = screenplay;
        if (req.purpose === "fact_check") content = JSON.stringify({ verdict: "pass", issues: [], claims: [] });
        if (req.purpose === "line_rewrite") content = "1|ICE: Look, Manning scored 4 touchdowns.";
        return { content, call: call(req) };
      },
    };
    const sources = {
      blockedCalls: [],
      ...Object.fromEntries(Object.keys(makeMockSources()).filter((k) => k !== "blockedCalls").map((k) => [k, async () => { throw new Error("live source read: " + k); }])),
    };
    const outputDir = join(tmp, "out");
    const res = await orchestrator.runOfflineEpisode({
      mode: "week", seasonYear: 2026, episodeWeekIndex: 6, outputDir, sources, modelClient: client,
      noAudio: true, costCapUsd: 20, deliveredEpisodesForScoring: [], frozenInputDir: frozenDir,
      scriptModelOverride: "grok-4.3", scriptReasoningOverride: "none",
    });
    assert.equal(res.held, false, JSON.stringify(res.runLog.holdReasonCodes) + JSON.stringify(res.factCheckReport.finalIssues));
    assert.equal(requests.some((r) => r.purpose === "talking_points"), false);
    assert.match(requests.find((r) => r.purpose === "write").user, /Frozen angle about Arch Manning/);
    assert.equal(readFileSync(join(outputDir, "fact-sheet.json"), "utf8"), factRaw);
    assert.equal(readFileSync(join(outputDir, "talking-points.json"), "utf8"), tpRaw);
    const run = JSON.parse(readFileSync(join(outputDir, "run.json"), "utf8"));
    assert.equal(run.writer.requestedModel, "grok-4.3");
    assert.equal(run.writer.reasoningEffort, "none");
    assert.equal(run.frozenInput.factSheetPath, join(frozenDir, "fact-sheet.json"));
    assert.ok(run.frozenInput.note.length > 0);
    assert.ok(res.factCheckReport.passes.some((p) => p.stage === "number_limit_rewrite"));
    const script = JSON.parse(readFileSync(join(outputDir, "script.json"), "utf8"));
    assert.equal(script.turns[1].text, "Look, Manning scored 4 touchdowns.");

    await assert.rejects(
      orchestrator.runOfflineEpisode({
        mode: "week", seasonYear: 2026, episodeWeekIndex: 6, outputDir, sources, modelClient: client,
        noAudio: true, frozenInputDir: join(tmp, "missing"),
      }),
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
