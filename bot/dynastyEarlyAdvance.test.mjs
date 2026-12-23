import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function setup({ played = true, syncAgeMinutes = 30, periodId = 8, startHoursAgo = 25, newDeadline = false, syncStatus = "ok", syncKind = "light", scheduleVersion = 7, allReadyHoursAgo } = {}) {
  const now = Date.now();
  const deadline = new Date(now - 60 * 60 * 1000).toISOString();
  const response = {
    league_id: 123,
    data_version: 7,
    period: { id: 8, season: 2033, season_text: "2033 Wk 1" },
    data: [
      { user_id: 1, user_name: "Coach", team_key: 10, opponent: "Opponent" },
      { user_id: 2, user_name: "Bye coach", team_key: 20, opponent: "Bye" },
    ],
  };
  const snapshot = { response, periodDisplayName: "Week 0" };
  const schedule = {
    league_id: 123, season: 2033, data_version: scheduleVersion,
    data: [{
      week: 1, displayed_week: "Week 0", played,
      home: { team_key: 10 }, away: { team_key: 30 },
    }],
  };
  const notices = new Map();
  const sentAtMap = new Map();
  if (allReadyHoursAgo !== undefined) {
    notices.set("all-ready", "sent");
    sentAtMap.set("all-ready", new Date(now - allReadyHoursAgo * 60 * 60 * 1000).toISOString());
  }
  const sent = [];
  const proposedDeadlines = [];
  const store = {
    ensureDeadline: async (_league, _period, proposed) => {
      proposedDeadlines.push(proposed);
      return newDeadline ? proposed : deadline;
    },
    claimNotification: async (_league, _period, key) => {
      if (notices.has(key)) return false;
      notices.set(key, "claimed");
      return true;
    },
    completeNotification: async (_league, _period, key) => { notices.set(key, "sent"); sentAtMap.set(key, new Date(now).toISOString()); },
    releaseNotification: async (_league, _period, key) => { notices.delete(key); sentAtMap.delete(key); },
    notificationSent: async (_league, _period, key) => notices.get(key) === "sent",
    getNotificationSentAt: async (_league, _period, key) => sentAtMap.get(key),
  };
  const api = {
    getLeague: async () => ({
      league_id: 123, data_version: 7,
      data: { current_period: { id: periodId, season: 2033 } },
    }),
    listSchedule: async () => schedule,
    listSyncRuns: async () => ({
      league_id: 123, data_version: 7,
      data: [{
        kind: syncKind, status: syncStatus,
        started_at: new Date(now - syncAgeMinutes * 60 * 1000).toISOString(),
        finished_at: new Date(now - (syncAgeMinutes - 1) * 60 * 1000).toISOString(),
      }],
    }),
  };
  const members = new Map([
    ["commissioner-1", { id: "commissioner-1", user: { bot: false }, send: async (message) => sent.push({ dm: "commissioner-1", message }) }],
    ["commissioner-2", { id: "commissioner-2", user: { bot: false }, send: async (message) => sent.push({ dm: "commissioner-2", message }) }],
  ]);
  const client = {
    guilds: { fetch: async () => ({
      members: { fetch: async () => {} },
      roles: { fetch: async () => ({ members: { filter: () => members } }) },
    }) },
  };
  const source = readFileSync(new URL("./dynastyEarlyAdvance.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const exports = {};
  const deps = {
    "@/bot/channels": { fetchSendableTextChannel: async () => ({ send: async (message) => sent.push({ announcement: message }) }) },
    "@/bot/config": {
      getAnnounceChannelId: () => "channel",
      getGuildId: () => "guild",
      getLeagueConfig: () => ({ leagueRoleId: "league-role", commissionerRoleId: "commissioner-role" }),
    },
    "@/bot/dynastyMembers": (() => {
      const mSource = readFileSync(new URL("./dynastyMembers.ts", import.meta.url), "utf8");
      const mCompiled = ts.transpileModule(mSource, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
      }).outputText;
      const mExports = {};
      vm.runInNewContext(`(function(exports, require) {${mCompiled}\n})`, { console })(mExports, (n) => {
        if (n === "@/lib/dynasty/coachName") {
          const cnSource = readFileSync(new URL("../lib/dynasty/coachName.ts", import.meta.url), "utf8");
          const cnCompiled = ts.transpileModule(cnSource, {
            compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
          }).outputText;
          const cnExports = {};
          vm.runInNewContext(`(function(exports, require) {${cnCompiled}\n})`, { console })(cnExports, () => {
            throw new Error("Unexpected dependency in coachName");
          });
          return cnExports;
        }
        throw new Error("Unexpected dependency in dynastyMembers");
      });
      return mExports;
    })(),
    "@/bot/dynastyStatus": { getDynastyApiClient: () => api },
    "@/bot/dynastyWeekSync": { getApiPeriodKey: () => "123:2033:8" },
    "@/bot/logger": { logError: () => {}, logWarn: () => {} },
    "@/bot/store/dynastyAdvanceStore": { getDynastyAdvanceStore: () => store },
    "@/bot/store/readyStore": { getReadyStore: () => ({
      getWeekState: async () => ({
        isGameWeek: true, apiPeriodKey: "123:2033:8",
        advancedAt: new Date(now - startHoursAgo * 60 * 60 * 1000).toISOString(),
      }),
    }) },
    "@/bot/time": { MS_PER_HOUR: 60 * 60 * 1000 },
    "@/bot/ui/weekDeadline": { formatDeadline: (value) => value },
  };
  const helperSource = readFileSync(new URL("./commissionerNotifications.ts", import.meta.url), "utf8");
  const helperCompiled = ts.transpileModule(helperSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const helperExports = {};
  vm.runInNewContext(`(function(exports, require) {${helperCompiled}\n})`, { console })(helperExports, (name) => {
    if (name in deps) return deps[name];
    throw new Error(`Unexpected dependency: ${name}`);
  });
  deps["@/bot/commissionerNotifications"] = helperExports;
  vm.runInNewContext(`(function(exports, require) {${compiled}\n})`, { console })(exports, (name) => {
    if (name in deps) return deps[name];
    throw new Error(`Unexpected dependency: ${name}`);
  });
  return { module: exports, snapshot, schedule, client, sent, members, proposedDeadlines, now };
}

test("played detection requires a completed current-week game or explicit bye for each member", () => {
  const { module, snapshot, schedule } = setup();
  assert.equal(module.allMemberGamesPlayed(snapshot.response, "Week 0", schedule), true);
  schedule.data[0].played = false;
  assert.equal(module.allMemberGamesPlayed(snapshot.response, "Week 0", schedule), false);
  schedule.data[0].played = true;
  schedule.data[0].displayed_week = "Week 1";
  assert.equal(module.allMemberGamesPlayed(snapshot.response, "Week 0", schedule), false);
});

test("new deadlines are 24 hours after week start or immediate if already past", async () => {
  const early = setup({ startHoursAgo: 12, newDeadline: true });
  await early.module.processDynastyEarlyAdvance(early.client, early.snapshot);
  assert.ok(Math.abs(Date.parse(early.proposedDeadlines[0]) - (early.now + 12 * 60 * 60 * 1000)) < 1000);
  assert.equal(early.sent.filter((item) => item.dm).length, 0);

  const late = setup({ startHoursAgo: 25, newDeadline: true });
  await late.module.processDynastyEarlyAdvance(late.client, late.snapshot);
  assert.ok(Math.abs(Date.parse(late.proposedDeadlines[0]) - late.now) < 1000);
  assert.equal(late.sent.filter((item) => item.dm).length, 0);
});

test("announces once and DMs every commissioner after a newer API sync", async () => {
  const { module, snapshot, client, sent } = setup();
  await module.processDynastyEarlyAdvance(client, snapshot);
  await module.processDynastyEarlyAdvance(client, snapshot);
  assert.equal(sent.filter((item) => item.announcement).length, 1);
  assert.deepEqual(sent.filter((item) => item.dm).map((item) => item.dm), ["commissioner-1", "commissioner-2"]);
});

test("retries a failed commissioner DM without repeating successful messages", async () => {
  const example = setup();
  const first = example.members.get("commissioner-1");
  first.send = async () => { throw new Error("DMs disabled"); };
  await example.module.processDynastyEarlyAdvance(example.client, example.snapshot);
  assert.deepEqual(example.sent.filter((item) => item.dm).map((item) => item.dm), ["commissioner-2"]);
  first.send = async (message) => example.sent.push({ dm: first.id, message });
  await example.module.processDynastyEarlyAdvance(example.client, example.snapshot);
  assert.deepEqual(example.sent.filter((item) => item.dm).map((item) => item.dm), ["commissioner-2", "commissioner-1"]);
  assert.equal(example.sent.filter((item) => item.announcement).length, 1);
});

test("does not DM before a post-deadline sync, or announce for unplayed or changed weeks", async () => {
  const stale = setup({ syncAgeMinutes: 90 });
  await stale.module.processDynastyEarlyAdvance(stale.client, stale.snapshot);
  assert.equal(stale.sent.filter((item) => item.announcement).length, 1);
  assert.equal(stale.sent.filter((item) => item.dm).length, 0);

  for (const options of [{ played: false }, { periodId: 9 }, { scheduleVersion: 8 }]) {
    const example = setup(options);
    await example.module.processDynastyEarlyAdvance(example.client, example.snapshot);
    assert.equal(example.sent.length, 0);
  }
  for (const options of [{ syncStatus: "failed" }, { syncKind: "grades" }]) {
    const example = setup(options);
    await example.module.processDynastyEarlyAdvance(example.client, example.snapshot);
    assert.equal(example.sent.filter((item) => item.dm).length, 0);
  }
});

test("early-advance announcement is silent (no role mention, no @everyone, allowedMentions.parse = [])", async () => {
  const { module, snapshot, client, sent } = setup();
  await module.processDynastyEarlyAdvance(client, snapshot);
  const ann = sent.find((item) => item.announcement)?.announcement;
  assert.ok(ann);
  assert.doesNotMatch(ann.content, /<@&|@everyone/);
  assert.match(ann.content, /^All member games are complete\. The new advance deadline is /);
  assert.deepEqual(JSON.parse(JSON.stringify(ann.allowedMentions)), { parse: [] });
});

test("deduplicates Commissioner DM against all-ready within 6h, then allows follow-up after >= 6h", async () => {
  const recent = setup({ allReadyHoursAgo: 2 });
  await recent.module.processDynastyEarlyAdvance(recent.client, recent.snapshot);
  assert.equal(recent.sent.filter((item) => item.announcement).length, 1);
  assert.equal(recent.sent.filter((item) => item.dm).length, 0);

  const stale = setup({ allReadyHoursAgo: 6.5 });
  await stale.module.processDynastyEarlyAdvance(stale.client, stale.snapshot);
  assert.equal(stale.sent.filter((item) => item.dm).length, 2);
});
