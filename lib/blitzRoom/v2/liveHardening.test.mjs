import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";
import { createTsLoader } from "./testLoader.mjs";
import { makeMockSources } from "./testMockSources.mjs";

const loader = createTsLoader();
const load = (name) => loader.load(join(loader.REPO_ROOT, name));
const live = load("lib/blitzRoom/v2/live.ts");
const facts = load("lib/blitzRoom/v2/factSheet.ts");
const factCheck = load("lib/blitzRoom/v2/factCheck.ts");
const numbers = load("lib/blitzRoom/v2/numberLimit.ts");

const packet = {
  vinny: {
    boardKind: "pvp_lines",
    gradedPicks: [],
    upcomingPvp: [],
    cpuSpotlight: null,
    futures: null,
    seasonRecord: { ats: "2-2-0", ou: "1-3-0" },
  },
};
const episode = { seasonYear: 2026, weekIndex: 6, weekLabel: "Week 5", episodeKey: "2026:0:6:regular" };
const filler = Array.from({ length: 880 }, () => "football").join(" ");
const screenplay = [
  "TITLE: Weekly Test Episode",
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

function call(req) {
  return {
    purpose: req.purpose,
    requestedModel: req.model,
    resolvedModel: req.model,
    costUsd: 0.01,
    ok: true,
  };
}

function checkedTurns(req) {
  return JSON.parse(req.user.split("Script turns:\n")[1].split("\n\nFact sheet JSON:")[0]);
}

const goodClaim = { turnIndex: 0, quote: "Chaos Blitz Room", kind: "name", verified: true, factRef: null };
const goodCheck = { verdict: "pass", issues: [], claims: [goodClaim] };

async function run({ sources = makeMockSources(), check = () => goodCheck, script = screenplay } = {}) {
  const requests = [];
  const client = {
    async complete(req) {
      requests.push(req);
      if (req.purpose === "talking_points") return { content: JSON.stringify({ points: [] }), call: call(req) };
      if (req.purpose === "fact_check") {
        const n = requests.filter((r) => r.purpose === "fact_check").length;
        return { content: JSON.stringify(check(n, checkedTurns(req))), call: call(req) };
      }
      if (req.purpose === "line_rewrite") return { content: "", call: call(req) };
      return { content: script, call: call(req) };
    },
  };
  const res = await live.runLiveV2Script(packet, episode, {
    sources,
    modelClient: client,
    costCapUsd: 1,
    log: () => {},
    warn: () => {},
  });
  return { res, requests };
}

test("live schedule fetch retries once and continues when the retry succeeds", async () => {
  for (const first of ["throw", "empty"]) {
    const sources = makeMockSources();
    const original = sources.listSchedule;
    let calls = 0;
    sources.listSchedule = async (...args) => {
      calls += 1;
      if (calls === 1) {
        if (first === "throw") throw new Error("schedule temporarily unavailable");
        return [];
      }
      return original(...args);
    };
    const { res } = await run({ sources });
    assert.equal(calls, 2);
    assert.equal(res.passed, true, JSON.stringify(res.report));
    assert.equal(res.report.v2RunLog.sourceErrors.length, 1);
    assert.equal(res.report.v2RunLog.sourceErrors[0].source, "listSchedule");
  }
});

test("live schedule failure or empty result holds before any model call", async () => {
  for (const mode of ["throw", "empty"]) {
    const sources = makeMockSources();
    let calls = 0;
    sources.listSchedule = async () => {
      calls += 1;
      if (mode === "throw") throw new Error("schedule down");
      return [];
    };
    const { res, requests } = await run({ sources });
    assert.equal(calls, 2);
    assert.equal(requests.length, 0);
    assert.equal(res.passed, false);
    assert.equal(res.script, null);
    assert.equal(res.report.holdReason, "quality_gate");
    assert.deepEqual(res.report.v2RunLog.holdReasonCodes, ["schedule_unavailable"]);
    assert.equal(res.report.v2RunLog.sourceErrors.length, 2);
  }
});

test("offline fact sheet continues after a failed schedule fetch and collects the error", async () => {
  const sources = makeMockSources();
  let calls = 0;
  sources.listSchedule = async () => {
    calls += 1;
    throw new Error("offline schedule down");
  };
  const sheetInput = { mode: "week", seasonYear: 2026, episodeWeekIndex: 6, sources, now: new Date() };
  const sourceErrors = [];
  const sheet = await facts.buildFactSheet({ ...sheetInput, sourceErrors });
  assert.equal(calls, 1);
  assert.ok(sheet);
  assert.deepEqual(sourceErrors, [{ source: "listSchedule", error: "offline schedule down" }]);
  await assert.doesNotReject(() => facts.buildFactSheet(sheetInput));
});

test("live run log records errors from other sources", async () => {
  const sources = makeMockSources();
  sources.listStandings = async () => { throw new Error("standings down"); };
  sources.listEpisodeMemory = async () => { throw new Error("memory down"); };
  const { res } = await run({ sources });
  assert.equal(res.passed, true, JSON.stringify(res.report));
  assert.deepEqual(
    res.report.v2RunLog.sourceErrors.slice().sort((a, b) => a.source.localeCompare(b.source)),
    [
      { source: "listEpisodeMemory", error: "memory down" },
      { source: "listStandings", error: "standings down" },
    ],
  );
});

test("read only sources record Supabase and Dynasty errors and still return fallbacks", async (t) => {
  const chain = {
    select() { return this; },
    eq() { return this; },
    order() { return this; },
    limit() { return this; },
    then(resolve) {
      return Promise.resolve({ data: null, error: { message: "database read failed" } }).then(resolve);
    },
  };
  const overrides = {
    "@supabase/supabase-js": { createClient: () => ({ from: () => chain }) },
  };
  const custom = createTsLoader(overrides);
  const mod = custom.load(join(custom.REPO_ROOT, "lib/blitzRoom/v2/readOnlySources.ts"));
  const real = mod.createLiveReadOnlySources({
    dynastyApiKey: "test-key",
    supabaseUrl: "https://example.invalid",
    supabaseServiceKey: "test-key",
  });
  t.mock.method(globalThis, "fetch", async () => { throw new Error("network unavailable"); });

  assert.deepEqual(await real.listEloRatings(), []);
  assert.equal(real.sourceErrors[0].source, "supabase:elo_ratings");
  real.sourceErrors.length = 0;

  const sources = { ...makeMockSources(), ...{
    listEloRatings: real.listEloRatings,
    listRosters: real.listRosters,
  }, sourceErrors: real.sourceErrors };
  const { res } = await run({ sources });
  assert.equal(res.passed, true, JSON.stringify(res.report));
  const errors = res.report.v2RunLog.sourceErrors;
  assert.ok(errors.some((e) => e.source === "supabase:elo_ratings" && e.error === "database read failed"));
  assert.ok(errors.some((e) => e.source === "listRosters" && e.error === "network unavailable"));

  await real.loadCoaches();
  assert.ok(real.sourceErrors.some((e) => e.source === "supabase:coaches"));
});

test("live fact check retries and then holds on fail, fix, or empty model claims", async () => {
  const cases = [
    { name: "fail", value: { ...goodCheck, verdict: "fail" }, code: "fact_check_verdict" },
    { name: "fix", value: { ...goodCheck, verdict: "fix" }, code: "fact_check_verdict" },
    { name: "empty", value: { verdict: "pass", issues: [], claims: [] }, code: "fact_check_no_claims" },
  ];
  for (const c of cases) {
    const held = await run({ check: () => c.value });
    assert.equal(held.res.passed, false, c.name);
    assert.equal(held.res.script, null, c.name);
    assert.equal(held.res.report.v2RunLog.attempts, 3, c.name);
    assert.ok(held.res.report.v2RunLog.holdReasonCodes.includes(c.code), c.name);

    const recovered = await run({ check: (n) => n === 1 ? c.value : goodCheck });
    assert.equal(recovered.res.passed, true, c.name + ": " + JSON.stringify(recovered.res.report));
    assert.equal(recovered.res.report.v2RunLog.attempts, 2, c.name);
  }
});

test("live fact check rejects a failed verdict after a targeted fix", async () => {
  const titleIssue = (turns) => ({
    turnIndex: turns.find((x) => x.segment === "title").turnIndex,
    severity: "hard",
    kind: "other",
    quote: "Weekly Test Episode",
    problem: "Incorrect title",
    suggestedFix: "Chaos Blitz Room",
    removable: false,
  });
  for (const final of [{ ...goodCheck, verdict: "fail" }, { verdict: "pass", issues: [], claims: [] }]) {
    const { res } = await run({
      check: (n, turns) => n % 2 === 1
        ? { verdict: "fix", issues: [titleIssue(turns)], claims: [goodClaim] }
        : final,
    });
    assert.equal(res.passed, false, JSON.stringify(res.report));
    assert.equal(res.report.v2RunLog.attempts, 3);
  }
});

test("fact checker includes title and summary and live writer corrects flagged metadata", async () => {
  const seen = [];
  const { res } = await run({
    check: (n, turns) => {
      seen.push(turns.slice(-2));
      if (n === 1) {
        const summary = turns.find((x) => x.segment === "summary");
        return {
          verdict: "fix",
          issues: [{
            turnIndex: summary.turnIndex,
            severity: "hard",
            kind: "other",
            quote: "Glad to be here.",
            problem: "Incorrect summary",
            suggestedFix: "Happy to be here.",
            removable: false,
          }],
          claims: [goodClaim],
        };
      }
      return goodCheck;
    },
  });
  assert.equal(seen[0][0].segment, "title");
  assert.equal(seen[0][0].text, "Weekly Test Episode");
  assert.equal(seen[0][1].segment, "summary");
  assert.equal(seen[0][1].text, "Welcome back to the Chaos Blitz Room. Glad to be here.");
  assert.equal(res.passed, true, JSON.stringify(res.report));
  assert.equal(res.script.summary, "Welcome back to the Chaos Blitz Room. Happy to be here.");
  assert.equal(seen[1][1].text, res.script.summary);
  assert.ok(!res.script.turns.some((x) => x.text === "Weekly Test Episode"));
});

test("live fact check holds when every regenerated title or summary is flagged", async () => {
  for (const field of ["title", "summary"]) {
    const { res } = await run({
      check: (_n, turns) => {
        const target = turns.find((x) => x.segment === field);
        return {
          verdict: "fail",
          issues: [{
            turnIndex: target.turnIndex,
            severity: "hard",
            kind: "wrong_result",
            quote: target.text,
            problem: "Incorrect " + field,
            suggestedFix: null,
            removable: false,
          }],
          claims: [{ turnIndex: target.turnIndex, quote: target.text, kind: "result", verified: false, factRef: null }],
        };
      },
    });
    assert.equal(res.passed, false);
    assert.equal(res.script, null);
    assert.ok(res.report.v2RunLog.holdReasonCodes.includes("fact_check:wrong_result"));
  }
});

test("number limit recheck keeps title and summary indexes after split turns", async () => {
  const sheet = await facts.buildFactSheet({ mode: "week", seasonYear: 2026, episodeWeekIndex: 6, sources: makeMockSources(), now: new Date() });
  const script = {
    title: "Chaos Blitz Room",
    summary: "Welcome back.",
    showNotes: [],
    turns: [{ speaker: "moe", text: "Welcome back.", segment: "intro" }],
  };
  const limited = {
    script: { ...script, turns: [...script.turns, { speaker: "ice", text: "Glad to be here.", segment: "intro" }] },
    topics: ["intro", "intro"],
    calls: [],
    changedIndexes: [1],
    splitIndexes: [],
    indexMap: [0],
  };
  const client = {
    async complete(req) {
      const turns = checkedTurns(req);
      assert.deepEqual(turns.map((x) => x.segment), ["intro", "title", "summary"]);
      return {
        content: JSON.stringify({
          verdict: "pass",
          issues: [],
          claims: turns.map((x) => ({ turnIndex: x.turnIndex, quote: x.text, kind: "name", verified: true, factRef: null })),
        }),
        call: call(req),
      };
    },
  };
  const res = await numbers.recheckNumberLimitedTurns(
    limited,
    { claims: [], issues: [] },
    { sheet, model: "grok-4.3", reasoningEffort: "low" },
    client,
  );
  const byQuote = (q) => res.all.claims.find((c) => c.quote === q)?.turnIndex;
  assert.equal(byQuote("Glad to be here."), 1);
  assert.equal(byQuote("Chaos Blitz Room"), 2);
  assert.equal(byQuote("Welcome back."), 3);

  const direct = await factCheck.runFactCheck(
    { sheet, script, topics: ["intro"], model: "grok-4.3", reasoningEffort: "low" },
    { async complete(req) { return { content: JSON.stringify({ verdict: "pass", issues: [], claims: [] }), call: call(req) }; } },
  );
  assert.equal(direct.modelClaimsCount, 0);
});

test("live number limit recheck holds when its verdict is not pass", async () => {
  const dense = screenplay.replace(
    "MOE: Good night.",
    "MOE: I see forty five and forty two and forty four. Good night, everyone.",
  );
  const { res } = await run({
    script: dense,
    check: (n) => n === 1 ? goodCheck : { ...goodCheck, verdict: "fix" },
  });
  assert.equal(res.report.v2RunLog.factCheck.passes, 2);
  assert.equal(res.passed, false);
  assert.ok(res.report.v2RunLog.holdReasonCodes.includes("fact_check_verdict"));
});

test("live exception carries previously recorded source errors", async () => {
  const sources = makeMockSources();
  sources.listStandings = async () => { throw new Error("standings down"); };
  const client = { async complete() { throw new Error("client crashed"); } };
  await assert.rejects(
    () => live.runLiveV2Script(packet, episode, { sources, modelClient: client, log() {}, warn() {} }),
    (error) => {
      assert.equal(error.message, "client crashed");
      assert.ok(error.v2RunLog.sourceErrors.some((e) => e.source === "listStandings"));
      return true;
    },
  );
});

const whitelistedNameIssue = {
  turnIndex: 0,
  severity: "hard",
  kind: "unverified_name",
  quote: "Dana Reyes",
  problem: "Name Dana Reyes is not in the fact sheet.",
  suggestedFix: null,
  removable: false,
};

test("initial fact check passes when the only issues are whitelisted names", async () => {
  const { res } = await run({
    check: () => ({ verdict: "fix", issues: [whitelistedNameIssue], claims: [goodClaim] }),
  });
  assert.equal(res.passed, true, JSON.stringify(res.report));
  assert.equal(res.report.v2RunLog.attempts, 1);
  assert.equal(res.report.v2RunLog.factCheck.passes, 1);
});

test("number limit recheck passes when the only issues are whitelisted names", async () => {
  const dense = screenplay.replace(
    "MOE: Good night.",
    "MOE: I see forty five and forty two and forty four. Good night, everyone.",
  );
  const { res } = await run({
    script: dense,
    check: (n) => n === 1
      ? goodCheck
      : { verdict: "fix", issues: [whitelistedNameIssue], claims: [goodClaim] },
  });
  assert.equal(res.passed, true, JSON.stringify(res.report));
  assert.equal(res.report.v2RunLog.attempts, 1);
  assert.equal(res.report.v2RunLog.factCheck.passes, 2);
});

test("fact check holds when a whitelisted name is combined with a non whitelisted issue", async () => {
  const { res } = await run({
    check: () => ({
      verdict: "fix",
      issues: [
        whitelistedNameIssue,
        {
          turnIndex: 1,
          severity: "soft",
          kind: "other",
          quote: "Glad to be here.",
          problem: "This wording needs review.",
          suggestedFix: null,
          removable: false,
        },
      ],
      claims: [goodClaim],
    }),
  });
  assert.equal(res.passed, false, JSON.stringify(res.report));
  assert.equal(res.script, null);
  assert.equal(res.report.v2RunLog.attempts, 3);
  assert.ok(res.report.v2RunLog.holdReasonCodes.includes("fact_check_verdict"));
});
