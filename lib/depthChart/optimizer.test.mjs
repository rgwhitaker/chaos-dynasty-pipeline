import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function compileTs(absUrl, requireImpl) {
  const source = readFileSync(absUrl, "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(`(function(exports, require) {${compiled}\n})`, {
    console,
    Buffer,
    URL,
    URLSearchParams,
    Date,
    Set,
    Map,
    Math,
    structuredClone,
    process: { env: {} },
  })(exports, requireImpl);
  return exports;
}

function loadOptimizerStack() {
  const metaRules = compileTs(new URL("../blitzRoom/metaRules.ts", import.meta.url), (n) => {
    throw new Error(n);
  });
  const scouting = compileTs(new URL("../blitzRoom/scouting.ts", import.meta.url), (n) => {
    if (n === "./metaRules") return metaRules;
    throw new Error(n);
  });
  const types = compileTs(new URL("./types.ts", import.meta.url), (n) => {
    throw new Error(n);
  });
  const slots = compileTs(new URL("./slots.ts", import.meta.url), (n) => {
    if (n === "./types") return types;
    throw new Error(n);
  });
  const roster = compileTs(new URL("./roster.ts", import.meta.url), (n) => {
    if (n === "node:crypto") return crypto;
    if (n === "@/lib/blitzRoom/metaRules") return metaRules;
    if (n === "@/lib/blitzRoom/scouting") return scouting;
    if (n === "./slots") return slots;
    if (n === "./types") return types;
    throw new Error(n);
  });
  const scoring = compileTs(new URL("./scoring.ts", import.meta.url), (n) => {
    if (n === "@/lib/blitzRoom/metaRules") return metaRules;
    if (n === "./slots") return slots;
    if (n === "./types") return types;
    throw new Error(n);
  });
  const deterministic = compileTs(new URL("./deterministic.ts", import.meta.url), (n) => {
    if (n === "./scoring") return scoring;
    if (n === "./slots") return slots;
    if (n === "./types") return types;
    throw new Error(n);
  });
  const rationale = compileTs(new URL("./rationale.ts", import.meta.url), (n) => {
    if (n === "./scoring") return scoring;
    if (n === "./slots") return slots;
    if (n === "./types") return types;
    throw new Error(n);
  });
  const grokStub = {
    generateNarrativeWithUsage: async () => {
      throw new Error("default grok stub should not be called in unit tests");
    },
  };
  const aiOptimizer = compileTs(new URL("./aiOptimizer.ts", import.meta.url), (n) => {
    if (n === "@/lib/blitzRoom/metaRules") return metaRules;
    if (n === "@/lib/grok/client") return grokStub;
    if (n === "./deterministic") return deterministic;
    if (n === "./rationale") return rationale;
    if (n === "./scoring") return scoring;
    if (n === "./slots") return slots;
    if (n === "./types") return types;
    throw new Error(n);
  });
  const rateLimit = compileTs(new URL("./rateLimit.ts", import.meta.url), (n) => {
    if (n === "./types") return types;
    throw new Error(n);
  });
  const repository = compileTs(new URL("./repository.ts", import.meta.url), (n) => {
    if (n === "./types") return types;
    throw new Error(n);
  });
  const service = compileTs(new URL("./service.ts", import.meta.url), (n) => {
    if (n === "@/bot/config") return { DEFAULT_DYNASTY_ID: "default" };
    if (n === "@/bot/dynastyStatus") return { getDynastyApiClient: () => { throw new Error("unused"); } };
    if (n === "@/bot/seasonContext") return { getSeasonContextService: () => { throw new Error("unused"); } };
    if (n === "@/lib/supabase/service") return { getSupabaseServiceClient: () => { throw new Error("unused"); } };
    if (n === "./aiOptimizer") return aiOptimizer;
    if (n === "./deterministic") return deterministic;
    if (n === "./rateLimit") return rateLimit;
    if (n === "./rationale") return rationale;
    if (n === "./repository") return repository;
    if (n === "./roster") return roster;
    if (n === "./slots") return slots;
    if (n === "./types") return types;
    throw new Error("Unexpected require in service: " + n);
  });
  return { types, slots, roster, scoring, deterministic, rationale, aiOptimizer, rateLimit, repository, service };
}

