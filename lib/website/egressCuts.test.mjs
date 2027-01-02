import assert from "node:assert/strict";
import test from "node:test";
import { createTsLoader } from "../season/testLoader.mjs";

const loader = createTsLoader({
  "@/bot/elo": { getEloRankings: async () => undefined },
  "@/bot/dynastyStatus": { getDynastyApiClient: () => { throw new Error("no api in tests"); }, getDynastyStatusSnapshot: async () => { throw new Error("no api in tests"); } },
});
const data = loader.load("lib/website/sportsbookData.ts");
const boardMod = loader.load("lib/website/sportsbookBoard.ts");

const members = [
  { user_id: 1, user_name: "rgwhitaker", team_key: 101, team_name: "Alabama" },
  { user_id: 2, user_name: "derekd", team_key: 102, team_name: "Georgia" },
  { user_id: 3, user_name: "jpatt", team_key: 103, team_name: "Texas" },
  { user_id: 4, user_name: "pc-sync-01", team_key: 199, team_name: "Sync Team" },
  { user_id: 5, user_name: "al", team_key: 104, team_name: "Oregon" },
];
const links = [
  { memberUserId: 1, teamKey: 101, displayName: "Rob" },
  { memberUserId: 2, teamKey: 102, displayName: "Derek" },
  { memberUserId: 3, teamKey: 103, displayName: "JPATT" },
  { memberUserId: 5, teamKey: 104, displayName: "Al" },
];

function coach(name, team, teamId, ovr, conference, extra = {}) {
  return {
    name, team, teamId, elo: null, ratedGames: 0, apRank: null, ovr,
    offense: ovr, defense: ovr - 1, conference, wins: 0, losses: 0,
    pointsFor: null, pointsAgainst: null, ...extra,
  };
}

const coaches = [
  coach("Rob", "Alabama", 101, 90, "SEC"),
  coach("Derek", "Georgia", 102, 88, "SEC"),
  coach("JPATT", "Texas", 103, 86, "SEC"),
  coach("Al", "Oregon", 104, 84, "Big Ten"),
];

const games = [
  { gameId: "w1", weekIndex: 2, played: false, homeTeamId: 101, awayTeamId: 102, homeTeamName: "Alabama", awayTeamName: "Georgia", homeScore: null, awayScore: null, homeIsUser: true, awayIsUser: true },
  { gameId: "w2", weekIndex: 2, played: false, homeTeamId: 104, awayTeamId: 103, homeTeamName: "Oregon", awayTeamName: "Texas", homeScore: null, awayScore: null, homeIsUser: true, awayIsUser: true },
  { gameId: "cpu", weekIndex: 2, played: false, homeTeamId: 101, awayTeamId: 150, homeTeamName: "Alabama", awayTeamName: "CPU U", homeScore: null, awayScore: null, homeIsUser: true, awayIsUser: false },
  { gameId: "sync", weekIndex: 2, played: false, homeTeamId: 199, awayTeamId: 103, homeTeamName: "Sync Team", awayTeamName: "Texas", homeScore: null, awayScore: null, homeIsUser: false, awayIsUser: true },
  { gameId: "l1", weekIndex: 3, played: false, homeTeamId: 103, awayTeamId: 101, homeTeamName: "Texas", awayTeamName: "Alabama", homeScore: null, awayScore: null, homeIsUser: true, awayIsUser: true },
  { gameId: "l2", weekIndex: 4, played: false, homeTeamId: 102, awayTeamId: 104, homeTeamName: "Georgia", awayTeamName: "Oregon", homeScore: null, awayScore: null, homeIsUser: true, awayIsUser: true },
  { gameId: "l3", weekIndex: 5, played: false, homeTeamId: 101, awayTeamId: 104, homeTeamName: "Alabama", awayTeamName: "Oregon", homeScore: null, awayScore: null, homeIsUser: true, awayIsUser: true },
  { gameId: "l4", weekIndex: 6, played: false, homeTeamId: 102, awayTeamId: 103, homeTeamName: "Georgia", awayTeamName: "Texas", homeScore: null, awayScore: null, homeIsUser: true, awayIsUser: true },
  { gameId: "l5", weekIndex: 7, played: false, homeTeamId: 104, awayTeamId: 101, homeTeamName: "Oregon", awayTeamName: "Alabama", homeScore: null, awayScore: null, homeIsUser: true, awayIsUser: true },
];

function rosterFor(teamKey, base, bump = 0) {
  const mk = (i, position, overall, speed) => ({ player_key: teamKey * 100 + i, team_key: teamKey, name: position + i + " T" + teamKey, position, overall, ratings: { speed } });
  return [
    mk(1, "QB", base + 2, 80), mk(2, "HB", base, 90),
    mk(3, "WR", base + 1 + bump, 95), mk(4, "WR", base, 92), mk(5, "WR", base - 1, 90),
    mk(6, "TE", base, 82),
    mk(7, "LT", base, 70), mk(8, "LG", base, 68), mk(9, "C", base, 65), mk(10, "RG", base - 1, 67), mk(11, "RT", base, 69),
    mk(12, "LEDG", base, 80), mk(13, "DT", base - 1, 70), mk(14, "REDG", base, 79),
    mk(15, "MLB", base, 82), mk(16, "LOLB", base - 2, 83),
    mk(17, "CB", base, 91), mk(18, "CB", base - 1, 90), mk(19, "FS", base, 89), mk(20, "SS", base - 1, 88),
  ];
}
const roster = [...rosterFor(101, 88, 4), ...rosterFor(102, 86), ...rosterFor(103, 85), ...rosterFor(104, 83)];

