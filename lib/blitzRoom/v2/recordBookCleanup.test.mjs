import assert from "node:assert/strict";
import test from "node:test";
import { createTsLoader } from "../../season/testLoader.mjs";
import { makeMockSources } from "./testMockSources.mjs";

const base = createTsLoader();
const loadFrom = (loader, p) => loader.load(p);
const types = loadFrom(base, "lib/records/types.ts");
const compute = loadFrom(base, "lib/records/compute.ts");
const evaluator = loadFrom(base, "lib/records/evaluator.ts");

const cuts = [
  "streak_ranked_wins", "streak_home_wins", "upset_elo", "mov_overall",
  "sg_pass_tds", "sg_rush_tds", "sg_rec_tds", "sg_def_sacks", "sg_def_ints",
  "ss_team_total_yards", "ss_team_sacks", "ss_team_ints", "ss_rush_tds",
  "ss_rec_tds", "ss_def_ints", "career_rush_tds", "career_rec_tds",
  "career_def_sacks", "career_def_ints", "all_americans_career",
  "recruiting_class_points", "recruiting_blue_chips", "draft_total_picks", "draft_highest_ovr",
];

const members = [
  { user_id: 1, user_name: "Alpha", team_key: 101, team_name: "Alabama" },
  { user_id: 2, user_name: "Bravo", team_key: 102, team_name: "Ohio State" },
  { user_id: 3, user_name: "Charlie", team_key: 103, team_name: "Texas" },
  { user_id: 99, user_name: "pc-sync-01", team_key: 999, team_name: "Sync U" },
];

function side(id, score) {
  if (id === 0) return { team: "CPU", team_key: 500, score, user_id: -1 };
  const m = members.find((x) => x.user_id === id);
  return { team: m.team_name, team_key: m.team_key, score, user_id: id, user_name: m.user_name };
}

let nextKey = 1;
function game(home, away, homeQ, awayQ, extra = {}) {
  const sum = (q) => q.reduce((a, b) => a + b, 0);
  return {
    key: nextKey++,
    season: 2026,
    week: nextKey,
    displayed_week: "Week " + nextKey,
    date: "2026-09-05",
    matchup: "game",
    result: "Final",
    played: true,
    kind: home && away && home !== 99 && away !== 99 ? "user_vs_user" : "user_vs_cpu",
    has_box_score: true,
    updated_at: "2026-09-05T00:00:00Z",
    home: side(home, sum(homeQ)),
    away: side(away, sum(awayQ)),
    box_score: {
      Home: { Score: sum(homeQ), Quarters: homeQ },
      Away: { Score: sum(awayQ), Quarters: awayQ },
    },
    ...extra,
  };
}
const win = (winner, loser, extra = {}) => game(winner, loser, [7, 7, 7, 7], [0, 0, 0, 7], extra);

function input(games) {
  return {
    leagueId: 42,
    currentSeason: 2026,
    dynastyStartYear: 2026,
    currentWeekLabel: "Week 10",
    apiPeriodKey: "42:2026:10",
    members,
    games,
    boxScoreGames: games,
  };
}
const find = (games, key) => compute.computeRecordCandidates(input(games)).find((c) => c.recordKey === key);

function evaluate(candidates, storeRows = []) {
  return evaluator.evaluateRecordBatch({
    leagueId: 42,
    season: 2026,
    periodId: 10,
    weekLabel: "Week 10",
    apiPeriodKey: "42:2026:10",
    dynastyStartYear: 2026,
    existingRecords: new Map(storeRows.map((r) => [r.recordKey, r])),
    candidates,
  });
}

test("catalog keeps all definitions, hides 24, and leaves 34 active", () => {
  assert.equal(Object.keys(types.RECORD_CATALOG).length, 58);
  assert.equal(cuts.length, 24);
  assert.deepEqual(
    Object.values(types.RECORD_CATALOG).filter((d) => !d.active).map((d) => d.key).sort(),
    [...cuts].sort(),
  );
  assert.equal(types.activeRecordKeys().length, 34);
  for (const key of types.activeRecordKeys()) assert.equal(types.RECORD_CATALOG[key].active, true);
  assert.equal(types.RECORD_CATALOG.pvp_win_pct.priorityTier, 1);
  assert.equal(types.RECORD_CATALOG.pvp_losing_streak.priorityTier, 2);
  assert.equal(types.RECORD_CATALOG.comeback_pvp.priorityTier, 1);
  assert.equal(types.RECORD_CATALOG.postseason_wins.priorityTier, 2);
  assert.equal(types.RECORD_CATALOG.rivalry_most_meetings.priorityTier, 3);
});