function makeRawRow(overrides) {
  return {
    player_key: overrides.playerKey,
    team_key: overrides.teamKey ?? 100,
    name: overrides.name ?? `Player ${overrides.playerKey}`,
    first_name: overrides.firstName ?? null,
    last_name: overrides.lastName ?? null,
    jersey: overrides.jersey ?? overrides.playerKey % 99,
    position: overrides.position,
    archetype: overrides.archetype ?? "Balanced",
    overall: overrides.overall ?? 82,
    class_year: overrides.classYear ?? "JR",
    redshirt: overrides.redshirt ?? "NE",
    redshirted: overrides.redshirt === "CU" || overrides.redshirt === "PR",
    dev_trait: overrides.devTrait ?? "Normal",
    injured: overrides.injured ?? false,
    ratings: {
      speed: 85,
      acceleration: 85,
      agility: 84,
      changeOfDirection: 84,
      catching: 84,
      catchInTraffic: 82,
      spectacularCatch: 82,
      release: 82,
      routeRunningShort: 83,
      routeRunningMed: 83,
      routeRunningDeep: 83,
      breakTackle: 80,
      throwPower: 90,
      throwAccuracyShort: 84,
      throwAccuracyMid: 84,
      throwAccuracyDeep: 82,
      throwUnderPressure: 82,
      throwOnTheRun: 82,
      breakSack: 80,
      kickPower: 85,
      kickAccuracy: 85,
      ...(overrides.ratings ?? {}),
    },
  };
}

function buildFixtureRoster() {
  return [
    makeRawRow({ playerKey: 1, position: "QB", overall: 86, ratings: { speed: 86, throwPower: 93 } }),
    makeRawRow({ playerKey: 2, position: "QB", overall: 83, classYear: "FR", devTrait: "Elite", ratings: { speed: 82, throwPower: 89 } }),
    makeRawRow({ playerKey: 3, position: "HB", overall: 88, ratings: { speed: 94, acceleration: 93 } }),
    makeRawRow({ playerKey: 4, position: "HB", overall: 84, ratings: { speed: 89, acceleration: 88 } }),
    makeRawRow({ playerKey: 5, position: "WR", overall: 82, ratings: { speed: 95, acceleration: 94 } }),
    makeRawRow({ playerKey: 6, position: "WR", overall: 85, ratings: { speed: 87, acceleration: 87 } }),
    makeRawRow({ playerKey: 7, position: "WR", overall: 80, ratings: { speed: 90, acceleration: 90 } }),
    makeRawRow({ playerKey: 8, position: "TE", overall: 84, ratings: { speed: 85, acceleration: 85 } }),
    makeRawRow({ playerKey: 9, position: "LT", overall: 85 }),
    makeRawRow({ playerKey: 10, position: "LG", overall: 83 }),
    makeRawRow({ playerKey: 11, position: "C", overall: 84 }),
    makeRawRow({ playerKey: 12, position: "RG", overall: 82 }),
    makeRawRow({ playerKey: 13, position: "RT", overall: 85 }),
    makeRawRow({ playerKey: 14, position: "LEDG", overall: 86, ratings: { speed: 84, acceleration: 86 } }),
    makeRawRow({ playerKey: 15, position: "DT", overall: 85 }),
    makeRawRow({ playerKey: 16, position: "REDG", overall: 84 }),
    makeRawRow({ playerKey: 17, position: "MIKE", overall: 85, ratings: { speed: 89, acceleration: 88 } }),
    makeRawRow({ playerKey: 18, position: "WILL", overall: 83, ratings: { speed: 88, acceleration: 88 } }),
    makeRawRow({ playerKey: 19, position: "CB", overall: 86, ratings: { speed: 95, acceleration: 94 } }),
    makeRawRow({ playerKey: 20, position: "CB", overall: 84, ratings: { speed: 92, acceleration: 91 } }),
    makeRawRow({ playerKey: 21, position: "FS", overall: 84, ratings: { speed: 91, acceleration: 90 } }),
    makeRawRow({ playerKey: 22, position: "SS", overall: 83, ratings: { speed: 89, acceleration: 89 } }),
    makeRawRow({ playerKey: 23, position: "K", overall: 82, ratings: { kickPower: 90, kickAccuracy: 84 } }),
    makeRawRow({ playerKey: 24, position: "P", overall: 81, ratings: { kickPower: 88, kickAccuracy: 85 } }),
  ];
}

