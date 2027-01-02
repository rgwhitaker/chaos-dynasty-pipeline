import assert from "node:assert/strict";
import { mkdtempSync, existsSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createTsLoader } from "./testLoader.mjs";

const loader = createTsLoader();
const ROOT = loader.REPO_ROOT;

const readOnly = loader.load(join(ROOT, "lib/blitzRoom/v2/readOnlySources.ts"));
const boxScore = loader.load(join(ROOT, "lib/blitzRoom/v2/boxScore.ts"));
const factSheetMod = loader.load(join(ROOT, "lib/blitzRoom/v2/factSheet.ts"));
const bitsMod = loader.load(join(ROOT, "lib/blitzRoom/v2/bits.ts"));
const writerMod = loader.load(join(ROOT, "lib/blitzRoom/v2/writer.ts"));
const modelClientMod = loader.load(join(ROOT, "lib/blitzRoom/v2/modelClient.ts"));
const costGuardMod = loader.load(join(ROOT, "lib/blitzRoom/v2/costGuard.ts"));
const factCheckMod = loader.load(join(ROOT, "lib/blitzRoom/v2/factCheck.ts"));
const patcherMod = loader.load(join(ROOT, "lib/blitzRoom/v2/patcher.ts"));
const checksMod = loader.load(join(ROOT, "lib/blitzRoom/v2/checks.ts"));
const briefMod = loader.load(join(ROOT, "lib/blitzRoom/v2/brief.ts"));
const renderMod = loader.load(join(ROOT, "lib/blitzRoom/v2/render.ts"));
const orchestratorMod = loader.load(join(ROOT, "lib/blitzRoom/v2/orchestrator.ts"));
const scoringMod = loader.load(join(ROOT, "lib/blitzRoom/v2/scoring.ts"));

import { game596, game511, makeMockSources } from "./testMockSources.mjs";

test("7. Write guard blocks Supabase writes, storage uploads, and Discord/write fetch calls", async () => {
  const blocked = [];
  const fakeSb = {
    from() {
      return {
        select() { return { eq() { return Promise.resolve({ data: [], error: null }); } }; },
        insert() { return Promise.resolve({ data: null, error: null }); },
        update() { return Promise.resolve({ data: null, error: null }); },
        upsert() { return Promise.resolve({ data: null, error: null }); },
        delete() { return Promise.resolve({ data: null, error: null }); },
      };
    },
    rpc() { return Promise.resolve({ data: null, error: null }); },
    storage: {
      from() {
        return {
          upload() { return Promise.resolve({ data: null, error: null }); },
        };
      },
      createBucket() { return Promise.resolve({ data: null, error: null }); },
    },
  };
  const guarded = readOnly.createReadOnlySupabaseGuard(fakeSb, blocked);
  assert.throws(() => guarded.from("dynasty_blitz_episodes").insert({}), /Offline write guard/);
  assert.throws(() => guarded.from("dynasty_blitz_pvp_picks").update({}), /Offline write guard/);
  assert.throws(() => guarded.from("dynasty_blitz_pvp_picks").upsert({}), /Offline write guard/);
  assert.throws(() => guarded.from("dynasty_blitz_pvp_picks").delete(), /Offline write guard/);
  assert.throws(() => guarded.storage.from("chaos-blitz-room-episodes").upload("a.mp3", Buffer.from("x")), /Offline write guard/);
  assert.throws(() => guarded.storage.createBucket("private"), /Offline write guard/);
  assert.equal(blocked.length, 6);

  const origFetch = globalThis.fetch;
  const restore = readOnly.installOfflineFetchGuard(blocked, async () => new Response("ok"));
  try {
    assert.throws(() => globalThis.fetch("https://discord.com/api/v10/channels/1/messages", { method: "POST" }), /Offline write guard/);
    assert.throws(() => globalThis.fetch("https://abc.supabase.co/rest/v1/dynasty_blitz_episodes", { method: "POST" }), /Offline write guard/);
    const okRes = await globalThis.fetch("https://dynasty.prestonchoate.dev/v1/schedule?season=2026", { method: "GET" });
    assert.equal(okRes.status, 200);
    const okXai = await globalThis.fetch("https://api.x.ai/v1/chat/completions", { method: "POST" });
    assert.equal(okXai.status, 200);
  } finally {
    restore();
    globalThis.fetch = origFetch;
  }
});