test("inactive keys produce no records or alerts", () => {
  const candidates = cuts.map((recordKey) => ({
    recordKey,
    value: recordKey === "upset_elo" ? 0.01 : 1000,
    holderKey: "coach:1",
    season: 2026,
    weekLabel: "Week 10",
    apiPeriodKey: "42:2026:10",
    userSeasonCount: 3,
  }));
  const result = evaluate(candidates);
  assert.equal(result.upsertedRecords.length, 0);
  assert.equal(result.events.length, 0);
});

test("pvp_win_pct requires five PvP games and shows the win and loss record", () => {
  const four = [win(1, 2), win(1, 3), win(1, 2), win(3, 1)];
  assert.equal(find([...four, win(1, 0), win(1, 0), win(1, 99)], "pvp_win_pct"), undefined);
  const c = find([...four, win(1, 3), { ...win(2, 1), played: false }], "pvp_win_pct");
  assert.equal(c.holderKey, "coach:1");
  assert.equal(c.value, 80);
  assert.equal(c.displayValue, "80% PvP Win Rate (4-1)");

  const initial = evaluate([c]).upsertedRecords;
  const laterGames = [...four, win(1, 3)];
  const after = find([...laterGames, win(2, 1)], "pvp_win_pct");
  const refreshed = evaluate([after], initial);
  assert.equal(refreshed.upsertedRecords[0].displayValue, "66.7% PvP Win Rate (4-2)");
});

test("pvp_losing_streak counts consecutive PvP losses and requires three", () => {
  const two = [win(2, 1), win(3, 1)];
  assert.equal(find(two, "pvp_losing_streak"), undefined);
  const games = [...two, win(0, 1), win(1, 0), win(2, 1), win(1, 2), win(3, 1)];
  const c = find(games, "pvp_losing_streak");
  assert.equal(c.holderKey, "coach:1");
  assert.equal(c.value, 3);
  assert.equal(types.RECORD_CATALOG.pvp_losing_streak.displayLabel, "Hall of Shame: Longest PvP Losing Streak");
  assert.equal(evaluate([c]).upsertedRecords[0].currentValue, 3);
});

test("comeback_pvp uses the largest deficit at the end of a regulation quarter", () => {
  const comeback = game(1, 2, [0, 0, 14, 14, 0], [7, 7, 0, 3, 0]);
  const c = find([comeback], "comeback_pvp");
  assert.equal(c.holderKey, "coach:1");
  assert.equal(c.value, 7 + 7);
  assert.equal(c.metadata.quarter, 2);
  assert.equal(c.metadata.overtime, false);
  assert.equal(find([game(1, 2, [0, 7, 7, 7], [7, 0, 0, 0])], "comeback_pvp"), undefined);
  assert.equal(find([game(1, 0, [0, 21, 0, 0], [14, 0, 0, 0])], "comeback_pvp"), undefined);
  const noBox = { ...comeback, box_score: undefined };
  assert.equal(find([noBox], "comeback_pvp"), undefined);
});

test("comeback_pvp marks overtime only when regulation ended tied", () => {
  const regulation = game(1, 2, [0, 7, 7, 7, 0, 0], [10, 0, 0, 3, 7, 0]);
  const r = find([regulation], "comeback_pvp");
  assert.equal(r.value, 10);
  assert.equal(r.metadata.overtime, false);
  assert.doesNotMatch(r.displayValue, /Overtime/);

  const overtime = game(1, 2, [0, 7, 7, 7, 0, 6], [14, 0, 7, 0, 0, 0]);
  const o = find([overtime], "comeback_pvp");
  assert.equal(o.value, 14);
  assert.equal(o.metadata.overtime, true);
  assert.match(o.displayValue, /Overtime/);

  const otDeficit = game(1, 2, [7, 0, 0, 0, 0, 14], [7, 0, 0, 0, 10, 0]);
  assert.equal(find([otDeficit], "comeback_pvp"), undefined);
});

test("postseason_wins counts each championship, bowl and playoff win once", () => {
  const games = [
    win(2, 0),
    win(2, 0),
    win(1, 0, { displayed_week: "Conference Championships" }),
    win(1, 2, { displayed_week: "Bowl Week 1", bowl_name: "Rose Bowl" }),
    win(1, 0, { displayed_week: "Playoff Semifinal" }),
    win(1, 3, { displayed_week: "National Championship" }),
    win(3, 1, { displayed_week: "Bowl Week 2" }),
  ];
  const c = find([...games, games[2]], "postseason_wins");
  assert.equal(c.holderKey, "coach:1");
  assert.equal(c.value, 4);
  assert.equal(evaluate([c]).upsertedRecords[0].currentValue, 4);
  assert.equal(types.RECORD_CATALOG.postseason_wins.scope, "career");
});

