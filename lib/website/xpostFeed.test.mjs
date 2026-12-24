import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createTsLoader } from "../season/testLoader.mjs";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const loader = createTsLoader();
const feed = loader.load("lib/website/xpostFeed.ts");
const scope = loader.load("lib/season/scope.ts");

function migrationColumns(table) {
  const dir = path.join(rootDir, "supabase/migrations");
  const sql =
    readFileSync(path.join(rootDir, "supabase/schema.sql"), "utf8") +
    "\n" +
    readdirSync(dir)
      .map((f) => readFileSync(path.join(dir, f), "utf8"))
      .join("\n");
  const cols = new Set();
  const createRe = new RegExp("create table if not exists public\\." + table + " \\(([\\s\\S]*?)\\n\\);", "g");
  for (const m of sql.matchAll(createRe)) {
    for (const line of m[1].split("\n")) {
      const c = line.trim().match(/^([a-z_]+)\s+[a-z]/);
      if (c && !["constraint", "primary", "unique", "check", "foreign"].includes(c[1])) cols.add(c[1]);
    }
  }
  const alterRe = new RegExp("alter table (?:only )?public\\." + table + "\\s+add column (?:if not exists )?([a-z_]+)", "g");
  for (const m of sql.matchAll(alterRe)) cols.add(m[1]);
  return cols;
}

test("X-post feed select lists only use real Supabase columns", () => {
  const blitz = migrationColumns("dynasty_blitz_xposts");
  const records = migrationColumns("league_record_events");
  assert.ok(blitz.has("copy_text") && blitz.has("personality_id") && blitz.has("posted_at"));
  assert.ok(records.has("broadcast_copy") && records.has("persona_id") && records.has("alert_status"));
  for (const c of feed.BLITZ_XPOST_FEED_COLUMNS) assert.ok(blitz.has(c), "dynasty_blitz_xposts missing " + c);
  for (const c of feed.RECORD_BOOK_XPOST_FEED_COLUMNS) assert.ok(records.has(c), "league_record_events missing " + c);
  assert.equal(feed.BLITZ_XPOST_TABLE, "dynasty_blitz_xposts");
  assert.equal(feed.RECORD_BOOK_EVENT_TABLE, "league_record_events");
});

const blitzRow = {
  id: "b1",
  league_id: 5659488,
  season_year: 2026,
  stage_index: 0,
  week_index: 1,
  event_type: "major_upset",
  event_facts: { gameKey: "9", scoreStr: "Oregon 31, Alabama 28" },
  personality_id: "rece_davis",
  copy_text: "Oregon just stunned Alabama. JPATT will hear about this one.",
  status: "posted",
  posted_at: "2026-12-23T18:05:00Z",
};

const recordRow = {
  id: "r1",
  league_id: 5659488,
  record_key: "most_points",
  event_kind: "broken",
  season: 2026,
  period_id: 2,
  week_label: "2026 REG Wk 2",
  game_key: "12",
  holder_user_name: "RobG",
  holder_team_name: "Ohio State",
  opponent_user_name: "pc-sync-01",
  opponent_team_name: "Kent State",
  new_display_value: "63 points",
  persona_id: "kirk_herbstreit",
  broadcast_copy: "RobG just rewrote the record book with 63 points.",
  alert_status: "posted",
  posted_at: "2026-12-24T02:30:00Z",
};

test("maps persona real name and exact handle from the 18 persona registry", () => {
  const item = feed.mapBlitzXpostRow(blitzRow);
  assert.equal(item.personaName, "Rece Davis");
  assert.equal(item.personaHandle, "@ReceDavis");
  const rec = feed.mapRecordBookXpostRow(recordRow);
  assert.equal(rec.personaName, "Kirk Herbstreit");
  assert.equal(rec.personaHandle, "@KirkHerbstreit");
  const blitzHost = feed.mapBlitzXpostRow({ ...blitzRow, personality_id: "vinny" });
  assert.equal(blitzHost.personaName, "Vinny Castellano");
  assert.equal(blitzHost.personaHandle, "@VinnyCastellanoBlitz");
  const unknown = feed.mapBlitzXpostRow({ ...blitzRow, personality_id: null });
  assert.equal(unknown.personaHandle, "@ChaosDynasty");
});

test("formats posted timestamps in America/New_York (ET)", () => {
  const item = feed.mapBlitzXpostRow(blitzRow);
  assert.equal(item.postedAtText, "Dec 23, 2026, 1:05 PM ET");
  const rec = feed.mapRecordBookXpostRow(recordRow);
  // 02:30 UTC on Dec 24 is 9:30 PM ET on Dec 23
  assert.equal(rec.postedAtText, "Dec 23, 2026, 9:30 PM ET");
  const missing = feed.mapBlitzXpostRow({ ...blitzRow, posted_at: null });
  assert.equal(missing.postedAtText, "Time unavailable");
});