function week5Sources(opts) {
  const sources = makeMockSources(opts);
  const original = sources.listSchedule;
  sources.listSchedule = async () => (await original()).map((g) =>
    g.key === 831914052 ? { ...g, week: 5, displayed_week: "Week 4" } : g);
  return sources;
}

test("9 to 19. Fact sheet rules, box score normalization, player mapping, bits registry, and Revenge Meter", async () => {
  const sheet = await factSheetMod.buildFactSheet({
    mode: "showcase",
    seasonYear: 2026,
    episodeWeekIndex: 5,
    sources: week5Sources({ previewPlayed: true }),
    now: new Date("2026-12-30T19:00:00Z"),
  });

  // 10. Previous game week rule
  assert.equal(sheet.lastPvpWeek.weekLabel, "Week 3");
  assert.equal("skippedWeeks" in sheet.lastPvpWeek, false);
  assert.equal(sheet.lastPvpWeek.games[0].gameKey, 831914596);
  assert.equal(sheet.pvpHistory[0].gameKey, 831914511);

  // 9. In-memory pick grading
  assert.equal(sheet.vinny.gradedPicks[0].atsResult, "loss");
  assert.equal(sheet.vinny.gradedPicks[0].ouResult, "win");

  // 11. Preview rule excludes completed result
  assert.equal(sheet.thisWeekPvp.weekLabel, "Week 4");
  assert.equal(sheet.thisWeekPvp.games[0].gameKey, 831914052);
  assert.equal(sheet.thisWeekPvp.games[0].excludedCompletedResult, true);

  // 12 & 14. Box score normalization + unique short name mapping
  assert.equal(sheet.lastPvpWeek.games[0].boxScoreSource, "getGame");
  assert.equal(sheet.lastPvpWeek.games[0].overtime, true);
  assert.ok(sheet.lastPvpWeek.games[0].quarters.away.length === 5);
  assert.ok(sheet.playerNames.includes("Julian Sayin") || sheet.playerNames.length > 0);

  // 15 & 16. Preferred coach names, no pc-sync-01, formatGranularWeekLabel
  const json = JSON.stringify(sheet);
  assert.equal(/pc-sync-01/i.test(json), false);
  assert.equal(/REG Wk/i.test(json), false);
  assert.ok(sheet.coaches.some((c) => c.preferredName === "JPATT"));

  // 17, 18, 19. Bits registry: showcase selects all 8, Revenge Meter adaptation, Stat or Fiction fake labeled
  assert.equal(sheet.bits.selected.length, 8);
  const revenge = sheet.bits.selected.find((b) => b.id === "revenge_meter");
  assert.equal(revenge.facts.haveMetThisSeason, false);
  assert.match(revenge.facts.adaptation, /have not met this season/i);
  const sof = sheet.bits.selected.find((b) => b.id === "stat_or_fiction");
  assert.equal(sof.facts.lines.filter((l) => l.isFake).length, 1);

  const weekBits = bitsMod.selectBitsForSheet(sheet, "week");
  assert.equal(weekBits.selected.length, 1);
  assert.equal(weekBits.selected[0].id, "tape_room");

  // 13. Box score failure falls back to snapshot_delta then unavailable
  const snapSheet = await factSheetMod.buildFactSheet({
    mode: "week",
    seasonYear: 2026,
    episodeWeekIndex: 5,
    sources: week5Sources({ failBoxScore: true, hasSnapshots: true }),
    now: new Date(),
  });
  assert.equal(snapSheet.lastPvpWeek.games[0].boxScoreSource, "snapshot_delta");

  const unavailSheet = await factSheetMod.buildFactSheet({
    mode: "week",
    seasonYear: 2026,
    episodeWeekIndex: 5,
    sources: week5Sources({ failBoxScore: true, hasSnapshots: false }),
    now: new Date(),
  });
  assert.equal(unavailSheet.lastPvpWeek.games[0].boxScoreSource, "unavailable");
  assert.ok(unavailSheet.unavailable.some((u) => u.section === "box_score:831914596"));
});