function liveInputs(extra = {}) {
  return { coaches, games, roster, playerStats: [], ...extra };
}

function storedBoard(overrides = {}) {
  const built = boardMod.buildSportsbookBoard({ seasonYear: 2026, weekIndex: 2, weekLabel: "Week 1", coaches, games, roster, playerStats: [] });
  return { ...built.board, ...overrides };
}

function makeDeps(options = {}) {
  const calls = { live: 0 };
  const deps = {
    hasCredentials: () => options.credentials !== false,
    dynastyId: () => "dyn",
    listSeasons: async () => options.seasons ?? [{ seasonYear: 2026 }, { seasonYear: 2025 }],
    getActivePeriod: async () => ({ seasonYear: 2026, stageIndex: 1, weekIndex: 2, apiPeriodKey: "2026-reg-2", lastSyncedAt: "2026-12-23T14:00:00Z" }),
    loadIdentity: async () => ({ members: options.members ?? members, links: options.links ?? links, leagueId: 1, seasonYear: 2026, pulledAt: "2026-12-23T14:00:00Z" }),
    loadEpisodes: async (_d, season) => (options.episodes ?? []).filter((e) => e.seasonYear === season),
    loadSeasonPicks: async () => options.picks ?? [],
    loadLiveInputs: async () => {
      calls.live += 1;
      if (options.liveFails) throw new Error("api down");
      return options.live ?? liveInputs();
    },
  };
  return { deps, calls };
}



function selectionProject(row, columns) {
  if (columns.trim() === "*") return structuredClone(row);
  const out = {};
  for (const part of columns.split(",")) {
    const col = part.trim();
    const colon = col.indexOf(":");
    const alias = colon >= 0 ? col.slice(0, colon) : col;
    const expr = colon >= 0 ? col.slice(colon + 1) : col;
    let value = row;
    for (const key of expr.split("->")) value = value == null ? null : value[key];
    out[alias] = value === undefined ? null : structuredClone(value);
  }
  return out;
}

function fakeDb(tables = {}, blobs = {}) {
  const db = { tables, blobs, queries: [], downloads: [], before: null };
  db.client = {
    from(table) {
      const q = { table, columns: "*", filters: [], order: [], limit: null };
      let sort = [];
      const run = async (single) => {
        db.queries.push(structuredClone(q));
        if (db.before) await db.before(q);
        let rows = (db.tables[table] ?? []).filter((r) => q.filters.every((f) => {
          if (f.op === "eq") return r[f.key] === f.value;
          if (f.op === "in") return f.value.includes(r[f.key]);
          return true;
        }));
        if (sort.length) {
          rows = [...rows].sort((a, b) => {
            for (const o of sort) {
              if (a[o.key] === b[o.key]) continue;
              const cmp = a[o.key] > b[o.key] ? 1 : -1;
              return o.ascending ? cmp : -cmp;
            }
            return 0;
          });
        }
        if (q.limit !== null) rows = rows.slice(0, q.limit);
        const projected = rows.map((r) => selectionProject(r, q.columns));
        return { data: single ? (projected[0] ?? null) : projected, error: null };
      };
      const b = {
        select(columns) { q.columns = columns; return b; },
        eq(key, value) { q.filters.push({ op: "eq", key, value }); return b; },
        in(key, value) { q.filters.push({ op: "in", key, value }); return b; },
        order(key, opts = {}) { q.order.push({ key, ascending: opts.ascending !== false }); sort = q.order; return b; },
        limit(n) { q.limit = n; return b; },
        maybeSingle() { return run(true); },
        then(resolve, reject) { return run(false).then(resolve, reject); },
      };
      return b;
    },
    storage: {
      from(bucket) {
        return {
          async download(objectPath) {
            db.downloads.push([bucket, objectPath]);
            await Promise.resolve();
            const value = db.blobs[objectPath];
            if (value instanceof Error) return { data: null, error: value };
            return value ? { data: new Blob([value]), error: null } : { data: null, error: null };
          },
        };
      },
    },
  };
  return db;
}

const display = loader.load("lib/cache/displayCache.ts");
const slim = loader.load("lib/website/sportsbookEpisodeCache.ts");

function rawEpisode(overrides = {}) {
  return {
    id: "e1", dynasty_id: "dyn", period_key: "2026-reg-2", season_year: 2026,
    stage_index: 1, week_index: 2, week_label: "Week 1", status: "delivered",
    is_dry_run: false, episode_revision: 1,
    packet_json: {
      bettingBoard: storedBoard(),
      mode: "regular",
      players: { usageLeaders: [{ name: "Player" }], other: "large" },
      scouting: { matchups: [{ gameId: "w1", comparisons: [{ offense: { team: "Alabama" }, defense: { team: "Georgia", unit: "cbStarters" }, speedVerdicts: [{ tier: "edge", attackerName: "WR", attackerSpeed: 95, gap: 3 }] }] }] },
      transcript: "unused large content",
    },
    updated_at: "2026-12-20T15:00:00Z", delivered_at: "2026-12-20T16:00:00Z",
    ...overrides,
  };
}