test("linked week context uses canonical in-game labels (Preseason, Week 0, Week N)", () => {
  assert.equal(feed.mapBlitzXpostRow({ ...blitzRow, week_index: 0 }).weekLabel, "Preseason Setup");
  assert.equal(feed.mapBlitzXpostRow({ ...blitzRow, week_index: 1 }).weekLabel, "Week 0");
  assert.equal(feed.mapBlitzXpostRow({ ...blitzRow, week_index: 5 }).weekLabel, "Week 4");
  assert.equal(feed.mapBlitzXpostRow({ ...blitzRow, week_index: 17 }).weekLabel, "Conference Championships");
  const item = feed.mapBlitzXpostRow(blitzRow);
  assert.equal(item.contextLabel, "Season 2026 · Week 0 · Major upset");
  assert.equal(item.gameContext, "Oregon 31, Alabama 28");
  const rec = feed.mapRecordBookXpostRow(recordRow);
  assert.equal(rec.weekLabel, "Week 1");
  assert.equal(rec.contextLabel, "Season 2026 · Week 1 · Record broken");
  assert.equal(rec.gameContext, "Ohio State · 63 points");
  assert.equal(feed.mapRecordBookXpostRow({ ...recordRow, week_label: "2026 PRE Wk 1" }).weekLabel, "Preseason Setup");
});

test("skips unposted rows and rows without copy", () => {
  assert.equal(feed.mapBlitzXpostRow({ ...blitzRow, status: "pending" }), null);
  assert.equal(feed.mapBlitzXpostRow({ ...blitzRow, copy_text: "  " }), null);
  assert.equal(feed.mapRecordBookXpostRow({ ...recordRow, alert_status: "rolled_to_digest" }), null);
  assert.equal(feed.mapRecordBookXpostRow({ ...recordRow, broadcast_copy: null }), null);
});

test("merges both sources newest first, filters by season, and limits", () => {
  const old = { ...blitzRow, id: "b0", season_year: 2025, posted_at: "2025-11-01T15:00:00Z" };
  const items = feed.buildXpostFeedItems({ blitzRows: [blitzRow, old], recordBookRows: [recordRow] });
  assert.deepEqual(items.map((i) => i.id), ["record:r1", "blitz:b1", "blitz:b0"]);
  const only2026 = feed.buildXpostFeedItems({
    blitzRows: [blitzRow, old],
    recordBookRows: [recordRow],
    seasonYears: [2026],
  });
  assert.deepEqual(only2026.map((i) => i.id), ["record:r1", "blitz:b1"]);
  const only2025 = feed.buildXpostFeedItems({ blitzRows: [blitzRow, old], recordBookRows: [recordRow], seasonYears: [2025] });
  assert.deepEqual(only2025.map((i) => i.id), ["blitz:b0"]);
  const limited = feed.buildXpostFeedItems({ blitzRows: [blitzRow, old], recordBookRows: [recordRow], limit: 1 });
  assert.equal(limited.length, 1);
});

test("respects coach preferred display names and hides pc-sync-01", () => {
  const aliases = feed.buildCoachNameAliases(
    [
      { user_id: 1, team_key: 10, user_name: "RobG" },
      { user_id: 2, team_key: 11, user_name: "JPATT" },
      { user_id: 3, team_key: 12, user_name: "pc-sync-01" },
    ],
    [
      { memberUserId: 1, teamKey: 10, displayName: "Coach Rob" },
      { memberUserId: 2, teamKey: 11, displayName: null },
    ],
  );
  assert.deepEqual(JSON.parse(JSON.stringify(aliases)), [
    { userName: "pc-sync-01", displayName: "CPU" },
    { userName: "RobG", displayName: "Coach Rob" },
  ]);
  const rec = feed.mapRecordBookXpostRow(recordRow, aliases);
  assert.equal(rec.text, "Coach Rob just rewrote the record book with 63 points.");
  const sync = feed.mapBlitzXpostRow(
    { ...blitzRow, copy_text: "PC-SYNC-01 quietly lost again while RobGold stayed quiet." },
    aliases,
  );
  assert.equal(sync.text, "CPU quietly lost again while RobGold stayed quiet.");
  const noPartial = feed.applyCoachDisplayNames("RobGold and RobG.", aliases);
  assert.equal(noPartial, "RobGold and Coach Rob.");
});

