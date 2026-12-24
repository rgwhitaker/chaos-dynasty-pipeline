import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as discord from "discord.js";

function loadModule(path, dependencies) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(`(function(exports, require) {${compiled}\n})`, { console, process: { env: {} } })(exports, (name) => {
    if (name in dependencies) return dependencies[name];
    if (name === "@/lib/season/labels") {
      const ws = dependencies["@/lib/weekSchedule"] ?? loadModule("../lib/weekSchedule.ts", {});
      return loadModule("../lib/season/labels.ts", { "@/lib/weekSchedule": ws });
    }
    throw new Error(`Unexpected dependency: ${name}`);
  });
  return exports;
}

function makeMember(index = 1) {
  return {
    user_id: 2000 + index,
    user_name: `Coach ${index}`,
    team_key: 100 + index,
    team_name: `Team ${index}`,
    role: "Commissioner",
    online: index % 2 === 0,
    ready_to_advance: index % 2 === 1,
    game_result: "W 35-14",
    opponent: "Opponent",
    recruiting_hours: 5,
    auto_pilot: "Off",
    captured_at: "2026-03-20T12:34:56.000Z",
  };
}

function makeResponse(data = [makeMember()]) {
  return {
    league_id: 123,
    data_version: 7,
    period: {
      id: 8,
      season: 2027,
      season_text: "2027 Wk 5",
      first_seen_at: "2026-03-19T12:00:00.000Z",
      last_seen_at: "2026-03-20T12:34:56.000Z",
    },
    data,
  };
}

function loadDynastyStatus({ apiKey = "test-key", response = makeResponse(), failure, advanceStore = {}, checkAllReadyAfterDeclaration = async () => {} } = {}) {
  const calls = [];
  class MockDynastyClient {
    constructor(options) {
      calls.push({ options });
    }

    async listMembers(query, options) {
      calls.push({ query, options });
      if (failure) throw failure;
      return response;
    }
  }
  const links = [{
    discordUserId: "discord-1",
    leagueId: 123,
    memberUserId: response.data[0]?.user_id ?? 2001,
    teamKey: response.data[0]?.team_key ?? 101,
  }];
  const readinessActions = loadModule("./dynastyReadinessActions.ts", {
    "@/bot/dynastyMembers": loadModule("./dynastyMembers.ts", { "@/lib/dynasty/coachName": loadModule("../lib/dynasty/coachName.ts", {}) }),
    "@/bot/dynastyWeekSync": {
      getApiPeriodKey: (resp) => `${resp.league_id}:${resp.period.season}:${resp.period.id}`,
    },
    "@/bot/dynastyAdvanceNotifications": { checkAllReadyAfterDeclaration },
    "@/bot/logger": { logError: () => {} },
    "@/bot/store/dynastyAdvanceStore": { getDynastyAdvanceStore: () => advanceStore },
    "@/bot/statusDashboard": { updateStatusDashboard: async () => {} },
  });
  const loadedModule = loadModule("./dynastyStatus.ts", {
    "cfb27-dynasty": { DynastyClient: MockDynastyClient },
    "@/bot/config": { getDynastyApiKey: () => apiKey },
    "@/bot/dynastyReadinessActions": readinessActions,
    "@/bot/logger": { logError: () => {} },
    "@/bot/store/dynastyMemberLinks": {
      getDynastyMemberLinkStore: () => ({
        listForLeague: async (leagueId) => {
          assert.equal(leagueId, response.league_id);
          return links;
        },
      }),
    },
    "@/bot/dynastyWeekSync": {
      getApiPeriodDisplayName: (period) =>
        period.season_text === "2027 Wk 5" ? "Week 4" : period.season_text,
      syncDynastyWeekFromSnapshot: async () => {},
    },
    "@/bot/ui/dynastyMembers": {
      buildDynastyMembersMessage: (snapshot, page) => ({ snapshot, page }),
      getDynastyStatusPageFromCustomId: (id) => {
        const match = id.match(/^dynasty-status:(?:page|refresh):(\d+)$/);
        return match ? Number(match[1]) : undefined;
      },
    },
  });
  return { module: loadedModule, calls, links };
}