test("Test 4: speed_is_king starts 95 SPD 82 OVR WR over 87 SPD 85 OVR WR, highest_ovr reverses it", () => {
  const { roster, deterministic } = loadOptimizerStack();
  const players = roster.normalizeRoster(buildFixtureRoster(), 100);

  const speedChart = deterministic.buildDeterministicDepthChart(players, "speed_is_king");
  assert.equal(speedChart.WR[0], 5);
  assert.equal(speedChart.WR[1], 7);
  assert.equal(speedChart.WR[2], 6);

  const ovrChart = deterministic.buildDeterministicDepthChart(players, "highest_ovr");
  assert.equal(ovrChart.WR[0], 6);
  assert.equal(ovrChart.WR[1], 5);

  const balChart = deterministic.buildDeterministicDepthChart(players, "balanced");
  assert.ok(balChart.WR.length === 3);

  const youngChart = deterministic.buildDeterministicDepthChart(players, "develop_young");
  assert.ok(youngChart.QB.length === 2);
});

test("Test 5: develop_young prefers FR Star over SR Normal when close and penalizes redshirt CU", () => {
  const { roster, deterministic } = loadOptimizerStack();
  const rows = [
    makeRawRow({ playerKey: 101, position: "WR", overall: 84, classYear: "SR", devTrait: "Normal", redshirt: "NE", ratings: { speed: 90 } }),
    makeRawRow({ playerKey: 102, position: "WR", overall: 82, classYear: "FR", devTrait: "Star", redshirt: "NE", ratings: { speed: 90 } }),
    makeRawRow({ playerKey: 103, position: "WR", overall: 85, classYear: "FR", devTrait: "Elite", redshirt: "CU", ratings: { speed: 93 } }),
  ];
  const players = roster.normalizeRoster(rows, 100);
  const chart = deterministic.buildDeterministicDepthChart(players, "develop_young");
  assert.equal(chart.WR[0], 102);
  assert.equal(chart.WR[1], 101);
  assert.equal(chart.WR[2], 103);
});

test("Test 6: determinism and tiebreak order speed, acceleration, overall, player_key", () => {
  const { roster, deterministic } = loadOptimizerStack();
  const rows = [
    makeRawRow({ playerKey: 50, position: "CB", overall: 85, ratings: { speed: 90, acceleration: 90 } }),
    makeRawRow({ playerKey: 40, position: "CB", overall: 85, ratings: { speed: 90, acceleration: 90 } }),
    makeRawRow({ playerKey: 60, position: "CB", overall: 85, ratings: { speed: 90, acceleration: 92 } }),
    makeRawRow({ playerKey: 70, position: "CB", overall: 85, ratings: { speed: 92, acceleration: 90 } }),
  ];
  const playersA = roster.normalizeRoster(rows, 100);
  const playersB = roster.normalizeRoster([...rows].reverse(), 100);

  const chartA = deterministic.buildDeterministicDepthChart(playersA, "highest_ovr");
  const chartB = deterministic.buildDeterministicDepthChart(playersB, "highest_ovr");
  assert.equal(JSON.stringify(chartA), JSON.stringify(chartB));
  assert.deepEqual([...chartA.CB.slice(0, 4)], [70, 60, 40, 50]);
});