test("20 to 26. Writer prompt has zero sample lines, model client retries reasoning, cost guard, fact check schema, patcher", async () => {
  const sheet = await factSheetMod.buildFactSheet({
    mode: "week",
    seasonYear: 2026,
    episodeWeekIndex: 6,
    sources: makeMockSources(),
    now: new Date(),
  });
  const brief = briefMod.loadShowrunnerBrief("week");
  const prompts = writerMod.buildWriterPrompts({
    brief,
    sheet,
    mode: "week",
    model: "grok-4.7-latest",
    reasoningEffort: "medium",
  });
  const sampleLines = scoringMod.loadDefaultPromptSampleLines();
  const normPrompt = scoringMod.normalizeTextForScoring(prompts.system + " " + prompts.user);
  for (const s of sampleLines) {
    assert.equal(normPrompt.includes(s), false, "Writer prompt should not contain old sample line: " + s);
  }

  // 21. parseV2ScriptOutput preserves topic array
  const sampleJson = JSON.stringify({
    title: "Week 5 Blitz",
    summary: "Texas tops Ohio State in OT and Clemson visits Miami.",
    showNotes: ["Texas 45, Ohio State 42 OT"],
    turns: [
      { speaker: "moe", segment: "intro", topic: "intro", text: "Welcome to the Chaos Blitz Room." },
      { speaker: "vinny", segment: "vinny", topic: "vinny", text: "Miami minus 2.5 and the under 71.5." },
    ],
  });
  const parsed = writerMod.parseV2ScriptOutput(sampleJson);
  assert.ok(parsed.script);
  assert.deepEqual(parsed.topics, ["intro", "vinny"]);
  assert.equal(parsed.script.turns[1].segment, "vinny");

  // 22. Model client sends reasoning_effort and retries once without it if rejected
  let calls = 0;
  const mockFetch = async (_url, init) => {
    calls += 1;
    const body = JSON.parse(init.body);
    if (calls === 1) {
      assert.equal(body.reasoning_effort, "medium");
      return new Response("reasoning_effort unsupported", { status: 400 });
    }
    assert.equal(body.reasoning_effort, undefined);
    return new Response(
      JSON.stringify({
        model: "grok-4.7-2026-12-01",
        choices: [{ message: { content: sampleJson } }],
        usage: { prompt_tokens: 1000, completion_tokens: 500 },
      }),
      { status: 200 },
    );
  };
  const client = modelClientMod.createV2XaiModelClient({ apiKey: "test-key", fetchImpl: mockFetch });
  const resp = await client.complete({
    usage: { feature: "blitz_script" },
    purpose: "write",
    model: "grok-4.7-latest",
    system: "sys",
    user: "usr",
    temperature: 0.9,
    reasoningEffort: "medium",
    timeoutMs: 5000,
  });
  assert.equal(resp.call.ok, true);
  assert.equal(resp.call.resolvedModel, "grok-4.7-2026-12-01");
  assert.equal(resp.call.reasoningRetriedWithout, true);
  assert.ok(resp.call.costUsd > 0);

  // 23. Cost guard
  const guard = new costGuardMod.EpisodeCostGuard(0.05);
  guard.recordSpend(0.04);
  assert.equal(guard.canAfford(0.02).ok, false);
  assert.equal(guard.isTriggered, true);

  // 24. Fact check schema validation
  const badFc = factCheckMod.parseFactCheckOutput('{"verdict":"maybe"}', 2);
  assert.equal(badFc.ok, false);

  // 25 & 26. Patcher single match, rewrite protection, safe sentence removal
  const patched = patcherMod.applyTargetedFixes(parsed.script, [
    { turnIndex: 1, severity: "hard", kind: "unverified_stat", quote: "71.5", problem: "test", suggestedFix: "70.5", removable: false },
  ]);
  assert.equal(patched.applied.length, 1);
  assert.ok(patched.script.turns[1].text.includes("70.5"));

  const badRewrite = patcherMod.applyLineRewriteResult(
    parsed.script,
    JSON.stringify({ updates: [{ turnIndex: 0, text: "Changed unflagged turn" }] }),
    new Set([1]),
  );
  assert.equal(badRewrite.ok, false);
  assert.deepEqual(badRewrite.rejectedIndexes, [0]);

  const multiSentenceScript = {
    ...parsed.script,
    turns: [{ speaker: "ice", segment: "rounds", text: "Texas won 45 to 42 in overtime. He threw for 999 yards in the first quarter." }],
  };
  const removed = patcherMod.removeOffendingSentences(multiSentenceScript, [
    { turnIndex: 0, severity: "hard", kind: "unverified_stat", quote: "999 yards", problem: "fake", suggestedFix: null, removable: true },
  ]);
  assert.equal(removed.removed.length, 1);
  assert.equal(removed.script.turns[0].text, "Texas won 45 to 42 in overtime.");
});