function slimDeps(db) {
  const { deps, calls } = makeDeps();
  deps.loadEpisodes = (d, s) => slim.loadSlimSportsbookEpisodes(db.client, d, s);
  deps.loadEdgePills = (ep) => slim.loadSportsbookEdgePills(db.client, ep);
  deps.refreshEpisodes = (d, s) => slim.discardSportsbookCandidates(d, s);
  deps.isVersionChanged = (e) => e instanceof slim.SportsbookVersionChanged;
  return { deps, calls };
}

test("slim Sportsbook reads match full packets across seasons, fallbacks, revisions and pills", async () => {
  const legacy = rawEpisode({ period_key: null });
  const scenarios = [
    ["current", [rawEpisode()], undefined],
    ["archive", [rawEpisode({ season_year: 2025, period_key: "2025-reg-2" })], "2025"],
    ["legacy period", [legacy], undefined],
    ["null packet", [rawEpisode({ packet_json: null })], undefined],
    ["legacy without board", [rawEpisode({ packet_json: { mode: "regular" } })], undefined],
    ["missing current", [rawEpisode({ period_key: "2026-reg-1" })], undefined],
    ["multiple revisions", [
      rawEpisode(),
      rawEpisode({ id: "e2", episode_revision: 2 }),
      rawEpisode({ id: "dry", is_dry_run: true, episode_revision: 4 }),
      rawEpisode({ id: "failed", status: "failed", episode_revision: 5 }),
    ], undefined],
  ];
  for (const [name, rows, season] of scenarios) {
    display.resetDisplayCacheForTests();
    const db = fakeDb({ dynasty_blitz_episodes: structuredClone(rows) });
    const full = makeDeps({ episodes: rows.map(data.mapRawEpisodeRow) }).deps;
    const expected = await data.loadSportsbookData(season, full);
    const actual = await data.loadSportsbookData(season, slimDeps(db).deps);
    assert.deepEqual(actual, expected, name);
    for (const q of db.queries) {
      assert.ok(!q.columns.split(",").map((c) => c.trim()).includes("packet_json"), name);
    }
    if (expected.source === "episode") assert.ok(actual.edgePills.w1, name);
  }
});

test("Sportsbook deduplicates candidates, caches pills, keeps picks fresh and invalidates", async () => {
  display.resetDisplayCacheForTests();
  const db = fakeDb({ dynasty_blitz_episodes: [rawEpisode()] });
  const { deps } = slimDeps(db);
  let picks = 0;
  deps.loadSeasonPicks = async () => { picks += 1; return []; };
  await Promise.all([data.loadSportsbookData(undefined, deps), data.loadSportsbookData(undefined, deps)]);
  assert.equal(db.queries.filter((q) => q.columns.includes("betting_board:")).length, 1);
  assert.equal(db.queries.filter((q) => q.columns.includes("scouting:")).length, 1);
  await data.loadSportsbookData(undefined, deps);
  assert.equal(db.queries.length, 2);
  assert.equal(picks, 3);
  const list = db.queries[0];
  assert.equal(list.limit, 60);
  assert.deepEqual(list.order, [{ key: "updated_at", ascending: false }]);
  assert.deepEqual(list.filters.map((f) => f.key), ["dynasty_id", "season_year", "is_dry_run", "status"]);
  display.invalidateBlitzEpisodes();
  await data.loadSportsbookData(undefined, deps);
  assert.equal(db.queries.length, 4);
});

test("Sportsbook retries a changed episode once and then returns unavailable", async () => {
  for (const changes of [1, 2]) {
    display.resetDisplayCacheForTests();
    const db = fakeDb({ dynasty_blitz_episodes: [rawEpisode()] });
    let remaining = changes;
    db.before = (q) => {
      if (q.columns.includes("scouting:") && remaining > 0) {
        remaining -= 1;
        const row = db.tables.dynasty_blitz_episodes[0];
        row.episode_revision += 1;
        row.updated_at = "2026-12-21T15:00:00Z";
      }
    };
    const result = await data.loadSportsbookData(undefined, slimDeps(db).deps);
    assert.equal(db.queries.filter((q) => q.columns.includes("betting_board:")).length, 2);
    assert.equal(result.source, changes === 1 ? "episode" : "unavailable");
  }
});