function loadDynastyMembersUi(posterCalls = [], options = {}) {
  return loadModule("./ui/dynastyMembers.ts", {
    "@/lib/website/siteLinks": { siteUrl: (p = "/") => "https://chaos-dynasty-pipeline-production.up.railway.app" + (p === "/" ? "" : p) },
    "@/bot/instantAdvanceButtons": { buildWeekAdvancedActionRow: () => ({ type: 1, components: [] }) },
    "discord.js": discord,
    "@/bot/dynastyMembers": loadModule("./dynastyMembers.ts", { "@/lib/dynasty/coachName": loadModule("../lib/dynasty/coachName.ts", {}) }),
    "@/bot/dynastyWeekSync": options.realWeekSync ?? {
      getApiPeriodKey: (response) =>
        `${response.league_id}:${response.period.season}:${response.period.id}`,
      getWeekIndexFromApiPeriod: () => options.weekNumber ?? 5,
    },
    "@/bot/effectiveDeadline": loadModule("./effectiveDeadline.ts", {}),
    "@/lib/weekSchedule": loadModule("../lib/weekSchedule.ts", {}),
    "@/bot/logger": {
      logError: (...args) => options.errors?.push(args),
      logWarn: (...args) => options.warnings?.push(args),
    },
    "@/bot/store/readyStore": {
      getReadyStore: () => ({
        getWeekState: async () => {
          if (options.error) throw options.error;
          return options.weekState ?? {
            weekNumber: 5,
            apiPeriodKey: "123:2027:8",
            deadline: "2026-03-22T12:00:00.000Z",
          };
        },
      }),
    },
    "@/bot/store/dynastyAdvanceStore": {
      getDynastyAdvanceStore: () => ({
        listDeclarations: async () => options.declarations ?? [],
        notificationSent: async () => options.earlyDeadline !== undefined,
        getDeadline: async () => options.earlyDeadline,
      }),
    },
    "@/bot/ui/dynastyStatusPoster": {
      renderDynastyStatusPoster: async (input) => {
        posterCalls.push(input);
        return Buffer.from("poster-image");
      },
    },
  });
}

test("status snapshot comes directly from the API and includes persisted Discord links", async () => {
  const response = makeResponse();
  const { module, calls, links } = loadDynastyStatus({ response });
  const snapshot = await module.getDynastyStatusSnapshot();

  assert.equal(snapshot.response, response);
  assert.deepEqual(snapshot.links, links);
  assert.equal(snapshot.periodDisplayName, "Week 4");
  assert.equal(calls[0].options.apiKey, "test-key");
  assert.equal(calls[0].options.etagCache, false);
  assert.equal(calls[1].query, undefined);
});

test("status does not fall back when the key is missing or the API fails", async () => {
  const missingKey = loadDynastyStatus({ apiKey: "" });
  await assert.rejects(missingKey.module.getDynastyMembersResponse(), /DYNASTY_API_KEY/);

  const unavailable = loadDynastyStatus({ failure: new Error("offline") });
  await assert.rejects(unavailable.module.getDynastyMembersResponse(), /offline/);
});

test("ready buttons are limited to the linked member and the current API period", async () => {
  const saved = [];
  const { module } = loadDynastyStatus({
    advanceStore: { setDeclaration: async (...args) => saved.push(args) },
  });
  const replies = [];
  const interaction = {
    customId: "dynasty-ready:ready:123:2027:8",
    user: { id: "discord-1" },
    client: {},
    deferReply: async () => {},
    editReply: async (message) => replies.push(message),
  };
  assert.equal(await module.handleDynastyStatusButton(interaction), true);
  assert.deepEqual(saved[0], [123, "123:2027:8", 2001, "discord-1", true]);
  assert.match(replies[0], /does not change your in-game status/i);
  interaction.customId = "dynasty-ready:undo:123:2027:8";
  await module.handleDynastyStatusButton(interaction);
  assert.equal(saved[1][4], false);
  interaction.customId = "dynasty-ready:ready:123:2027:7";
  await module.handleDynastyStatusButton(interaction);
  assert.equal(saved.length, 2);
  assert.match(replies[2], /week changed/i);
  interaction.customId = "dynasty-ready:ready:123:2027:8";
  interaction.user.id = "unlinked";
  await module.handleDynastyStatusButton(interaction);
  assert.equal(saved.length, 2);
  assert.match(replies[3], /registered/i);
});

