import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";
import { createTsLoader } from "./testLoader.mjs";
import { makeMockSources } from "./testMockSources.mjs";

const loader = createTsLoader();
const ROOT = loader.REPO_ROOT;
const writerMod = loader.load(join(ROOT, "lib/blitzRoom/v2/writer.ts"));
const factSheetMod = loader.load(join(ROOT, "lib/blitzRoom/v2/factSheet.ts"));
const liveMod = loader.load(join(ROOT, "lib/blitzRoom/v2/live.ts"));
const costGuardMod = loader.load(join(ROOT, "lib/blitzRoom/v2/costGuard.ts"));
const modelClientMod = loader.load(join(ROOT, "lib/blitzRoom/v2/modelClient.ts"));
const reviewMod = loader.load(join(ROOT, "bot/blitzRoomReview.ts"));

function mockCall(req, costUsd = 0.01) {
  return {
    purpose: req.purpose,
    requestedModel: req.model,
    resolvedModel: req.model === "grok-4.7-latest" ? "grok-4.7" : req.model,
    reasoningEffort: req.reasoningEffort ?? null,
    reasoningRetriedWithout: false,
    promptTokens: 100,
    completionTokens: 100,
    reasoningTokens: 20,
    costUsd,
    durationMs: 10,
    ok: true,
    errorClass: null,
    errorMessage: null,
  };
}

test("defaults: cost cap is $1.00 and script reasoning is low", () => {
  assert.equal(costGuardMod.DEFAULT_EPISODE_COST_CAP_USD, 1.0);
  const cfg = modelClientMod.resolveV2ModelConfig({}, {});
  assert.equal(cfg.scriptModel, "grok-4.7-latest");
  assert.equal(cfg.scriptReasoning, "low");
  assert.equal(cfg.factCheckModel, "grok-4.3");
  assert.equal(cfg.factCheckReasoning, "low");
});