test("Test 7: injured players are demoted below healthy players and keep injured flag", () => {
  const { roster, deterministic } = loadOptimizerStack();
  const rows = [
    makeRawRow({ playerKey: 201, position: "QB", overall: 95, injured: true, ratings: { speed: 95, throwPower: 98 } }),
    makeRawRow({ playerKey: 202, position: "QB", overall: 78, injured: false, ratings: { speed: 80, throwPower: 84 } }),
  ];
  const players = roster.normalizeRoster(rows, 100);
  assert.equal(players.find((p) => p.playerKey === 201).injured, true);
  assert.equal(players.find((p) => p.playerKey === 202).injured, false);

  const chart = deterministic.buildDeterministicDepthChart(players, "highest_ovr");
  assert.deepEqual([...chart.QB], [202, 201]);
});

test("Test 8: within-tab uniqueness for Offense and Defense; repeats allowed across tabs", () => {
  const { roster, deterministic, slots } = loadOptimizerStack();
  const players = roster.normalizeRoster(buildFixtureRoster(), 100);
  const chart = deterministic.buildDeterministicDepthChart(players, "balanced");

  for (const tab of ["offense", "defense"]) {
    const seen = new Set();
    for (const s of slots.getSlotsForTab(tab)) {
      for (const key of chart[s.id]) {
        assert.equal(seen.has(key), false, `Player ${key} duplicated in tab ${tab}`);
        seen.add(key);
      }
    }
  }

  /* HB 3 should appear in HB (Offense) and 3DRB/PWHB (Specialists) */
  assert.equal(chart.HB[0], 3);
  assert.equal(chart["3DRB"][0], 3);
  assert.equal(chart.PWHB[0], 3);
});

test("Test 9: roster_hash is stable across row order and changes on key field mutations", () => {
  const { roster } = loadOptimizerStack();
  const baseRows = buildFixtureRoster();
  const h1 = roster.computeRosterHash(roster.normalizeRoster(baseRows, 100));
  const h2 = roster.computeRosterHash(roster.normalizeRoster([...baseRows].reverse(), 100));
  assert.equal(h1, h2);

  const mutations = [
    (r) => ({ ...r, injured: true }),
    (r) => ({ ...r, overall: r.overall + 1 }),
    (r) => ({ ...r, ratings: { ...r.ratings, speed: 99 } }),
    (r) => ({ ...r, class_year: "SR" }),
    (r) => ({ ...r, redshirt: "CU" }),
    (r) => ({ ...r, dev_trait: "Elite" }),
  ];

  for (const mutate of mutations) {
    const modified = baseRows.map((row, idx) => (idx === 0 ? mutate(row) : row));
    const hMut = roster.computeRosterHash(roster.normalizeRoster(modified, 100));
    assert.notEqual(hMut, h1);
  }
});

test("Test 10: coach note sanitization strips control chars, angle brackets, backticks and enforces 200 char limit", () => {
  const { aiOptimizer } = loadOptimizerStack();
  const res = aiOptimizer.sanitizeCoachNote("  Start <QB> \x60freshman\x60\n\t please  ");
  assert.equal(res.ok, true);
  assert.equal(res.value, "Start QB freshman please");

  const tooLong = aiOptimizer.sanitizeCoachNote("a".repeat(201));
  assert.equal(tooLong.ok, false);
});

