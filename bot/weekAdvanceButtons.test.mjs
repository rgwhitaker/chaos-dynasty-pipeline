import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as discord from "discord.js";

function loadTs(relPath, deps = {}) {
  const fullUrl = new URL(relPath, import.meta.url);
  const localRequire = createRequire(fullUrl);
  const source = readFileSync(fullUrl, "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext(
    `(function(exports, require, module) {${compiled}\n})`,
    { console, process, Buffer, Intl, Date, URL, Set, Map, Math },
  )(mod.exports, (name) => {
    if (name in deps) return deps[name];
    return localRequire(name);
  }, mod);
  return mod.exports;
}

const weekSchedule = loadTs("../lib/weekSchedule.ts");
const coachName = loadTs("../lib/dynasty/coachName.ts");
const dynastyMembers = loadTs("./dynastyMembers.ts", {
  "@/lib/dynasty/coachName": coachName,
});
const dynastyReadiness = loadTs("./dynastyReadiness.ts", {
  "@/bot/dynastyMembers": dynastyMembers,
});
const seasonLabels = loadTs("../lib/season/labels.ts", { "@/lib/weekSchedule": weekSchedule });
const dynastyWeekSync = loadTs("./dynastyWeekSync.ts", {
  "@/bot/logger": { logBot: () => {}, logWarn: () => {} },
  "@/bot/store/readyStore": {},
  "@/lib/season/labels": seasonLabels,
  "@/lib/weekSchedule": weekSchedule,
});

