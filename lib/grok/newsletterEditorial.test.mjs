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

function loadModule(relPath, deps = {}, globals = {}) {
  const source = readFileSync(new URL(relPath, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  const req = (name) => {
    if (name in deps) return deps[name];
    if (name === "@/lib/newsletter/render") return loadModule("../newsletter/render.ts");
    if (name === "@/lib/ai/metering") return aiUsageMeteringStub;
    throw new Error(`Unexpected import: ${name}`);
  };
  vm.runInNewContext(`(function(exports, require, module) {${compiled}\n})`, {
    console,
    process,
    setTimeout,
    clearTimeout,
    AbortController,
    AbortSignal,
    URL,
    Buffer,
    Promise,
    Date,
    Math,
    JSON,
    Map,
    Set,
    Array,
    Object,
    Number,
    String,
    Boolean,
    RegExp,
    Error,
    TypeError,
    ...globals,
  })(mod.exports, req, mod);
  return mod.exports;
}

const samplePacket = {
  version: 1,
  leagueId: 7,
  season: 2026,
  periodId: 4,
  periodText: "2026 Wk 4",
  editionKind: "weekly",
  recap: { season: 2026, stage: 0, week: 3, weekLabel: "Week 3" },
  teams: [
    { teamKey: 1, teamName: "Ohio State", ownerName: "Rob", registered: true },
    { teamKey: 2, teamName: "Miami", ownerName: "Tony", registered: true },
  ],
  results: {
    games: [
      {
        gameKey: 1, weekLabel: "Week 3", kind: "user_vs_user",
        home: { team: { teamKey: 1, teamName: "Ohio State", ownerName: "Rob", registered: true }, score: 21, rankAtGame: 3 },
        away: { team: { teamKey: 2, teamName: "Miami", ownerName: "Tony", registered: true }, score: 28, rankAtGame: 12 },
        winnerTeamKey: 2, margin: 7,
        upset: { underdogTeamKey: 2, underdogWinProbability: 0.32, basis: "elo" },
      },
    ],
    upsets: [],
    userVsCpu: [],
  },
  elo: {
    weekLabel: "Week 3",
    leader: { coachName: "Tony", teamName: "Miami", rating: 1540.4 },
    rankings: [
      { rank: 1, coachName: "Tony", teamName: "Miami", rating: 1540.4, record: "3-1", ratingChange: 22, rankChange: 1 },
    ],
  },
  omitted: [{ section: "recruiting", reason: "no recruiting data yet" }],
  generatedAt: "2026-12-23T00:00:00Z",
};

test("code-fenced JSON parses and missing headline throws / falls back", async () => {
  const mod = loadModule("./newspaper.ts", {
    "@/lib/grok/client": {
      generateNarrative: async () => '```json\n{"subhead":"No headline"}\n```',
    },
  });

  const parsed = mod.parseNewsletterEditorial(
    '```json\n{"headline":"Miami Upsets Ohio State","subhead":"Week 3 recap","sections":{"results":"Miami beat Ohio State 28-21."},"storylineCallouts":[]}\n```',
  );
  assert.equal(parsed.headline, "Miami Upsets Ohio State");
  assert.throws(() => mod.parseNewsletterEditorial('{"subhead":"Missing"}'));

  const res = await mod.generateNewsletterEditorial(samplePacket);
  assert.equal(res.model, "fallback");
  assert.ok(res.editorial.headline.length > 0);
});

test("grounding check rejects invented scores and accepts packet scores and rounded ratings", () => {
  const mod = loadModule("./newspaper.ts", {
    "@/lib/grok/client": { generateNarrative: async () => "" },
  });

  const good = {
    headline: "Miami Tops Ohio State 28-21",
    subhead: "Tony climbs to 1540 in Week 3.",
    sections: { results: "Miami won 28-21 by 7 points.", elo: "Tony sits at #1 with 1540 Elo." },
    storylineCallouts: [],
  };
  assert.equal(mod.findEditorialGroundingViolations(good, samplePacket).length, 0);

  const bad = {
    headline: "Miami Blasts Ohio State 42-7",
    subhead: "Week 3 recap.",
    sections: { results: "A huge 42-7 win." },
    storylineCallouts: [],
  };
  const violations = mod.findEditorialGroundingViolations(bad, samplePacket);
  assert.ok(violations.some((v) => v.includes("42")));
});

test("retries once on grounding failure and falls back after two failures or timeout/error", async () => {
  let calls = 0;
  const badJson = JSON.stringify({
    headline: "Miami Wins 42-7",
    subhead: "Huge week",
    sections: { results: "42-7 blowout." },
    storylineCallouts: [],
  });
  const modTwoFailures = loadModule("./newspaper.ts", {
    "@/lib/grok/client": {
      generateNarrative: async () => {
        calls += 1;
        return badJson;
      },
    },
  });
  const r1 = await modTwoFailures.generateNewsletterEditorial(samplePacket);
  assert.equal(calls, 2);
  assert.equal(r1.model, "fallback");

  // Timeout -> fallback
  const modTimeout = loadModule("./newspaper.ts", {
    "@/lib/grok/client": {
      generateNarrative: () => new Promise(() => {}),
    },
  });
  const r2 = await modTimeout.generateNewsletterEditorial(samplePacket, { timeoutMs: 20 });
  assert.equal(r2.model, "fallback");
});

test("generateNewsletterEditorial sends temperature 0.6 while legacy generateNarrative omits temperature", async () => {
  const bodies = [];
  const fakeFetch = async (_url, init) => {
    bodies.push(JSON.parse(init.body));
    return {
      ok: true,
      status: 200,
      statusText: "OK",
      json: async () => ({
        choices: [{
          message: {
            content: JSON.stringify({
              headline: "Miami Beats Ohio State 28-21",
              subhead: "Tony holds #1 at 1540.",
              sections: { results: "Miami won 28-21." },
              storylineCallouts: [],
            }),
          },
        }],
      }),
    };
  };

  const prevKey = process.env.XAI_API_KEY;
  process.env.XAI_API_KEY = "test-key";
  try {
    const clientMod = loadModule("./client.ts", {}, { fetch: fakeFetch });
    const newspaperMod = loadModule("./newspaper.ts", { "@/lib/grok/client": clientMod });

    await clientMod.generateNarrative({ feature: "daily_drive" }, "hello");
    assert.equal("temperature" in bodies[0], false);

    await newspaperMod.generateNewsletterEditorial(samplePacket);
    assert.equal(bodies[1].temperature, 0.6);
  } finally {
    if (prevKey === undefined) delete process.env.XAI_API_KEY;
    else process.env.XAI_API_KEY = prevKey;
  }
});
