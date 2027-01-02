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
const dynastyScopeMod = loadTs("../lib/records/dynastyScope.ts");
const commentaryPersonalitiesMod = loadTs("../lib/commentary/personalities.ts");
const personasMod = loadTs("../lib/records/personas.ts", { "./types": typesMod, "@/lib/commentary/personalities": commentaryPersonalitiesMod });
const storeMod = loadTs("./store/recordBookStore.ts", {
  "../../lib/records/types": typesMod,
  "@/lib/supabase/service": {
    hasSupabaseServiceCredentials: () => false,
    getSupabaseServiceClient: () => {
      throw new Error("should not call supabase");
    },
  },
});

const sentMessages = [];
const renderedCards = [];
let apiClientMock = {};
const statKeysMod = loadTs("../lib/records/statKeys.ts");
const weekScheduleMod = loadTs("../lib/weekSchedule.ts");
const seasonLabelsMod = loadTs("../lib/season/labels.ts", { "@/lib/weekSchedule": weekScheduleMod });
const computeMod = loadTs("../lib/records/compute.ts", {
  "@/lib/dynasty/overtime": loadTs("../lib/dynasty/overtime.ts"),
  "@/lib/weekSchedule": weekScheduleMod,
  "@/lib/season/labels": seasonLabelsMod,
  "./types": typesMod,
  "./statKeys": statKeysMod,
  "./dynastyScope": dynastyScopeMod,
});
const evaluatorMod = loadTs("../lib/records/evaluator.ts", { "./types": typesMod, "./dynastyScope": dynastyScopeMod });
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
    getDynastyApiClient: () => apiClientMock,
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
    renderRecordBreakCardPng: async (input) => {
      renderedCards.push(input);
      return Buffer.from("PNG_BYTES");
    },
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
  "@/lib/records/compute": computeMod,
  "@/lib/records/dynastyScope": dynastyScopeMod,
  "@/lib/records/evaluator": evaluatorMod,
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
    recordKey: "mov_pvp",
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

/* Dynasty only filter: full processLeagueRecordBook passes */

const PROCESS_MEMBERS = [
  { user_id: 1, user_name: "RibFalcon", team_key: 101, team_name: "Alabama" },
  { user_id: 2, user_name: "Buckeye3333", team_key: 102, team_name: "Ohio State" },
  { user_id: 3, user_name: "JPATT", team_key: 103, team_name: "Georgia" },
  { user_id: 99, user_name: "pc-sync-01", team_key: 999, team_name: "Sync U" },
];

const REAL_HISTORY = [
  ...[1925, 1926, 1930, 1934, 1941, 1961, 1964, 1965, 1973, 1978, 1979, 1992, 2009, 2011, 2015, 2020].map((season) => ({
    kind: "national_championship", title: "National Championships", season, conference: "SEC", team: { name: "Alabama", team_key: 101 },
  })),
  ...[[1950, "Vic Janowicz"], [1955, "Howard Cassady"], [1974, "Archie Griffin"], [1975, "Archie Griffin"], [1995, "Eddie George"], [2006, "Troy Smith"], [2019, "Justin Fields"]].map(([season, name]) => ({
    kind: "award", title: "Heisman Trophy", season, conference: "Big Ten", name, team: { name: "Ohio State", team_key: 0 },
  })),
  ...[2012, 2015, 2018].map((season) => ({
    kind: "conference_championship", title: "Conference Championships", season, conference: "SEC", team: { name: "Alabama", team_key: 101 },
  })),
];

function mkScheduleGame(overrides) {
  return {
    key: 1, season: 2026, week: 0, displayed_week: "Week 0", date: "2026-08-29", matchup: "A vs B", result: "Final",
    played: true, kind: "user_vs_user", has_box_score: false, updated_at: "2026-08-29T00:00:00Z",
    home: { team: "Alabama", team_key: 101, score: 35, user_id: 1, user_name: "RibFalcon", rank_at_game: 5 },
    away: { team: "Ohio State", team_key: 102, score: 21, user_id: 2, user_name: "Buckeye3333", rank_at_game: 2 },
    ...overrides,
  };
}

