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
  record_key: "sg_team_points",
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
  assert.deepEqual(rec.filters.find((f) => f[0] === "in" && f[1] === "season"), ["in", "season", [2026]]);
  assert.deepEqual(
    rec.filters.find((f) => f[0] === "in" && f[1] === "record_key"),
    ["in", "record_key", loader.load("lib/records/types.ts").activeRecordKeys()],
  );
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
  assert.deepEqual(rows, { blitzRows: [], recordBookRows: [], rumorMillRows: [] });
  for (const c of calls) assert.ok(!c.filters.some((f) => f[0] === "in" && f[1] !== "record_key"));
});

test("dashboard and home page wire the X-post feed", () => {
  const data = readFileSync(path.join(rootDir, "lib/website/dashboardData.ts"), "utf8");
  assert.match(data, /xpostFeed: XpostFeedData/);
  assert.match(data, /loadXpostFeedForDashboard\(core, options\.seasonParam\)/);
  const page = readFileSync(path.join(rootDir, "app/page.tsx"), "utf8");
  assert.match(page, /<XpostFeed feed=\{feed\} \/>/);
  assert.match(page, /<HomeXpostFeed seasonParam=\{searchParams\.season\} \/>/);
  assert.match(page, /<Suspense/);
  assert.match(data, /export async function loadHomeXpostFeed/);
  assert.match(page, /seasonParam: searchParams\.season/);
});

const rumorRow = {
  id: "0626de3d",
  league_id: 5659488,
  season_year: 2026,
  week_index: 1,
  week_label: "Week 1",
  recruit_name: "Khalid Hood",
  recruit_position: "ATH",
  recruit_stars: 4,
  subject_team_name: "Clemson",
  subject_coach_name: "Tony",
  severity_tier: "frustrated",
  rumor_text: "Tennessee senses an opening with Khalid Hood. His camp is uneasy about Clemson's title window under Tony.",
  persona_id: "paul_finebaum",
  xpost_status: "posted",
  posted_at: "2026-12-26T14:35:02.325Z",
};

test("maps a posted Rumor Mill X-post with persona, Recruiting Buzz tag, recruit, school, coach and heat label", () => {
  const item = feed.mapRumorMillXpostRow(rumorRow);
  assert.equal(item.id, "rumor:0626de3d");
  assert.equal(item.source, "rumor_mill");
  assert.equal(item.sourceLabel, "Recruiting Buzz");
  assert.equal(item.personaName, "Paul Finebaum");
  assert.equal(item.personaHandle, "@finebaum");
  assert.equal(item.text, rumorRow.rumor_text);
  assert.equal(item.postedAtText, "Dec 26, 2026, 9:35 AM ET");
  assert.equal(item.weekLabel, "Week 1");
  assert.equal(item.contextLabel, "Season 2026 · Week 1 · Growing Frustration");
  assert.equal(item.gameContext, "4-star ATH Khalid Hood · Clemson (Tony)");
  assert.equal(item.href, "/rumor-mill");
  const labels = {
    calm: "Quiet Buzz",
    uneasy: "Uneasy Camp",
    frustrated: "Growing Frustration",
    crash_out: "Full Crash Out",
  };
  for (const [tier, label] of Object.entries(labels)) {
    assert.ok(feed.mapRumorMillXpostRow({ ...rumorRow, severity_tier: tier }).contextLabel.endsWith(label));
  }
  assert.ok(feed.mapRumorMillXpostRow({ ...rumorRow, severity_tier: "mystery" }).contextLabel.endsWith("Recruiting Buzz"));
});

test("Rumor Mill feed items never expose grades or banned wording", () => {
  for (const c of feed.RUMOR_MILL_XPOST_FEED_COLUMNS) {
    assert.ok(!["category_key", "signals_json", "heat_score"].includes(c), "unexpected column " + c);
  }
  const cols = migrationColumns("dynasty_rumor_mill");
  for (const c of feed.RUMOR_MILL_XPOST_FEED_COLUMNS) assert.ok(cols.has(c), "dynasty_rumor_mill missing " + c);
  assert.equal(feed.RUMOR_MILL_TABLE, "dynasty_rumor_mill");
  for (const tier of ["calm", "uneasy", "frustrated", "crash_out", null]) {
    const item = feed.mapRumorMillXpostRow({ ...rumorRow, severity_tier: tier });
    const shown = [item.sourceLabel, item.contextLabel, item.gameContext, item.text].join(" ");
    assert.doesNotMatch(shown, /playing style/i);
    assert.doesNotMatch(shown, /deal[\s-]?breaker/i);
    assert.doesNotMatch(item.contextLabel + " " + item.gameContext, /\b[ABCDF][+-]?\b(?!-star)/);
  }
});