function createHarness(overrides = {}) {
  const setDeclarationCalls = [];
  const dashboardCalls = [];
  const allReadyCalls = [];
  let generateAndPostCalled = false;
  let recruitingWriteCalled = false;

  const declarations = [...(overrides.declarations ?? [])];
  const advanceStore = {
    listDeclarations: async () => declarations,
    setDeclaration: async (leagueId, periodKey, memberUserId, discordUserId, ready) => {
      setDeclarationCalls.push({ leagueId, periodKey, memberUserId, discordUserId, ready });
      const idx = declarations.findIndex((d) => d.memberUserId === memberUserId);
      if (ready) {
        if (idx >= 0) declarations[idx] = { memberUserId, discordUserId };
        else declarations.push({ memberUserId, discordUserId });
      } else if (idx >= 0) {
        declarations.splice(idx, 1);
      }
    },
  };

  const readinessActions = loadTs("./dynastyReadinessActions.ts", {
    "@/bot/dynastyMembers": dynastyMembers,
    "@/bot/dynastyWeekSync": dynastyWeekSync,
    "@/bot/logger": { logError: () => {} },
    "@/bot/store/newsletterEditionStore": {
      getNewsletterEditionStore: () => ({
        getLatestPublished: async () => overrides.latestPublishedEdition,
      }),
    },
    "@/bot/store/newsletterEditionStore": {
      getNewsletterEditionStore: () => ({
        getLatestPublished: async () => overrides.latestPublishedEdition,
      }),
    },
    "@/bot/store/dynastyAdvanceStore": { getDynastyAdvanceStore: () => advanceStore },
    "@/bot/statusDashboard": { updateStatusDashboard: async (...args) => dashboardCalls.push(args) },
    "@/bot/dynastyAdvanceNotifications": { checkAllReadyAfterDeclaration: async (...args) => allReadyCalls.push(args) },
  });

  const defaultSnapshot = overrides.snapshot ?? {
    response: {
      league_id: 5659488,
      data_version: 12,
      period: { id: 3, season: 2026, season_text: "2026 REG Wk 1", first_seen_at: "", last_seen_at: "" },
      data: [
        { user_id: 101, user_name: "Alonius38", team_key: 10, team_name: "Oregon", role: "Owner", ready_to_advance: false },
        { user_id: 102, user_name: "Buckeye3333", team_key: 20, team_name: "Ohio State", role: "Member", ready_to_advance: true },
        { user_id: 103, user_name: "Dodgerblue2544", team_key: 30, team_name: "Miami", role: "Member", ready_to_advance: false },
        { user_id: 999, user_name: "pc-sync-01", team_key: 99, team_name: "Akron", role: "Member", ready_to_advance: false },
      ],
    },
    links: [
      { discordUserId: "u-oregon", leagueId: 5659488, memberUserId: 101, teamKey: 10 },
      { discordUserId: "u-osu", leagueId: 5659488, memberUserId: 102, teamKey: 20 },
      { discordUserId: "u-sync", leagueId: 5659488, memberUserId: 999, teamKey: 99 },
    ],
    pulledAt: "2026-12-23T00:00:00.000Z",
    periodDisplayName: "Week 0",
  };

  const api = {
    listSchedule: overrides.listSchedule ?? (async () => ({
      data: [
        {
          key: 1, season: 2026, week: 1, displayed_week: "Week 0", played: false,
          home: { team: "Oregon", team_key: 10, score: 0, user_id: 101, user_name: "Alonius38", rank_at_game: 6 },
          away: { team: "Ohio State", team_key: 20, score: 0, user_id: 102, user_name: "Buckeye3333", rank_at_game: 3 },
        },
      ],
    })),
    listStandings: overrides.listStandings ?? (async () => ({
      data: [
        { team_key: 10, name: "Oregon", rank: 6, record: "0-0", wins: 0, losses: 0, overall: 90, offense: 91, defense: 89 },
        { team_key: 20, name: "Ohio State", rank: 3, record: "0-0", wins: 0, losses: 0, overall: 92, offense: 92, defense: 91 },
      ],
    })),
  };

  const buttons = loadTs("./weekAdvanceButtons.ts", {
    "@/lib/website/siteLinks": { siteUrl: (p = "/") => "https://chaos-dynasty-pipeline-production.up.railway.app" + (p === "/" ? "" : p) },
    "discord.js": discord,
    "@/bot/dynastyMembers": dynastyMembers,
    "@/bot/dynastyReadiness": dynastyReadiness,
    "@/bot/dynastyReadinessActions": readinessActions,
    "@/bot/dynastyStatus": {
      getDynastyStatusSnapshot: async () => defaultSnapshot,
      getDynastyApiClient: () => api,
    },
    "@/bot/dynastyWeekSync": dynastyWeekSync,
    "@/bot/logger": { logError: () => {} },
    "@/bot/matchups": {
      calculateMatchupProjection: () => ({ homeWinProbability: 0.47, projectedHomeScore: 27, projectedAwayScore: 29 }),
      loadMatchupHeadToHead: async () => ({ wins: 2, losses: 1, ties: 0 }),
      generateAndPostMatchups: async () => { generateAndPostCalled = true; },
    },
    "@/bot/recruiting": {
      getRecruitingViewData: overrides.getRecruitingViewData ?? (async () => ({
        highlights: { available: true, leagueStandings: [], nationalTop: [], newEvents: [], topCommits: [], flips: [], battles: [], teamBoards: {} },
      })),
      isRecruitingNoDataError: (err) => err?.code === "not_found",
      processRecruitingNews: async () => { recruitingWriteCalled = true; },
    },
    "@/bot/recruitingButtons": {
      buildRecruitingComponents: () => [{ type: "recruiting-row" }],
    },
    "@/bot/store/newsletterEditionStore": {
      getNewsletterEditionStore: () => ({
        getLatestPublished: async () => overrides.latestPublishedEdition,
      }),
    },
    "@/bot/store/dynastyAdvanceStore": { getDynastyAdvanceStore: () => advanceStore },
    "@/bot/ui/recruitingPoster": {
      renderRecruitingClassPoster: async () => ({ attachment: Buffer.from("png"), name: "recruiting.png" }),
    },
    "@/bot/weekAdvanceCardData": {
      normalizeScheduleWeekIndex: (label, season) => {
        const exact = weekSchedule.findWeekIndexByName(label.trim());
        return exact >= 0 ? exact : dynastyWeekSync.getWeekIndexFromApiPeriod({ id: 0, season, season_text: label, first_seen_at: "", last_seen_at: "" });
      },
    },
    "@/lib/recruiting/news": {
      formatRecruitingSummary: () => "Recruiting class standings summary",
    },
    "@/lib/weekSchedule": weekSchedule,
  });

  return {
    buttons,
    setDeclarationCalls,
    dashboardCalls,
    allReadyCalls,
    wasGenerateAndPostCalled: () => generateAndPostCalled,
    wasRecruitingWriteCalled: () => recruitingWriteCalled,
  };
}