const historyCalls = [];

function makeApi(opts) {
  const schedule = opts.schedule ?? [];
  const games = new Map((opts.boxScores ?? []).map((g) => [g.key, g]));
  return {
    listSeasons: async () => ({ data: opts.seasons ?? [2026] }),
    listSchedule: async ({ season }) => ({ data: schedule.filter((g) => g.season === season) }),
    getGame: async (key) => ({ data: games.get(key) }),
    listTeamStats: async () => ({ data: opts.teamStats ?? [] }),
    listPlayerStats: async () => ({ data: [] }),
    listCareers: async () => ({ data: [] }),
    listLeagueHistory: async (query) => {
      historyCalls.push(query);
      const since = query?.since;
      /* Mimic the API: without since, real life history is included */
      return { data: [...REAL_HISTORY, ...(opts.dynastyHistory ?? [])].filter((h) => since === undefined || h.season >= since) };
    },
    listAwards: async () => ({ data: [] }),
    listRecruitingClasses: async () => ({ data: [] }),
    listAllAmericans: async () => ({ data: [] }),
  };
}

function makeSnapshot(periodText, dataVersion) {
  return {
    response: {
      league_id: 42,
      data_version: dataVersion,
      period: { id: 1, season: 2026, season_text: periodText },
      data: PROCESS_MEMBERS,
    },
    links: [
      { discordUserId: "d1", leagueId: 42, memberUserId: 1, teamKey: 101, displayName: "Rob" },
      { discordUserId: "d3", leagueId: 42, memberUserId: 3, teamKey: 103, displayName: "JPATT" },
    ],
  };
}

async function allEvents(store) {
  return store.listRecentEvents(42, 100);
}

test("9. Week 0 with zero completed games writes no records, no events, and posts no historicDebut alerts", async () => {
  sentMessages.length = 0;
  historyCalls.length = 0;
  apiClientMock = makeApi({ schedule: [mkScheduleGame({ key: 5, played: false, result: "" })] });
  const store = new storeMod.InMemoryRecordBookStore();
  const res = await recordsMod.processLeagueRecordBook({}, makeSnapshot("2026 PRE Wk 1", "v-week0"), { store, spacingMs: 0 });
  assert.equal(res.recordsUpserted, 0);
  assert.equal(res.eventsRecorded, 0);
  assert.equal(res.alertsPosted, 0);
  assert.equal((await store.listRecords(42)).length, 0);
  assert.equal((await allEvents(store)).length, 0);
  assert.equal(sentMessages.length, 0);
  /* Sync state still advances so the pass does not loop */
  const sync = await store.getSyncState(42);
  assert.equal(sync?.lastDataVersion, "v-week0");
});

test("16. Record Book history fetch passes since: dynastyStartYear", async () => {
  historyCalls.length = 0;
  apiClientMock = makeApi({ schedule: [mkScheduleGame({ key: 6 })] });
  const store = new storeMod.InMemoryRecordBookStore();
  await recordsMod.processLeagueRecordBook({}, makeSnapshot("2026 REG Wk 1", "v-since"), { store, spacingMs: 0 });
  assert.equal(historyCalls.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(historyCalls[0])), { since: 2026 });
});

test("11. Legit 2026 dynasty national title yields natty_titles = 1 and a pending historicDebut event", async () => {
  sentMessages.length = 0;
  apiClientMock = makeApi({
    schedule: [mkScheduleGame({ key: 7, week: 16, displayed_week: "National Championship" })],
    dynastyHistory: [
      { kind: "national_championship", title: "National Championships", season: 2026, conference: "SEC", team: { name: "Alabama", team_key: 101, user: "RibFalcon" } },
    ],
  });
  const store = new storeMod.InMemoryRecordBookStore();
  await recordsMod.processLeagueRecordBook({}, makeSnapshot("2026 National Championship", "v-natty"), { store, spacingMs: 0 });
  const natty = await store.getRecord(42, "natty_titles");
  assert.equal(natty?.currentValue, 1);
  assert.equal(natty?.season, 2026);
  const events = (await allEvents(store)).filter((e) => e.recordKey === "natty_titles");
  assert.equal(events.length, 1);
  assert.equal(events[0].metadata.historicDebut, true);
  assert.ok(["pending", "posted"].includes(events[0].alertStatus));
  for (const key of ["conf_titles", "heisman_wins"]) {
    assert.equal(await store.getRecord(42, key), undefined);
  }
});