test("only posted Rumor Mill rows appear in the feed", () => {
  assert.equal(feed.mapRumorMillXpostRow({ ...rumorRow, xpost_status: "pending", posted_at: null }), null);
  assert.equal(feed.mapRumorMillXpostRow({ ...rumorRow, xpost_status: "skipped" }), null);
  assert.equal(feed.mapRumorMillXpostRow({ ...rumorRow, posted_at: null }), null);
  assert.equal(feed.mapRumorMillXpostRow({ ...rumorRow, rumor_text: "  " }), null);
  const pending = { ...rumorRow, id: "pending1", xpost_status: "pending", posted_at: null };
  const items = feed.buildXpostFeedItems({ blitzRows: [], recordBookRows: [], rumorMillRows: [rumorRow, pending] });
  assert.deepEqual(items.map((i) => i.id), ["rumor:0626de3d"]);
});

test("Rumor Mill posts merge with other X-posts by posted time and respect season filter", () => {
  const items = feed.buildXpostFeedItems({
    blitzRows: [blitzRow],
    recordBookRows: [recordRow],
    rumorMillRows: [rumorRow],
  });
  assert.deepEqual(items.map((i) => i.id), ["rumor:0626de3d", "record:r1", "blitz:b1"]);
  const older = feed.buildXpostFeedItems({
    blitzRows: [{ ...blitzRow, posted_at: "2026-12-27T18:00:00Z" }],
    recordBookRows: [],
    rumorMillRows: [rumorRow],
  });
  assert.deepEqual(older.map((i) => i.id), ["blitz:b1", "rumor:0626de3d"]);
  const otherSeason = feed.buildXpostFeedItems({
    blitzRows: [],
    recordBookRows: [],
    rumorMillRows: [rumorRow],
    seasonYears: [2027],
  });
  assert.deepEqual(otherSeason, []);
});

test("Rumor Mill coach names use preferred display names", () => {
  const aliases = [{ userName: "Tony", displayName: "Coach Tony" }];
  const item = feed.mapRumorMillXpostRow(rumorRow, aliases);
  assert.equal(item.gameContext, "4-star ATH Khalid Hood · Clemson (Coach Tony)");
  assert.match(item.text, /under Coach Tony\./);
});

test("loader queries posted Rumor Mill rows and tolerates rumor query failures", async () => {
  const calls = [];
  const client = fakeClient(
    {
      dynasty_blitz_xposts: { data: [blitzRow], error: null },
      league_record_events: { data: [recordRow], error: null },
      dynasty_rumor_mill: { data: [rumorRow], error: null },
    },
    calls,
  );
  const rows = await feed.loadXpostFeedRows(client, { leagueId: 5659488, seasonYears: [2026] });
  assert.equal(rows.rumorMillRows.length, 1);
  const rumor = calls.find((c) => c.table === "dynasty_rumor_mill");
  assert.equal(rumor.select, feed.RUMOR_MILL_XPOST_FEED_SELECT);
  assert.deepEqual(rumor.filters, [
    ["eq", "league_id", 5659488],
    ["eq", "xpost_status", "posted"],
    ["not", "posted_at", "is", null],
    ["not", "rumor_text", "is", null],
    ["in", "season_year", [2026]],
  ]);
  assert.deepEqual(rumor.order, ["posted_at", { ascending: false }]);

  const failing = fakeClient(
    {
      dynasty_blitz_xposts: { data: [blitzRow], error: null },
      league_record_events: { data: [recordRow], error: null },
      dynasty_rumor_mill: new Error("relation missing"),
    },
    [],
  );
  const partial = await feed.loadXpostFeedRows(failing, { leagueId: 1, seasonYears: null });
  assert.equal(partial.blitzRows.length, 1);
  assert.deepEqual(partial.rumorMillRows, []);
});

test("dashboard passes Rumor Mill rows and the feed links Recruiting Buzz to the Rumor Mill page", () => {
  const data = readFileSync(path.join(rootDir, "lib/website/dashboardData.ts"), "utf8");
  assert.match(data, /rumorMillRows: rows\.rumorMillRows/);
  const component = readFileSync(path.join(rootDir, "components/XpostFeed.tsx"), "utf8");
  assert.match(component, /item\.href \?/);
  assert.match(component, /href=\{item\.href\}/);
});
