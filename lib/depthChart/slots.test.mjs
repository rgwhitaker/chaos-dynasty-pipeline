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

function loadDepthChartCore() {
  const metaRules = compileTs(new URL("../blitzRoom/metaRules.ts", import.meta.url), (n) => {
    throw new Error("Unexpected require in metaRules: " + n);
  });
  const scouting = compileTs(new URL("../blitzRoom/scouting.ts", import.meta.url), (n) => {
    if (n === "./metaRules") return metaRules;
    throw new Error("Unexpected require in scouting: " + n);
  });
  const types = compileTs(new URL("./types.ts", import.meta.url), (n) => {
    throw new Error("Unexpected require in types: " + n);
  });
  const slots = compileTs(new URL("./slots.ts", import.meta.url), (n) => {
    if (n === "./types") return types;
    throw new Error("Unexpected require in slots: " + n);
  });
  const roster = compileTs(new URL("./roster.ts", import.meta.url), (n) => {
    if (n === "node:crypto") return crypto;
    if (n === "@/lib/blitzRoom/metaRules") return metaRules;
    if (n === "@/lib/blitzRoom/scouting") return scouting;
    if (n === "./slots") return slots;
    if (n === "./types") return types;
    throw new Error("Unexpected require in roster: " + n);
  });
  const scoring = compileTs(new URL("./scoring.ts", import.meta.url), (n) => {
    if (n === "@/lib/blitzRoom/metaRules") return metaRules;
    if (n === "./slots") return slots;
    if (n === "./types") return types;
    throw new Error("Unexpected require in scoring: " + n);
  });
  const deterministic = compileTs(new URL("./deterministic.ts", import.meta.url), (n) => {
    if (n === "./scoring") return scoring;
    if (n === "./slots") return slots;
    if (n === "./types") return types;
    throw new Error("Unexpected require in deterministic: " + n);
  });
  return { metaRules, types, slots, roster, scoring, deterministic };
}

function makePlayer(overrides) {
  return {
    playerKey: overrides.playerKey,
    name: overrides.name ?? `Player ${overrides.playerKey}`,
    jersey: overrides.jersey ?? 1,
    position: overrides.position,
    archetype: overrides.archetype ?? "Balanced",
    overall: overrides.overall ?? 80,
    classYear: overrides.classYear ?? "JR",
    redshirt: overrides.redshirt ?? "NE",
    redshirted: overrides.redshirt === "CU" || overrides.redshirt === "PR",
    devTrait: overrides.devTrait ?? "Normal",
    injured: overrides.injured ?? false,
    ratings: {
      speed: 85,
      acceleration: 85,
      throwPower: 85,
      kickPower: 85,
      kickAccuracy: 85,
      ...(overrides.ratings ?? {}),
    },
  };
}

test("Test 1: slots defines exactly 32 CFB 27 slots using only live roster codes", () => {
  const { slots } = loadDepthChartCore();
  assert.equal(slots.DEPTH_CHART_SLOTS.length, 32);

  const liveCodes = new Set([
    "QB", "HB", "FB", "WR", "TE", "LT", "LG", "C", "RG", "RT",
    "LEDG", "REDG", "DT", "SAM", "MIKE", "WILL", "CB", "FS", "SS", "K", "P",
  ]);

  const tabCounts = { offense: 0, defense: 0, special_teams: 0, specialists: 0 };
  for (const s of slots.DEPTH_CHART_SLOTS) {
    tabCounts[s.tab] += 1;
    assert.ok(s.depth >= 1 && s.depth <= 5, `Invalid depth for ${s.id}`);
    for (const code of [...s.primaryCodes, ...s.fallbackCodes]) {
      assert.ok(liveCodes.has(code), `Non-live code ${code} in slot ${s.id}`);
    }
  }
  assert.deepEqual(tabCounts, { offense: 10, defense: 9, special_teams: 3, specialists: 10 });
  assert.equal(slots.DEPTH_CHART_SLOT_BY_ID.WR.depth, 5);
  assert.equal(slots.DEPTH_CHART_SLOT_BY_ID.CB.depth, 5);
  assert.equal(slots.DEPTH_CHART_SLOT_BY_ID.HB.depth, 3);
  assert.equal(slots.DEPTH_CHART_SLOT_BY_ID.FB.depth, 1);
  assert.equal(slots.DEPTH_CHART_SLOT_BY_ID.K.depth, 1);
  assert.equal(slots.DEPTH_CHART_SLOT_BY_ID.P.depth, 1);
});

test("Test 2: eligibility blocks K at QB, allows LT at RT as fallback with penalty", () => {
  const { slots, scoring } = loadDepthChartCore();
  const kicker = makePlayer({ playerKey: 1, position: "K", overall: 99 });
  const lt = makePlayer({ playerKey: 2, position: "LT", overall: 85 });
  const rt = makePlayer({ playerKey: 3, position: "RT", overall: 85 });

  assert.equal(slots.isPlayerEligibleForSlot(kicker, slots.DEPTH_CHART_SLOT_BY_ID.QB), false);
  assert.equal(slots.isPrimaryForSlot(lt.position, slots.DEPTH_CHART_SLOT_BY_ID.RT), false);
  assert.equal(slots.isFallbackForSlot(lt.position, slots.DEPTH_CHART_SLOT_BY_ID.RT), true);
  assert.equal(slots.isPlayerEligibleForSlot(lt, slots.DEPTH_CHART_SLOT_BY_ID.RT), true);

  const rtScore = scoring.scorePlayerForSlot(rt, slots.DEPTH_CHART_SLOT_BY_ID.RT, "balanced");
  const ltAtRtScore = scoring.scorePlayerForSlot(lt, slots.DEPTH_CHART_SLOT_BY_ID.RT, "balanced");
  assert.equal(Math.round((rtScore - ltAtRtScore) * 1000) / 1000, 4);
});

test("Test 3: missing FB or SAM team fills FB from HB/TE fallback and SAM from WILL/MIKE", () => {
  const { deterministic } = loadDepthChartCore();
  const roster = [
    makePlayer({ playerKey: 10, position: "HB", overall: 88 }),
    makePlayer({ playerKey: 11, position: "HB", overall: 84 }),
    makePlayer({ playerKey: 12, position: "HB", overall: 80 }),
    makePlayer({ playerKey: 13, position: "HB", overall: 77 }),
    makePlayer({ playerKey: 20, position: "WILL", overall: 87 }),
    makePlayer({ playerKey: 21, position: "WILL", overall: 83 }),
    makePlayer({ playerKey: 22, position: "WILL", overall: 79 }),
    makePlayer({ playerKey: 23, position: "MIKE", overall: 85 }),
    makePlayer({ playerKey: 24, position: "MIKE", overall: 81 }),
    makePlayer({ playerKey: 25, position: "MIKE", overall: 76 }),
  ];

  const chart = deterministic.buildDeterministicDepthChart(roster, "balanced");
  assert.equal(chart.FB.length, 1);
  assert.equal(chart.FB[0], 13);
  assert.equal(chart.SAM.length, 2);
  assert.deepEqual([...chart.SAM], [22, 25]);
});