test("12. Legit 2026 Heisman winner yields heisman_wins = 1 and alerts normally", async () => {
  sentMessages.length = 0;
  apiClientMock = makeApi({
    schedule: [mkScheduleGame({ key: 8, week: 15 })],
    dynastyHistory: [
      { kind: "award", title: "Heisman Trophy", season: 2026, conference: "SEC", name: "Dynasty QB", team: { name: "Alabama", team_key: 101 } },
    ],
  });
  const store = new storeMod.InMemoryRecordBookStore();
  const res = await recordsMod.processLeagueRecordBook({}, makeSnapshot("2026 Heisman", "v-heisman"), { store, spacingMs: 0 });
  const heisman = await store.getRecord(42, "heisman_wins");
  assert.equal(heisman?.currentValue, 1);
  assert.equal(heisman?.holderPlayerName, "Dynasty QB");
  const events = (await allEvents(store)).filter((e) => e.recordKey === "heisman_wins");
  assert.equal(events.length, 1);
  assert.equal(events[0].metadata.historicDebut, true);
  assert.equal(res.alertsPosted, 1);
  assert.equal(sentMessages.length, 1);
});

test("13. Once Week 0 games are played, a 520 yard passing game yields sg_pass_yards and its Historic Debut", async () => {
  sentMessages.length = 0;
  const box = mkScheduleGame({
    key: 9,
    has_box_score: true,
    box_score: { players: [{ player_key: 501, name: "Week Zero QB", position: "QB", team_key: 101, stats: { passYards: 520 } }] },
  });
  apiClientMock = makeApi({ schedule: [mkScheduleGame({ key: 9, has_box_score: true })], boxScores: [box] });
  const store = new storeMod.InMemoryRecordBookStore();
  await recordsMod.processLeagueRecordBook({}, makeSnapshot("2026 REG Wk 1", "v-week0-played"), { store, spacingMs: 0 });
  const rec = await store.getRecord(42, "sg_pass_yards");
  assert.equal(rec?.currentValue, 520);
  assert.equal(rec?.holderPlayerName, "Week Zero QB");
  const events = (await allEvents(store)).filter((e) => e.recordKey === "sg_pass_yards");
  assert.equal(events.length, 1);
  assert.equal(events[0].metadata.historicDebut, true);
  /* Real history still never seeds title or Heisman records */
  for (const key of ["natty_titles", "conf_titles", "heisman_wins"]) {
    assert.equal(await store.getRecord(42, key), undefined);
  }
});

test("17b. A JPATT holder renders as JPATT in the Record Book alert", async () => {
  sentMessages.length = 0;
  renderedCards.length = 0;
  apiClientMock = makeApi({
    schedule: [mkScheduleGame({ key: 11, week: 16, displayed_week: "National Championship" })],
    dynastyHistory: [
      { kind: "national_championship", title: "National Championships", season: 2026, conference: "SEC", team: { name: "Georgia", team_key: 103, user: "JPATT" } },
      { kind: "national_championship", title: "National Championships", season: 2026, conference: "IND", team: { name: "Sync U", team_key: 999, user: "pc-sync-01" } },
    ],
  });
  const store = new storeMod.InMemoryRecordBookStore();
  await recordsMod.processLeagueRecordBook({}, makeSnapshot("2026 National Championship", "v-jpatt"), { store, spacingMs: 0 });
  const natty = await store.getRecord(42, "natty_titles");
  assert.equal(natty?.holderUserName, "JPATT");
  assert.equal(natty?.currentValue, 1);
  assert.equal(renderedCards.length, 1);
  assert.equal(renderedCards[0].holderDisplayName, "JPATT");
});