test("status message attaches the poster without separate text", async () => {
  const posterCalls = [];
  const ui = loadDynastyMembersUi(posterCalls);
  const message = await ui.buildDynastyMembersMessage({
    response: makeResponse(),
    periodDisplayName: "Week 4",
    pulledAt: "2026-03-20T12:35:00.000Z",
    links: [{
      discordUserId: "discord-1",
      leagueId: 123,
      memberUserId: 2001,
      teamKey: 101,
    }],
  });
  assert.equal(message.embeds.length, 0);
  assert.equal(message.content, "");
  assert.equal(posterCalls[0].members.length, 1);
  assert.equal(posterCalls[0].members[0].teamName, "Team 1");
  assert.equal(posterCalls[0].members[0].userName, "Coach 1");
  assert.equal(posterCalls[0].members[0].gameResult, "W 35-14");
  assert.equal(posterCalls[0].deadline, "2026-03-22T12:00:00.000Z");
  assert.equal("online" in posterCalls[0].members[0], false);
  assert.equal(message.files[0].name, "dynasty-status.png");
  assert.deepEqual(JSON.parse(JSON.stringify(message.allowedMentions)), { parse: [] });
});

test("status hides stale or unavailable calendar deadlines", async () => {
  const snapshot = {
    response: makeResponse(),
    periodDisplayName: "Week 4",
    pulledAt: "2026-03-20T12:35:00.000Z",
    links: [],
  };
  for (const weekState of [
    { weekNumber: 5, apiPeriodKey: "123:2026:8", deadline: "2026-03-22T12:00:00Z" },
    { weekNumber: 4, apiPeriodKey: "123:2027:8", deadline: "2026-03-22T12:00:00Z" },
    { weekNumber: 5, apiPeriodKey: "123:2027:8", deadline: "invalid" },
  ]) {
    const calls = [];
    const warnings = [];
    await loadDynastyMembersUi(calls, { weekState, warnings }).buildDynastyMembersMessage(snapshot);
    assert.equal(calls[0].deadline, undefined);
    assert.equal(warnings.length, 1);
  }

  const calls = [];
  const errors = [];
  const error = new Error("database offline");
  await loadDynastyMembersUi(calls, { error, errors }).buildDynastyMembersMessage(snapshot);
  assert.equal(calls[0].deadline, undefined);
  assert.equal(errors[0][1], error);
});

test("calendar stores expose the API period associated with their deadlines", async () => {
  const weekSchedule = {
    clampWeekIndex: (index) => index,
    isValidWeekIndex: (index) => index >= 0,
    getWeekByIndex: () => ({ isGameWeek: true }),
    getWeekName: (index) => `Week ${index}`,
    calculateDeadline: () => "2026-03-22T12:00:00Z",
  };
  const commonDependencies = {
    "@/bot/gameSchedule": {},
    "@/bot/store/teamNaming": {},
    "@/lib/weekSchedule": weekSchedule,
  };
  const announcements = [];
  const { InMemoryReadyStore } = loadModule("./store/readyStore.ts", {
    ...commonDependencies,
    "@/bot/config": {},
    "@/bot/store/supabaseReadyStore": {},
    "@/bot/store/weekAnnouncementStore": { getWeekAnnouncementStore: () => ({ enqueue: async (item) => announcements.push(item) }) },
    "@/lib/supabase/service": {},
  });
  const memory = new InMemoryReadyStore({ dynastyId: "dynasty", startWeek: 0 });
  assert.equal((await memory.getWeekState()).apiPeriodKey, undefined);
  const synced = await memory.syncWeekFromApi("123:2027:8", 5);
  assert.equal(synced.weekState.apiPeriodKey, "123:2027:8");
  assert.equal((await memory.getWeekState()).apiPeriodKey, "123:2027:8");
  assert.equal(announcements.length, 0);
  await memory.syncWeekFromApi("123:2027:8", 4);
  assert.equal(announcements.length, 0);
  await memory.syncWeekFromApi("123:2027:9", 5);
  assert.equal(announcements.length, 1);
  assert.equal(announcements[0].periodKey, "123:2027:9");

  const { SupabaseReadyStore } = loadModule("./store/supabaseReadyStore.ts", commonDependencies);
  const row = {
    dynasty_id: "dynasty",
    current_week: 5,
    deadline: "2026-03-22T12:00:00Z",
    week_started_at: null,
    game_schedule: {},
    game_schedule_updated_at: null,
    api_period_key: "123:2027:8",
  };
  const query = {
    select: () => query,
    eq: () => query,
    maybeSingle: async () => ({ data: row, error: null }),
  };
  const database = new SupabaseReadyStore({ dynastyId: "dynasty" }, { from: () => query });
  const state = await database.getWeekState();
  assert.equal(state.apiPeriodKey, "123:2027:8");
  assert.equal(state.deadline, row.deadline);
});

