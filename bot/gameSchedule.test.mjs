import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as discord from "discord.js";

function load(path, dependencies, globals = {}) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(`(function(exports, require) {${compiled}\n})`, { console, process, ...globals })(
    exports,
    (name) => {
      if (name in dependencies) return dependencies[name];
      throw new Error(`Unexpected dependency: ${name}`);
    },
  );
  return exports;
}

const game = load("./gameSchedule.ts", { "@/bot/time": { MS_PER_HOUR: 3600000 } });
const week = {
  dynastyId: "test", weekNumber: 3, weekName: "Week 2", isGameWeek: true,
  deadline: "2026-01-03T00:00:00.000Z", advancedAt: "2026-01-01T00:00:00.000Z",
  phase: "READY_CHECK",
};
const config = { advanceThreshold: null };
function entry(id, assignment, status = "NOT_READY", updatedAt) {
  return { team: { id }, gameAssignment: assignment, status, updatedAt };
}

test("member games are reciprocal, conflicts are rejected, and changes clear the former opponent", () => {
  const ids = ["a", "b", "c"];
  const pair = game.assignGame({}, ids, "a", "b");
  assert.equal(pair.schedule.a, "b");
  assert.equal(pair.schedule.b, "a");
  assert.throws(() => game.assignGame(pair.schedule, ids, "c", "b"), /already assigned/);
  assert.throws(() => game.assignGame(pair.schedule, ids, "a", "a"), /different registered/);
  const changed = game.assignGame(pair.schedule, ids, "a", "CPU");
  assert.equal(changed.schedule.a, "CPU");
  assert.equal(changed.schedule.b, undefined);
  assert.equal(changed.changedTeamIds.length, 2);
});

test("only a complete, reciprocal schedule with every playing team ready shortens the deadline", () => {
  const readyAt = "2026-01-01T02:00:00.000Z";
  const entries = [
    entry("a", "b", "READY", readyAt),
    entry("b", "a", "READY", readyAt),
    entry("c", "BYE"),
    entry("d", "CPU", "READY", readyAt),
  ];
  const summary = game.buildGameAwareSummary(week, entries, config);
  assert.equal(summary.earlyAdvanceAt, "2026-01-02T00:00:00.000Z");
  assert.equal(summary.deadline, summary.earlyAdvanceAt);
  assert.equal(summary.readyCount, 3);
  assert.equal(summary.totalCount, 3);
  assert.equal(summary.canAdvance, true);

  for (const broken of [
    entries.map((e) => e.team.id === "d" ? entry("d", undefined, "READY") : e),
    entries.map((e) => e.team.id === "b" ? entry("b", "CPU", "READY") : e),
    entries.map((e) => e.team.id === "d" ? entry("d", "CPU") : e),
    entries.map((e) => entry(e.team.id, undefined, "READY")),
  ]) {
    const result = game.buildGameAwareSummary(week, broken, config);
    assert.equal(result.earlyAdvanceAt, undefined);
    assert.equal(result.deadline, week.deadline);
  }
});

test("late readiness, all-bye weeks, missing starts, and earlier overrides preserve exact times", () => {
  const late = "2026-01-02T05:00:00.000Z";
  const entries = [entry("a", "CPU", "READY", late), entry("b", "BYE")];
  assert.equal(game.buildGameAwareSummary(week, entries, config).deadline, late);
  const earlier = { ...week, deadline: "2026-01-01T12:00:00.000Z" };
  assert.equal(game.buildGameAwareSummary(earlier, entries, config).deadline, earlier.deadline);
  assert.equal(game.buildGameAwareSummary({ ...week, advancedAt: undefined }, entries, config).earlyAdvanceAt, undefined);
  const byes = [entry("a", "BYE"), entry("b", "BYE")];
  const allBye = game.buildGameAwareSummary({ ...week, gameScheduleUpdatedAt: late }, byes, config);
  assert.equal(allBye.earlyAdvanceAt, late);
  assert.equal(allBye.canAdvance, true);
});