test("Watch Party background tick and announcement skip detail reads and announce once", async () => {
  display.resetDisplayCacheForTests();
  const calls = { book: 0, records: 0, previews: 0, sent: 0, detected: [] };
  const claimed = new Set();
  const store = {
    listChannels: async () => [{ id: "c" }],
    listLive: async () => [{ discordUserId: "d1", gameKey: 101 }],
    claimLivePost: async (key) => { if (claimed.has(key)) return false; claimed.add(key); return true; },
    releaseLivePost: async (key) => { claimed.delete(key); },
    completeLivePost: async () => {},
  };
  const board = {
    pvpHeadlineBoard: [{ gameId: "101", spreadHome: -3, overUnder: 50, moneylineHome: -150, moneylineAway: 130 }],
    weeklyLines: [], lookaheadLines: [],
  };
  const l = createTsLoader({
    "@/bot/config": { getLeagueConfig: () => ({ dynastyId: "dyn" }) },
    "@/bot/dynastyMembers": { isDynastySyncAccount: () => false, resolveCoachDisplayName: ({ userName }) => userName },
    "@/bot/dynastyStatus": {
      getDynastyStatusSnapshot: async () => ({ response: { league_id: 1 }, links: [{ memberUserId: 1, discordUserId: 'd1' }] }),
      getDynastyApiClient: () => ({ listSchedule: async () => ({ data: [{
        key: 101, season: 2026, week: 2, displayed_week: null, kind: "user_vs_user", played: false,
        home: { team_key: 101, user_id: 1 }, away: { team_key: 102, user_id: 2 },
      }] }) }),
    },
    "@/bot/dynastyWeekSync": { getWeekIndexFromApiPeriod: () => 2 },
    "@/bot/store/matchupPreviewStore": { getMatchupPreviewStore: () => ({ listForWeek: async () => { calls.previews += 1; return []; } }) },
    "@/bot/store/recordBookStore": { getRecordBookStore: () => ({ listRecords: async () => { calls.records += 1; return [{ holderTeamKey: 101, displayLabel: "Wins", displayValue: "10" }]; } }) },
    "@/lib/records/types": { activeRecordKeys: undefined, filterActiveRecords: (x) => x },
    "@/bot/ui/teamLogos": { teamLogoSlug: () => "" },
    "@/lib/commentary/personalities": { CFB_MEDIA_PERSONALITIES: [] },
    "@/lib/supabase/service": { hasSupabaseServiceCredentials: () => true },
    "@/lib/website/dashboardData": { loadScheduleData: async () => ({
      nav: { seasonYear: 2026 },
      coaches: [
        { memberUserId: 1, teamKey: 101, coachName: "Rob", teamName: "Alabama" },
        { memberUserId: 2, teamKey: 102, coachName: "Derek", teamName: "Georgia" },
      ],
    }), teamAccentColor: () => "" },
    "@/lib/website/sportsbookSources": { loadSportsbookPageData: async () => { calls.book += 1; return { board }; } },
    "discord.js": {
      ActionRowBuilder: class { addComponents() { return this; } },
      ButtonBuilder: class { setStyle() { return this; } setLabel() { return this; } setEmoji() { return this; } setURL() { return this; } },
      ButtonStyle: { Link: 5 },
    },
    "@/bot/channels": { fetchSendableTextChannel: async () => ({ send: async () => { calls.sent += 1; return { channelId: "c", id: "m" }; } }) },
    "@/bot/client": { getDiscordClient: async () => ({}) },
    "@/bot/logger": { logBot() {}, logError(...args) { throw new Error(args.map(String).join(" ")); } },
    "@/lib/watchParty/channels": { PLATFORM_LABELS: {} },
    "@/lib/watchParty/live": {
      activeLiveRows: (rows) => rows,
      refreshDetectedLive: async (_store, input) => { calls.detected.push(input); },
    },
    "@/lib/watchParty/store": { getWatchPartyStore: () => store },
  });
  const watch = l.load("bot/watchParty.ts");
  await watch.processWatchPartyLive({});
  await watch.processWatchPartyLive({});
  assert.equal(await watch.announceLiveGame(101, {}), "duplicate");
  assert.deepEqual([calls.book, calls.records, calls.previews], [0, 0, 0]);
  assert.equal(calls.sent, 1);
  assert.equal(calls.detected[0].games[0].gameKey, 101);
  assert.deepEqual(calls.detected[0].games[0].coachDiscordIds, ["d1"]);
  const full = await l.load("lib/watchParty/league.ts").loadWatchLeague();
  assert.equal(full.games[0].line.overUnder, 50);
  assert.deepEqual(full.games[0].recordStakes, ["Rob holds Wins (10)"]);
  assert.deepEqual([calls.book, calls.records, calls.previews], [1, 1, 1]);
  await l.load("lib/watchParty/league.ts").loadWatchLeague();
  assert.equal(calls.records, 1);
});

test("display cache expires, deduplicates and rejects loads invalidated in flight", async (t) => {
  display.resetDisplayCacheForTests();
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  let loads = 0;
  const load = async () => { loads += 1; return loads; };
  assert.deepEqual(await Promise.all([
    display.cachedDisplayRead("test", 1, load),
    display.cachedDisplayRead("test", 1, load),
  ]), [1, 1]);
  now += 5 * 60_000 - 1;
  assert.equal(await display.cachedDisplayRead("test", 1, load), 1);
  now += 2;
  assert.equal(await display.cachedDisplayRead("test", 1, load), 2);
  await assert.rejects(display.cachedDisplayRead("failure", 1, async () => { throw new Error("offline"); }));
  assert.equal(await display.cachedDisplayRead("failure", 1, async () => 3), 3);
  let release;
  const old = display.cachedDisplayRead("race", 1, () => new Promise((resolve) => { release = resolve; }));
  await Promise.resolve();
  display.invalidateDisplayCache();
  assert.equal(await display.cachedDisplayRead("race", 1, async () => "new"), "new");
  release("old");
  await old;
  assert.equal(await display.cachedDisplayRead("race", 1, async () => "unexpected"), "new");
  const period = loader.load("lib/website/periodCache.ts");
  const before = display.displayCacheVersion();
  period.bumpPeriodCacheGeneration("test");
  assert.notEqual(display.displayCacheVersion(), before);
});