test("rivalry_most_meetings counts the pair and alerts only for a new leader", () => {
  const first = [win(1, 2), win(2, 1)];
  const c = find(first, "rivalry_most_meetings");
  assert.equal(c.holderKey, "pair:1:2");
  assert.equal(c.value, 2);
  assert.equal(c.displayValue, "2 PvP Meetings (Alpha 1, Bravo 1)");
  const initial = evaluate([c]).upsertedRecords;

  const extended = [win(1, 2), win(2, 1), win(1, 2)];
  const ext = evaluate([find(extended, "rivalry_most_meetings")], initial);
  assert.equal(ext.upsertedRecords[0].currentValue, 3);
  assert.ok(ext.events.every((e) => e.alertStatus !== "pending" && e.alertStatus !== "rolled_to_digest"));

  const tiedGames = [...extended, win(1, 3), win(3, 1), win(1, 3)];
  const tiedCandidate = {
    ...find([win(1, 3), win(3, 1), win(1, 3)], "rivalry_most_meetings"),
  };
  const tie = evaluate([tiedCandidate], ext.upsertedRecords);
  assert.ok(tie.events.every((e) => e.alertStatus !== "pending" && e.alertStatus !== "rolled_to_digest"));

  const leader = find([...tiedGames, win(3, 1)], "rivalry_most_meetings");
  assert.equal(leader.holderKey, "pair:1:3");
  const changed = evaluate([leader], tie.upsertedRecords);
  assert.equal(changed.events.length, 1);
  assert.equal(changed.events[0].alertStatus, "pending");
});

function readerFixture() {
  const storeMod = loadFrom(base, "bot/store/recordBookStore.ts");
  return storeMod;
}