test("in-memory game changes reset affected readiness and new cycles clear assignments", async () => {
  const weeks = load("../lib/weekSchedule.ts", {});
  const ready = load("./store/readyStore.ts", {
    "@/bot/config": {}, "@/bot/gameSchedule": game, "@/bot/store/supabaseReadyStore": {},
    "@/bot/store/teamNaming": {}, "@/lib/supabase/service": {}, "@/lib/weekSchedule": weeks,
  });
  const store = new ready.InMemoryReadyStore({ dynastyId: "test", startWeek: 3, advanceThreshold: null });
  const initial = await store.getReadySummary();
  const [a, b] = initial.entries.map((e) => e.team.id);
  await store.setGameAssignment(a, b, initial.weekNumber, initial.startedAt);
  await store.setReadyStatus(a, "READY");
  const firstReady = await store.setReadyStatus(a, "READY");
  assert.equal(firstReady.updatedAt, (await store.getReadySummary()).entries[0].updatedAt);
  await store.setReadyStatus(b, "READY");
  const staleSchedule = game.gameScheduleSnapshot((await store.getReadySummary()).entries);
  await store.setGameAssignment(a, "CPU", initial.weekNumber, initial.startedAt);
  await assert.rejects(() => store.setGameAssignment(a, "BYE", initial.weekNumber, initial.startedAt, staleSchedule), /schedule changed/i);
  const changed = await store.getReadySummary();
  assert.equal(changed.entries[0].status, "NOT_READY");
  assert.equal(changed.entries[1].status, "NOT_READY");
  assert.equal(changed.entries[1].gameAssignment, undefined);
  await store.advanceWeek({ force: true });
  assert.equal((await store.getReadySummary()).entries[0].gameAssignment, undefined);
  await assert.rejects(() => store.setGameAssignment(a, "BYE", initial.weekNumber, initial.startedAt), /week changed/i);
});

test("Supabase rejects an outdated panel snapshot before writing", async () => {
  const { SupabaseReadyStore } = load("./store/supabaseReadyStore.ts", {
    "@/bot/gameSchedule": game, "@/bot/store/teamNaming": {}, "@/lib/weekSchedule": {},
  });
  let writes = 0;
  const data = { current_week: 3, week_started_at: week.advancedAt, game_schedule: { a: "CPU" } };
  const client = {
    from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data, error: null }) }) }) }),
    rpc: async () => { writes++; return { error: null }; },
  };
  const store = new SupabaseReadyStore({ dynastyId: "test" }, client);
  store.getWeekState = async () => ({ ...week });
  store.fetchTeamRows = async () => [{ id: "a" }, { id: "b" }];
  await assert.rejects(() => store.setGameAssignment("b", "BYE", 3, week.advancedAt, { a: null, b: null }), /schedule changed/i);
  assert.equal(writes, 0);
  await store.setGameAssignment("b", "BYE", 3, week.advancedAt, { a: "CPU", b: null });
  assert.equal(writes, 1);
});

test("the commissioner command accepts autocomplete selections and protects long team ids", async () => {
  const teams = [
    { id: `team-${"a".repeat(100)}`, name: "Team A" },
    { id: "team-b", name: "Team B" },
  ];
  const changes = [];
  let commissioner = false;
  const summary = { isGameWeek: true, weekNumber: 3, startedAt: week.advancedAt,
    entries: teams.map((team) => ({ team })) };
  const store = {
    searchTeams: async () => teams,
    getReadySummary: async () => summary,
    setGameAssignment: async (...args) => { changes.push(args); },
  };
  const { setGameCommand } = load("./commands/setGame.ts", {
    "node:crypto": crypto, "discord.js": discord,
    "@/bot/allReadyNotifier": { notifyCommissionersIfEveryoneReady: async () => {} },
    "@/bot/config": { getLeagueConfig: () => ({}) },
    "@/bot/logger": { logError: (...args) => { throw new Error(args.join(" ")); } },
    "@/bot/permissions": { isCommissioner: () => commissioner },
    "@/bot/statusDashboard": { updateStatusDashboard: async () => {} },
    "@/bot/store/readyStore": { getReadyStore: () => store },
  });
  const choices = {};
  for (const name of ["team", "opponent"]) {
    await setGameCommand.autocomplete({
      options: { getFocused: () => ({ name, value: "" }) },
      respond: async (value) => { choices[name] = value; },
    });
  }
  const teamChoice = choices.team.find((choice) => choice.name === "Team A").value;
  const opponentChoice = choices.opponent.find((choice) => choice.name === "Team B").value;
  assert.ok(teamChoice.length <= 100);
  const interaction = {
    options: { getString: (name) => name === "team" ? teamChoice : opponentChoice },
    client: {},
    reply: async function (payload) { this.payload = payload; },
    deferReply: async () => {},
    editReply: async function (payload) { this.payload = payload; },
  };
  await setGameCommand.execute(interaction);
  assert.match(interaction.payload.content, /Only commissioners/);
  assert.equal(changes.length, 0);
  commissioner = true;
  await setGameCommand.execute(interaction);
  assert.equal(changes[0][0], teams[0].id);
  assert.equal(changes[0][1], teams[1].id);
  assert.equal(changes[0][2], 3);
  assert.equal(changes[0][3], week.advancedAt);
});