test("status pagination includes every member and retains the selected page on refresh", async () => {
  const posterCalls = [];
  const ui = loadDynastyMembersUi(posterCalls);
  const response = makeResponse(Array.from({ length: 13 }, (_, i) => makeMember(i + 1)));
  const links = [];
  const snapshot = {
    response,
    links,
    pulledAt: "2026-03-20T12:35:00.000Z",
    periodDisplayName: "Week 4",
  };
  const firstPage = await ui.buildDynastyMembersMessage(snapshot, 0);
  const secondPage = await ui.buildDynastyMembersMessage(snapshot, 1);

  assert.equal(posterCalls[0].members.length, 12);
  assert.equal(posterCalls[1].members.length, 1);
  assert.equal(firstPage.content, "");
  assert.equal(secondPage.content, "");
  assert.ok(posterCalls[0].members.some((member) => member.teamName === "Team 13"));
  // Elo-sorted (all equal here), so ties fall back to team name order.
  const eloOrder = Array.from({ length: 13 }, (_, i) => `Team ${i + 1}`).sort((a, b) => a.localeCompare(b));
  assert.equal(posterCalls[1].members[0].teamName, eloOrder[12]);
  assert.deepEqual(
    [...posterCalls[0].members, ...posterCalls[1].members].map((member) => member.teamName).sort(),
    eloOrder,
  );

  const buttons = secondPage.components[0].toJSON().components;
  assert.equal(buttons[0].custom_id, "dynasty-status:page:0");
  assert.equal(buttons[1].custom_id, "dynasty-status:page:2");
  assert.equal(buttons[2].custom_id, "dynasty-status:refresh:1");
  assert.equal(buttons[2].label, "Refresh (2/2)");
  assert.equal(ui.getDynastyStatusPageFromCustomId(buttons[2].custom_id), 1);
});

test("status poster fits on one page and omits the pc-sync-01 member", async () => {
  const posterCalls = [];
  const ui = loadDynastyMembersUi(posterCalls);
  const data = Array.from({ length: 9 }, (_, i) => makeMember(i + 1));
  data[4].user_name = "pc-sync-01";
  const message = await ui.buildDynastyMembersMessage({
    response: makeResponse(data),
    periodDisplayName: "Week 4",
    pulledAt: "2026-03-20T12:35:00.000Z",
    links: [],
  });
  assert.equal(message.content, "");
  assert.equal(posterCalls[0].members.length, 8);
  assert.ok(posterCalls[0].members.every((member) => member.userName !== "pc-sync-01"));
  assert.ok(!message.content.includes("pc-sync-01"));
});

test("status poster sorts ready members first without Discord details", async () => {
  const posterCalls = [];
  const ui = loadDynastyMembersUi(posterCalls);
  const response = makeResponse([makeMember(2), makeMember(1)]);
  const message = await ui.buildDynastyMembersMessage(
    {
      response,
      pulledAt: "2026-03-20T12:35:00.000Z",
      links: [{
        discordUserId: "discord-1",
        leagueId: 123,
        memberUserId: 2001,
        teamKey: 101,
      }],
      periodDisplayName: "Week 4",
    },
    0,
  );

  assert.equal(posterCalls[0].members[0].teamName, "Team 1");
  assert.equal(posterCalls[0].members[0].ready, true);
  assert.equal("discordName" in posterCalls[0].members[0], false);
  assert.equal("linked" in posterCalls[0].members[0], false);
  assert.equal(message.content, "");
});

test("Discord declarations are displayed separately and require the current link", async () => {
  const posterCalls = [];
  const ui = loadDynastyMembersUi(posterCalls, { declarations: [
    { memberUserId: 2002, discordUserId: "discord-2" },
    { memberUserId: 2004, discordUserId: "former-user" },
  ] });
  const response = makeResponse([makeMember(4), makeMember(2), makeMember(1)]);
  const message = await ui.buildDynastyMembersMessage({
    response, periodDisplayName: "Week 4", pulledAt: "2026-03-20T12:35:00Z",
    links: [
      { memberUserId: 2002, discordUserId: "discord-2" },
      { memberUserId: 2004, discordUserId: "new-user" },
    ],
  });
  assert.equal(posterCalls[0].members[0].ready, true);
  assert.equal(posterCalls[0].members[1].declaredReady, true);
  assert.equal(posterCalls[0].members[2].declaredReady, false);
  const buttons = message.components[0].toJSON().components;
  assert.equal(buttons[1].custom_id, "dynasty-ready:ready:123:2027:8");
  assert.equal(buttons[2].custom_id, "dynasty-ready:undo:123:2027:8");
});

