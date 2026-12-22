import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function loadModule(path, dependencies) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(`(function(exports, require) {${compiled}\n})`, { console })(exports, (name) => {
    if (name in dependencies) return dependencies[name];
    throw new Error(`Unexpected dependency: ${name}`);
  });
  return exports;
}

function makeSummary() {
  return {
    dynastyId: "test",
    weekNumber: 3,
    weekName: "Week 2",
    isGameWeek: false,
    phase: "READY_CHECK",
    entries: [
      { team: { id: "team-iowa", name: "Iowa", readyStatus: "NOT_READY" }, status: "NOT_READY" },
      { team: { id: "team-indiana", name: "Indiana", readyStatus: "NOT_READY" }, status: "NOT_READY" },
    ],
    readyCount: 0,
    totalCount: 2,
    requiredCount: 2,
    canAdvance: false,
  };
}

function makeResponse(data = [
  { team_name: "Iowa", ready_to_advance: true, captured_at: "2026-12-22T12:00:00.000Z" },
  { team_name: "Indiana", ready_to_advance: false, captured_at: "2026-12-22T12:00:00.000Z" },
]) {
  return {
    league_id: 123,
    data_version: 7,
    period: { id: 8, season: 2027, season_text: "2027 Wk 5", first_seen_at: "", last_seen_at: "" },
    data,
  };
}

function loadDynastyStatus({ apiKey = "test-key", listMembers, store = makeSummary() } = {}) {
  const warnings = [];
  class MockDynastyClient {
    async listMembers() {
      return listMembers ? listMembers() : makeResponse();
    }
  }
  const loadedModule = loadModule("./dynastyStatus.ts", {
    "cfb27-dynasty": { DynastyClient: MockDynastyClient },
    "@/bot/config": { getDynastyApiKey: () => apiKey },
    "@/bot/gameSchedule": {
      earlyAdvanceTime: () => undefined,
      isCompleteGameSchedule: () => false,
    },
    "@/bot/logger": { logWarn: (...args) => warnings.push(args) },
    "@/bot/store/readyStore": { getReadyStore: () => ({ getReadySummary: async () => store }) },
    "@/bot/store/teamNaming": {
      normalizeTeamName: (name) => name.trim().replace(/\s+/g, " "),
    },
  });
  return { ...loadedModule, warnings, store };
}

test("in-game readiness maps one-to-one by team name and recalculates the ready count", () => {
  const { applyDynastyMembers } = loadDynastyStatus({});
  const result = applyDynastyMembers(makeSummary(), makeResponse());

  assert.equal(result.statusSource, "dynasty_api");
  assert.equal(result.statusPeriod, "2027 Wk 5");
  assert.equal(result.statusCapturedAt, "2026-12-22T12:00:00.000Z");
  assert.deepEqual(result.entries.map((entry) => entry.status), ["READY", "NOT_READY"]);
  assert.deepEqual(result.entries.map((entry) => entry.team.readyStatus), ["READY", "NOT_READY"]);
  assert.equal(result.readyCount, 1);
  assert.equal(result.canAdvance, false);
});

test("an ambiguous or incomplete team mapping rejects the API snapshot", () => {
  const { applyDynastyMembers } = loadDynastyStatus({});
  const unmatched = makeResponse([
    { team_name: "Iowa", ready_to_advance: true, captured_at: "2026-12-22T12:00:00.000Z" },
    { team_name: "Unknown", ready_to_advance: true, captured_at: "2026-12-22T12:00:00.000Z" },
  ]);
  assert.equal(applyDynastyMembers(makeSummary(), unmatched), undefined);

  const duplicate = makeResponse([
    { team_name: "Iowa", ready_to_advance: true, captured_at: "2026-12-22T12:00:00.000Z" },
    { team_name: "iowa", ready_to_advance: false, captured_at: "2026-12-22T12:00:00.000Z" },
  ]);
  assert.equal(applyDynastyMembers(makeSummary(), duplicate), undefined);
});

test("missing API credentials use the Discord summary and explain the fallback", async () => {
  const setup = loadDynastyStatus({ apiKey: "" });
  const result = await setup.getDynastyReadySummary();

  assert.equal(result.statusSource, "discord");
  assert.equal(result.statusSourceNote, "Dynasty API key not configured");
  assert.equal(result.entries[0].status, "NOT_READY");
});

test("API errors are logged and fall back to Discord readiness", async () => {
  const setup = loadDynastyStatus({
    listMembers: async () => {
      throw new Error("offline");
    },
  });
  const result = await setup.getDynastyReadySummary();

  assert.equal(result.statusSource, "discord");
  assert.equal(result.statusSourceNote, "Dynasty API unavailable");
  assert.equal(result.entries[0].status, "NOT_READY");
  assert.equal(setup.warnings.length, 1);
});