test("resolves ?season= scope: active, explicit season, all time", () => {
  const seasons = [
    { dynastyId: "d", leagueId: 1, seasonYear: 2026, seasonNumber: 1, status: "active", startedAt: null, completedAt: null },
    { dynastyId: "d", leagueId: 1, seasonYear: 2027, seasonNumber: 2, status: "completed", startedAt: null, completedAt: null },
  ];
  const resolve = (param, active = 2027) =>
    feed.resolveXpostSeasonScope({
      scope: scope.parseSeasonScopeParam(param, seasons).scope,
      activeSeasonYear: active,
      seasons,
    });
  assert.deepEqual(JSON.parse(JSON.stringify(resolve(undefined))), {
    mode: "active",
    seasonYears: [2027],
    label: "Season 2 (2027)",
  });
  assert.deepEqual(JSON.parse(JSON.stringify(resolve("2026").seasonYears)), [2026]);
  assert.equal(resolve("all").seasonYears, null);
  assert.equal(resolve("all_time").mode, "all_time");
  assert.deepEqual(JSON.parse(JSON.stringify(resolve("1999").seasonYears)), [2027]);
  const opts = feed.buildXpostSeasonOptions(seasons, resolve("2026"), 2027);
  assert.deepEqual(JSON.parse(JSON.stringify(opts.map((o) => [o.label, o.href, o.selected]))), [
    ["Season 2", "/", false],
    ["Season 1", "/?season=2026", true],
  ]);
});

test("graceful empty state copy per scope", () => {
  const active = feed.emptyXpostFeedCopy({ mode: "active", seasonYears: [2026], label: "Season 1 (2026)" });
  assert.equal(active.title, "No X-posts yet for Season 1 (2026)");
  const all = feed.emptyXpostFeedCopy({ mode: "all_time", seasonYears: null, label: "All seasons" });
  assert.equal(all.title, "No X-posts yet");
  assert.deepEqual(feed.buildXpostFeedItems({ blitzRows: [], recordBookRows: [] }), []);
});

function fakeClient(responses, calls) {
  return {
    from(table) {
      const call = { table, select: null, filters: [], order: null, limit: null };
      calls.push(call);
      const builder = {
        select(cols) { call.select = cols; return builder; },
        eq(c, v) { call.filters.push(["eq", c, v]); return builder; },
        in(c, v) { call.filters.push(["in", c, [...v]]); return builder; },
        not(c, op, v) { call.filters.push(["not", c, op, v]); return builder; },
        order(c, o) { call.order = [c, o]; return builder; },
        limit(n) { call.limit = n; return builder; },
        then(resolve, reject) {
          const r = responses[table];
          if (r instanceof Error) return Promise.reject(r).then(resolve, reject);
          return Promise.resolve(r).then(resolve, reject);
        },
      };
      return builder;
    },
  };
}

test("loader queries posted rows with season filter and verified columns", async () => {
  const calls = [];
  const client = fakeClient(
    {
      dynasty_blitz_xposts: { data: [blitzRow], error: null },
      league_record_events: { data: [recordRow], error: null },
    },
    calls,
  );
  const rows = await feed.loadXpostFeedRows(client, { leagueId: 5659488, seasonYears: [2026] });
  assert.equal(rows.blitzRows.length, 1);
  assert.equal(rows.recordBookRows.length, 1);
  const blitz = calls.find((c) => c.table === "dynasty_blitz_xposts");
  assert.equal(blitz.select, feed.BLITZ_XPOST_FEED_SELECT);
  assert.deepEqual(blitz.filters, [
    ["eq", "league_id", 5659488],
    ["eq", "status", "posted"],
    ["not", "copy_text", "is", null],
    ["in", "season_year", [2026]],
  ]);
  const rec = calls.find((c) => c.table === "league_record_events");
  assert.equal(rec.select, feed.RECORD_BOOK_XPOST_FEED_SELECT);
  assert.deepEqual(rec.filters[3], ["in", "season", [2026]]);
});

test("loader returns [] on query errors, thrown errors, and all time skips season filter", async () => {
  const calls = [];
  const client = fakeClient(
    {
      dynasty_blitz_xposts: { data: null, error: { message: "relation missing" } },
      league_record_events: new Error("network down"),
    },
    calls,
  );
  const rows = await feed.loadXpostFeedRows(client, { leagueId: 1, seasonYears: null });
  assert.deepEqual(rows, { blitzRows: [], recordBookRows: [] });
  for (const c of calls) assert.ok(!c.filters.some((f) => f[0] === "in"));
});

test("dashboard and home page wire the X-post feed", () => {
  const data = readFileSync(path.join(rootDir, "lib/website/dashboardData.ts"), "utf8");
  assert.match(data, /xpostFeed: XpostFeedData/);
  assert.match(data, /loadXpostFeedForDashboard\(core, options\.seasonParam\)/);
  const page = readFileSync(path.join(rootDir, "app/page.tsx"), "utf8");
  assert.match(page, /<XpostFeed feed=\{data\.xpostFeed\} \/>/);
  assert.match(page, /seasonParam: searchParams\.season/);
});