function makeInteraction(customId, userId = "u-oregon", messageContent = "") {
  const replies = [];
  const defers = [];
  return {
    customId,
    user: { id: userId },
    client: {},
    message: { content: messageContent },
    deferReply: async (opts) => defers.push(opts),
    reply: async (payload) => replies.push(payload),
    editReply: async (payload) => replies.push(payload),
    replies,
    defers,
  };
}

test("parseWeekAdvanceCustomId accepts the three valid actions and rejects others", async () => {
  const { buttons } = createHarness();
  assert.deepEqual({ ...buttons.parseWeekAdvanceCustomId("week-advance:ready:5659488:2026:3") }, {
    action: "ready", leagueId: 5659488, season: 2026, periodId: 3,
  });
  assert.deepEqual({ ...buttons.parseWeekAdvanceCustomId("week-advance:matchups:5659488:2026:3") }, {
    action: "matchups", leagueId: 5659488, season: 2026, periodId: 3,
  });
  assert.deepEqual({ ...buttons.parseWeekAdvanceCustomId("week-advance:recruiting:5659488:2026:3") }, {
    action: "recruiting", leagueId: 5659488, season: 2026, periodId: 3,
  });
  assert.equal(buttons.parseWeekAdvanceCustomId("week-advance:unknown:1:2:3"), undefined);
  assert.equal(buttons.parseWeekAdvanceCustomId("week-advance:ready:1:2"), undefined);
  assert.equal(buttons.parseWeekAdvanceCustomId("newsletter:recap:1:2:3"), undefined);

  const nonMatch = makeInteraction("newsletter:recap:1:2:3");
  assert.equal(await buttons.handleWeekAdvanceButton(nonMatch), false);

  const badWeekAdv = makeInteraction("week-advance:bogus:1:2:3");
  assert.equal(await buttons.handleWeekAdvanceButton(badWeekAdv), true);
  assert.equal(badWeekAdv.replies[0].ephemeral, true);
  assert.match(badWeekAdv.replies[0].content, /isn't available anymore/i);
});

test("Declare Ready toggles ready -> undo, updates dashboard, and fires all-ready check", async () => {
  const h = createHarness();

  // First click: declare ready
  const i1 = makeInteraction("week-advance:ready:5659488:2026:3", "u-oregon");
  assert.equal(await h.buttons.handleWeekAdvanceButton(i1), true);
  assert.equal(i1.defers[0].ephemeral, true);
  assert.equal(h.setDeclarationCalls.length, 1);
  assert.equal(h.setDeclarationCalls[0].ready, true);
  assert.match(i1.replies[0].content, /marked ready for \*\*Week 0\*\*/);
  assert.equal(h.dashboardCalls.length, 1);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(h.allReadyCalls.length, 1);

  // Second click: undo
  const i2 = makeInteraction("week-advance:ready:5659488:2026:3", "u-oregon");
  await h.buttons.handleWeekAdvanceButton(i2);
  assert.equal(h.setDeclarationCalls.length, 2);
  assert.equal(h.setDeclarationCalls[1].ready, false);
  assert.match(i2.replies[0].content, /declaration for \*\*Week 0\*\* was removed/);
});

test("Declare Ready handles in-game ready, unlinked user, pc-sync-01, and stale period without mutation", async () => {
  const h = createHarness();

  // In-game ready
  const iInGame = makeInteraction("week-advance:ready:5659488:2026:3", "u-osu");
  await h.buttons.handleWeekAdvanceButton(iInGame);
  assert.equal(h.setDeclarationCalls.length, 0);
  assert.match(iInGame.replies[0].content, /already marked ready in-game/i);

  // Unlinked user (must NOT mention any slash command)
  const iUnlinked = makeInteraction("week-advance:ready:5659488:2026:3", "u-stranger");
  await h.buttons.handleWeekAdvanceButton(iUnlinked);
  assert.equal(h.setDeclarationCalls.length, 0);
  assert.match(iUnlinked.replies[0].content, /isn't linked to a coach/i);
  assert.doesNotMatch(iUnlinked.replies[0].content, /\/\w+/);

  // pc-sync-01 link -> same unlinked reply, no mutation
  const iSync = makeInteraction("week-advance:ready:5659488:2026:3", "u-sync");
  await h.buttons.handleWeekAdvanceButton(iSync);
  assert.equal(h.setDeclarationCalls.length, 0);
  assert.match(iSync.replies[0].content, /isn't linked to a coach/i);
  assert.doesNotMatch(iSync.replies[0].content, /\/\w+/);

  // Stale period -> no mutation + advanced message
  const iStale = makeInteraction("week-advance:ready:5659488:2026:2", "u-oregon");
  await h.buttons.handleWeekAdvanceButton(iStale);
  assert.equal(h.setDeclarationCalls.length, 0);
  assert.match(iStale.replies[0].content, /already advanced.*Week 0/i);
});

test("Matchup Previews replies ephemerally with coach slate + PvP section, handles stale and non-game, never calls generateAndPostMatchups", async () => {
  const h = createHarness();
  const i1 = makeInteraction("week-advance:matchups:5659488:2026:3");
  await h.buttons.handleWeekAdvanceButton(i1);
  assert.equal(i1.defers[0].ephemeral, true);
  assert.equal(h.wasGenerateAndPostCalled(), false);
  const text = i1.replies[0].content;
  assert.match(text, /Oregon.*Alonius38.*vs #3 Ohio State \(Home\)/);
  assert.match(text, /Miami.*Dodgerblue2544.*: Bye/);
  assert.match(text, /User vs user/);
  assert.match(text, /Projected: Ohio State 29-27 Oregon/);
  assert.match(text, /H2H: Oregon 2-1/);

  // Stale button prepends note
  const iStale = makeInteraction("week-advance:matchups:5659488:2026:1", "u-oregon", "<@&1> 📢 **Preseason → Preseason**");
  await h.buttons.handleWeekAdvanceButton(iStale);
  assert.match(iStale.replies[0].content, /showing \*\*Week 0\*\*/);

  // Non-game week
  const hNonGame = createHarness({
    snapshot: {
      response: {
        league_id: 5659488, data_version: 1,
        period: { id: 1, season: 2026, season_text: "2026 PRE Wk 1", first_seen_at: "", last_seen_at: "" },
        data: [],
      },
      links: [], pulledAt: "", periodDisplayName: "Preseason",
    },
  });
  const iNonGame = makeInteraction("week-advance:matchups:5659488:2026:1");
  await hNonGame.buttons.handleWeekAdvanceButton(iNonGame);
  assert.match(iNonGame.replies[0].content, /No games are scheduled in \*\*Preseason Setup\*\*/);
});

test("Recruiting News replies ephemerally with poster + components, or friendly empty note on undefined/404", async () => {
  const h = createHarness();
  const i1 = makeInteraction("week-advance:recruiting:5659488:2026:3");
  await h.buttons.handleWeekAdvanceButton(i1);
  assert.equal(i1.defers[0].ephemeral, true);
  assert.equal(i1.replies[0].files.length, 1);
  assert.equal(i1.replies[0].components.length, 1);
  assert.equal(h.wasRecruitingWriteCalled(), false);

  const hEmpty = createHarness({ getRecruitingViewData: async () => undefined });
  const iEmpty = makeInteraction("week-advance:recruiting:5659488:2026:3");
  await hEmpty.buttons.handleWeekAdvanceButton(iEmpty);
  assert.match(iEmpty.replies[0].content, /isn't available yet/i);

  const h404 = createHarness({
    getRecruitingViewData: async () => {
      const err = new Error("not found");
      err.code = "not_found";
      throw err;
    },
  });
  const i404 = makeInteraction("week-advance:recruiting:5659488:2026:3");
  await h404.buttons.handleWeekAdvanceButton(i404);
  assert.match(i404.replies[0].content, /isn't available yet/i);
});

test("buildWeekAdvanceButtons includes 4th Daily Drive button and parses newsletter customId", () => {
  const h = createHarness();
  const row = h.buttons.buildWeekAdvanceButtons("5659488:2026:3");
  const json = row.toJSON();
  assert.equal(json.components.length, 5);
  assert.equal(json.components[3].custom_id, "week-advance:newsletter:5659488:2026:3");
  assert.equal(json.components[3].label, "Daily Drive");
  assert.equal(json.components[4].label, "View Dashboard");
  assert.deepEqual(
    JSON.parse(JSON.stringify(h.buttons.parseWeekAdvanceCustomId("week-advance:newsletter:5659488:2026:3"))),
    { action: "newsletter", leagueId: 5659488, season: 2026, periodId: 3 },
  );
});

test("Daily Drive button returns stored published edition summary + link without calling Grok, and clean empty note in Preseason", async () => {
  // Published edition exists
  const hPublished = createHarness({
    latestPublishedEdition: {
      leagueId: 5659488,
      season: 2026,
      periodId: 3,
      periodText: "2026 REG Wk 1",
      editionKind: "weekly",
      status: "published",
      headline: "Ohio State Edges Oregon in Week 1 Thriller",
      editorial: {
        headline: "Ohio State Edges Oregon in Week 1 Thriller",
        subhead: "Kevin climbs to #1 in Elo after a late stop.",
        sections: { results: "Kevin knocked off Al 31-24 in the marquee opener." },
        storylineCallouts: [],
      },
      channelId: "chan-news",
      messageId: "msg-999",
    },
  });
  const iPub = makeInteraction("week-advance:newsletter:5659488:2026:3");
  iPub.guildId = "guild-1";
  await hPublished.buttons.handleWeekAdvanceButton(iPub);
  assert.equal(iPub.defers[0].ephemeral, true);
  assert.match(iPub.replies[0].content, /Ohio State Edges Oregon in Week 1 Thriller/);
  assert.doesNotMatch(iPub.replies[0].content, /Kevin knocked off Al 31-24/);
  assert.ok(iPub.replies[0].content.includes("/newsletter/2026/3"));
  assert.ok(!iPub.replies[0].content.includes("discord.com/channels"));

  // No edition exists yet (Preseason)
  const hEmpty = createHarness({ latestPublishedEdition: undefined });
  const iEmpty = makeInteraction("week-advance:newsletter:5659488:2026:1");
  await hEmpty.buttons.handleWeekAdvanceButton(iEmpty);
  assert.equal(iEmpty.defers[0].ephemeral, true);
  assert.match(iEmpty.replies[0].content, /hasn't published its first edition yet/i);
  assert.match(iEmpty.replies[0].content, /first week advance/i);
});

test("Matchup Previews button shows preferred display names in parentheses", async () => {
  const h = createHarness({
    snapshot: {
      response: {
        league_id: 5659488,
        data_version: 12,
        period: { id: 3, season: 2026, season_text: "2026 REG Wk 1", first_seen_at: "", last_seen_at: "" },
        data: [
          { user_id: 101, user_name: "Alonius38", team_key: 10, team_name: "Oregon", role: "Owner", ready_to_advance: false },
          { user_id: 102, user_name: "Buckeye3333", team_key: 20, team_name: "Ohio State", role: "Member", ready_to_advance: true },
        ],
      },
      links: [
        { discordUserId: "u-oregon", leagueId: 5659488, memberUserId: 101, teamKey: 10, displayName: "Al" },
        { discordUserId: "u-osu", leagueId: 5659488, memberUserId: 102, teamKey: 20, displayName: null },
      ],
      pulledAt: "2026-12-23T00:00:00Z",
      periodDisplayName: "2026 REG Wk 1",
    },
  });
  const i = makeInteraction("week-advance:matchups:5659488:2026:3");
  await h.buttons.handleWeekAdvanceButton(i);
  assert.match(i.replies[0].content, /\*\*Oregon\*\* \(Al\)/);
  assert.match(i.replies[0].content, /\*\*Ohio State\*\* \(Buckeye3333\)/);
});