test("the dashboard splits large matchup lists into valid Discord fields", async () => {
  const readyUi = {
    buildReadyButtonRow: async () => new discord.ActionRowBuilder(),
    ADVANCE_EMOJI: "⏭️",
    COMMISSIONER_READY_BUTTON_ID: "manage",
    DASHBOARD_ADVANCE_BUTTON_IDS: { advance: "advance" },
    DASHBOARD_BUTTON_IDS: {},
    formatDeadline: () => undefined,
    formatReadyProgress: () => "25/25 ready",
    formatStatusSource: () => undefined,
  };
  const dashboard = load("./ui/statusDashboard.ts", {
    "discord.js": discord,
    "@/bot/gameSchedule": game,
    "@/bot/ui/readyMessage": readyUi,
  }, { Date });
  const entries = Array.from({ length: 25 }, (_, index) => ({
    team: { id: `t${index}`, name: `Team ${index} ${"long".repeat(12)}`, userId: "123456789012345678" },
    gameAssignment: "CPU",
    status: "READY",
  }));
  const summary = { ...week, entries, readyCount: 25, requiredCount: 25, totalCount: 25,
    canAdvance: true, gameScheduleComplete: true };
  const message = await dashboard.buildStatusDashboardMessage(summary);
  const fields = message.embeds[0].toJSON().fields;
  assert.ok(fields.length > 4);
  assert.ok(fields.every((field) => field.value.length <= 1024));
  assert.ok(fields.some((field) => field.value.includes("Team 24")));
});

test("bye teams show their readiness on the dashboard and status without blocking early advance", async () => {
  const readyUi = load("./ui/readyMessage.ts", {
    "node:crypto": crypto, "discord.js": discord, "@/bot/gameSchedule": game,
  }, { Date });
  const dashboard = load("./ui/statusDashboard.ts", {
    "discord.js": discord, "@/bot/gameSchedule": game, "@/bot/ui/readyMessage": readyUi,
  }, { Date });
  const entries = [
    { team: { id: "a", name: "Player" }, gameAssignment: "CPU", status: "READY" },
    { team: { id: "b", name: "Bye Ready" }, gameAssignment: "BYE", status: "READY" },
    { team: { id: "c", name: "Bye Waiting" }, gameAssignment: "BYE", status: "NOT_READY" },
  ];
  const summary = game.buildGameAwareSummary(week, entries, config);
  assert.equal(summary.canAdvance, true);
  assert.equal(summary.earlyAdvanceAt, "2026-01-02T00:00:00.000Z");
  const fields = (await dashboard.buildStatusDashboardMessage(summary)).embeds[0].toJSON().fields;
  const ready = fields.find((field) => field.name === "✅ Ready (2)");
  const waiting = fields.find((field) => field.name === "⛔ Not Ready (1)");
  assert.match(ready.value, /Bye Ready.*Bye/);
  assert.match(waiting.value, /Bye Waiting.*Bye/);
  assert.equal(fields.find((field) => field.name === "Progress").value, "1/1 ready (byes excluded)");
  const lines = readyUi.formatReadyLines(summary);
  assert.match(lines, /✅ .*Bye Ready.*Bye/);
  assert.match(lines, /⛔ .*Bye Waiting.*Bye/);
  entries[2].status = "READY";
  const updated = game.buildGameAwareSummary(week, entries, config);
  const updatedFields = (await dashboard.buildStatusDashboardMessage(updated)).embeds[0].toJSON().fields;
  assert.match(updatedFields.find((field) => field.name === "✅ Ready (3)").value, /Bye Waiting.*Bye/);
  assert.equal(updatedFields.find((field) => field.name === "Progress").value, "1/1 ready (byes excluded)");
});