test("a preseason API period shows the synchronized advance deadline", async () => {
  const realWeekSync = loadModule("./dynastyWeekSync.ts", {
    "@/bot/logger": { logBot() {}, logWarn() {}, logError() {} },
    "@/bot/store/readyStore": { getReadyStore: () => ({}) },
    "@/lib/weekSchedule": loadModule("../lib/weekSchedule.ts", {}),
  });
  const response = makeResponse();
  response.period = { ...response.period, id: 3, season: 2026, season_text: "2026 PRE Wk 1" };
  assert.equal(realWeekSync.getWeekIndexFromApiPeriod(response.period), 0);

  const posterCalls = [];
  const warnings = [];
  await loadDynastyMembersUi(posterCalls, {
    realWeekSync,
    warnings,
    weekState: { weekNumber: 0, apiPeriodKey: "123:2026:3", deadline: "2026-12-23T12:00:00.000Z" },
  }).buildDynastyMembersMessage({
    response,
    periodDisplayName: "Preseason",
    pulledAt: "2026-12-22T12:35:00.000Z",
    links: [],
  });

  assert.equal(posterCalls[0].deadline, "2026-12-23T12:00:00.000Z");
  assert.equal(warnings.length, 0);
});

test("status dashboard counts 64-bit member user ID ready declarations as valid", async () => {
  const memberUserIdMod = loadModule("./store/memberUserId.ts", {});
  const { InMemoryDynastyAdvanceStore } = loadModule("./store/dynastyAdvanceStore.ts", {
    "@/lib/supabase/service": { getSupabaseServiceClient: () => ({}), hasSupabaseServiceCredentials: () => false },
    "@/bot/store/memberUserId": memberUserIdMod,
  });
  const advanceStore = new InMemoryDynastyAdvanceStore();
  await advanceStore.setDeclaration(123, "123:2027:8", 1005453896963, "discord-tony", true);
  const declarations = await advanceStore.listDeclarations(123, "123:2027:8");

  const bigMember = {
    ...makeMember(1),
    user_id: 1005453896963,
    user_name: "vAutoBoard",
    team_key: 145,
    team_name: "Clemson",
    ready_to_advance: false,
  };
  const posterCalls = [];
  const ui = loadDynastyMembersUi(posterCalls, { declarations });
  await ui.buildDynastyMembersMessage({
    response: makeResponse([bigMember]),
    periodDisplayName: "Week 4",
    pulledAt: "2026-03-20T12:35:00.000Z",
    links: [{
      discordUserId: "discord-tony",
      leagueId: 123,
      memberUserId: 1005453896963,
      teamKey: 145,
    }],
  });
  assert.equal(posterCalls[0].members[0].teamName, "Clemson");
  assert.equal(posterCalls[0].members[0].declaredReady, true);
});

test("clicking Declare ready triggers checkAllReadyAfterDeclaration without changing the ephemeral reply", async () => {
  const checkCalls = [];
  const replies = [];
  const { module } = loadDynastyStatus({
    advanceStore: { setDeclaration: async () => {} },
    checkAllReadyAfterDeclaration: async (client) => {
      checkCalls.push(client);
    },
  });
  const fakeClient = { tag: "bot-client" };
  const interaction = {
    customId: "dynasty-ready:ready:123:2027:8",
    user: { id: "discord-1" },
    client: fakeClient,
    deferReply: async () => {},
    editReply: async (msg) => replies.push(msg),
  };
  const handled = await module.handleDynastyStatusButton(interaction);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(handled, true);
  assert.equal(replies[0], "You declared ready in Discord. This does not change your in-game status.");
  assert.equal(checkCalls.length, 1);
  assert.equal(checkCalls[0], fakeClient);
});