test("buildRunningOrder builds dynamically from fact sheet and skips preview when none scheduled", () => {
  const sheetNoPreview = {
    episodeWeekLabel: "Week 6",
    lastPvpWeek: {
      weekIndex: 6,
      weekLabel: "Week 5",
      skippedWeeks: [],
      games: [{ awayCoach: "Tony", awayTeam: "Clemson", homeCoach: "Grice", homeTeam: "Miami" }],
    },
    pvpHistory: [{ weekLabel: "Week 3" }],
    thisWeekPvp: { weekIndex: 7, weekLabel: "Week 6", games: [], lookahead: false },
    bits: { mode: "single", selected: [{ id: "tape_room", name: "The Tape Room" }], skipped: [] },
  };
  const order = writerMod.buildRunningOrder(sheetNoPreview, "week");
  assert.match(order, /Week 5 PvP: Tony's Clemson at Grice's Miami/);
  assert.match(order, /skip the ## PREVIEW section/);
  assert.match(order, /## BIT tape_room/);
  assert.match(order, /## VINNY/);

  const sheetWithSkipped = {
    episodeWeekLabel: "Week 9",
    lastPvpWeek: {
      weekIndex: 7,
      weekLabel: "Week 6",
      skippedWeeks: [{ weekLabel: "Week 7", reason: "no_pvp" }, { weekLabel: "Week 8", reason: "no_pvp" }],
      games: [{ awayCoach: "Rob", awayTeam: "Alabama", homeCoach: "Al", homeTeam: "Oregon" }],
    },
    pvpHistory: [],
    thisWeekPvp: {
      weekIndex: 10,
      weekLabel: "Week 9",
      games: [{ away: { coach: "Derek", team: "Georgia" }, home: { coach: "Kevin", team: "Ohio State" } }],
      lookahead: false,
    },
    bits: { mode: "single", selected: [{ id: "tape_room", name: "The Tape Room" }], skipped: [] },
  };
  const order2 = writerMod.buildRunningOrder(sheetWithSkipped, "week");
  assert.match(order2, /Alabama at Al's Oregon/);
  assert.match(order2, /Week 7, Week 8 had no PvP games/);
  assert.match(order2, /## PREVIEW Week 9 PvP: Derek's Georgia at Kevin's Ohio State/);
  assert.doesNotMatch(order2, /Week 3|Clemson/);
});

test("runLiveV2Script returns valid BlitzScript with vinny segment, disclosure, and v2RunLog in report", async () => {
  const filler = Array.from({ length: 880 }, () => "football").join(" ");
  const screenplay = [
    "TITLE: Live Test Episode",
    "## INTRO",
    "MOE: Welcome back to the Chaos Blitz Room.",
    "ICE: Glad to be here.",
    "## DEEP DIVE",
    "MOE: JPATT's Texas beat Kevin's Ohio State forty five to forty two in overtime. " + filler,
    "## BIT tape_room",
    "DEV: Tape room time.",
    "## VINNY",
    "VINNY: Here is the board.",
    "## CLOSE",
    "MOE: Good night.",
  ].join("\n");

  const client = {
    async complete(req) {
      if (req.purpose === "talking_points") {
        return { content: JSON.stringify({ points: [] }), call: mockCall(req) };
      }
      if (req.purpose === "fact_check") {
        return { content: JSON.stringify({ verdict: "pass", issues: [], claims: [{ turnIndex: 0, quote: "Chaos Blitz Room", kind: "name", verified: true, factRef: null }] }), call: mockCall(req) };
      }
      return { content: screenplay, call: mockCall(req) };
    },
  };

  const res = await liveMod.runLiveV2Script(
    { vinny: { boardKind: "pvp_lines", gradedPicks: [], upcomingPvp: [], cpuSpotlight: null, futures: null, seasonRecord: { ats: "2-2-0", ou: "1-3-0" } } },
    { seasonYear: 2026, weekIndex: 6, weekLabel: "Week 5", episodeKey: "2026:0:6:regular" },
    { sources: makeMockSources(), modelClient: client, costCapUsd: 1.0, log: () => {}, warn: () => {} },
  );

  assert.equal(res.passed, true, JSON.stringify(res.report));
  assert.ok(res.script);
  assert.equal(res.script.turns.some((t) => t.segment === "vinny"), true);
  assert.equal(res.script.turns[res.script.turns.length - 1].segment, "disclosure");
  assert.equal(res.report.engine, "v2");
  assert.ok(res.report.v2RunLog);
  assert.equal(res.report.v2RunLog.writer.resolvedModel, "grok-4.7");
});

test("runLiveV2Script trips cost cap and holds; spoiler free hold notice has no script content", async () => {
  const client = {
    async complete(req) {
      return { content: JSON.stringify({ points: [] }), call: mockCall(req, 2.0) };
    },
  };

  const res = await liveMod.runLiveV2Script(
    { vinny: null },
    { seasonYear: 2026, weekIndex: 6, weekLabel: "Week 5", episodeKey: "2026:0:6:regular" },
    { sources: makeMockSources(), modelClient: client, costCapUsd: 0.01, log: () => {}, warn: () => {} },
  );

  assert.equal(res.passed, false);
  assert.equal(res.script, null);
  assert.equal(res.report.holdReason, "quality_gate");
  assert.equal(res.report.v2RunLog.costGuardTriggered, true);

  const notice = reviewMod.buildV2SpoilerFreeHoldNotice(
    { weekLabel: "Week 6", title: "SECRET TITLE", summary: "SECRET SUMMARY", transcriptText: "SECRET TRANSCRIPT" },
    res.report,
  );
  assert.match(notice, /Chaos Blitz Room Week 6 did not publish/);
  assert.match(notice, /BLITZ_SCRIPT_ENGINE=v1/);
  assert.doesNotMatch(notice, /SECRET TITLE|SECRET SUMMARY|SECRET TRANSCRIPT/);
});

test("factSheet in week mode skips lookahead when no PvP games are scheduled for episodeWeekIndex", async () => {
  const sheet = await factSheetMod.buildFactSheet({
    mode: "week",
    seasonYear: 2026,
    episodeWeekIndex: 5,
    sources: makeMockSources(),
    now: new Date(),
  });
  assert.equal(sheet.thisWeekPvp.games.length, 0);
  assert.equal(sheet.thisWeekPvp.lookahead, false);
});
