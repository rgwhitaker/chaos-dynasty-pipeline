import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function setup({ played = true, syncAgeMinutes = 30, periodId = 8, startHoursAgo = 25, newDeadline = false, syncStatus = "ok", syncKind = "light", scheduleVersion = 7, allReadyHoursAgo, membersData, games, links } = {}) {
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
  if (membersData) response.data = membersData;
  const snapshot = { response, periodDisplayName: "Week 0", links: links ?? [] };
  const schedule = {
    league_id: 123, season: 2033, data_version: scheduleVersion,
    data: [{
      week: 1, displayed_week: "Week 0", played,
      home: { team_key: 10 }, away: { team_key: 30 },
    }],
  };
  if (games) schedule.data = games;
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
  return { module: exports, snapshot, schedule, client, sent, members, proposedDeadlines, now, api };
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

  // One unplayed CPU game before 24 hours, a changed period, or a changed schedule version: no early advance.
  for (const options of [{ played: false, startHoursAgo: 12 }, { periodId: 9 }, { scheduleVersion: 8 }]) {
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

// =========================================
// 24 hour rule: one CPU game left
// =========================================

const cpuLeagueMembers = [
  { user_id: 1, user_name: "coachone", team_key: 10, team_name: "Ohio State", opponent: "Texas" },
  { user_id: 2, user_name: "coachtwo", team_key: 20, team_name: "Georgia", opponent: "Alabama" },
  { user_id: 3, user_name: "coachthree", team_key: 30, team_name: "Michigan", opponent: "Bye" },
];
const game = (key, homeKey, homeName, awayKey, awayName, played) => ({
  key, week: 1, displayed_week: "Week 0", played,
  home: { team_key: homeKey, team: homeName }, away: { team_key: awayKey, team: awayName },
});
const oneCpuLeft = () => [
  game(1, 10, "Ohio State", 40, "Texas", false),
  game(2, 50, "Alabama", 20, "Georgia", true),
];
const links = [{ discordUserId: "d1", leagueId: 123, memberUserId: 1, teamKey: 10, displayName: "Rob" }];

test("classifyRemainingMemberGames separates all played, one CPU game left, PvP, and multiple games left", () => {
  const { module, snapshot, schedule } = setup({ membersData: cpuLeagueMembers, games: oneCpuLeft() });
  const classify = () => module.classifyRemainingMemberGames(snapshot.response, "Week 0", schedule);
  let state = classify();
  assert.equal(state.allPlayed, false);
  assert.equal(state.singleCpuGameLeft, true);
  assert.equal(state.remainingCpuGame.member.user_id, 1);
  assert.equal(state.remainingCpuGame.teamName, "Ohio State");
  assert.equal(state.remainingCpuGame.opponentName, "Texas");

  schedule.data[0].played = true;
  state = classify();
  assert.equal(state.allPlayed, true);
  assert.equal(state.singleCpuGameLeft, false);

  // One PvP game left between two active human coaches is not a CPU game.
  const pvp = setup({
    membersData: cpuLeagueMembers.slice(0, 2),
    games: [game(3, 10, "Ohio State", 20, "Georgia", false)],
  });
  state = pvp.module.classifyRemainingMemberGames(pvp.snapshot.response, "Week 0", pvp.schedule);
  assert.equal(state.singleCpuGameLeft, false);
  assert.equal(state.allPlayed, false);
  assert.equal(state.unplayedGames, 1);

  const two = setup({
    membersData: cpuLeagueMembers,
    games: [game(1, 10, "Ohio State", 40, "Texas", false), game(2, 50, "Alabama", 20, "Georgia", false)],
  });
  state = two.module.classifyRemainingMemberGames(two.snapshot.response, "Week 0", two.schedule);
  assert.equal(state.singleCpuGameLeft, false);
  assert.equal(state.unplayedGames, 2);

  // Safety checks: mismatched season or a coach with no scheduled game.
  schedule.data[0].played = false;
  schedule.season = 2034;
  assert.equal(classify().singleCpuGameLeft, false);
  schedule.season = 2033;
  schedule.data.pop();
  assert.equal(classify().singleCpuGameLeft, false);
});

test("24h reached with one CPU game left announces the forced win and DMs the commissioner", async () => {
  const ex = setup({ membersData: cpuLeagueMembers, games: oneCpuLeft(), links, startHoursAgo: 25 });
  await ex.module.processDynastyEarlyAdvance(ex.client, ex.snapshot);
  const anns = ex.sent.filter((item) => item.announcement);
  assert.equal(anns.length, 1);
  assert.match(anns[0].announcement.content, /24 hours into Week 0 with only one CPU game left: Rob \(Ohio State\) vs Texas/);
  assert.match(anns[0].announcement.content, /forced win/);
  assert.match(anns[0].announcement.content, /injuries off/);
  assert.doesNotMatch(anns[0].announcement.content, /<@&|@everyone|\u2014|-{2}/);
  assert.deepEqual(JSON.parse(JSON.stringify(anns[0].announcement.allowedMentions)), { parse: [] });
  assert.ok(Math.abs(Date.parse(ex.proposedDeadlines[0]) - ex.now) < 1000);

  await ex.module.processDynastyEarlyAdvance(ex.client, ex.snapshot);
  assert.equal(ex.sent.filter((item) => item.announcement).length, 1);
  const dms = ex.sent.filter((item) => item.dm);
  assert.deepEqual(dms.map((item) => item.dm), ["commissioner-1", "commissioner-2"]);
  assert.match(dms[0].message, /give Rob \(Ohio State\) a forced win over Texas/);
  assert.match(dms[0].message, /force the Week 0 advance with injuries off/);
  assert.doesNotMatch(dms[0].message, /\u2014|-{2}/);
});

test("falls back to the gamertag when no preferred display name is linked", async () => {
  const ex = setup({ membersData: cpuLeagueMembers, games: oneCpuLeft(), startHoursAgo: 25 });
  await ex.module.processDynastyEarlyAdvance(ex.client, ex.snapshot);
  const ann = ex.sent.find((item) => item.announcement)?.announcement;
  assert.match(ann.content, /coachone \(Ohio State\) vs Texas/);
});

test("under 24h with one CPU game left does not trigger early advance", async () => {
  const ex = setup({ membersData: cpuLeagueMembers, games: oneCpuLeft(), links, startHoursAgo: 12, newDeadline: true });
  await ex.module.processDynastyEarlyAdvance(ex.client, ex.snapshot);
  assert.equal(ex.sent.length, 0);
  assert.equal(ex.proposedDeadlines.length, 0);
});

test("24h reached with one PvP game left does not trigger early advance", async () => {
  const ex = setup({
    membersData: cpuLeagueMembers.slice(0, 2),
    games: [game(3, 10, "Ohio State", 20, "Georgia", false)],
    startHoursAgo: 30,
  });
  await ex.module.processDynastyEarlyAdvance(ex.client, ex.snapshot);
  assert.equal(ex.sent.length, 0);
  assert.equal(ex.proposedDeadlines.length, 0);
});

test("24h reached with two CPU games left does not trigger early advance", async () => {
  const ex = setup({
    membersData: cpuLeagueMembers,
    games: [game(1, 10, "Ohio State", 40, "Texas", false), game(2, 50, "Alabama", 20, "Georgia", false)],
    startHoursAgo: 30,
  });
  await ex.module.processDynastyEarlyAdvance(ex.client, ex.snapshot);
  assert.equal(ex.sent.length, 0);
  assert.equal(ex.proposedDeadlines.length, 0);
});

test("all games played before 24h still triggers the existing early advance", async () => {
  const ex = setup({ membersData: cpuLeagueMembers, games: oneCpuLeft().map((g) => ({ ...g, played: true })), startHoursAgo: 5, newDeadline: true });
  await ex.module.processDynastyEarlyAdvance(ex.client, ex.snapshot);
  const ann = ex.sent.find((item) => item.announcement)?.announcement;
  assert.match(ann.content, /^All member games are complete\. The new advance deadline is /);
  assert.ok(Math.abs(Date.parse(ex.proposedDeadlines[0]) - (ex.now + 19 * 60 * 60 * 1000)) < 1000);
});

test("coach finishing the last CPU game before the post-deadline sync switches the DM to all games complete", async () => {
  const ex = setup({ membersData: cpuLeagueMembers, games: oneCpuLeft(), links, startHoursAgo: 25, syncAgeMinutes: 90 });
  await ex.module.processDynastyEarlyAdvance(ex.client, ex.snapshot);
  assert.equal(ex.sent.filter((item) => item.announcement).length, 1);
  assert.equal(ex.sent.filter((item) => item.dm).length, 0);

  ex.schedule.data[0].played = true;
  const now = Date.now();
  ex.api.listSyncRuns = async () => ({
    league_id: 123, data_version: 7,
    data: [{ kind: "light", status: "ok", started_at: new Date(now - 5 * 60 * 1000).toISOString(), finished_at: new Date(now - 4 * 60 * 1000).toISOString() }],
  });
  await ex.module.processDynastyEarlyAdvance(ex.client, ex.snapshot);
  const dms = ex.sent.filter((item) => item.dm);
  assert.equal(dms.length, 2);
  assert.match(dms[0].message, /all member games complete; please force the advance\./);
  assert.doesNotMatch(dms[0].message, /forced win/);
});

test("single CPU DM waits for a sync after the early deadline", async () => {
  const ex = setup({ membersData: cpuLeagueMembers, games: oneCpuLeft(), links, startHoursAgo: 25, syncAgeMinutes: 90 });
  await ex.module.processDynastyEarlyAdvance(ex.client, ex.snapshot);
  assert.equal(ex.sent.filter((item) => item.announcement).length, 1);
  assert.equal(ex.sent.filter((item) => item.dm).length, 0);
});