import { readFileSync as readTestFile, mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import pathMod from "node:path";
import { fileURLToPath as filePath } from "node:url";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import vm from "node:vm";
import ts from "typescript";

const testRoot = pathMod.resolve(pathMod.dirname(filePath(import.meta.url)), "../..");

function expose(rel, names, l, overrides = {}) {
  const source = readTestFile(pathMod.join(testRoot, rel), "utf8");
  const extra = names.map((n) => "export { " + n + " as test_" + n + " };").join("\n");
  const compiled = ts.transpileModule(source + "\n" + extra, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName: rel,
  }).outputText;
  const exports = {};
  const req = (name) => {
    if (name in overrides) return overrides[name];
    if (name.startsWith("@/")) return l.load(name.slice(2));
    if (name.startsWith(".")) return l.load(pathMod.posix.join(pathMod.posix.dirname(rel), name));
    return nodeRequireTest(name);
  };
  vm.runInThisContext("(function(exports, require) {" + compiled + "\n})", { filename: rel })(exports, req);
  return exports;
}
import { createRequire as createTestRequire } from "node:module";
const nodeRequireTest = createTestRequire(import.meta.url);

function portalHarness(db) {
  const service = { getSupabaseServiceClient: () => db.client, hasSupabaseServiceCredentials: () => true };
  const l = createTsLoader({ "@/lib/supabase/service": service });
  const gotw = expose("lib/gameOfTheWeek/service.ts", ["loadRosterSnapshot"], l, {
    "@/lib/supabase/service": service,
    "@/bot/config": {},
    "@/bot/dynastyMembers": {},
    "@/bot/dynastyStatus": {},
    "@/bot/seasonContext": {},
  });
  const overrides = {};
  for (const line of readTestFile(pathMod.join(testRoot, "lib/portalScout/service.ts"), "utf8").split("\n")) {
    const m = /^import .* from "([^"]+)"/.exec(line) || /^\s*\} from "([^"]+)"/.exec(line);
    if (m) overrides[m[1]] = {};
  }
  delete overrides["node:crypto"];
  const portal = expose("lib/portalScout/service.ts", ["loadLatestFullRosterSnapshot", "loadLatestPeriodSnapshots"], l, {
    ...overrides,
    "@/lib/supabase/service": service,
    "@/lib/season/fullRosterCache": l.load("lib/season/fullRosterCache.ts"),
    "@/lib/cache/displayCache": display,
    "@/lib/season/fullRosterStorage": l.load("lib/season/fullRosterStorage.ts"),
    "@/lib/season/labels": l.load("lib/season/labels.ts"),
  });
  return { gotw: gotw.test_loadRosterSnapshot, portal: portal.test_loadLatestFullRosterSnapshot, snapshots: portal.test_loadLatestPeriodSnapshots };
}

test("GOTW and Portal Scout share one roster across time, periods, hashes and failures", async (t) => {
  const rosterCache = loader.load("lib/season/fullRosterCache.ts");
  rosterCache.resetFullRosterCacheForTests();
  display.resetDisplayCacheForTests();
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const players = Array.from({ length: 20 }, (_, i) => ({ player_key: i + 1, name: "Player " + (i + 1) }));
  const raw = Buffer.from(JSON.stringify(players));
  const hash = (b) => createHash("sha256").update(b).digest("hex");
  const index = {
    dynasty_id: "dyn", endpoint: "rosters", scope: "all", season_year: 2026, week_index: 2,
    storage_bucket: "bucket", storage_path: "roster.gz", period_key: "p1", content_sha256: hash(raw),
  };
  const db = fakeDb({ dynasty_period_storage_objects: [index] }, { "roster.gz": gzipSync(raw) });
  const h = portalHarness(db);
  const [a, b] = await Promise.all([h.gotw(), h.portal("dyn")]);
  assert.equal(db.downloads.length, 1);
  assert.deepEqual(a, players);
  assert.equal(a, b.players);
  assert.ok(Object.isFrozen(a));
  for (const q of db.queries) assert.match(q.columns, /period_key, .*content_sha256|period_key, content_sha256/);
  now += 60 * 60_000;
  display.invalidateDisplayCache();
  await h.gotw();
  await h.portal("dyn");
  assert.equal(db.downloads.length, 1);

  index.period_key = "p2";
  await h.portal("dyn");
  assert.equal(db.downloads.length, 2);

  const changed = Buffer.from(JSON.stringify(players.slice(0, 3)));
  index.content_sha256 = hash(changed);
  db.blobs["roster.gz"] = gzipSync(changed);
  assert.equal((await h.gotw()).length, 3);
  assert.equal(db.downloads.length, 3);

  index.period_key = "p3";
  db.blobs["roster.gz"] = new Error("offline");
  assert.deepEqual(await h.gotw(), []);
  assert.deepEqual((await h.portal("dyn")).players, []);
  db.blobs["roster.gz"] = Buffer.from("corrupt");
  assert.deepEqual(await h.gotw(), []);
  db.blobs["roster.gz"] = gzipSync(raw);
  assert.deepEqual(await h.gotw(), []);
  db.blobs["roster.gz"] = gzipSync(changed);
  assert.equal((await h.gotw()).length, 3);
  assert.equal(db.downloads.length, 8);
  rosterCache.resetFullRosterCacheForTests();
});

