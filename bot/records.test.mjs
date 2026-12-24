import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function loadTs(relPath, deps = {}) {
  const fullUrl = new URL(relPath, import.meta.url);
  const localRequire = createRequire(fullUrl);
  const source = readFileSync(fullUrl, "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext(
    "(function(exports, require, module) {" + compiled + "\n})",
    { console, process, Buffer, Intl, Date, URL, Set, Map, Math, setTimeout, clearTimeout, structuredClone, fetch },
  )(mod.exports, (name) => (name in deps ? deps[name] : localRequire(name)), mod);
  return mod.exports;
}

const coachNameMod = loadTs("../lib/dynasty/coachName.ts");
const typesMod = loadTs("../lib/records/types.ts");
const commentaryPersonalitiesMod = loadTs("../lib/commentary/personalities.ts");
const personasMod = loadTs("../lib/records/personas.ts", { "./types": typesMod, "@/lib/commentary/personalities": commentaryPersonalitiesMod });
const storeMod = loadTs("./store/recordBookStore.ts", {
  "@/lib/supabase/service": {
    hasSupabaseServiceCredentials: () => false,
    getSupabaseServiceClient: () => {
      throw new Error("should not call supabase");
    },
  },
});

const sentMessages = [];
const recordsMod = loadTs("./records.ts", {
  "@/bot/channels": {
    fetchSendableTextChannel: async () => ({
      send: async (payload) => {
        sentMessages.push(payload);
        return { id: "msg-" + sentMessages.length };
      },
    }),
  },
  "@/lib/season/labels": { parsePeriodKey: () => null },
  "@/bot/config": {
    isOrganicPacingEnabled: () => false,
    getAnnounceChannelId: () => "chan-lobby",
    getStatusChannelId: () => "chan-status",
    getDynastyApiKey: () => undefined,
  },
  "@/bot/dynastyStatus": {
    getDynastyApiClient: () => ({}),
  },
  "@/bot/dynastyWeekSync": {
    getApiPeriodDisplayName: () => "Week 9",
    getApiPeriodKey: () => "42:2026:10",
  },
  "@/bot/logger": {
    logBot: () => {},
    logError: () => {},
    logWarn: () => {},
  },
  "@/bot/recordBookButtons": {
    buildRecordAlertActionRow: () => ({ type: 1, components: [] }),
  },
  "@/bot/rosterTalent": {
    isDynastyNotSyncedError: () => false,
  },
  "@/bot/store/dynastyMemberLinks": {
    getDynastyMemberLinkStore: () => ({ listForLeague: async () => [] }),
  },
  "@/bot/store/eloStore": {
    getEloStore: () => ({ load: async () => undefined }),
  },
  "@/bot/store/blitzRoomStore": {
      getBlitzRoomStore: () => ({
        getRecentCommentaryPersonalityIds: async () => [],
        countPostedRecordBookAlertsForWeek: async () => 0,
        countPostedBlitzXpostsForWeek: async () => 0,
      }),
    },
    "@/lib/blitzRoom/xposts": {
      getRemainingSharedXpostSlots: () => 2,
    },
    "@/bot/store/recordBookStore": storeMod,
  "@/bot/ui/recordBreakCard": {
    renderRecordBreakCardPng: async () => Buffer.from("PNG_BYTES"),
    buildRecordBreakFallbackText: () => "fallback",
  },
  "@/lib/dynasty/coachName": coachNameMod,
  "@/lib/elo": { DEFAULT_ELO_K_FACTOR: 24, replayEloGames: () => ({ ratings: [], history: [] }) },
  "@/lib/grok/recordBreak": {
    generateRecordBreakCopy: async (persona, ctx) => ({
      ...personasMod.buildFallbackRecordCopy(persona, ctx),
      source: "fallback",
    }),
  },
  "@/lib/records/compute": { computeRecordCandidates: () => [] },
  "@/lib/records/evaluator": { evaluateRecordBatch: () => ({ upsertedRecords: [], events: [], weeklyCap: 2 }) },
  "@/lib/records/personas": personasMod,
  "@/lib/records/types": typesMod,
});

const chatMod = loadTs("./recordBookChat.ts", {
  "@/bot/dynastyStatus": { getDynastyStatusSnapshot: async () => ({ response: { league_id: 42 }, links: [] }) },
  "@/bot/logger": { logError: () => {} },
  "@/bot/recordBookButtons": { buildRecordBookOpenButtonRow: () => ({ type: 1, components: [] }) },
  "@/bot/store/dynastyMemberLinks": { getDynastyMemberLinkStore: () => ({ listForLeague: async () => [] }) },
  "@/bot/store/recordBookStore": storeMod,
  "@/lib/dynasty/coachName": coachNameMod,
  "@/lib/records/types": typesMod,
});