test("a failing all-ready check after Declare ready does not change the button reply", async () => {
  const replies = [];
  const { module } = loadDynastyStatus({
    advanceStore: { setDeclaration: async () => {} },
    checkAllReadyAfterDeclaration: async () => {
      throw new Error("check boom");
    },
  });
  const interaction = {
    customId: "dynasty-ready:ready:123:2027:8",
    user: { id: "discord-1" },
    client: {},
    deferReply: async () => {},
    editReply: async (msg) => replies.push(msg),
  };
  const handled = await module.handleDynastyStatusButton(interaction);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(handled, true);
  assert.equal(replies.length, 1);
  assert.equal(replies[0], "You declared ready in Discord. This does not change your in-game status.");
});

test("a stale-period Declare ready click does not trigger the all-ready check", async () => {
  const checkCalls = [];
  const replies = [];
  const { module } = loadDynastyStatus({
    advanceStore: { setDeclaration: async () => {} },
    checkAllReadyAfterDeclaration: async () => {
      checkCalls.push(true);
    },
  });
  const interaction = {
    customId: "dynasty-ready:ready:123:2027:7",
    user: { id: "discord-1" },
    client: {},
    deferReply: async () => {},
    editReply: async (msg) => replies.push(msg),
  };
  const handled = await module.handleDynastyStatusButton(interaction);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(handled, true);
  assert.equal(replies[0], "The week changed. Refresh the dashboard and try again.");
  assert.equal(checkCalls.length, 0);
});

test("status snapshot falls back to empty links when link store fails", async () => {
  const loadedModule = loadModule("./dynastyStatus.ts", {
    "cfb27-dynasty": {
      DynastyClient: class {
        async listMembers() { return makeResponse(); }
      },
    },
    "@/bot/config": { getDynastyApiKey: () => "test-key" },
    "@/bot/dynastyReadinessActions": { applyReadyDeclaration: async () => {}, refreshAfterDeclaration: async () => {} },
    "@/bot/logger": { logError: () => {} },
    "@/bot/store/dynastyMemberLinks": {
      getDynastyMemberLinkStore: () => ({
        listForLeague: async () => { throw new Error("db down"); },
      }),
    },
    "@/bot/dynastyWeekSync": {
      getApiPeriodDisplayName: () => "2026 REG Wk 1",
      syncDynastyWeekFromSnapshot: async () => {},
    },
    "@/bot/ui/dynastyMembers": {
      buildDynastyMembersMessage: async () => ({}),
      getDynastyStatusPageFromCustomId: () => undefined,
    },
  });
  const snap = await loadedModule.getDynastyStatusSnapshot();
  assert.deepEqual(JSON.parse(JSON.stringify(snap.links)), []);
});

function chaosCoach(index, team, gamertag, ready = false) {
  return { ...makeMember(index), team_name: team, user_name: gamertag, ready_to_advance: ready };
}

const chaosCoaches = [
  chaosCoach(1, "Ohio State", "rgtag", true),
  chaosCoach(2, "Georgia", "derektag"),
  chaosCoach(3, "Alabama", "kevintag", true),
  chaosCoach(4, "Oregon", "altag"),
  chaosCoach(5, "Texas", "tonytag"),
  chaosCoach(6, "Penn State", "gricetag", true),
  chaosCoach(7, "Miami", "jpatt-tag"),
  { ...makeMember(8), user_name: "pc-sync-01", team_name: "CPU Team" },
];
const chaosLinks = [
  ["Rob", 1], ["Derek", 2], ["Kevin", 3], ["Al", 4], ["Tony", 5], ["Grice", 6], ["JPATT", 7],
].map(([displayName, i]) => ({
  discordUserId: `discord-${i}`,
  leagueId: 123,
  memberUserId: 2000 + i,
  teamKey: 100 + i,
  displayName,
}));
const chaosDeps = {
  listStandings: async () => ({
    data: [
      { team_key: 101, rank: 1, overall: 96, wins: 0, losses: 0 },
      { team_key: 102, rank: 2, overall: 96, wins: 0, losses: 0 },
      { team_key: 103, rank: 4, overall: 94, wins: 0, losses: 0 },
      { team_key: 104, rank: 6, overall: 93, wins: 0, losses: 0 },
      { team_key: 105, rank: 8, overall: 92, wins: 0, losses: 0 },
      { team_key: 106, rank: 11, overall: 91, wins: 0, losses: 0 },
      { team_key: 107, rank: 15, overall: 90, wins: 0, losses: 0 },
    ],
  }),
  getEloRankings: async () => ({ rankings: [] }),
  getLeagueName: async () => "Chaos Two",
};