test("Portal Scout reuses twenty snapshot players until content metadata changes", async () => {
  display.resetDisplayCacheForTests();
  const players = Array.from({ length: 20 }, (_, i) => ({ name: "Recruit " + i }));
  const row = {
    id: 1, dynasty_id: "dyn", period_key: "p1", endpoint: "recruits", season_year: 2026,
    week_index: 2, content_sha256: "a", captured_at: "2026-12-20T00:00:00Z", payload_json: players,
  };
  const db = fakeDb({ dynasty_period_snapshots: [row] });
  const h = portalHarness(db);
  const first = await h.snapshots("dyn");
  const second = await h.snapshots("dyn");
  assert.deepEqual(second, first);
  assert.deepEqual(first.rows[0].payloadJson, players);
  assert.equal(db.queries.filter((q) => q.columns === "*").length, 1);
  assert.equal(db.queries.filter((q) => q.columns === "id, content_sha256, captured_at").length, 2);
  row.content_sha256 = "b";
  row.payload_json = players.slice(1);
  assert.equal((await h.snapshots("dyn")).rows[0].payloadJson.length, 19);
  assert.equal(db.queries.filter((q) => q.columns === "*").length, 2);
});

const audioId = "11111111-2222-4333-8444-555555555555";

function blitzRow(overrides = {}) {
  return {
    ...rawEpisode(),
    id: audioId,
    title: "Episode",
    summary: "Summary",
    show_notes: "Notes",
    transcript_text: "Full transcript",
    script_json: { lines: ["large"] },
    quality_gate_report: { ok: true },
    audio_bytes: 10,
    storage_path: "episodes/a.mp3",
    audio_url: "https://storage.example/a.mp3",
    duration_sec: 60,
    created_at: "2026-12-20T14:00:00Z",
    ...overrides,
  };
}

function blitzStoreFor(db) {
  const l = createTsLoader({
    "@/lib/supabase/service": { getSupabaseServiceClient: () => db.client, hasSupabaseServiceCredentials: () => true },
  });
  return l.load("bot/store/blitzRoomStore.ts").getBlitzRoomStore();
}

test("Blitz summary lists preserve display content and transcripts only when requested", async () => {
  display.resetDisplayCacheForTests();
  const db = fakeDb({ dynasty_blitz_episodes: [
    blitzRow(),
    blitzRow({ id: "dry", is_dry_run: true }),
    blitzRow({ id: "queued", status: "queued" }),
  ] });
  const store = blitzStoreFor(db);
  const full = await store.listDeliveredEpisodes({ limit: 100, seasonYear: 2026 });
  const summary = await store.listDeliveredEpisodeSummaries({ limit: 100, seasonYear: 2026 });
  const transcript = await store.listDeliveredEpisodeSummaries({ limit: 100, seasonYear: 2026, includeTranscript: true });
  assert.equal(summary.length, 1);
  assert.equal(db.queries[1].columns.split(",").map((s) => s.trim()).includes("transcript_text"), false);
  assert.ok(db.queries[2].columns.split(",").map((s) => s.trim()).includes("transcript_text"));
  assert.ok(!db.queries[1].columns.includes("*") && !db.queries[1].columns.includes("packet_json"));
  assert.deepEqual(db.queries[1].filters, db.queries[0].filters);
  assert.deepEqual(db.queries[1].order, db.queries[0].order);
  for (const key of ["id", "title", "summary", "showNotes", "audioUrl", "audioBytes", "periodKey", "seasonYear", "weekLabel", "deliveredAt", "episodeRevision"]) {
    assert.deepEqual(summary[0][key], full[0][key], key);
  }
  assert.equal(summary[0].packetJson, null);
  assert.equal(summary[0].transcriptText, null);
  assert.equal(transcript[0].transcriptText, "Full transcript");

  const rss = loader.load("lib/blitzRoom/rss.ts");
  const xml = rss.buildPodcastRssXml({ appUrl: "https://chaos.example.com", unlisted: false, episodes: summary });
  assert.ok(xml.includes('<guid isPermaLink="false">chaos-blitz-room:' + audioId + "</guid>"));
  assert.ok(xml.includes("https://chaos.example.com/api/blitz-audio/" + audioId + "?v=1"));
  assert.equal(xml, rss.buildPodcastRssXml({ appUrl: "https://chaos.example.com", unlisted: false, episodes: full }));
  assert.equal(summary[0].audioUrl, "https://storage.example/a.mp3");

  const { blitzAudioDisplayUrl } = loader.load("lib/blitzRoom/audioUrl.ts");
  assert.equal(blitzAudioDisplayUrl(summary[0]), "/api/blitz-audio/" + audioId + "?v=1");
  assert.equal(blitzAudioDisplayUrl({ ...summary[0], audioUrl: null }), null);
  assert.equal(blitzAudioDisplayUrl({ ...summary[0], isDryRun: true }), summary[0].audioUrl);

  for (const file of [
    "lib/website/dashboardData.ts", "app/blitz-room/page.tsx", "app/api/podcast/feed.xml/route.ts",
    "bot/blitzRoomButtons.ts", "bot/blitzRoomChat.ts", "app/newsletter/[season]/[periodId]/page.tsx",
  ]) {
    const source = readTestFile(pathMod.join(testRoot, file), "utf8");
    assert.ok(source.includes(".listDeliveredEpisodeSummaries("), file);
    assert.ok(!source.includes(".listDeliveredEpisodes("), file);
  }
});

