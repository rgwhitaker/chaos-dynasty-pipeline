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

test("live schedule failure or empty result continues with one writer call and no PvP results", async () => {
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
    assert.deepEqual(requests.map((r) => r.purpose), ["write", "fact_check"]);
    assert.match(requests[0].user, /No human games last week\./);
    assert.equal(res.passed, true, JSON.stringify(res.report));
    assert.equal(res.report.holdReason, undefined);
    assert.equal(res.report.v2RunLog.sourceErrors.length, 2);
  }
});

test("live writer exception fails without retry and keeps source errors", async () => {
  const sources = makeMockSources();
  sources.listStandings = async () => { throw new Error("standings down"); };
  let calls = 0;
  const client = { async complete() { calls += 1; throw new Error("client crashed"); } };
  const res = await live.runLiveV2Script(packet, episode, { sources, modelClient: client, log() {}, warn() {} });
  assert.equal(calls, 1);
  assert.equal(res.passed, false);
  assert.equal(res.script, null);
  assert.equal(res.report.holdReason, undefined);
  assert.ok(res.report.v2RunLog.sourceErrors.some((e) => e.source === "listStandings"));
  assert.match(res.report.v2RunLog.notes.join(" "), /client crashed/);
});
