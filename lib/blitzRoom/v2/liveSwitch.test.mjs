import assert from "node:assert/strict";
import { join } from "node:path";
import { readFileSync } from "node:fs";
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
        games: [{ awayCoach: "Tony", awayTeam: "Clemson", homeCoach: "Grice", homeTeam: "Miami" }],
    },
    pvpHistory: [{ weekLabel: "Week 3" }],
    thisWeekPvp: { weekIndex: 7, weekLabel: "Week 6", games: [], lookahead: false },
    bits: { mode: "single", selected: [{ id: "tape_room", name: "The Tape Room" }], skipped: [] },
  };
  const order = writerMod.buildRunningOrder(sheetNoPreview, "week");
  assert.match(order, /Week 5 PvP: Tony's Clemson at Grice's Miami/);
  assert.match(order, /skip the ## PREVIEW section/i);
  assert.match(order, /## BIT tape_room/);
  assert.match(order, /## VINNY/);

  const sheetWithSkipped = {
    episodeWeekLabel: "Week 9",
    lastPvpWeek: {
      weekIndex: 7,
      weekLabel: "Week 6",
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
  assert.doesNotMatch(order2, /Week 7|Week 8 had no PvP games/);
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

const singlePassEpisode = { seasonYear: 2026, weekIndex: 6, weekLabel: "Week 5", episodeKey: "2026:0:6:regular" };

test("single pass makes one writer call and one fact correction call, and no talking points call", async () => {
  const requests = [];
  const client = {
    async complete(req) {
      requests.push(req);
      return {
        content: [
          "TITLE: One Pass",
          "## INTRO",
          "MOE: Look at A. Manning, he threw for 211 yards, 1 touchdown and 3 scores.",
          "ICE: That was a run-heavy game "+String.fromCharCode(8212)+" Texas won 45-42.",
          "## CLOSE",
          "MOE: Good night.",
        ].join("\n"),
        call: mockCall(req, 2),
      };
    },
  };
  const res = await liveMod.runLiveV2Script(
    { vinny: null },
    singlePassEpisode,
    { sources: makeMockSources(), modelClient: client, costCapUsd: 0.01, log() {}, warn() {} },
  );
  assert.deepEqual(requests.map((r) => r.purpose), ["write", "fact_check"]);
  assert.equal(requests[0].model, "grok-4.7-latest");
  assert.equal(requests[0].reasoningEffort, "low");
  assert.equal(requests[0].noRetry, true);
  const brief = readFileSync(join(ROOT, "lib/blitzRoom/v2/brief.md"), "utf8").trim();
  assert.equal(
    requests[0].system,
    brief + "\n\n" + writerMod.SCREENPLAY_FORMAT + "\n\n" + loader.load(join(ROOT, "lib/blitzRoom/v2/brief.ts")).loadStyleExample(6),
  );
  assert.doesNotMatch(requests[0].system, /At least a third of turns are short reactions|I'm still mad about it/);
  assert.match(requests[0].user, /This episode is the Week 5 show\. Last week was Week 4\. This week's human matchups are below\.\nRunning order: [^\n]+\n\nBits\n/);
  assert.equal(res.passed, true, JSON.stringify(res.report));
  const spoken = res.script.turns.map((t) => t.text).join(" ");
  assert.match(spoken, /Arch Manning/);
  assert.match(spoken, /two eleven/);
  assert.doesNotMatch(spoken, /[0-9-\u2013\u2014]/);
  const numbers = loader.load(join(ROOT, "lib/blitzRoom/v2/numberLimit.ts"));
  assert.deepEqual(numbers.findDenseTurns(res.script), []);
  assert.equal(res.script.turns.at(-1).segment, "disclosure");
  assert.equal(res.report.v2RunLog.totalModelCostUsd, 4);
  assert.equal(res.report.holdReason, undefined);

  const failed = [];
  const errorClient = {
    async complete(req) {
      failed.push(req);
      return { content: "", call: { ...mockCall(req), ok: false, errorMessage: "SECRET API error" } };
    },
  };
  const errorRes = await liveMod.runLiveV2Script(
    { vinny: null }, singlePassEpisode,
    { sources: makeMockSources(), modelClient: errorClient, log() {}, warn() {} },
  );
  assert.equal(failed.length, 1);
  assert.equal(errorRes.passed, false);
  assert.equal(errorRes.script, null);
  const notice = reviewMod.buildV2SpoilerFreeHoldNotice({ weekLabel: "Week 6" }, errorRes.report);
  assert.match(notice, /Chaos Blitz Room Week 6 did not publish/);
  assert.doesNotMatch(notice, /SECRET/);
});

test("live writer rejects rejected reasoning without a second request", async () => {
  let requests = 0;
  const client = modelClientMod.createV2XaiModelClient({
    apiKey: "test",
    async fetchImpl() {
      requests += 1;
      return new Response("reasoning_effort is not supported", { status: 400 });
    },
  });
  const res = await liveMod.runLiveV2Script(
    { vinny: null }, singlePassEpisode,
    { sources: makeMockSources(), modelClient: client, log() {}, warn() {} },
  );
  assert.equal(requests, 1);
  assert.equal(res.passed, false);
});

test("live system prompt rotates one style example by week index", async () => {
  const examples = [1, 2, 3].map((n) => readFileSync(join(ROOT, "lib/blitzRoom/v2/examples", "example" + n + ".md"), "utf8").trim());
  const lead = "Here is a short example of how this show sounds. It uses fake teams, coaches and players, and it shows only one part of a show. Copy the feel: quick reactions, people cutting in, real arguments, ribbing, a stat dropped and then challenged, a side joke that comes back later. Never reuse its lines, jokes, phrases, nicknames or facts. Your show follows the structure above, not this example.";
  for (const weekIndex of [0, 1, 2, 3, 4, 5]) {
    let system = "";
    const client = {
      async complete(req) {
        if (req.purpose === "write") system = req.system;
        return { content: "TITLE: Rotation\n## INTRO\nMOE: Welcome back.", call: mockCall(req) };
      },
    };
    await liveMod.runLiveV2Script(
      { vinny: null },
      { ...singlePassEpisode, weekIndex: weekIndex + 6 },
      { sources: makeMockSources(), modelClient: client, log() {}, warn() {} },
    );
    const example4 = readFileSync(join(ROOT, "lib/blitzRoom/v2/examples/example4.md"), "utf8").trim();
    const rushmore = system.includes(example4);
    const expected = weekIndex % 3;
    if (rushmore) {
      assert.deepEqual(examples.map((example) => system.includes(example)), [false, false, false]);
      assert.ok(system.endsWith("\n\n" + lead + "\n\n" + example4));
    } else {
      assert.deepEqual(examples.map((example) => system.includes(example)), examples.map((_, i) => i === expected));
      assert.ok(system.endsWith("\n\n" + lead + "\n\n" + examples[expected]));
    }
    assert.equal(system.split(lead).length - 1, 1);
  }
});

test("compact fact sheet includes previous games, history, matchups, standings and Vinny", async () => {
  const sheet = await factSheetMod.buildFactSheet({
    mode: "week", seasonYear: 2026, episodeWeekIndex: 5, sources: makeMockSources(), now: new Date(),
  });
  const text = factSheetMod.renderCompactFactSheet(sheet);
  assert.match(text, /Texas \(JPATT\) 45, at Ohio State \(Kevin\) 42, in overtime\./);
  assert.match(text, /Team stats: Texas had/);
  assert.match(text, /Texas standouts: Arch Manning, QB,/);
  for (const heading of ["This week's human matchups (Week 4)", "Standings", "Bits", "Vinny's board"]) {
    assert.ok(text.includes(heading + "\n"), heading);
  }
  assert.ok(text.trim().split(/\s+/).length < 1200);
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