test("Blitz edits, newsletter publication and record updates invalidate display reads", async () => {
  display.resetDisplayCacheForTests();
  const memory = loader.load("bot/store/blitzRoomStore.ts").InMemoryBlitzRoomStore;
  const blitz = new memory();
  let loads = 0;
  const read = () => display.cachedDisplayRead("x", 1, async () => ++loads);
  assert.equal(await read(), 1);
  assert.equal(await read(), 1);
  await blitz.updateEpisodeFields("missing", { title: "New" });
  assert.equal(await read(), 2);

  const news = loader.load("bot/store/newsletterEditionStore.ts");
  const newsletter = new news.InMemoryNewsletterEditionStore();
  const key = { leagueId: 1, season: 2026, periodId: 2 };
  const token = await newsletter.claim(key, "Week 1", "admin");
  await newsletter.markPublished(key, token, {
    periodText: "Week 1", editionKind: "weekly", packet: { editionLabel: "Daily Drive" },
    editorial: {}, sections: {}, model: "test", headline: "Headline", channelId: "c", messageId: "m",
  });
  assert.equal(await read(), 3);
  assert.deepEqual(await newsletter.getLinkMetadata(key), {
    status: "published", periodText: "Week 1", editionLabel: "Daily Drive",
  });

  const db = fakeDb({ newsletter_editions: [{
    league_id: 1, season: 2026, period_id: 2, status: "published", period_text: "Week 1",
    packet: { editionLabel: "Daily Drive", huge: "content" },
  }] });
  const remote = new news.SupabaseNewsletterEditionStore(db.client);
  assert.deepEqual(await remote.getLinkMetadata(key), await newsletter.getLinkMetadata(key));
  assert.equal(db.queries[0].columns, "status, period_text, edition_label:packet->editionLabel");

  const records = loader.load("bot/store/recordBookStore.ts");
  const recordStore = new records.InMemoryRecordBookStore();
  await recordStore.upsertRecord({ leagueId: 1, recordKey: "wins", currentValue: 1 });
  assert.equal(await read(), 4);
  assert.equal((await recordStore.listRecords(1))[0].currentValue, 1);
});

function audioRequest(method = "GET", headers = {}) {
  return new Request("https://chaos.example.com/api/blitz-audio/" + audioId, { method, headers });
}

test("Blitz audio serves full files, ranges, HEAD and conditional requests with privacy checks", async () => {
  const audio = loader.load("lib/blitzRoom/audioProxy.ts");
  const cache = audio.blitzAudioCache();
  cache.entries.clear();
  cache.inflight.clear();
  cache.bytes = 0;
  const row = blitzRow();
  const db = fakeDb({ dynasty_blitz_episodes: [row] }, { "episodes/a.mp3": Buffer.from("0123456789") });
  const serve = (req, id = audioId) => audio.serveBlitzAudio(db.client, req, id);

  const cold = await serve(audioRequest("HEAD"));
  assert.equal(cold.status, 200);
  assert.equal(cold.headers.get("content-length"), "10");
  assert.equal(cold.headers.get("etag"), null);
  assert.equal(db.downloads.length, 0);

  const [first, second] = await Promise.all([serve(audioRequest()), serve(audioRequest())]);
  assert.equal(db.downloads.length, 1);
  assert.equal(first.status, 200);
  assert.equal(await first.text(), "0123456789");
  assert.equal(await second.text(), "0123456789");
  assert.equal(first.headers.get("content-type"), "audio/mpeg");
  assert.equal(first.headers.get("accept-ranges"), "bytes");
  assert.equal(first.headers.get("cache-control"), "public, max-age=3600, must-revalidate");
  const etag = first.headers.get("etag");
  assert.equal(etag, '"' + createHash("sha256").update("0123456789").digest("hex") + '"');

  const warm = await serve(audioRequest("HEAD"));
  assert.equal(warm.headers.get("etag"), etag);
  assert.equal(await warm.text(), "");

  for (const [range, expected, contentRange] of [
    ["bytes=0-2", "012", "bytes 0-2/10"],
    ["bytes=-3", "789", "bytes 7-9/10"],
    ["bytes=6-", "6789", "bytes 6-9/10"],
    ["bytes=8-99", "89", "bytes 8-9/10"],
  ]) {
    const res = await serve(audioRequest("GET", { Range: range }));
    assert.equal(res.status, 206, range);
    assert.equal(res.headers.get("content-range"), contentRange);
    assert.equal(res.headers.get("content-length"), String(expected.length));
    assert.equal(await res.text(), expected);
  }
  for (const range of ["bytes=10-", "bytes=5-2", "bytes=-0", "bytes=abc", "bytes=0-1,4-5"]) {
    const res = await serve(audioRequest("GET", { Range: range }));
    assert.equal(res.status, 416, range);
    assert.equal(res.headers.get("content-range"), "bytes */10");
  }
  const unchanged = await serve(audioRequest("GET", { "If-None-Match": etag }));
  assert.equal(unchanged.status, 304);
  assert.equal(await unchanged.text(), "");
  assert.equal(db.downloads.length, 1);

  assert.equal((await serve(audioRequest(), "aaaaaaaa-2222-4333-8444-555555555555")).status, 404);
  assert.equal((await serve(audioRequest(), "https://example.com/private.mp3")).status, 404);
  row.is_dry_run = true;
  assert.equal((await serve(audioRequest("GET", { "If-None-Match": etag }))).status, 404);
  row.is_dry_run = false;
  row.status = "preview_ready";
  assert.equal((await serve(audioRequest("HEAD"))).status, 404);
  row.status = "delivered";
  for (const q of db.queries) assert.equal(q.columns, "id, status, is_dry_run, storage_path, audio_bytes");
  assert.equal(db.downloads.length, 1);

  row.audio_bytes = 3;
  db.blobs["episodes/a.mp3"] = Buffer.from("new");
  assert.equal(await (await serve(audioRequest())).text(), "new");
  assert.equal(db.downloads.length, 2);

  const memory = new (loader.load("bot/store/blitzRoomStore.ts").InMemoryBlitzRoomStore)();
  await memory.uploadEpisodeAudio("episodes/a.mp3", Buffer.from("old"));
  db.blobs["episodes/a.mp3"] = Buffer.from("old");
  assert.equal(await (await serve(audioRequest())).text(), "old");
  assert.equal(db.downloads.length, 3);

  cache.entries.clear();
  cache.bytes = 0;
  const ids = [
    "11111111-2222-4333-8444-555555555551",
    "11111111-2222-4333-8444-555555555552",
    "11111111-2222-4333-8444-555555555553",
  ];
  const big = Buffer.alloc(11 * 1000 * 1000, 1);
  db.tables.dynasty_blitz_episodes = ids.map((id, i) => blitzRow({ id, storage_path: "big" + i, audio_bytes: big.length }));
  ids.forEach((_, i) => { db.blobs["big" + i] = big; });
  for (const id of ids.slice(0, 2)) await serve(audioRequest(), id);
  await serve(audioRequest(), ids[0]);
  await serve(audioRequest(), ids[2]);
  assert.equal(cache.bytes, big.length * 2);
  assert.ok(cache.bytes <= 30 * 1000 * 1000);
  assert.deepEqual([...cache.entries.values()].map((e) => e.path), ["big0", "big2"]);
  cache.entries.clear();
  cache.bytes = 0;
});

