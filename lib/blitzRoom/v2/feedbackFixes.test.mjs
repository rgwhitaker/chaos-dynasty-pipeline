import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";
import { createTsLoader } from "./testLoader.mjs";
import { makeMockSources } from "./testMockSources.mjs";

const loader = createTsLoader();
const live = loader.load(join(loader.REPO_ROOT, "lib/blitzRoom/v2/live.ts"));
const facts = loader.load(join(loader.REPO_ROOT, "lib/blitzRoom/v2/factSheet.ts"));
const episode = { seasonYear: 2026, weekIndex: 6, weekLabel: "Week 5", episodeKey: "2026:0:6:regular" };

async function run(lines, correction, sources = makeMockSources()) {
  const requests = [];
  const client = {
    async complete(req) {
      requests.push(req);
      const call = {
        purpose: req.purpose, requestedModel: req.model, resolvedModel: req.model,
        promptTokens: 1, completionTokens: 1, costUsd: req.purpose === "write" ? 0.02 : 0.001, ok: true,
      };
      if (req.purpose === "write") {
        return { content: ["TITLE: Test Show", "## INTRO", ...lines.map((l) => "MOE: " + l)].join("\n"), call };
      }
      if (correction instanceof Error) throw correction;
      return { content: typeof correction === "string" ? correction : JSON.stringify(correction ?? { fixes: [] }), call };
    },
  };
  const res = await live.runLiveV2Script({ vinny: null }, episode, {
    sources, modelClient: client, log() {}, warn() {},
  });
  return { res, requests };
}

test("fact correction applies valid fixes once and logs cost and changes", async () => {
  const { res, requests } = await run(
    ["Texas won the game.", "Welcome back everyone.", "Keep this line."],
    {
      fixes: [
        { line: 0, text: "Ohio State won the game." },
        { line: "T", text: "Corrected Show" },
        { line: 99, text: "Unknown line." },
        { line: 1, text: "" },
        { line: 2, text: "Keep this line. ".repeat(10) },
      ],
    },
  );
  assert.equal(res.passed, true);
  assert.equal(requests.length, 2);
  const fix = requests[1];
  assert.equal(fix.model, process.env.XAI_MODEL_BLITZ_FACTCHECK?.trim() || "grok-4.3");
  assert.equal(fix.reasoningEffort, "low");
  assert.equal(fix.temperature, 0);
  assert.equal(fix.responseFormatJson, true);
  assert.equal(fix.timeoutMs, 60000);
  assert.equal(fix.noRetry, true);
  assert.ok(fix.user.includes("0|MOE: Texas won the game."));
  assert.ok(requests[0].user.endsWith(fix.user.split("\n\nSCRIPT\n\n")[0]));
  assert.equal(res.script.title, "Corrected Show");
  assert.deepEqual(res.script.turns.slice(0, 3).map((t) => t.text), [
    "Ohio State won the game.", "Welcome back everyone.", "Keep this line.",
  ]);
  assert.equal(res.report.v2RunLog.factFix.costUsd, 0.001);
  assert.equal(res.report.v2RunLog.factFix.changedLines.length, 2);
  assert.equal(res.report.v2RunLog.totalModelCostUsd, 0.021);
});

test("fact correction errors publish the original script without retry", async () => {
  for (const correction of [new Error("correction unavailable"), "not json"]) {
    const { res, requests } = await run(["Welcome back everyone."], correction);
    assert.equal(requests.length, 2);
    assert.equal(res.passed, true);
    assert.equal(res.report.holdReason, undefined);
    assert.equal(res.script.turns[0].text, "Welcome back everyone.");
    assert.equal(res.report.v2RunLog.factFix.ok, false);
    assert.ok(res.report.v2RunLog.factFix.error);
  }
});

test("cleanup speaks records with oh and leaves scores as scores", async () => {
  const { res } = await run(["Texas is 4-0.", "They went 3 and 1.", "We won 21-14.", "Texas 0-2."]);
  assert.deepEqual(res.script.turns.slice(0, 4).map((t) => t.text), [
    "Texas is four and oh.",
    "They went three and one.",
    "We won twenty one to fourteen.",
    "Texas oh and two.",
  ]);
});

test("fact sheet distinguishes regulation from overtime using case sensitive OT", async () => {
  for (const [result, expected] of [
    ["Another total score, ot", false],
    ["TEX 10, OSU 7", false],
    ["TEX 10, OSU 7, OT", true],
  ]) {
    const sources = makeMockSources({ failBoxScore: true });
    const original = sources.listSchedule;
    sources.listSchedule = async () => (await original()).map((g) => g.played ? { ...g, result } : g);
    const sheet = await facts.buildFactSheet({ mode: "week", seasonYear: 2026, episodeWeekIndex: 5, sources, now: new Date() });
    assert.equal(sheet.lastPvpWeek.games[0].overtime, expected);
    assert.equal(sheet.pvpHistory[0].overtime, expected);
    const text = facts.renderCompactFactSheet(sheet);
    const suffix = expected ? ", in overtime." : ", final in regulation.";
    assert.ok(text.includes("Ohio State (Kevin) 42" + suffix + " Records after:"));
    assert.ok(text.includes("Earlier human games this season\nWeek 2: Georgia (Derek) 44, at Texas (JPATT) 28" + suffix));
    assert.ok(text.includes("Only games marked in overtime went to overtime."));
  }
});

test("Tape Room prefers an earlier game, then a losing side standout", async () => {
  const sheet = await facts.buildFactSheet({
    mode: "week", seasonYear: 2026, episodeWeekIndex: 6, sources: makeMockSources(), now: new Date(),
  });
  const tapeOf = (s) => facts.renderCompactFactSheet(s).split("\nTape Room\n")[1].split("\n\n")[0];
  assert.match(tapeOf(sheet), /^Week 2: /);
  const noHistory = structuredClone(sheet);
  noHistory.pvpHistory = [];
  const game = noHistory.lastPvpWeek.games[0];
  game.awayScore = 10;
  game.homeScore = 20;
  assert.match(tapeOf(noHistory), /^Week 3: Texas, /);
  game.awayScore = 20;
  game.homeScore = 10;
  assert.match(tapeOf(noHistory), /^Week 3: Ohio State, /);
});