test("atomic claim prevents duplicate delivery and posts strictly ping-free alerts", async () => {
  sentMessages.length = 0;
  const store = new storeMod.InMemoryRecordBookStore();
  const inserted = await store.insertEvent({
    leagueId: 42,
    recordKey: "streak_pvp_wins",
    category: "streaks",
    eventKind: "broken",
    season: 2026,
    periodId: 10,
    weekLabel: "Week 9",
    apiPeriodKey: "42:2026:10",
    holderKey: "coach:1",
    holderMemberUserId: 1,
    holderUserName: "RibFalcon",
    holderTeamKey: 101,
    holderTeamName: "Alabama",
    previousValue: 6,
    previousDisplayValue: "6 Straight PvP Wins",
    previousMemberUserId: 2,
    previousUserName: "Buckeye3333",
    previousTeamName: "Ohio State",
    newValue: 7,
    newDisplayValue: "7 Straight PvP Wins",
    priorityTier: 1,
    priorityScore: 345,
    alertStatus: "pending",
    attempts: 0,
    metadata: {},
  });

  /* Duplicate insert with same unique tuple returns undefined */
  const dup = await store.insertEvent({
    ...inserted,
    alertStatus: "pending",
  });
  assert.equal(dup, undefined);

  const links = [
    { discordUserId: "d1", leagueId: 42, memberUserId: 1, teamKey: 101, displayName: "Rob" },
    { discordUserId: "d2", leagueId: 42, memberUserId: 2, teamKey: 102, displayName: "Kevin" },
  ];

  const posted1 = await recordsMod.deliverPendingRecordAlerts({}, store, {
    leagueId: 42,
    links,
    pendingEvents: [inserted],
    spacingMs: 0,
  });
  assert.equal(posted1, 1);
  assert.equal(sentMessages.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(sentMessages[0].allowedMentions)), { parse: [] });

  /* Second attempt on already-posted event posts zero */
  const posted2 = await recordsMod.deliverPendingRecordAlerts({}, store, {
    leagueId: 42,
    links,
    pendingEvents: [inserted],
    spacingMs: 0,
  });
  assert.equal(posted2, 0);
  assert.equal(sentMessages.length, 1);
});

test("getWeeklyRecordBookWatch returns posted + rolled_to_digest and formatRecordBookNewsletterSection returns null when empty", async () => {
  const store = new storeMod.InMemoryRecordBookStore();
  const emptyWatch = await recordsMod.getWeeklyRecordBookWatch(42, 2026, 1, { store, links: [] });
  assert.equal(recordsMod.formatRecordBookNewsletterSection(emptyWatch), null);

  await store.insertEvent({
    leagueId: 42,
    recordKey: "elo_peak",
    category: "elo",
    eventKind: "broken",
    season: 2026,
    periodId: 10,
    weekLabel: "Week 9",
    apiPeriodKey: "42:2026:10",
    holderKey: "coach:1",
    holderMemberUserId: 1,
    holderUserName: "RibFalcon",
    holderTeamKey: 101,
    holderTeamName: "Alabama",
    newValue: 1640,
    newDisplayValue: "1,640 Elo",
    priorityTier: 1,
    priorityScore: 340,
    alertStatus: "posted",
    personaId: "rece_davis",
    attempts: 1,
    metadata: {},
  });
  await store.insertEvent({
    leagueId: 42,
    recordKey: "mov_overall",
    category: "upsets_margins",
    eventKind: "broken",
    season: 2026,
    periodId: 10,
    weekLabel: "Week 9",
    apiPeriodKey: "42:2026:10",
    holderKey: "coach:2",
    holderMemberUserId: 2,
    holderUserName: "Buckeye3333",
    holderTeamKey: 102,
    holderTeamName: "Ohio State",
    newValue: 52,
    newDisplayValue: "52-Point Margin",
    priorityTier: 3,
    priorityScore: 125,
    alertStatus: "rolled_to_digest",
    attempts: 0,
    metadata: {},
  });

  const watch = await recordsMod.getWeeklyRecordBookWatch(42, 2026, 10, {
    store,
    links: [
      { discordUserId: "d1", leagueId: 42, memberUserId: 1, teamKey: 101, displayName: "Rob" },
      { discordUserId: "d2", leagueId: 42, memberUserId: 2, teamKey: 102, displayName: "Kevin" },
    ],
  });
  assert.equal(watch.headlines.length, 1);
  assert.equal(watch.headlines[0].holderDisplayName, "Rob");
  assert.equal(watch.alsoFallen.length, 1);
  assert.equal(watch.alsoFallen[0].holderDisplayName, "Kevin");

  const section = recordsMod.formatRecordBookNewsletterSection(watch);
  assert.ok(section);
  assert.equal(section.title, "Record Book Watch");
  assert.match(section.markdown, /Headline Records/);
  assert.match(section.markdown, /Also Fallen This Week/);
  assert.match(section.markdown, /Rob/);
  assert.match(section.markdown, /Kevin/);
});

test("parseRecordBookIntent matches natural-language record queries", () => {
  assert.deepEqual(JSON.parse(JSON.stringify(chatMod.parseRecordBookIntent("open the record book"))), {});
  assert.deepEqual(JSON.parse(JSON.stringify(chatMod.parseRecordBookIntent("who has the longest pvp streak?"))), {
    category: "streaks",
    recordKeyHint: "streak_pvp_wins",
  });
  assert.deepEqual(JSON.parse(JSON.stringify(chatMod.parseRecordBookIntent("what is the peak elo record"))), {
    category: "elo",
    recordKeyHint: "elo_peak",
  });
  assert.equal(chatMod.parseRecordBookIntent("when does week 3 advance?"), undefined);
});