test("metering counts streamed response bytes without exposing keys, queries or content", async (t) => {
  const meter = loader.load("lib/supabase/egressMeter.ts");
  const before = meter.egressSnapshot();
  assert.equal(before.rows.length, 0);
  let seen = 0;
  const failure = new Error("network failure");
  const fetchMeter = meter.createMeteredFetch(async (input) => {
    seen += 1;
    const url = String(input);
    if (url.includes("broken")) throw failure;
    return new Response("secret response", {
      status: 200,
      headers: { "content-encoding": "gzip", "content-length": "8" },
    });
  });
  const res = await fetchMeter("https://db.example/rest/v1/dynasty_blitz_episodes?select=packet_json&apikey=secret", {
    headers: { apikey: "secret" },
  });
  assert.equal(await res.text(), "secret response");
  await (await fetchMeter("https://db.example/rest/v1/rpc/score")).json().catch(() => {});
  await (await fetchMeter("https://db.example/storage/v1/object/public/chaos-blitz-room-episodes/private.mp3?token=secret")).text();
  await assert.rejects(fetchMeter("https://db.example/rest/v1/broken"), (e) => e === failure);
  assert.equal(seen, 4);
  assert.equal(meter.egressCategory("https://db.example/storage/v1/object/list/bucket"), "storage:bucket");
  const snap = meter.egressSnapshot();
  const rest = snap.rows.find((r) => r.category === "rest:dynasty_blitz_episodes");
  assert.equal(rest.requests, 1);
  assert.equal(rest.decodedBytes, Buffer.byteLength("secret response"));
  assert.equal(rest.contentLengthSum, 8);
  assert.deepEqual(rest.contentEncodings.gzip, { responses: 1, contentLengthSum: 8 });
  assert.equal(snap.rows.find((r) => r.category === "storage:chaos-blitz-room-episodes").requests, 1);
  assert.equal(snap.rows.find((r) => r.category === "rpc:score").requests, 1);
  assert.equal(snap.rows.find((r) => r.category === "rest:broken").errors, 1);

  const logs = [];
  t.mock.method(console, "info", (line) => logs.push(line));
  meter.logHourlyEgress();
  assert.equal(logs.length, 1);
  assert.equal(JSON.parse(logs[0]).event, "supabase_egress_hourly");
  const serialized = JSON.stringify(snap) + logs.join("");
  for (const secret of ["secret", "select=", "private.mp3", "db.example"]) {
    assert.equal(serialized.includes(secret), false, secret);
  }
  assert.equal(meter.egressSnapshot().rows.length, snap.rows.length);
});

test("local music assets resolve without a network call", async () => {
  const dir = mkdtempSync(pathMod.join(tmpdir(), "egress-music-"));
  try {
    mkdirSync(pathMod.join(dir, "audio"));
    const audio = loader.load("lib/blitzRoom/audio.ts");
    for (const name of ["cbr_intro.mp3", "cbr_sting.mp3"]) {
      const target = pathMod.join(dir, "audio", name);
      writeFileSync(target, Buffer.from("ID3local"));
      let calls = 0;
      const result = await audio.resolveMusicAsset(name, dir, {
        cacheDir: pathMod.join(dir, "cache"),
        fetchFn: async () => { calls += 1; throw new Error("unexpected network"); },
      });
      assert.equal(result, target);
      assert.equal(calls, 0);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
