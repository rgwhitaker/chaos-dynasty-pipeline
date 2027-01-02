import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const MS_PER_HOUR = 60 * 60 * 1000;

function loadTs(relativePath, deps = {}, globals = {}) {
  const source = readFileSync(new URL(relativePath, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const exports = {};
  const ctx = { console, Date, ...globals };
  vm.runInNewContext(`(function(exports, require) {${compiled}\n})`, ctx)(exports, (name) => {
    if (name in deps) return deps[name];
    throw new Error(`Unexpected dependency: ${name}`);
  });
  return exports;
}

function makeMembers(overrides = []) {
  return {
    league_id: 123,
    data_version: 7,
    period: { id: 8, season: 2027, season_text: "2027 Wk 5" },
    data: overrides,
  };
}

function setup({
  members = [
    { user_id: 1, user_name: "CoachA", team_name: "Ohio State", ready_to_advance: true },
    { user_id: 2, user_name: "CoachB", team_name: "Michigan", ready_to_advance: true },
  ],
  links = [
    { discordUserId: "discord-1", leagueId: 123, memberUserId: 1, teamKey: 10 },
    { discordUserId: "discord-2", leagueId: 123, memberUserId: 2, teamKey: 20 },
  ],
  declarations = [],
  weekState = {
    weekNumber: 5,
    weekName: "Week 4",
    isGameWeek: true,
    apiPeriodKey: "123:2027:8",
    advancedAt: "2026-12-20T00:00:00.000Z",
    deadline: "2026-12-22T00:00:00.000Z",
  },
  announceChannelId = "announce-channel",
  statusChannelId = "status-channel",
  commissionerRoleId = "commish-role",
  advanceStore,
  sendFailures = 0,
  channelAvailable = true,
  snapshotOverride,
} = {}) {
  const coachNameMod = loadTs("../lib/dynasty/coachName.ts");
const membersMod = loadTs("./dynastyMembers.ts", {
  "@/lib/dynasty/coachName": coachNameMod,
});
  const readinessMod = loadTs("./dynastyReadiness.ts", {
    "@/bot/dynastyMembers": membersMod,
  });
  const memberUserIdMod = loadTs("./store/memberUserId.ts");
  const { InMemoryDynastyAdvanceStore } = loadTs("./store/dynastyAdvanceStore.ts", {
    "@/lib/supabase/service": {},
    "@/bot/store/memberUserId": memberUserIdMod,
  });
  const store = advanceStore ?? new InMemoryDynastyAdvanceStore();
  const response = makeMembers(members);
  const periodKey = `${response.league_id}:${response.period.season}:${response.period.id}`;
  const snapshot = snapshotOverride ?? {
    response,
    links,
    pulledAt: "2026-12-21T00:00:00.000Z",
    periodDisplayName: "Week 4",
  };

  const sent = [];
  const errors = [];
  const warnings = [];
  let remainingFailures = sendFailures;

  const channel = {
    send: async (payload) => {
      if (remainingFailures > 0) {
        remainingFailures--;
        throw new Error("Discord 500");
      }
      sent.push(payload);
    },
  };

  const loadNotifications = () =>
    loadTs("./dynastyAdvanceNotifications.ts", {
      "@/bot/channels": {
        fetchSendableTextChannel: async (_client, id) => {
          if (!channelAvailable) return undefined;
          return { ...channel, id };
        },
      },
      "@/bot/config": {
        getAnnounceChannelId: () => announceChannelId,
        getStatusChannelId: () => statusChannelId,
        getLeagueConfig: () => ({ commissionerRoleId }),
      },
      "@/bot/dynastyReadiness": readinessMod,
      "@/bot/dynastyStatus": {
        getDynastyStatusSnapshot: async () => snapshot,
      },
      "@/bot/dynastyWeekSync": {
        getApiPeriodKey: (res) => `${res.league_id}:${res.period.season}:${res.period.id}`,
      },
      "@/bot/effectiveDeadline": loadTs("./effectiveDeadline.ts", {}),
      "@/bot/logger": {
        logError: (...args) => errors.push(args),
        logWarn: (...args) => warnings.push(args),
      },
      "@/bot/store/dynastyAdvanceStore": {
        getDynastyAdvanceStore: () => store,
      },
      "@/bot/store/readyStore": {
        getReadyStore: () => ({
          getWeekState: async () => weekState,
        }),
      },
      "@/bot/time": { MS_PER_HOUR },
      "@/lib/holidays": { deriveHolidayName: () => null, holidayReasonLine: () => null },
      "@/bot/ui/weekDeadline": {
        formatDeadline: (deadline) => (deadline ? `<t:${Math.floor(Date.parse(deadline) / 1000)}:F>` : undefined),
      },
    });

  const init = async () => {
    for (const d of declarations) {
      await store.setDeclaration(response.league_id, periodKey, d.memberUserId, d.discordUserId, true);
    }
  };

  const mod = loadNotifications();
  return { mod, loadNotifications, store, snapshot, periodKey, sent, errors, warnings, init };
}

test("1. All active coaches ready in-game posts one commissioner ping with allowedMentions.roles", async () => {
  const x = setup();
  await x.init();
  await x.mod.processDynastyAdvanceNotifications({}, x.snapshot, { now: new Date("2026-12-21T00:00:00.000Z") });
  assert.equal(x.sent.length, 1);
  assert.match(x.sent[0].content, /^<@&commish-role> ✅ All 2 coaches are ready for \*\*Week 4\*\*/);
  assert.deepEqual(JSON.parse(JSON.stringify(x.sent[0].allowedMentions)), { roles: ["commish-role"] });
});

test("2. A mix of in-game ready and valid Discord declarations counts as all ready", async () => {
  const x = setup({
    members: [
      { user_id: 1, user_name: "CoachA", team_name: "Ohio State", ready_to_advance: true },
      { user_id: 2, user_name: "CoachB", team_name: "Michigan", ready_to_advance: false },
    ],
    declarations: [{ memberUserId: 2, discordUserId: "discord-2" }],
  });
  await x.init();
  await x.mod.processDynastyAdvanceNotifications({}, x.snapshot, { now: new Date("2026-12-21T00:00:00.000Z") });
  assert.equal(x.sent.length, 1);
  assert.match(x.sent[0].content, /All 2 coaches are ready/);
});

test("3. A declaration whose discordUserId does not match the current link is ignored", async () => {
  const x = setup({
    members: [
      { user_id: 1, user_name: "CoachA", team_name: "Ohio State", ready_to_advance: true },
      { user_id: 2, user_name: "CoachB", team_name: "Michigan", ready_to_advance: false },
    ],
    declarations: [{ memberUserId: 2, discordUserId: "stale-discord-user" }],
  });
  await x.init();
  await x.mod.processDynastyAdvanceNotifications({}, x.snapshot, { now: new Date("2026-12-21T00:00:00.000Z") });
  assert.equal(x.sent.length, 0);
});

test("4. pc-sync-01 is excluded even when it is not ready", async () => {
  const x = setup({
    members: [
      { user_id: 1, user_name: "CoachA", team_name: "Ohio State", ready_to_advance: true },
      { user_id: 99, user_name: " PC-SYNC-01 ", team_name: "Sync", ready_to_advance: false },
    ],
  });
  await x.init();
  await x.mod.processDynastyAdvanceNotifications({}, x.snapshot, { now: new Date("2026-12-21T00:00:00.000Z") });
  assert.equal(x.sent.length, 1);
  assert.match(x.sent[0].content, /All 1 coaches are ready/);
});

test("5. Zero active coaches never posts", async () => {
  const x = setup({
    members: [{ user_id: 99, user_name: "pc-sync-01", team_name: "Sync", ready_to_advance: true }],
  });
  await x.init();
  await x.mod.processDynastyAdvanceNotifications({}, x.snapshot, { now: new Date("2026-12-21T00:00:00.000Z") });
  assert.equal(x.sent.length, 0);
});

test("6. Running twice, including through a simulated restart with the same store, posts once", async () => {
  const x = setup();
  await x.init();
  await x.mod.processDynastyAdvanceNotifications({}, x.snapshot, { now: new Date("2026-12-21T00:00:00.000Z") });
  await x.mod.processDynastyAdvanceNotifications({}, x.snapshot, { now: new Date("2026-12-21T00:05:00.000Z") });
  // Simulated restart: fresh module instance sharing the same store
  const restarted = x.loadNotifications();
  await restarted.processDynastyAdvanceNotifications({}, x.snapshot, { now: new Date("2026-12-21T00:10:00.000Z") });
  assert.equal(x.sent.length, 1);
});

test("7. week.apiPeriodKey !== periodKey posts nothing", async () => {
  const x = setup({
    weekState: {
      weekNumber: 4,
      weekName: "Week 3",
      isGameWeek: true,
      apiPeriodKey: "123:2027:7",
      advancedAt: "2026-12-20T00:00:00.000Z",
      deadline: "2026-12-22T00:00:00.000Z",
    },
  });
  await x.init();
  await x.mod.processDynastyAdvanceNotifications({}, x.snapshot, { now: new Date("2026-12-21T00:00:00.000Z") });
  assert.equal(x.sent.length, 0);
});

test("8. With commissioner role unset, posts without <@& and uses allowedMentions.parse = []", async () => {
  const x = setup({ commissionerRoleId: "" });
  await x.init();
  await x.mod.processDynastyAdvanceNotifications({}, x.snapshot, { now: new Date("2026-12-21T00:00:00.000Z") });
  assert.equal(x.sent.length, 1);
  assert.doesNotMatch(x.sent[0].content, /<@&/);
  assert.doesNotMatch(x.sent[0].content, /@everyone/);
  assert.match(x.sent[0].content, /^✅ All 2 coaches are ready/);
  assert.deepEqual(JSON.parse(JSON.stringify(x.sent[0].allowedMentions)), { parse: [] });
  assert.equal(x.warnings.length, 1);
});

test("9. A send failure releases the claim, and the next run retries and posts", async () => {
  const x = setup({ sendFailures: 1 });
  await x.init();
  await x.mod.processDynastyAdvanceNotifications({}, x.snapshot, { now: new Date("2026-12-21T00:00:00.000Z") });
  assert.equal(x.sent.length, 0);
  assert.equal(x.errors.length, 1);
  await x.mod.processDynastyAdvanceNotifications({}, x.snapshot, { now: new Date("2026-12-21T00:05:00.000Z") });
  assert.equal(x.sent.length, 1);
});

test("10. Game week 13h left -> nothing, 11h left -> 12h warning; non-game week 7h -> nothing, 5h -> 6h warning", async () => {
  const unreadyMembers = [
    { user_id: 1, user_name: "CoachA", team_name: "Ohio State", ready_to_advance: true },
    { user_id: 2, user_name: "CoachB", team_name: "Michigan", ready_to_advance: false },
  ];
  const game = setup({
    members: unreadyMembers,
    weekState: {
      weekNumber: 5,
      weekName: "Week 4",
      isGameWeek: true,
      apiPeriodKey: "123:2027:8",
      advancedAt: "2026-12-20T00:00:00.000Z",
      deadline: "2026-12-22T00:00:00.000Z",
    },
  });
  await game.init();
  // 13h left
  await game.mod.processDynastyAdvanceNotifications({}, game.snapshot, { now: new Date("2026-12-21T11:00:00.000Z") });
  assert.equal(game.sent.length, 0);
  // 11h left
  await game.mod.processDynastyAdvanceNotifications({}, game.snapshot, { now: new Date("2026-12-21T13:00:00.000Z") });
  assert.equal(game.sent.length, 1);
  assert.equal(await game.store.notificationSent(123, game.periodKey, "deadline-warning-12h"), true);
  assert.match(game.sent[0].content, /⏰ \*\*Reminder: Week 4\*\*/);

  const nonGame = setup({
    members: unreadyMembers,
    weekState: {
      weekNumber: 0,
      weekName: "Preseason",
      isGameWeek: false,
      apiPeriodKey: "123:2027:8",
      advancedAt: "2026-12-21T00:00:00.000Z",
      deadline: "2026-12-22T00:00:00.000Z",
    },
  });
  await nonGame.init();
  // 7h left
  await nonGame.mod.processDynastyAdvanceNotifications({}, nonGame.snapshot, { now: new Date("2026-12-21T17:00:00.000Z") });
  assert.equal(nonGame.sent.length, 0);
  // 5h left
  await nonGame.mod.processDynastyAdvanceNotifications({}, nonGame.snapshot, { now: new Date("2026-12-21T19:00:00.000Z") });
  assert.equal(nonGame.sent.length, 1);
  assert.equal(await nonGame.store.notificationSent(123, nonGame.periodKey, "deadline-warning-6h"), true);
});

test("11. A game week shortened to 24h uses the 6h warning window", async () => {
  const x = setup({
    members: [
      { user_id: 1, user_name: "CoachA", team_name: "Ohio State", ready_to_advance: false },
    ],
    weekState: {
      weekNumber: 5,
      weekName: "Week 4",
      isGameWeek: true,
      apiPeriodKey: "123:2027:8",
      advancedAt: "2026-12-21T00:00:00.000Z",
      deadline: "2026-12-22T00:00:00.000Z",
    },
  });
  await x.init();
  // 10h left: would fire under 12h window, must NOT fire under 6h window
  await x.mod.processDynastyAdvanceNotifications({}, x.snapshot, { now: new Date("2026-12-21T14:00:00.000Z") });
  assert.equal(x.sent.length, 0);
  // 5h left: fires 6h warning
  await x.mod.processDynastyAdvanceNotifications({}, x.snapshot, { now: new Date("2026-12-21T19:00:00.000Z") });
  assert.equal(x.sent.length, 1);
  assert.equal(await x.store.notificationSent(123, x.periodKey, "deadline-warning-6h"), true);
});

test("12. Overdue posts deadline-overdue once; starting already overdue never sends a warning", async () => {
  const x = setup({
    members: [
      { user_id: 1, user_name: "CoachA", team_name: "Ohio State", ready_to_advance: false },
    ],
  });
  await x.init();
  await x.mod.processDynastyAdvanceNotifications({}, x.snapshot, { now: new Date("2026-12-22T01:00:00.000Z") });
  await x.mod.processDynastyAdvanceNotifications({}, x.snapshot, { now: new Date("2026-12-22T02:00:00.000Z") });
  assert.equal(x.sent.length, 1);
  assert.match(x.sent[0].content, /^🚨 \*\*Week 4\*\* is past its advance deadline/);
  assert.equal(await x.store.notificationSent(123, x.periodKey, "deadline-overdue"), true);
});

test("13. After an overdue ping, warning keys are marked sent so a later deadline extension never sends a warning", async () => {
  const x = setup({
    members: [
      { user_id: 1, user_name: "CoachA", team_name: "Ohio State", ready_to_advance: false },
    ],
  });
  await x.init();
  await x.mod.processDynastyAdvanceNotifications({}, x.snapshot, { now: new Date("2026-12-22T01:00:00.000Z") });
  assert.equal(x.sent.length, 1);
  assert.equal(await x.store.notificationSent(123, x.periodKey, "deadline-warning-12h"), true);
  assert.equal(await x.store.notificationSent(123, x.periodKey, "deadline-warning-6h"), true);
  // Even if deadline were extended so 5h remained, no warning posts
  await x.mod.processDynastyAdvanceNotifications({}, x.snapshot, { now: new Date("2026-12-21T19:00:00.000Z") });
  assert.equal(x.sent.length, 1);
});

test("14. All ready sends no warning and no overdue ping", async () => {
  const x = setup({
    members: [
      { user_id: 1, user_name: "CoachA", team_name: "Ohio State", ready_to_advance: true },
    ],
  });
  await x.init();
  // Pre-mark all-ready sent so we verify deadline reminder alone does not fire
  await x.store.claimNotification(123, x.periodKey, "all-ready");
  await x.store.completeNotification(123, x.periodKey, "all-ready");
  await x.mod.processDynastyAdvanceNotifications({}, x.snapshot, { now: new Date("2026-12-22T05:00:00.000Z") });
  assert.equal(x.sent.length, 0);
});

test("15. Mentions include only linked unready coaches; unlinked unready appear as Team (coach); ready are omitted", async () => {
  const x = setup({
    members: [
      { user_id: 1, user_name: "CoachA", team_name: "Ohio State", ready_to_advance: true },
      { user_id: 2, user_name: "CoachB", team_name: "Michigan", ready_to_advance: false },
      { user_id: 3, user_name: "CoachC", team_name: "Oregon", ready_to_advance: false },
    ],
    links: [
      { discordUserId: "discord-1", leagueId: 123, memberUserId: 1, teamKey: 10 },
      { discordUserId: "discord-2", leagueId: 123, memberUserId: 2, teamKey: 20 },
    ],
  });
  await x.init();
  await x.mod.processDynastyAdvanceNotifications({}, x.snapshot, { now: new Date("2026-12-21T13:00:00.000Z") });
  assert.equal(x.sent.length, 1);
  assert.match(x.sent[0].content, /waiting on 2 coach\(es\)/);
  assert.match(x.sent[0].content, /<@discord-2>/);
  assert.match(x.sent[0].content, /Oregon \(CoachC\)/);
  assert.doesNotMatch(x.sent[0].content, /discord-1/);
  assert.doesNotMatch(x.sent[0].content, /Ohio State/);
  assert.deepEqual(JSON.parse(JSON.stringify(x.sent[0].allowedMentions)), {
    users: ["discord-2"],
    parse: [],
  });
});

test("16. Invalid or missing deadline posts nothing", async () => {
  const unready = [{ user_id: 1, user_name: "CoachA", team_name: "Ohio State", ready_to_advance: false }];
  for (const badDeadline of [undefined, "", "not-a-date"]) {
    const x = setup({
      members: unready,
      weekState: {
        weekNumber: 5,
        weekName: "Week 4",
        isGameWeek: true,
        apiPeriodKey: "123:2027:8",
        advancedAt: "2026-12-20T00:00:00.000Z",
        deadline: badDeadline,
      },
    });
    await x.init();
    await x.mod.processDynastyAdvanceNotifications({}, x.snapshot, { now: new Date("2026-12-22T05:00:00.000Z") });
    assert.equal(x.sent.length, 0);
  }
});

test("17. On a game week, an earlier dynasty_early_advances deadline becomes the effective deadline", async () => {
  const x = setup({
    members: [
      { user_id: 1, user_name: "CoachA", team_name: "Ohio State", ready_to_advance: false },
    ],
    weekState: {
      weekNumber: 5,
      weekName: "Week 4",
      isGameWeek: true,
      apiPeriodKey: "123:2027:8",
      advancedAt: "2026-12-20T00:00:00.000Z",
      deadline: "2026-12-22T00:00:00.000Z",
    },
  });
  await x.init();
  // Early deadline is 24h earlier: 2026-12-21T00:00:00.000Z
  await x.store.ensureDeadline(123, x.periodKey, "2026-12-21T00:00:00.000Z");
  // At 2026-12-21T01:00:00Z, standard deadline still has 23h left, but early deadline is 1h overdue
  await x.mod.processDynastyAdvanceNotifications({}, x.snapshot, { now: new Date("2026-12-21T01:00:00.000Z") });
  assert.equal(x.sent.length, 1);
  assert.match(x.sent[0].content, /^🚨 \*\*Week 4\*\* is past its advance deadline/);
  assert.equal(await x.store.notificationSent(123, x.periodKey, "deadline-overdue"), true);
});

test("18. Keys never collide with announcement or dm:* rows", async () => {
  const x = setup();
  await x.init();
  await x.store.claimNotification(123, x.periodKey, "announcement");
  await x.store.completeNotification(123, x.periodKey, "announcement");
  await x.store.claimNotification(123, x.periodKey, "dm:commish-1");
  await x.store.completeNotification(123, x.periodKey, "dm:commish-1");
  await x.mod.processDynastyAdvanceNotifications({}, x.snapshot, { now: new Date("2026-12-21T00:00:00.000Z") });
  assert.equal(x.sent.length, 1);
  assert.equal(await x.store.notificationSent(123, x.periodKey, "all-ready"), true);
});

test("19. Reminder copy directs coaches to Declare Ready on the #lobby week-advance post (not status dashboard)", async () => {
  const x = setup({
    members: [
      { user_id: 1, user_name: "CoachA", team_name: "Ohio State", ready_to_advance: false },
    ],
    links: [{ discordUserId: "discord-1", leagueId: 123, memberUserId: 1, teamKey: 10 }],
    weekState: {
      weekNumber: 5,
      weekName: "Week 4",
      isGameWeek: true,
      apiPeriodKey: "123:2027:8",
      advancedAt: "2026-12-20T00:00:00.000Z",
      deadline: "2026-12-22T00:00:00.000Z",
    },
  });
  await x.mod.processDynastyAdvanceNotifications({}, x.snapshot, { now: new Date("2026-12-21T15:00:00.000Z") });
  assert.equal(x.sent.length, 1);
  assert.match(x.sent[0].content, /Declare Ready.*#lobby week-advance post/);
  assert.doesNotMatch(x.sent[0].content, /status dashboard/i);

  await x.mod.processDynastyAdvanceNotifications({}, x.snapshot, { now: new Date("2026-12-22T01:00:00.000Z") });
  assert.equal(x.sent.length, 2);
  assert.match(x.sent[1].content, /Declare Ready.*#lobby week-advance post/);
  assert.doesNotMatch(x.sent[1].content, /status dashboard/i);
});

test("20. Anti-spam 1-hour spacing guard defers warning/overdue pings right after week-advance or early-advance posts", async () => {
  // Case 1: within 1h of week-advance post (advancedAt)
  const nearAdvance = setup({
    members: [
      { user_id: 1, user_name: "CoachA", team_name: "Ohio State", ready_to_advance: false },
    ],
    links: [{ discordUserId: "discord-1", leagueId: 123, memberUserId: 1, teamKey: 10 }],
    weekState: {
      weekNumber: 5,
      weekName: "Week 4",
      isGameWeek: false,
      apiPeriodKey: "123:2027:8",
      advancedAt: "2026-12-20T00:00:00.000Z",
      deadline: "2026-12-20T04:00:00.000Z", // 4h week (already in 6h warning window)
    },
  });
  // 30 minutes after week advance -> suppressed
  await nearAdvance.mod.processDynastyAdvanceNotifications({}, nearAdvance.snapshot, { now: new Date("2026-12-20T00:30:00.000Z") });
  assert.equal(nearAdvance.sent.length, 0);
  // 65 minutes after week advance -> fires cleanly
  await nearAdvance.mod.processDynastyAdvanceNotifications({}, nearAdvance.snapshot, { now: new Date("2026-12-20T01:05:00.000Z") });
  assert.equal(nearAdvance.sent.length, 1);

  // Case 2: within 1h of early-advance announcement
  const customStore = {
    listDeclarations: async () => [],
    getDeadline: async () => "2026-12-21T00:30:00.000Z",
    getNotificationSentAt: async (_l, _p, key) =>
      key === "announcement" ? "2026-12-21T00:00:00.000Z" : undefined,
    claimNotification: async () => true,
    completeNotification: async () => {},
    releaseNotification: async () => {},
    notificationSent: async () => false,
  };
  const nearEarly = setup({
    members: [
      { user_id: 1, user_name: "CoachA", team_name: "Ohio State", ready_to_advance: false },
    ],
    links: [{ discordUserId: "discord-1", leagueId: 123, memberUserId: 1, teamKey: 10 }],
    weekState: {
      weekNumber: 5,
      weekName: "Week 4",
      isGameWeek: true,
      apiPeriodKey: "123:2027:8",
      advancedAt: "2026-12-20T00:00:00.000Z",
      deadline: "2026-12-22T00:00:00.000Z",
    },
    advanceStore: customStore,
  });
  // 45 minutes after early-advance announcement (even though 15m past early deadline) -> deferred
  await nearEarly.mod.processDynastyAdvanceNotifications({}, nearEarly.snapshot, { now: new Date("2026-12-21T00:45:00.000Z") });
  assert.equal(nearEarly.sent.length, 0);
  // 65 minutes after early-advance announcement -> fires cleanly
  await nearEarly.mod.processDynastyAdvanceNotifications({}, nearEarly.snapshot, { now: new Date("2026-12-21T01:05:00.000Z") });
  assert.equal(nearEarly.sent.length, 1);
});
