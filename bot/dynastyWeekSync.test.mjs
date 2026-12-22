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

test("a changed API period sends the configured league ping and deadline", async () => {
  const { module, calls } = loadWeekSync({
    syncResult: {
      initialized: false,
      changed: true,
      previousWeekNumber: 4,
      weekState: { weekName: "Week 4", deadline: "2026-12-24T12:00:00Z" },
    },
  });
  await module.syncDynastyWeekFromSnapshot({}, snapshot);

  assert.equal(calls.sent.length, 1);
  assert.equal(calls.sent[0].content.split("\n")[0], "<@&league-role>");
  assert.match(calls.sent[0].content, /Week 3 → Week 4/);
  assert.match(calls.sent[0].content, /Deadline: tomorrow/);
  assert.deepEqual(JSON.parse(JSON.stringify(calls.sent[0].allowedMentions)), {
    roles: ["league-role"],
  });
});
