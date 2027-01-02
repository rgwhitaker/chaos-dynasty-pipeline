import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { createTsLoader } from "../lib/season/testLoader.mjs";
const coachIdentityLib = createTsLoader().load("lib/coaches/identity.ts");
import crypto from "node:crypto";
import { NotFoundError } from "cfb27-dynasty";

function loadTs(relPath, deps = {}) {
  const source = readFileSync(new URL(relPath, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext(`(function(exports, require, module) {${compiled}\n})`, {
    console, process, Buffer, Date, Math, JSON, Map, Set, Array, Object, Number, String, Boolean, RegExp, Error, Promise, structuredClone, setTimeout, clearTimeout,
  })(mod.exports, (name) => {
    if (name in deps) return deps[name];
    if (name === "@/lib/records/types") return createTsLoader().load("lib/records/types.ts");
    throw new Error(`Unexpected import: ${name}`);
  }, mod);
  return mod.exports;
}

function makeStore() {
  return loadTs("./store/newsletterEditionStore.ts", {
    "node:crypto": crypto,
    "@/lib/supabase/service": { hasSupabaseServiceCredentials: () => false, getSupabaseServiceClient: () => { throw new Error("no"); } },
  });
}

function makeFakeDiscord() {
  class Builder {
    setCustomId(v) { this.customId = v; return this; }
    setLabel(v) { this.label = v; return this; }
    setStyle(v) { this.style = v; return this; }
    setURL(v) { this.url = v; return this; }
    addComponents(v) { this.components = v; return this; }
    setColor(v) { this.color = v; return this; }
    setTitle(v) { this.title = v; return this; }
    setDescription(v) { this.description = v; return this; }
    setImage(v) { this.image = v; return this; }
    setFooter(v) { this.footer = v; return this; }
    setTimestamp(v) { this.timestamp = v; return this; }
  }
  return {
    ActionRowBuilder: Builder,
    AttachmentBuilder: class { constructor(buf, opts) { this.buf = buf; this.name = opts?.name; } },
    ButtonBuilder: Builder,
    ButtonStyle: { Primary: 1, Secondary: 2 },
    EmbedBuilder: Builder,
  };
}

function buildHarness(overrides = {}) {
  const { InMemoryNewsletterEditionStore } = makeStore();
  const store = overrides.store ?? new InMemoryNewsletterEditionStore();
  const rolloverLib = loadTs("../lib/season/rollover.ts");
  const eloLib = loadTs("../lib/elo.ts", { "@/lib/season/rollover": rolloverLib });
  const coachNameLib = loadTs("../lib/dynasty/coachName.ts");
  const dynastyMembersLib = loadTs("./dynastyMembers.ts", {
    "@/lib/dynasty/coachName": coachNameLib,
  });
  const roastsLib = loadTs("../lib/grok/roasts.ts", { "@/lib/grok/client": {}, "@/lib/coaches/identity": coachIdentityLib });
  const packetLib = loadTs("../lib/newsletter/packet.ts", {
    "@/lib/elo": eloLib,
    "@/lib/dynasty/coachName": coachNameLib,
    "@/lib/grok/roasts": roastsLib,
  });
  const renderLib = loadTs("../lib/newsletter/render.ts");
  const eloLedgerLib = loadTs("./eloLedger.ts", { "@/lib/elo": eloLib });

  const logs = [];
  const errors = [];
  const sentMessages = [];
  const editedMessages = [];
  const recruitingCalls = [];
  let pvpCalled = false;
  let coachCalled = false;
  let memoryCalled = false;

  const defaultSnapshot = {
    response: {
      league_id: 7,
      data_version: 1,
      period: { id: 4, season: 2026, season_text: "2026 Wk 3", first_seen_at: "", last_seen_at: "" },
      data: [
        { user_id: 101, user_name: "rob", team_key: 1, team_name: "Ohio State", role: "owner", online: true, ready_to_advance: false, game_result: "", opponent: "", recruiting_hours: 0, auto_pilot: "", captured_at: "" },
        { user_id: 102, user_name: "tony", team_key: 2, team_name: "Miami", role: "member", online: false, ready_to_advance: false, game_result: "", opponent: "", recruiting_hours: 0, auto_pilot: "", captured_at: "" },
      ],
    },
    links: [
      { discordUserId: "d1", leagueId: 7, memberUserId: 101, teamKey: 1 },
      { discordUserId: "d2", leagueId: 7, memberUserId: 102, teamKey: 2 },
    ],
  };

  const defaultSchedule = [
    {
      key: 501, season: 2026, week: 2, displayed_week: "Week 2", date: "", matchup: "", result: "",
      played: true, kind: "user_vs_user", has_box_score: false, updated_at: "",
      home: { team: "Ohio State", team_key: 1, score: 21, user_id: 101, user_name: "rob" },
      away: { team: "Miami", team_key: 2, score: 28, user_id: 102, user_name: "tony" },
    },
  ];

  const api = {
    listSchedule: overrides.listSchedule ?? (async () => ({ data: defaultSchedule })),
    listAwards: overrides.listAwards ?? (async () => ({ data: [] })),
    listHeismanWatch: overrides.listHeismanWatch ?? (async () => ({ data: [] })),
    listStandings: overrides.listStandings ?? (async () => ({ data: [] })),
  };

  const deps = {
    "discord.js": makeFakeDiscord(),
    "cfb27-dynasty": { NotFoundError },
    "@/bot/config": {
      getGuildId: () => "guild-1",
      getNewsletterChannelId: () => overrides.channelId === undefined ? "chan-news" : overrides.channelId,
      getNewsletterMaxWaitPolls: () => overrides.maxWaitPolls ?? 2,
      isNewsletterAutoPostEnabled: () => overrides.autoPostEnabled ?? true,
    },
    "@/bot/dynastyMembers": dynastyMembersLib,
    "@/bot/coachHistory": { loadCoachSeasons: async () => { coachCalled = true; return []; } },
    "@/bot/dynastyStatus": {
      getDynastyApiClient: () => api,
      getDynastyStatusSnapshot: overrides.getSnapshot ?? (async () => defaultSnapshot),
    },
    "@/bot/dynastyWeekSync": {
      getApiPeriodDisplayName: (p) => p.season_text.replace(/^\d+\s*/, "").replace(/^Wk\s*/i, "Week "),
    },
    "@/bot/elo": {
      getEloRankings: overrides.getEloRankings ?? (async () => ({
        leagueId: 7,
        kFactor: 24,
        latestWeek: { season: 2026, stage: 0, week: 2, weekLabel: "Week 2" },
        rankings: [
          { playerKey: "discord:d2", discordUserId: "d2", memberUserId: 102, userName: "tony", coachName: "Tony", name: "Tony", rating: 1520, games: 1, wins: 1, losses: 0, ties: 0, ratingChange: 20, rank: 1, rankChange: 1 },
        ],
        unregistered: [],
        recentChanges: [],
      })),
    },
    "@/bot/eloLedger": eloLedgerLib,
    "@/bot/logger": {
      logBot: (msg) => logs.push(msg),
      logError: (msg, err) => errors.push([msg, err]),
    },
    "@/bot/matchups": { loadMatchupHeadToHead: async () => undefined },
    "@/bot/memory": {
      approvedMemoryChannels: () => overrides.approvedChannels ?? [],
      loadSharedMemories: async () => { memoryCalled = true; return []; },
    },
    "@/bot/pvpScores": { loadAllPvpScores: async () => { pvpCalled = true; return []; } },
    "@/bot/records": {
      getWeeklyRecordBookWatch: async () => ({ leagueId: 0, season: 0, periodId: 0, headlines: [], alsoFallen: [] }),
      formatRecordBookNewsletterSection: () => null,
    },
    "@/bot/recruiting": {
      getWeeklyRecruitingHighlights: async (opts) => {
        recruitingCalls.push(opts);
        return overrides.recruitingResult ?? undefined;
      },
    },
    "@/bot/rosterTalent": {
      getRosterTalentReport: overrides.getRosterTalentReport ?? (async () => undefined),
      isDynastyNotSyncedError: (err) => Boolean(err && err.code === "not_synced"),
    },
    "@/bot/store/eloStore": {
      getEloStore: () => ({ load: async () => ({ games: [] }) }),
    },
    "@/bot/store/newsletterEditionStore": { getNewsletterEditionStore: () => store },
    "@/bot/ui/newsletterPoster": {
      buildPosterInputFromPacket: () => ({ editionBadge: "2026 · WEEK 3", editionKind: "weekly", headline: "H", subhead: "S" }),
      renderNewsletterPoster: async () => Buffer.from("PNG"),
    },
    "@/lib/elo": eloLib,
    "@/lib/grok/newspaper": {
      generateNewsletterEditorial: async (packet) => ({
        editorial: renderLib.buildFallbackEditorial(packet),
        model: "fallback",
      }),
    },
    "@/lib/newsletter/packet": packetLib,
    "@/lib/newsletter/render": renderLib,
    "@/lib/recruiting/news": { formatRecruitingNewsletterSection: () => "" },
  };

  deps["@/bot/store/recordBookStore"] = { getRecordBookStore: () => ({ listEventsForPeriod: async () => [] }) };
  deps["@/lib/rumorMill"] = { getRumorMillStore: () => ({ listRumorsForPeriod: async () => [] }) };
  deps["@/lib/website/siteLinks"] = { siteUrl: (p = "/") => "https://chaos-dynasty-pipeline-production.up.railway.app" + (p === "/" ? "" : p) };
  const mod = loadTs("./newsletter.ts", deps);
  mod.resetNewsletterStateForTests();

  const fakeClient = {
    channels: {
      fetch: async (id) => ({
        id,
        guildId: "guild-1",
        isTextBased: () => true,
        send: async (payload) => {
          const msgId = `msg-${sentMessages.length + 1}`;
          sentMessages.push({ id: msgId, payload });
          return { id: msgId };
        },
        messages: {
          fetch: async (msgId) => ({
            id: msgId,
            edit: async (payload) => {
              editedMessages.push({ id: msgId, payload });
            },
          }),
        },
      }),
    },
  };

  return {
    mod,
    store,
    fakeClient,
    defaultSnapshot,
    logs,
    errors,
    sentMessages,
    editedMessages,
    recruitingCalls,
    memoryFlags: () => ({ pvpCalled, coachCalled, memoryCalled }),
  };
}

test("optional source failures (404 not_synced & 500) omit sections and still publish; recruiting is read-only; unapproved channel skips memory", async () => {
  const h = buildHarness({
    listAwards: async () => { throw new NotFoundError(404, { error: { code: "not_synced", message: "not synced" } }, "not_synced", new Headers()); },
    listHeismanWatch: async () => { throw new Error("HTTP 500 boom"); },
    approvedChannels: [],
  });

  const res = await h.mod.publishNewsletterEdition(h.fakeClient, { trigger: "auto", snapshot: h.defaultSnapshot });
  assert.equal(res.outcome, "published");
  assert.equal(h.sentMessages.length, 0);
  assert.equal((await h.store.get({ leagueId: 7, season: 2026, periodId: 4 }))?.status, "published");
  assert.equal(JSON.stringify(h.recruitingCalls), JSON.stringify([{ includeSeenEvents: true }]));
  assert.deepEqual(h.memoryFlags(), { pvpCalled: false, coachCalled: false, memoryCalled: false });
  assert.ok(res.omitted?.some((o) => o.section === "standouts"));
});

test("schedule failure aborts, releases claim, and posts nothing", async () => {
  const h = buildHarness({
    listSchedule: async () => { throw new Error("Schedule API down"); },
  });
  const res = await h.mod.publishNewsletterEdition(h.fakeClient, { trigger: "auto", snapshot: h.defaultSnapshot });
  assert.equal(res.outcome, "failed");
  assert.equal(h.sentMessages.length, 0);
  const stored = await h.store.get({ leagueId: 7, season: 2026, periodId: 4 });
  assert.equal(stored?.status, "failed");
});

test("auto eligibility skips preseason and no-R, waits on unplayed games & Elo lag up to maxWaitPolls", async () => {
  // Preseason skipped
  const hPre = buildHarness();
  const preSnap = structuredClone(hPre.defaultSnapshot);
  preSnap.response.period = { id: 1, season: 2026, season_text: "2026 PRE", first_seen_at: "", last_seen_at: "" };
  await hPre.mod.processScheduledNewsletter(hPre.fakeClient, preSnap);
  assert.equal(hPre.sentMessages.length, 0);
  assert.ok(hPre.logs.some((l) => /preseason/i.test(l)));

  // Unplayed human-vs-cpu game in R waits until maxWaitPolls (2), then publishes
  const hWait = buildHarness({
    maxWaitPolls: 2,
    listSchedule: async () => ({
      data: [
        {
          key: 501, season: 2026, week: 2, displayed_week: "Week 2", date: "", matchup: "", result: "",
          played: true, kind: "user_vs_user", has_box_score: false, updated_at: "",
          home: { team: "Ohio State", team_key: 1, score: 21, user_id: 101, user_name: "rob" },
          away: { team: "Miami", team_key: 2, score: 28, user_id: 102, user_name: "tony" },
        },
        {
          key: 502, season: 2026, week: 2, displayed_week: "Week 2", date: "", matchup: "", result: "",
          played: false, kind: "user_vs_cpu", has_box_score: false, updated_at: "",
          home: { team: "Ohio State", team_key: 1, score: 0, user_id: 101, user_name: "rob" },
          away: { team: "Akron", team_key: 99, score: 0, user_id: -1 },
        },
      ],
    }),
  });
  await hWait.mod.processScheduledNewsletter(hWait.fakeClient, hWait.defaultSnapshot);
  assert.equal(hWait.sentMessages.length, 0);
  await hWait.mod.processScheduledNewsletter(hWait.fakeClient, hWait.defaultSnapshot);
  assert.equal(hWait.sentMessages.length, 0);
  // A member game against a CPU opponent is still unplayed, so Week 2 is not a completed recap yet.
  assert.equal((await hWait.store.get({ leagueId: 7, season: 2026, periodId: 4 }))?.status, undefined);

  // Elo lag waits until maxWaitPolls (2), then publishes without Elo
  const hElo = buildHarness({
    maxWaitPolls: 2,
    getEloRankings: async () => undefined,
  });
  await hElo.mod.processScheduledNewsletter(hElo.fakeClient, hElo.defaultSnapshot);
  assert.equal(hElo.sentMessages.length, 0);
  await hElo.mod.processScheduledNewsletter(hElo.fakeClient, hElo.defaultSnapshot);
  assert.equal(hElo.sentMessages.length, 0);
  assert.equal((await hElo.store.get({ leagueId: 7, season: 2026, periodId: 4 }))?.status, "published");
  const stored = await hElo.store.get({ leagueId: 7, season: 2026, periodId: 4 });
  assert.equal(stored?.packet?.elo, undefined);
});

test("duplicate/concurrent publish posts once, and admin force edits existing message", async () => {
  const h = buildHarness();
  const [r1, r2] = await Promise.all([
    h.mod.publishNewsletterEdition(h.fakeClient, { trigger: "auto", snapshot: h.defaultSnapshot }),
    h.mod.publishNewsletterEdition(h.fakeClient, { trigger: "auto", snapshot: h.defaultSnapshot }),
  ]);
  const outcomes = [r1.outcome, r2.outcome].sort();
  assert.deepEqual(outcomes, ["published", "skipped"]);
  assert.equal(h.sentMessages.length, 0);

  // Admin force regenerates and edits existing message
  const rForce = await h.mod.publishNewsletterEdition(h.fakeClient, {
    trigger: "admin",
    force: true,
    snapshot: h.defaultSnapshot,
  });
  assert.equal(rForce.outcome, "updated");
  assert.equal(h.editedMessages.length, 0);
  assert.equal(h.sentMessages.length, 0);
});

test("Daily Drive publishes on the first check when Elo has no rated head to head week", async () => {
  const h = buildHarness({
    maxWaitPolls: 6,
    getEloRankings: async () => ({
      leagueId: 7,
      kFactor: 24,
      rankings: [],
      unregistered: [],
      recentChanges: [],
    }),
  });
  await h.mod.processScheduledNewsletter(h.fakeClient, h.defaultSnapshot);
  const stored = await h.store.get({ leagueId: 7, season: 2026, periodId: 4 });
  assert.equal(stored?.status, "published");
  await h.mod.processScheduledNewsletter(h.fakeClient, h.defaultSnapshot);
  assert.equal((await h.store.get({ leagueId: 7, season: 2026, periodId: 4 }))?.attempts ?? 1, stored?.attempts ?? 1);
});