test("announces at readiness, pings only at 24 hours, restores, and re-notifies", async () => {
  let now = Date.parse("2026-01-01T12:00:00Z");
  class FakeDate extends Date { static now() { return now; } }
  const messages = [];
  let notice;
  let boundary;
  const summary = { ...week, startedAt: week.advancedAt, originalDeadline: week.deadline, earlyAdvanceAt: undefined };
  const notifier = load("./allReadyNotifier.ts", {
    "@/bot/channels": { fetchSendableTextChannel: async () => ({ send: async (message) => messages.push(message) }) },
    "@/bot/config": { getAnnounceChannelId: () => "channel", getStatusChannelId: () => undefined,
      getLeagueConfig: () => ({ leagueRoleId: "league", commissionerRoleId: "admin" }) },
    "@/bot/logger": { logError: (...args) => { throw new Error(args.join(" ")); } },
    "@/bot/store/botStateStore": { getBotStateStore: () => ({
      getEarlyAdvanceNotice: async () => notice,
      setEarlyAdvanceNotice: async (value) => { notice = value ?? undefined; },
    }) },
    "@/bot/store/readyStore": { getReadyStore: () => ({ getReadySummary: async () => summary }) },
    "@/bot/ui/readyMessage": { formatDeadline: (value) => value },
  }, {
    Date: FakeDate,
    setTimeout: (callback, delay) => { boundary = { callback, delay, unref() {} }; return boundary; },
    clearTimeout: () => {},
  });
  await notifier.notifyCommissionersIfEveryoneReady({});
  assert.equal(messages.length, 0);
  summary.earlyAdvanceAt = "2026-01-02T00:00:00.000Z";
  await notifier.notifyCommissionersIfEveryoneReady({});
  assert.match(messages[0].content, /new advance time/);
  assert.equal(boundary.delay, 12 * 3600000);
  await notifier.notifyCommissionersIfEveryoneReady({});
  assert.equal(messages.length, 1);
  now = Date.parse(summary.earlyAdvanceAt);
  boundary.callback();
  await notifier.notifyCommissionersIfEveryoneReady({});
  assert.match(messages[1].content, /time to force/);
  summary.earlyAdvanceAt = undefined;
  await notifier.notifyCommissionersIfEveryoneReady({});
  assert.match(messages[2].content, /restored/);
  summary.earlyAdvanceAt = "2026-01-02T00:01:00.000Z";
  now = Date.parse(summary.earlyAdvanceAt);
  await notifier.notifyCommissionersIfEveryoneReady({});
  assert.match(messages[3].content, /now/);
  assert.match(messages[4].content, /time to force/);
});

test("an earlier manual deadline is not replaced, but the commissioner is still notified after 24 hours", async () => {
  let now = Date.parse("2026-01-01T12:00:00Z");
  class FakeDate extends Date { static now() { return now; } }
  const messages = [];
  let notice;
  const summary = { ...week, startedAt: week.advancedAt, originalDeadline: "2026-01-01T18:00:00Z", deadline: "2026-01-01T18:00:00Z",
    earlyAdvanceAt: "2026-01-02T00:00:00Z" };
  const notifier = load("./allReadyNotifier.ts", {
    "@/bot/channels": { fetchSendableTextChannel: async () => ({ send: async (message) => messages.push(message) }) },
    "@/bot/config": { getAnnounceChannelId: () => "channel", getStatusChannelId: () => undefined,
      getLeagueConfig: () => ({ commissionerRoleId: "admin" }) },
    "@/bot/logger": { logError: (...args) => { throw new Error(args.join(" ")); } },
    "@/bot/store/botStateStore": { getBotStateStore: () => ({
      getEarlyAdvanceNotice: async () => notice,
      setEarlyAdvanceNotice: async (value) => { notice = value ?? undefined; },
    }) },
    "@/bot/store/readyStore": { getReadyStore: () => ({ getReadySummary: async () => summary }) },
    "@/bot/ui/readyMessage": { formatDeadline: (value) => value },
  }, {
    Date: FakeDate,
    setTimeout: () => ({ unref() {} }),
    clearTimeout: () => {},
  });
  await notifier.notifyCommissionersIfEveryoneReady({});
  assert.equal(messages.length, 1);
  assert.match(messages[0].content, /existing advance deadline remains/);
  now = Date.parse(summary.earlyAdvanceAt);
  await notifier.notifyCommissionersIfEveryoneReady({});
  assert.equal(messages.length, 2);
  assert.match(messages[1].content, /time to force/);
});

test("the scheduler checks the advance boundary on startup and every minute", async () => {
  const timers = [];
  let checks = 0;
  const scheduler = load("./scheduler.ts", {
    "@/bot/allReadyNotifier": { notifyCommissionersIfEveryoneReady: async () => { checks++; } },
    "@/bot/config": { getDynastyApiKey: () => undefined, getStatusChannelId: () => undefined },
    "@/bot/logger": { logBot: () => {}, logError: (...args) => { throw new Error(args.join(" ")); } },
    "@/bot/memory": { pruneExpiredMemories: async () => {} },
    "@/bot/reminders": { sendNotReadyReminder: async () => {} },
    "@/bot/statusDashboard": { updateStatusDashboard: async () => {} },
    "@/bot/store/botStateStore": { getBotStateStore: () => ({
      getLastAdvanceAt: async () => "2099-01-01T00:00:00Z",
      getLastReminderAt: async () => undefined,
    }) },
    "@/bot/time": { MS_PER_HOUR: 3600000, MS_PER_MINUTE: 60000 },
  }, {
    setInterval: (callback, ms) => {
      timers.push({ callback, ms });
      return { unref() {} };
    },
  });
  scheduler.startScheduler({});
  assert.equal(checks, 1);
  const earlyTimer = timers.find((timer) => timer.ms === 60000);
  assert.ok(earlyTimer);
  earlyTimer.callback();
  assert.equal(checks, 2);
});