test("inactive records stay stored and are hidden from page, alerts, digest, chat and Blitz facts", async () => {
  const { InMemoryRecordBookStore } = readerFixture();
  const store = new InMemoryRecordBookStore();
  const activeCandidate = {
    recordKey: "mov_pvp", value: 40, holderKey: "coach:1", holderUserName: "ActiveHolder",
    season: 2026, weekLabel: "Week 10", apiPeriodKey: "42:2026:10",
  };
  const ev = evaluate([activeCandidate]);
  await store.upsertRecord(ev.upsertedRecords[0]);
  await store.upsertRecord({
    ...ev.upsertedRecords[0],
    recordKey: "mov_overall",
    displayLabel: "Hidden Margin Record",
    displayValue: "99 hidden",
    holderUserName: "HiddenHolder",
  });
  await store.insertEvent({
    ...ev.events[0],
    alertStatus: "pending",
  });
  const hiddenEvent = await store.insertEvent({
    ...ev.events[0],
    recordKey: "mov_overall",
    newDisplayValue: "99 hidden",
    holderUserName: "HiddenHolder",
    alertStatus: "pending",
    priorityScore: 999,
  });
  await store.insertEvent({
    ...ev.events[0],
    recordKey: "mov_overall",
    newValue: 41,
    alertStatus: "posted",
    holderUserName: "HiddenHolder",
  });

  /* A raw store models data returned without storage-level filtering. */
  const allEvents = async () => {
    const pending = await store.listPendingEvents(42);
    const recent = await store.listRecentEvents(42, 20);
    return [...pending, ...recent, hiddenEvent];
  };
  const raw = new Proxy(store, {
    get(target, prop) {
      if (prop === "listRecentEvents") return async () => (await allEvents());
      const v = target[prop];
      return typeof v === "function" ? v.bind(target) : v;
    },
  });

  const sent = [];
  const logged = [];
  const overrides = {
    "@/bot/store/recordBookStore": {
      getRecordBookStore: () => raw,
      InMemoryRecordBookStore,
    },
    "@/lib/supabase/service": {
      hasSupabaseServiceCredentials: () => true,
      getSupabaseServiceClient: () => { throw new Error("unexpected database access"); },
    },
    "@/bot/dynastyStatus": {
      getDynastyStatusSnapshot: async () => ({
        response: { league_id: 42, period: { season: 2026, id: 10, season_text: "Week 10" }, data: [] },
        periodDisplayName: "Week 10",
        links: [],
      }),
      getDynastyApiClient: () => ({ getLeague: async () => { throw new Error("offline"); } }),
    },
    "@/lib/season": { isSeasonContextReadsEnabled: () => false },
    "@/bot/store/dynastyMemberLinks": {
      getDynastyMemberLinkStore: () => ({ listForLeague: async () => [] }),
    },
    "@/bot/recordBookButtons": { buildRecordAlertActionRow: () => ({}), buildRecordBookOpenButtonRow: () => ({}) },
    "@/bot/channels": {
      fetchSendableTextChannel: async () => ({
        send: async (payload) => { sent.push(payload); return { id: "message" }; },
      }),
    },
    "@/bot/config": {
      ...loadFrom(base, "bot/config.ts"),
      getAnnounceChannelId: () => "lobby",
      getStatusChannelId: () => "lobby",
    },
    "@/bot/logger": {
      logBot: () => {},
      logWarn: (...a) => logged.push(a),
      logError: (...a) => logged.push(a),
    },
    "@/bot/store/blitzRoomStore": {
      getBlitzRoomStore: () => ({
        getRecentCommentaryPersonalityIds: async () => [],
        countPostedRecordBookAlertsForWeek: async () => 0,
        countPostedBlitzXpostsForWeek: async () => 0,
      }),
    },
    "@/lib/grok/recordBreak": { generateRecordBreakCopy: async () => ({ text: "Record", isFallback: false }) },
    "@/bot/ui/recordBreakCard": {
      renderRecordBreakCardPng: async () => Buffer.from("png"),
      buildRecordBreakFallbackText: () => "Record",
    },
  };
  const loader = createTsLoader(overrides);

  const dashboard = loadFrom(loader, "lib/website/dashboardData.ts");
  const page = await dashboard.loadRecordsData();
  assert.deepEqual(page.records.map((r) => r.recordKey), ["mov_pvp"], JSON.stringify(logged.map(String)));
  assert.ok(page.recentEvents.length > 0);
  assert.ok(page.recentEvents.every((e) => e.recordKey === "mov_pvp"));

  const records = loadFrom(loader, "bot/records.ts");
  const digestStore = new Proxy(store, {
    get(target, prop) {
      if (prop === "listEventsForPeriod") return async () => [
        { ...ev.events[0], alertStatus: "posted" },
        { ...ev.events[0], alertStatus: "rolled_to_digest" },
        { ...hiddenEvent, alertStatus: "posted" },
        { ...hiddenEvent, alertStatus: "rolled_to_digest" },
      ];
      const v = target[prop];
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
  const watch = await records.getWeeklyRecordBookWatch(42, 2026, 10, { store: digestStore, links: [] });
  assert.equal(watch.headlines.length, 1);
  assert.equal(watch.alsoFallen.length, 1);
  assert.ok([...watch.headlines, ...watch.alsoFallen].every((e) => e.recordKey === "mov_pvp"));

  const posted = await records.deliverPendingRecordAlerts({}, raw, {
    leagueId: 42,
    links: [],
    pendingEvents: await store.listPendingEvents(42),
    spacingMs: 0,
  });
  assert.equal(posted, 1, JSON.stringify(logged.map(String)));
  assert.equal(sent.length, 1);
  assert.equal(JSON.stringify(sent).includes("HiddenHolder"), false);

  const chat = loadFrom(loader, "bot/recordBookChat.ts");
  const reply = await chat.handleRecordBookRequest({ reply: async () => {} }, "record book", []);
  assert.match(reply.content, /ActiveHolder/);
  assert.doesNotMatch(reply.content, /HiddenHolder|Hidden Margin Record/);

  const sources = makeMockSources();
  const active = ev.upsertedRecords[0];
  sources.listLeagueRecords = async () => [
    { record_key: active.recordKey, display_label: "Visible PvP Margin", display_value: "40", holder_user_name: "ActiveHolder" },
    { record_key: "mov_overall", display_label: "Hidden Margin Record", display_value: "99", holder_user_name: "HiddenHolder" },
  ];
  sources.listLeagueRecordEvents = async () => [
    { record_key: "mov_pvp", event_kind: "broken", new_display_value: "40", holder_user_name: "ActiveHolder" },
    { record_key: "mov_overall", event_kind: "broken", new_display_value: "99", holder_user_name: "HiddenHolder" },
  ];
  const facts = loadFrom(loader, "lib/blitzRoom/v2/factSheet.ts");
  const sheet = await facts.buildFactSheet({ mode: "week", seasonYear: 2026, episodeWeekIndex: 6, sources });
  const json = JSON.stringify(sheet);
  assert.match(json, /ActiveHolder/);
  assert.doesNotMatch(json, /HiddenHolder|Hidden Margin Record/);

  const feed = loadFrom(loader, "lib/website/xpostFeed.ts");
  const row = (id, record_key) => ({
    id, league_id: 42, record_key, event_kind: "broken", season: 2026, period_id: 10,
    week_label: "Week 10", holder_user_name: "Alpha", holder_team_name: "Alabama",
    new_display_value: "40", persona_id: "kirk_herbert", broadcast_copy: "Record " + id,
    alert_status: "posted", posted_at: "2026-12-24T02:30:00Z",
  });
  const items = feed.buildXpostFeedItems({
    blitzRows: [],
    recordBookRows: [row("active", "mov_pvp"), row("hidden", "mov_overall")],
  });
  assert.deepEqual(items.map((i) => i.id), ["record:active"]);

  assert.ok((await store.getRecord(42, "mov_overall")));
  assert.ok((await store.listPendingEvents(42)).some((e) => e.recordKey === "mov_overall"));
});

function backfillApi(games) {
  const fetched = [];
  return {
    fetched,
    api: {
      listMembers: async () => ({
        league_id: 42,
        period: { season: 2026, id: 10, season_text: "Week 10" },
        data: members,
      }),
      listSeasons: async () => ({ data: [2026] }),
      listSchedule: async () => ({ data: games.map((g) => ({ ...g, box_score: undefined })) }),
      getGame: async (key) => {
        fetched.push(key);
        return { data: games.find((g) => g.key === key) };
      },
    },
  };
}

test("backfill is idempotent, silent and limited to the five new records", async () => {
  const { InMemoryRecordBookStore } = loadFrom(base, "bot/store/recordBookStore.ts");
  const store = new InMemoryRecordBookStore();
  const existing = evaluate([{
    recordKey: "mov_overall", value: 1, holderKey: "coach:1", season: 2026,
    weekLabel: "Week 1", apiPeriodKey: "42:2026:1",
  }]);
  assert.equal(existing.upsertedRecords.length, 0);

  const template = evaluate([{
    recordKey: "sg_team_points", value: 50, holderKey: "coach:1", season: 2026,
    weekLabel: "Week 1", apiPeriodKey: "42:2026:1",
  }]).upsertedRecords[0];
  await store.upsertRecord({ ...template, recordKey: "mov_overall" });
  const beforeHidden = await store.getRecord(42, "mov_overall");

  const games = [
    game(1, 2, [0, 7, 14, 14, 0], [14, 0, 0, 3, 0]),
    win(1, 2), win(3, 2), win(1, 2), win(1, 2), win(1, 3),
    win(3, 0, { displayed_week: "Rose Bowl" }),
  ];
  const { api, fetched } = backfillApi(games);
  const { backfillNewRecords } = loadFrom(base, "lib/records/backfill.ts");
  const logs = [];
  const snapshot = async () => JSON.stringify(await store.listRecords(42));

  const initial = await snapshot();
  const dry = await backfillNewRecords({ api, store, log: (l) => logs.push(l) });
  assert.equal(dry.length, 5);
  assert.equal(await snapshot(), initial);

  const applied = await backfillNewRecords({ api, store, write: true, log: (l) => logs.push(l) });
  assert.deepEqual(applied.map((e) => e.action), ["write", "write", "write", "write", "write"]);
  const rows = await store.listRecords(42);
  assert.deepEqual(
    rows.map((r) => r.recordKey).sort(),
    ["comeback_pvp", "mov_overall", "postseason_wins", "pvp_losing_streak", "pvp_win_pct", "rivalry_most_meetings"],
  );
  assert.ok(fetched.length > 0);

  let writes = 0;
  const counting = {
    getRecord: (l, k) => store.getRecord(l, k),
    upsertRecord: async (r) => { writes += 1; await store.upsertRecord(r); },
  };
  const afterFirst = await snapshot();
  const again = await backfillNewRecords({ api, store: counting, write: true, log: (l) => logs.push(l) });
  assert.equal(writes, 0);
  assert.ok(again.every((e) => e.action === "unchanged"));
  assert.equal(await snapshot(), afterFirst);

  assert.deepEqual(await store.getRecord(42, "mov_overall"), beforeHidden);
  assert.equal((await store.listPendingEvents(42)).length, 0);
  assert.equal((await store.listEventsForPeriod(42, 2026, 10)).length, 0);
  assert.ok(logs.some((l) => l.startsWith("pvp_win_pct: Alpha")));

  const live = evaluate(compute.computeNewRecordCandidates(input(games)), await store.listRecords(42));
  assert.equal(live.events.length, 0);
});