test("status dashboard rows are Elo-sorted with preferred coach names and exclude pc-sync-01", async () => {
  const posterCalls = [];
  const ui = loadDynastyMembersUi(posterCalls, {
    declarations: [{ memberUserId: 2002, discordUserId: "discord-2" }],
  });
  const response = makeResponse([...chaosCoaches].reverse());
  response.period = { ...response.period, season: 2026, season_text: "2026 PRE Wk 1" };
  await ui.buildDynastyMembersMessage(
    { response, links: chaosLinks, pulledAt: "2026-12-23T12:35:00.000Z", periodDisplayName: "2026 PRE Wk 1" },
    0,
    chaosDeps,
  );
  const input = posterCalls[0];
  assert.equal(input.members.length, 7, "all 7 human coaches render, no truncation");
  assert.deepEqual(
    input.members.map((m) => m.teamName),
    ["Ohio State", "Georgia", "Alabama", "Oregon", "Texas", "Penn State", "Miami"],
    "equal preseason Elo falls back to AP rank order",
  );
  assert.deepEqual(input.members.map((m) => m.eloPosition), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(
    input.members.map((m) => m.userName),
    ["Rob", "Derek", "Kevin", "Al", "Tony", "Grice", "JPATT"],
  );
  assert.ok(input.members.every((m) => m.userName !== "pc-sync-01" && m.teamName !== "CPU Team"));
  assert.equal(input.members[0].apRank, 1);
  assert.equal(input.members[0].overall, 96);
  assert.ok(input.members.every((m) => m.record === undefined), "preseason with 0 games shows no record");
  assert.equal(input.readyCount, 4, "3 in-game ready plus 1 Discord declaration");
  assert.equal(input.coachCount, 7);
  assert.equal(input.members[1].declaredReady, true);
  assert.equal(input.periodDisplayName, "Preseason Setup");
  assert.equal(input.dynastyName, "Chaos Two");
});

test("status dashboard orders by Elo rating once ratings differ and shows records after games", async () => {
  const posterCalls = [];
  const ui = loadDynastyMembersUi(posterCalls);
  await ui.buildDynastyMembersMessage(
    { response: makeResponse(chaosCoaches), links: chaosLinks, pulledAt: "2026-12-23T12:35:00.000Z", periodDisplayName: "Week 3" },
    0,
    {
      ...chaosDeps,
      listStandings: async () => ({ data: [{ team_key: 107, rank: 15, overall: 90, wins: 3, losses: 1 }] }),
      getEloRankings: async () => ({ rankings: [{ memberUserId: 2007, rating: 1580 }, { memberUserId: 2005, rating: 1540 }] }),
    },
  );
  const input = posterCalls[0];
  assert.equal(input.members[0].teamName, "Miami");
  assert.equal(input.members[0].userName, "JPATT");
  assert.equal(input.members[0].elo, 1580);
  assert.equal(input.members[1].teamName, "Texas");
  assert.equal(input.members[0].record, "3-1");
});

test("status dashboard survives standings and Elo outages", async () => {
  const posterCalls = [];
  const ui = loadDynastyMembersUi(posterCalls);
  await ui.buildDynastyMembersMessage(
    { response: makeResponse(chaosCoaches), links: chaosLinks, pulledAt: "2026-12-23T12:35:00.000Z", periodDisplayName: "Preseason" },
    0,
    {
      listStandings: async () => { throw new Error("standings offline"); },
      getEloRankings: async () => { throw new Error("elo offline"); },
      getLeagueName: async () => { throw new Error("league offline"); },
    },
  );
  assert.equal(posterCalls[0].members.length, 7);
  assert.equal(posterCalls[0].dynastyName, undefined);
});

test("in-game week labels replace raw API period text", async () => {
  const ui = loadDynastyMembersUi([]);
  assert.equal(ui.toInGameWeekLabel("2026 PRE Wk 1", 2026), "Preseason Setup");
  assert.equal(ui.toInGameWeekLabel("2026 REG Wk 1", 2026), "Week 0");
  assert.equal(ui.toInGameWeekLabel("2026 REG Wk 5", 2026), "Week 4");
  assert.equal(ui.toInGameWeekLabel("Week 2"), "Week 2");
});
