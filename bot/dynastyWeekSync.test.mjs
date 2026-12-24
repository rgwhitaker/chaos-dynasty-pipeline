import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const weekNames = [
  "Preseason",
  ...Array.from({ length: 16 }, (_, index) => `Week ${index}`),
  "Conference Championships",
  "Bowl Week 1",
  "Bowl Week 2",
  "Bowl Week 3",
  "National Championship",
  "End of Season Recap",
  "Players Leaving",
  "Offseason Recruiting Week 1",
  "Offseason Recruiting Week 2",
  "Offseason Recruiting Week 3",
  "Offseason Recruiting Week 4",
  "National Signing Day",
  "Training Results",
  "Offseason",
];

function loadWeekSync({ syncResult, announceChannelId = "announce-channel" } = {}) {
  const source = readFileSync(new URL("./dynastyWeekSync.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const exports = {};
  const calls = { sync: [], sent: [], errors: [], warnings: [], logs: [] };
  const channel = {
    send: async (message) => calls.sent.push(message),
  };
  const store = {
    syncWeekFromApi: async (periodKey, weekNumber) => {
      calls.sync.push({ periodKey, weekNumber });
      return syncResult;
    },
  };

  vm.runInNewContext(`(function(exports, require) {${compiled}\n})`, { console })(exports, (name) => {
    if (name === "@/bot/channels") {
      return { fetchSendableTextChannel: async () => channel };
    }
    if (name === "@/bot/config") {
      return {
        getAnnounceChannelId: () => announceChannelId,
        getLeagueConfig: () => ({ leagueRoleId: "league-role" }),
      };
    }
    if (name === "@/bot/logger") {
      return {
        logBot: (...args) => calls.logs.push(args),
        logError: (...args) => calls.errors.push(args),
        logWarn: (...args) => calls.warnings.push(args),
      };
    }
    if (name === "@/bot/store/readyStore") return { getReadyStore: () => store };
    if (name === "@/bot/ui/weekDeadline") {
      return { formatDeadline: (deadline) => deadline ? "tomorrow" : undefined };
    }
    if (name === "@/lib/season/labels") {
      const compile = (rel) => ts.transpileModule(readFileSync(new URL(rel, import.meta.url), "utf8"), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
      }).outputText;
      const wrap = (code) => "(function(exports, require) {" + code + "\n})";
      const wsMod = {};
      vm.runInNewContext(wrap(compile("../lib/weekSchedule.ts")), { console })(wsMod, () => {});
      const labelsMod = {};
      vm.runInNewContext(wrap(compile("../lib/season/labels.ts")), { console })(
        labelsMod,
        (dep) => (dep === "@/lib/weekSchedule" ? wsMod : {}),
      );
      return labelsMod;
    }
    if (name === "@/lib/weekSchedule") {
      return {
        findWeekIndexByName: (name) => weekNames.findIndex(
          (week) => week.toLowerCase() === name.toLowerCase(),
        ),
        getWeekName: (index) => weekNames[index] ?? `Week ${index}`,
      };
    }
    throw new Error(`Unexpected dependency: ${name}`);
  });
  return { module: exports, calls };
}

const snapshot = {
  response: {
    league_id: 123,
    period: { id: 8, season: 2027, season_text: "2027 Wk 5" },
  },
};

test("API period labels map to the in-bot schedule without guessing unknown periods", () => {
  const { module } = loadWeekSync();
  assert.equal(module.getWeekIndexFromApiPeriod(snapshot.response.period), 5);
  assert.equal(
    module.getWeekIndexFromApiPeriod({ season: 2027, season_text: "2027 Wk 1" }),
    1,
  );
  assert.equal(module.getApiPeriodDisplayName({ season: 2027, season_text: "2027 Wk 1" }), "Week 0");
  assert.equal(module.getApiPeriodDisplayName(snapshot.response.period), "Week 4");
  assert.equal(
    module.getWeekIndexFromApiPeriod({ season: 2027, season_text: "2027 Offseason X" }),
    undefined,
  );
});

test("first API period synchronizes the calendar silently", async () => {
  const { module, calls } = loadWeekSync({
    syncResult: {
      initialized: true,
      changed: false,
      previousWeekNumber: 0,
      weekState: { weekName: "Week 4" },
    },
  });
  await module.syncDynastyWeekFromSnapshot({}, snapshot);

  assert.deepEqual(calls.sync, [{ periodKey: "123:2027:8", weekNumber: 5 }]);
  assert.equal(calls.sent.length, 0);
});

test("a changed API period synchronizes without posting directly", async () => {
  const { module, calls } = loadWeekSync({
    syncResult: {
      initialized: false,
      changed: true,
      previousWeekNumber: 4,
      weekState: { weekName: "Week 4", deadline: "2026-12-24T12:00:00Z" },
    },
  });
  await module.syncDynastyWeekFromSnapshot({}, snapshot);

  assert.equal(calls.sent.length, 0);
  assert.equal(calls.logs.length, 1);
});

test("preseason API period labels map to Preseason", () => {
  const { module } = loadWeekSync();
  for (const season_text of [
    "2026 PRE Wk 1",
    "2026 PRE Wk 2",
    "2026 Preseason",
    "2026 PRE",
    "2026 pre wk 3",
    "2026  PRE   Wk  1 ",
    "2026 Pre-Season",
    "2026 PRESEASON WEEK 2",
    "2026: PRE Wk 1",
  ]) {
    assert.equal(module.getWeekIndexFromApiPeriod({ season: 2026, season_text }), 0, season_text);
  }
  assert.equal(module.getApiPeriodDisplayName({ season: 2026, season_text: "2026 PRE Wk 1" }), "Preseason Setup");
});

test("numbered and unknown API period labels keep their existing mapping", () => {
  const { module } = loadWeekSync();
  assert.equal(module.getWeekIndexFromApiPeriod({ season: 2027, season_text: "2027 Wk 1" }), 1);
  assert.equal(module.getWeekIndexFromApiPeriod({ season: 2027, season_text: "2027 Wk 16" }), 16);
  assert.equal(module.getWeekIndexFromApiPeriod({ season: 2027, season_text: "2027 Offseason X" }), undefined);
  assert.equal(module.getWeekIndexFromApiPeriod({ season: 2027, season_text: "2027 PREVIEW" }), undefined);
  assert.equal(module.getWeekIndexFromApiPeriod({ season: 2027, season_text: "2027 Preseason Bowl" }), undefined);
});

const preseasonSnapshot = (season_text, id = 1) => ({
  response: { league_id: 123, period: { id, season: 2026, season_text } },
});

test("a preseason API period synchronizes the calendar to Preseason without warning", async () => {
  const { module, calls } = loadWeekSync({
    syncResult: {
      initialized: true,
      changed: false,
      previousWeekNumber: 0,
      weekState: { weekName: "Preseason" },
    },
  });
  await module.syncDynastyWeekFromSnapshot({}, preseasonSnapshot("2026 PRE Wk 1"));

  assert.deepEqual(calls.sync, [{ periodKey: "123:2026:1", weekNumber: 0 }]);
  assert.equal(calls.warnings.length, 0);
});

test("an unmatched API period warns once per label until a period matches again", async () => {
  const { module, calls } = loadWeekSync({
    syncResult: {
      initialized: false,
      changed: false,
      previousWeekNumber: 0,
      weekState: { weekName: "Preseason" },
    },
  });
  const sync = (season_text) => module.syncDynastyWeekFromSnapshot({}, preseasonSnapshot(season_text));

  await sync("2026 Offseason X");
  await sync("2026 Offseason X");
  assert.equal(calls.warnings.length, 1);
  await sync("2026 Offseason Y");
  await sync("2026 Offseason Y");
  assert.equal(calls.warnings.length, 2);

  await sync("2026 PRE Wk 1");
  assert.equal(calls.warnings.length, 2);
  assert.equal(calls.sync.length, 1);

  await sync("2026 Offseason Y");
  assert.equal(calls.warnings.length, 3);
  assert.equal(calls.sync.length, 1);
  assert.match(calls.warnings[0][0], /"2026 Offseason X" does not match/);
});

test("regular season prefixed labels map to the corresponding game week", () => {
  const { module } = loadWeekSync();
  assert.equal(module.getWeekIndexFromApiPeriod({ season: 2027, season_text: "2027 REG Wk 5" }), 5);
  assert.equal(module.getWeekIndexFromApiPeriod({ season: 2027, season_text: "2027 REG Week 5" }), 5);
  assert.equal(module.getWeekIndexFromApiPeriod({ season: 2027, season_text: "2027 Regular Season Wk 5" }), 5);
  assert.equal(module.getWeekIndexFromApiPeriod({ season: 2027, season_text: "2027 REG Wk 1" }), 1);
  assert.equal(module.getWeekIndexFromApiPeriod({ season: 2027, season_text: "2027 REG Wk 99" }), undefined);
});

test("conference championship, national championship, and named bowl week labels map accurately", () => {
  const { module } = loadWeekSync();
  assert.equal(module.getWeekIndexFromApiPeriod({ season: 2027, season_text: "2027 Conference Championship" }), 17);
  assert.equal(module.getWeekIndexFromApiPeriod({ season: 2027, season_text: "2027 CCG" }), 17);
  assert.equal(module.getWeekIndexFromApiPeriod({ season: 2027, season_text: "2027 Conf Champ" }), 17);
  assert.equal(module.getWeekIndexFromApiPeriod({ season: 2027, season_text: "2027 POST CCG" }), 17);
  assert.equal(module.getWeekIndexFromApiPeriod({ season: 2027, season_text: "2027 National Championship" }), 21);
  assert.equal(module.getWeekIndexFromApiPeriod({ season: 2027, season_text: "2027 Bowl Week 2" }), 19);
});

test("bare POST Wk N and unknown labels intentionally return undefined", () => {
  const { module } = loadWeekSync();
  assert.equal(module.getWeekIndexFromApiPeriod({ season: 2027, season_text: "2027 POST Wk 1" }), undefined);
  assert.equal(module.getWeekIndexFromApiPeriod({ season: 2027, season_text: "2027 Postseason Week 2" }), undefined);
  assert.equal(module.getWeekIndexFromApiPeriod({ season: 2027, season_text: "2027 PREVIEW" }), undefined);
  assert.equal(module.getWeekIndexFromApiPeriod({ season: 2027, season_text: "2027 Preseason Bowl" }), undefined);
});
