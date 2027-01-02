import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createTsLoader } from "../season/testLoader.mjs";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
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

function episode(overrides = {}) {
  return {
    id: "e1", periodKey: "2026-reg-2", seasonYear: 2026, stageIndex: 1, weekIndex: 2, weekLabel: "Week 1",
    status: "delivered", isDryRun: false, episodeRevision: 1, packetJson: { bettingBoard: storedBoard() },
    updatedAt: "2026-12-20T15:00:00Z", deliveredAt: "2026-12-20T16:00:00Z", ...overrides,
  };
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

test("episode hit: current period board returns source episode and synced badge", async () => {
  const { deps, calls } = makeDeps({ episodes: [episode()] });
  const d = await data.loadSportsbookData(undefined, deps);
  assert.equal(d.source, "episode");
  assert.equal(d.sourceBadge, "Synced with Week 1 Episode");
  assert.equal(d.freshnessLabelEt, "Dec 20, 11:00 AM ET");
  assert.equal(calls.live, 0);
  assert.ok(d.board.pvpHeadlineBoard.length >= 2);
});

test("period mismatch: prior period episode ignored, live board built", async () => {
  const { deps } = makeDeps({ episodes: [episode({ periodKey: "2026-reg-1", weekIndex: 1 })] });
  const d = await data.loadSportsbookData(undefined, deps);
  assert.equal(d.source, "live");
  assert.equal(d.sourceBadge, "Live Pre-Show Board");
});

test("fallback: packet without bettingBoard or no episode yields live board", async () => {
  const a = makeDeps({ episodes: [episode({ packetJson: { mode: "regular" } })] });
  assert.equal((await data.loadSportsbookData(undefined, a.deps)).source, "live");
  const b = makeDeps({ episodes: [] });
  const d = await data.loadSportsbookData(undefined, b.deps);
  assert.equal(d.source, "live");
  assert.equal(d.sourceBadge, "Live Pre-Show Board");
  assert.equal(d.freshnessLabelEt, "Dec 23, 9:00 AM ET");
});

test("parity: live board equals the board an episode stores for identical inputs", async () => {
  const stored = storedBoard();
  const ep = makeDeps({ episodes: [episode({ packetJson: { bettingBoard: stored } })] });
  const live = makeDeps({ episodes: [] });
  const a = await data.loadSportsbookData(undefined, ep.deps);
  const b = await data.loadSportsbookData(undefined, live.deps);
  assert.equal(a.source, "episode");
  assert.equal(b.source, "live");
  assert.deepEqual(b.board.pvpHeadlineBoard, a.board.pvpHeadlineBoard);
  assert.deepEqual(b.board.nationalTitleFutures, a.board.nationalTitleFutures);
  assert.deepEqual(b.board.conferenceTitleFutures, a.board.conferenceTitleFutures);
  assert.deepEqual(b.board.winTotals, a.board.winTotals);
  assert.deepEqual(b.board.cfpOutlook, a.board.cfpOutlook);
  assert.deepEqual(b.board.lockOfTheWeek, a.board.lockOfTheWeek);
  assert.deepEqual(b.board.fade, a.board.fade);
  const totals = b.board.pvpHeadlineBoard.map((l) => l.overUnder);
  assert.ok(totals.every((t) => t === null || (t >= 41.5 && t <= 74.5)));
  assert.ok(b.board.pvpHeadlineBoard.every((l) => l.moneylineHome && l.moneylineAway));
});

test("status filter: dry runs and failed episodes unused; needs_commissioner_review used", async () => {
  const dry = makeDeps({ episodes: [episode({ isDryRun: true }), episode({ id: "f", status: "failed" })] });
  assert.equal((await data.loadSportsbookData(undefined, dry.deps)).source, "live");
  const review = makeDeps({ episodes: [episode({ status: "needs_commissioner_review" })] });
  assert.equal((await data.loadSportsbookData(undefined, review.deps)).source, "episode");
  const preview = makeDeps({ episodes: [episode({ status: "preview_ready" })] });
  assert.equal((await data.loadSportsbookData(undefined, preview.deps)).source, "episode");
});

test("record override: stored seasonRecord replaced by live computed record", async () => {
  const picks = [
    { id: "1", stageIndex: 1, weekIndex: 1, gameId: "a", isLookahead: false, isCpuSpotlight: false, homeTeamId: 101, awayTeamId: 102, homeTeamName: "Alabama", awayTeamName: "Georgia", homeCoachName: null, awayCoachName: null, spreadHome: -3.5, overUnder: 50.5, pickedSide: "home", pickedOu: "over", vinnyNote: null, homeScore: 30, awayScore: 20, atsResult: "win", ouResult: "loss", createdAt: "2026-10-01T00:00:00Z" },
  ];
  const { deps } = makeDeps({ episodes: [episode({ packetJson: { bettingBoard: storedBoard({ seasonRecord: { ats: "9-9-9", ou: "9-9-9" } }) } })], picks });
  const d = await data.loadSportsbookData(undefined, deps);
  assert.deepEqual(d.board.seasonRecord, { ats: "1-0-0", ou: "0-1-0" });
  assert.equal(d.record.ats, "1-0-0");
  assert.equal(d.ledger.length, 1);
});

test("pc-sync-01 excluded across matchups, futures, win totals, CFP rows", async () => {
  const b = storedBoard();
  const syncEntry = { coach: "pc-sync-01", team: "Sync Team", teamKey: 199, oddsLabel: "+900", probability: 0.05, basis: "elo" };
  b.nationalTitleFutures = [...b.nationalTitleFutures, syncEntry];
  b.conferenceTitleFutures = b.conferenceTitleFutures.map((g) => ({ ...g, entries: [...g.entries, syncEntry] }));
  b.winTotals = [...b.winTotals, { coach: "pc-sync-01", team: "Sync Team", winTotal: 5.5, lean: null }];
  b.cfpOutlook = [...b.cfpOutlook, { coach: "pc-sync-01", team: "Sync Team", call: "miss", basis: "x" }];
  b.pvpHeadlineBoard = [...b.pvpHeadlineBoard, { ...b.pvpHeadlineBoard[0], gameId: "s1", homeTeamName: "Sync Team", homeCoachName: "pc-sync-01" }];
  const { deps } = makeDeps({ episodes: [episode({ packetJson: { bettingBoard: b } })] });
  const d = await data.loadSportsbookData(undefined, deps);
  const json = JSON.stringify({ board: d.board, ledger: d.ledger });
  assert.ok(!json.includes("pc-sync-01"));
  assert.ok(!json.includes("Sync Team"));
  const live = await data.loadSportsbookData(undefined, makeDeps({}).deps);
  assert.ok(!JSON.stringify(live.board).includes("Sync Team"));
});

test("JPATT preserved and Jay Pat never rendered", async () => {
  const b = storedBoard();
  b.nationalTitleFutures = b.nationalTitleFutures.map((e) => (e.teamKey === 103 ? { ...e, coach: "Jay Pat" } : e));
  const { deps } = makeDeps({ episodes: [episode({ packetJson: { bettingBoard: b } })] });
  const d = await data.loadSportsbookData(undefined, deps);
  const json = JSON.stringify(d.board);
  assert.ok(json.includes("JPATT"));
  assert.ok(!/jay\s*pat/i.test(json));
});

test("preferred names: display_name wins, renamed coach updates stored episode board", async () => {
  const renamed = links.map((l) => (l.memberUserId === 2 ? { ...l, displayName: "Derek D" } : l));
  const { deps } = makeDeps({ episodes: [episode()], links: renamed });
  const d = await data.loadSportsbookData(undefined, deps);
  const line = d.board.pvpHeadlineBoard.find((l) => l.gameId === "w1");
  assert.equal(line.awayCoachName, "Derek D");
  assert.equal(line.homeCoachName, "Rob");
  assert.ok(d.board.nationalTitleFutures.some((e) => e.coach === "Derek D"));
});

test("lookahead cap of 4 and current week first; CPU games excluded", async () => {
  const d = await data.loadSportsbookData(undefined, makeDeps({}).deps);
  const lines = d.board.pvpHeadlineBoard;
  assert.equal(lines.filter((l) => l.isLookahead).length, 4);
  assert.ok(lines.slice(0, 2).every((l) => !l.isLookahead));
  assert.ok(!lines.some((l) => l.gameId === "cpu" || l.gameId === "l5"));
});

test("past season never triggers live build; missing archive shows archived empty state", async () => {
  const missing = makeDeps({ episodes: [] });
  const d = await data.loadSportsbookData("2025", missing.deps);
  assert.equal(d.source, "archive_missing");
  assert.equal(d.archiveMessage, "No betting board was saved for the 2025 season.");
  assert.equal(missing.calls.live, 0);
  const archived = makeDeps({ episodes: [episode({ seasonYear: 2025, periodKey: "2025-reg-9", weekIndex: 9 })] });
  const e = await data.loadSportsbookData(["2025"], archived.deps);
  assert.equal(e.source, "episode");
  assert.equal(e.isActiveSeason, false);
  assert.equal(archived.calls.live, 0);
});

test("props gate: pre Week 1 shows closed board state, stats open it", async () => {
  const pre = await data.loadSportsbookData(undefined, makeDeps({}).deps);
  assert.equal(pre.propsActive, false);
  const played = games.map((g) => (g.gameId === "w1" ? g : g)).concat([
    { gameId: "p1", weekIndex: 1, played: true, homeTeamId: 101, awayTeamId: 103, homeTeamName: "Alabama", awayTeamName: "Texas", homeScore: 31, awayScore: 20, homeIsUser: true, awayIsUser: true },
  ]);
  const stats = [{ player_key: 1, team_key: 101, name: "QB One", position: "QB", stats: { passYards: 600 } }];
  const post = await data.loadSportsbookData(undefined, makeDeps({ live: liveInputs({ games: played, playerStats: stats }) }).deps);
  assert.equal(post.propsActive, true);
  const outlook = readFileSync(path.join(rootDir, "components/SportsbookSeasonOutlook.tsx"), "utf8");
  assert.ok(outlook.includes("Board opens once Week 1 box scores are in."));
});

test("CFP odds present with make and miss labels", async () => {
  const d = await data.loadSportsbookData(undefined, makeDeps({}).deps);
  assert.ok(d.board.cfpOutlook.length > 0);
  for (const c of d.board.cfpOutlook) {
    assert.match(c.makeOddsLabel, /^[+-]\d+$/);
    assert.match(c.missOddsLabel, /^[+-]\d+$/);
  }
});

test("unavailable: missing credentials or failed sources render unavailable message", async () => {
  const a = await data.loadSportsbookData(undefined, makeDeps({ credentials: false }).deps);
  assert.equal(a.source, "unavailable");
  const b = await data.loadSportsbookData(undefined, makeDeps({ liveFails: true }).deps);
  assert.equal(b.unavailableMessage, "Vinny's board is temporarily unavailable");
});

test("nav: Media and Pools contains Blitz Room and Sportsbook in menu order", () => {
  const nav = readFileSync(path.join(rootDir, "lib/website/navConfig.ts"), "utf8");
  assert.match(nav, /pub\("\/blitz-room", "Blitz Room"\),\s*pub\("\/rumor-mill", "Rumor Mill"\),\s*pub\("\/sportsbook", "Sportsbook"\)/);
  const site = readFileSync(path.join(rootDir, "components/SiteNav.tsx"), "utf8");
  assert.ok(site.includes("getVisibleNavGroups(viewer)"));
});

test("style scan: no Unicode dashes or double hyphens in new and modified files", () => {
  const files = [
    "app/sportsbook/page.tsx",
    "app/betting/page.tsx",
    "components/SiteNav.tsx",
    ...readdirSync(path.join(rootDir, "components")).filter((f) => f.startsWith("Sportsbook")).map((f) => "components/" + f),
    ...readdirSync(path.join(rootDir, "lib/website")).filter((f) => f.startsWith("sportsbook")).map((f) => "lib/website/" + f),
  ];
  assert.ok(files.length >= 15);
  for (const f of files) {
    const text = readFileSync(path.join(rootDir, f), "utf8");
    assert.ok(!/[\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]/.test(text), f + " has a Unicode dash");
    const stripped = text.replace(/var\(\-\-[a-z0-9-]+\)/g, "");
    assert.ok(!stripped.includes("\-\-"), f + " has a double hyphen");
  }
});