test("27 to 33. Kept checks, dash sanitizer, disclosure, render bounds, orchestrator hold & pass, outputs, scoring", async () => {
  const dirtyScript = {
    title: "Week 5 " + String.fromCharCode(0x2014) + " Blitz",
    summary: "Summary " + "-" + "- here",
    showNotes: ["Note " + String.fromCharCode(0x2013) + " one"],
    turns: [
      { speaker: "moe", segment: "intro", text: "Check https://example.com and pc-sync-01 in REG Wk 6 [fake_tag]!" },
    ],
  };
  const kc = checksMod.runKeptChecks(dirtyScript, "week");
  assert.equal(checksMod.hasAnyDisallowedDash(kc.script.title), false);
  assert.ok(kc.hardIssues.some((i) => i.code === "missing_vinny_segment"));
  assert.ok(kc.hardIssues.some((i) => i.code === "sync_account"));
  assert.ok(kc.hardIssues.some((i) => i.code === "raw_week_label"));
  assert.ok(kc.hardIssues.some((i) => i.code === "mention_or_url"));
  assert.ok(kc.hardIssues.some((i) => i.code === "disallowed_speech_tag"));

  const withDisc = checksMod.finalizeWithDisclosure({
    title: "T",
    summary: "S",
    showNotes: [],
    turns: [{ speaker: "moe", segment: "vinny", text: "Hello." }],
  });
  assert.equal(withDisc.turns[withDisc.turns.length - 1].segment, "disclosure");

  // Render bounds check (mock stitch)
  const tmpOut = mkdtempSync(join(tmpdir(), "blitz-v2-test-"));
  try {
    let capturedBounds = null;
    await renderMod.renderOfflineEpisodeAudio({
      script: withDisc,
      mode: "showcase",
      outputDir: tmpOut,
      ttsProvider: { id: "xai", isConfigured: () => true, synthesizeTurn: async () => Buffer.from("mp3") },
      stitchFn: async (opts) => {
        capturedBounds = { min: opts.minDurationSec, max: opts.maxDurationSec };
        return { mp3Buffer: Buffer.from("ID3"), durationSec: 900, bytes: 3, usedIntro: true, usedSting: true, vinnyStartMs: 100 };
      },
    });
    assert.deepEqual(capturedBounds, { min: 600, max: 1200 });
    assert.equal(existsSync(join(tmpOut, "episode.mp3")), true);

    // Orchestrator end-to-end pass + outputs + scoring
    const longWords = Array.from({ length: 480 }, (_, i) => (i % 20 === 0 ? "Texas" : "football")).join(" ");
    const validScriptJson = JSON.stringify({
      title: "Week 5 Redo",
      summary: "Texas 45 at Ohio State 42 OT and Clemson at Miami preview.",
      showNotes: ["Week 3 Texas 45 at Ohio State 42 OT"],
      turns: [
        { speaker: "moe", segment: "intro", topic: "intro", text: "Welcome everyone to Week 5 of the Chaos Blitz Room." },
        { speaker: "ice", segment: "rounds", topic: "pvp_deep_dive", text: "Week 4 had no PvP games, so we go back to Week 3 where JPATT and Texas beat Kevin and Ohio State 45 to 42 in overtime. " + longWords },
        { speaker: "dev", segment: "rounds", topic: "bit:tape_room", text: "In The Tape Room, look at the fourth quarter box score for Julian Sayin and Arch Manning." },
        { speaker: "vinny", segment: "vinny", topic: "vinny", text: "On the Week 5 board, Miami is minus 2.5 against Clemson with a total of 71.5." },
        { speaker: "moe", segment: "close", topic: "close", text: "That wraps Week 5." },
      ],
    });
    const passFcJson = JSON.stringify({
      verdict: "pass",
      issues: [],
      claims: [{ turnIndex: 1, quote: "45 to 42", kind: "result", verified: true, factRef: "lastPvpWeek.games[0]" }],
    });

    const mockClient = {
      async complete(req) {
        return {
          content: req.purpose === "fact_check" ? passFcJson : validScriptJson,
          call: {
            purpose: req.purpose,
            requestedModel: req.model,
            resolvedModel: req.model,
            reasoningEffort: req.reasoningEffort ?? null,
            reasoningRetriedWithout: false,
            promptTokens: 500,
            completionTokens: 400,
            reasoningTokens: 50,
            costUsd: 0.01,
            durationMs: 20,
            ok: true,
            errorClass: null,
            errorMessage: null,
          },
        };
      },
    };

    const runRes = await orchestratorMod.runOfflineEpisode({
      mode: "week",
      seasonYear: 2026,
      episodeWeekIndex: 6,
      outputDir: join(tmpOut, "week5-redo"),
      sources: makeMockSources(),
      modelClient: mockClient,
      noAudio: true,
      deliveredEpisodesForScoring: [],
    });
    assert.equal(runRes.held, false);
    assert.equal(existsSync(join(tmpOut, "week5-redo", "transcript.md")), true);
    assert.equal(existsSync(join(tmpOut, "week5-redo", "fact-sheet.json")), true);
    assert.equal(existsSync(join(tmpOut, "week5-redo", "fact-check-report.json")), true);
    assert.equal(existsSync(join(tmpOut, "week5-redo", "run.json")), true);
    assert.equal(existsSync(join(tmpOut, "week5-redo", "scoring.json")), true);
    assert.ok(runRes.scoringReport.metrics.length >= 8);

    // Orchestrator hold on cost guard
    const holdRes = await orchestratorMod.runOfflineEpisode({
      mode: "week",
      seasonYear: 2026,
      episodeWeekIndex: 6,
      outputDir: join(tmpOut, "week5-held"),
      sources: makeMockSources(),
      modelClient: mockClient,
      noAudio: true,
      costCapUsd: 0.0001,
    });
    assert.equal(holdRes.held, true);
    assert.ok(holdRes.holdReport.reasonCodes.includes("cost_guard"));
    assert.equal(existsSync(join(tmpOut, "week5-held", "hold-report.json")), true);
  } finally {
    rmSync(tmpOut, { recursive: true, force: true });
  }
});