test("Test 11: AI validation rejects hallucinated key, ineligible slot, tab dup, wrong length, >6 changes, non-JSON and falls back", async () => {
  const { roster, deterministic, aiOptimizer } = loadOptimizerStack();
  const players = roster.normalizeRoster(buildFixtureRoster(), 100);
  const detSlots = deterministic.buildDeterministicDepthChart(players, "balanced");

  const runWithPayload = async (content) =>
    aiOptimizer.runAiOptimizer({
      players,
      teamName: "Ohio State",
      strategy: "balanced",
      coachNote: "",
      deterministicSlots: detSlots,
      callGrok: async () => ({
        content,
        model: "grok-3-latest",
        promptTokens: 100,
        completionTokens: 50,
      }),
    });

  /* 1. Non JSON */
  const nonJson = await runWithPayload("not valid json");
  assert.equal(nonJson.status, "fallback_invalid_output");
  assert.equal(nonJson.source, "deterministic");

  /* 2. Hallucinated playerKey */
  const hallSlots = structuredClone(detSlots);
  hallSlots.QB = [999999, detSlots.QB[1]];
  const hall = await runWithPayload(JSON.stringify({ slots: hallSlots, rationale: [], summary: "Test." }));
  assert.equal(hall.status, "fallback_invalid_output");

  /* 3. Ineligible slot (K at QB) */
  const ineligSlots = structuredClone(detSlots);
  ineligSlots.QB = [23, detSlots.QB[1]];
  const inelig = await runWithPayload(JSON.stringify({ slots: ineligSlots, rationale: [], summary: "Test." }));
  assert.equal(inelig.status, "fallback_invalid_output");

  /* 4. Duplicate within Offense tab */
  const dupSlots = structuredClone(detSlots);
  dupSlots.TE = [detSlots.WR[0]];
  const dup = await runWithPayload(JSON.stringify({ slots: dupSlots, rationale: [], summary: "Test." }));
  assert.equal(dup.status, "fallback_invalid_output");

  /* 5. Wrong length */
  const lenSlots = structuredClone(detSlots);
  lenSlots.QB = [detSlots.QB[0]];
  const wrongLen = await runWithPayload(JSON.stringify({ slots: lenSlots, rationale: [], summary: "Test." }));
  assert.equal(wrongLen.status, "fallback_invalid_output");

  /* 6. Over 6 changed slots */
  const manySlots = structuredClone(detSlots);
  let flipped = 0;
  for (const [k, v] of Object.entries(manySlots)) {
    if (v.length >= 2 && flipped < 7) {
      manySlots[k] = [v[1], v[0], ...v.slice(2)];
      flipped += 1;
    }
  }
  const over6 = await runWithPayload(JSON.stringify({ slots: manySlots, rationale: [], summary: "Test." }));
  assert.equal(over6.status, "fallback_invalid_output");
});

test("Test 12: dash sanitizer removes double hyphens and Unicode dashes from AI text", () => {
  const { rationale } = loadOptimizerStack();
  const dirty = "Speed wins\u2014big time\u002d\u002dreally\u2013fast\u2015play.";
  const cleaned = rationale.sanitizeTextDashes(dirty);
  assert.doesNotMatch(cleaned, /\u002d{2,}|[\u2013\u2014\u2015]/);
  assert.equal(cleaned, "Speed wins, big time, really, fast, play.");
});

test("Test 13: cache hit returns stored AI result without calling Grok stub", async () => {
  const { repository, service, deterministic, roster } = loadOptimizerStack();
  const repo = new repository.InMemoryDepthChartRepository();
  const rows = buildFixtureRoster();
  const players = roster.normalizeRoster(rows, 100);
  const detSlots = deterministic.buildDeterministicDepthChart(players, "balanced");

  let grokCalls = 0;
  const callGrok = async () => {
    grokCalls += 1;
    return {
      content: JSON.stringify({
        slots: detSlots,
        rationale: [{ slot: "WR", headline: "Balanced receivers", detail: "Top three start.", playerKeys: [5, 6] }],
        summary: "Balanced roster built for consistency.",
      }),
      model: "grok-3-latest",
      promptTokens: 120,
      completionTokens: 60,
    };
  };

  const viewer = {
    discordUserId: "u1",
    teamKey: 100,
    displayName: "Coach A",
    teamName: "Ohio State",
    readOnly: false,
    isCommissionerPreview: false,
  };

  const deps = {
    repository: repo,
    fetchTeamRoster: async () => ({ rows, teamName: "Ohio State" }),
    getActiveSeason: async () => ({ dynastyId: "default", seasonNumber: 1, seasonYear: 2026 }),
    callGrok,
    now: () => 1_700_000_000_000,
  };

  const first = await service.optimizeDepthChart(viewer, { strategy: "balanced", version: 0 }, deps);
  assert.equal(first.ok, true);
  assert.equal(first.body.source, "grok");
  assert.equal(grokCalls, 1);

  const second = await service.optimizeDepthChart(viewer, { strategy: "balanced", version: 1 }, deps);
  assert.equal(second.ok, true);
  assert.equal(second.body.source, "cache");
  assert.equal(grokCalls, 1);
  assert.equal(repo.runs.some((r) => r.cacheHit === true), true);
});

test("Test 14: rate limit blocks 6th attempt in 60m and 16th in 24h with 429 Retry-After; cache and deterministicOnly do not count", async () => {
  const { repository, service, deterministic, roster } = loadOptimizerStack();
  const repo = new repository.InMemoryDepthChartRepository();
  const rows = buildFixtureRoster();
  const players = roster.normalizeRoster(rows, 100);
  const detSlots = deterministic.buildDeterministicDepthChart(players, "balanced");

  const baseNow = 1_700_000_000_000;
  let currentNow = baseNow;

  const viewer = {
    discordUserId: "u-rl",
    teamKey: 100,
    displayName: "Coach RL",
    teamName: "Ohio State",
    readOnly: false,
    isCommissionerPreview: false,
  };

  const callGrok = async () => ({
    content: JSON.stringify({ slots: detSlots, rationale: [], summary: "Fast team." }),
    model: "grok-3-latest",
    promptTokens: 50,
    completionTokens: 20,
  });

  const deps = {
    repository: repo,
    fetchTeamRoster: async () => ({ rows, teamName: "Ohio State" }),
    getActiveSeason: async () => ({ dynastyId: "default", seasonNumber: 1, seasonYear: 2026 }),
    callGrok,
    now: () => currentNow,
  };

  /* 5 attempts in 60 minutes succeed */
  let version = 0;
  for (let i = 0; i < 5; i += 1) {
    currentNow = baseNow + i * 60_000;
    const res = await service.optimizeDepthChart(
      viewer,
      { strategy: "balanced", forceRegenerate: true, version },
      deps,
    );
    assert.equal(res.ok, true);
    version = res.body.version;
  }

  /* 6th attempt in 60 minutes returns 429 with Retry-After */
  currentNow = baseNow + 6 * 60_000;
  const sixth = await service.optimizeDepthChart(
    viewer,
    { strategy: "balanced", forceRegenerate: true, version },
    deps,
  );
  assert.equal(sixth.ok, false);
  assert.equal(sixth.status, 429);
  assert.ok(Number(sixth.headers["Retry-After"]) > 0);
  assert.ok(sixth.body.deterministic.slots);

  /* deterministicOnly still succeeds and does not count */
  const detRes = await service.optimizeDepthChart(
    viewer,
    { strategy: "speed_is_king", deterministicOnly: true, version },
    deps,
  );
  assert.equal(detRes.ok, true);
  assert.equal(detRes.body.source, "deterministic");
  version = detRes.body.version;

  /* 10 more attempts spread across later hours reach 15/day, then 16th returns 429 */
  for (let h = 2; h <= 3; h += 1) {
    for (let i = 0; i < 5; i += 1) {
      currentNow = baseNow + h * 3_700_000 + i * 60_000;
      const res = await service.optimizeDepthChart(
        viewer,
        { strategy: "balanced", forceRegenerate: true, version },
        deps,
      );
      assert.equal(res.ok, true);
      version = res.body.version;
    }
  }

  currentNow = baseNow + 5 * 3_700_000;
  const sixteenth = await service.optimizeDepthChart(
    viewer,
    { strategy: "balanced", forceRegenerate: true, version },
    deps,
  );
  assert.equal(sixteenth.ok, false);
  assert.equal(sixteenth.status, 429);
  assert.ok(Number(sixteenth.headers["Retry-After"]) > 0);
});
