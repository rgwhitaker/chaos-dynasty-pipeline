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
    `(function(exports, require, module) {${compiled}\n})`,
    { console, process, Buffer, Intl, Date, URL, Set, Map, Math },
  )(mod.exports, (name) => {
    if (name in deps) return deps[name];
    return localRequire(name);
  }, mod);
  return mod.exports;
}

const weekSchedule = loadTs("../lib/weekSchedule.ts");
const dynastyMembers = loadTs("./dynastyMembers.ts");
const dynastyWeekSync = loadTs("./dynastyWeekSync.ts", {
  "@/bot/logger": { logBot: () => {}, logWarn: () => {} },
  "@/bot/store/readyStore": {},
  "@/lib/weekSchedule": weekSchedule,
});
const teamLogos = loadTs("./ui/teamLogos.ts", {
  "@/bot/logger": { logWarn: () => {} },
});
const card = loadTs("./ui/weekAdvanceCard.ts", {
  "@/lib/weekSchedule": weekSchedule,
  "./teamLogos": teamLogos,
});
const cardData = loadTs("./weekAdvanceCardData.ts", {
  "@/bot/dynastyMembers": dynastyMembers,
  "@/bot/dynastyStatus": {
    getDynastyApiClient: () => { throw new Error("unexpected live API call"); },
    getDynastyStatusSnapshot: async () => { throw new Error("unexpected live snapshot call"); },
  },
  "@/bot/dynastyWeekSync": dynastyWeekSync,
  "@/bot/elo": { getEloRankings: async () => undefined },
  "@/bot/recruiting": { getWeeklyRecruitingHighlights: async () => undefined },
  "@/bot/store/newsletterEditionStore": {
    getNewsletterEditionStore: () => ({ getLatestPublished: async () => undefined }),
  },
  "@/bot/ui/weekAdvanceCard": card,
  "@/lib/weekSchedule": weekSchedule,
});

function makeSnapshot(periodId = 3, seasonText = "2026 REG Wk 1") {
  return {
    response: {
      league_id: 5659488,
      data_version: 10,
      period: { id: periodId, season: 2026, season_text: seasonText, first_seen_at: "", last_seen_at: "" },
      data: [
        { user_id: 101, user_name: "Alonius38", team_key: 10, team_name: "Oregon", role: "Owner", online: false, ready_to_advance: false, game_result: "", opponent: "" },
        { user_id: 102, user_name: "Buckeye3333", team_key: 20, team_name: "Ohio State", role: "Member", online: false, ready_to_advance: false, game_result: "", opponent: "" },
        { user_id: 999, user_name: "pc-sync-01", team_key: 99, team_name: "Akron", role: "Member", online: false, ready_to_advance: false, game_result: "", opponent: "" },
      ],
    },
    links: [],
    pulledAt: "2026-12-23T00:00:00.000Z",
    periodDisplayName: "Week 0",
  };
}

function emptyDeps(overrides = {}) {
  return {
    getSnapshot: async () => makeSnapshot(),
    getLeague: async () => ({ data: { name: "ChaosTwo" } }),
    listSchedule: async () => ({ season: 2026, data: [] }),
    listStandings: async () => ({ data: [] }),
    listAllAmericans: async () => ({ data: [] }),
    listHeismanWatch: async () => ({ data: [] }),
    listRosters: async () => ({ data: [] }),
    getEloRankings: async () => undefined,
    getRecruitingHighlights: async () => undefined,
    getLatestPublishedEdition: async () => undefined,
    ...overrides,
  };
}

test("Case A (Preseason -> Week 0 kickoff) follows priority: Top 25 -> All-American -> Heisman -> NIL/Roster -> 5-star -> absent", async () => {
  const ann = { periodKey: "5659488:2026:3", previousWeek: 0, currentWeek: 1, deadline: "2026-12-26T01:00:00.000Z" };

  // 1. Top 25 member ranks (ignores pc-sync-01 Akron even if ranked #1)
  const top25 = await cardData.buildWeekAdvanceCardInput(ann, emptyDeps({
    listStandings: async () => ({
      data: [
        { team_key: 99, name: "Akron", rank: 1 },
        { team_key: 20, name: "Ohio State", rank: 3 },
        { team_key: 10, name: "Oregon", rank: 6 },
      ],
    }),
  }));
  assert.equal(top25.pulseTiles[0].key, "TOP 25");
  assert.equal(top25.pulseTiles[0].value, "Ohio State #3 · Oregon #6");

  // 2. Falls through to Preseason All-American when standings rejects
  const allAm = await cardData.buildWeekAdvanceCardInput(ann, emptyDeps({
    listStandings: async () => { throw new Error("404"); },
    listAllAmericans: async () => ({
      data: [{
        team: "Preseason 1st Team All-American",
        conference: "National",
        players: [
          { player_key: 1, name: "CPU Guy", position: "QB", overall: 99, team_key: 555, team_name: "CPU U" },
          { player_key: 2, name: "Jeremiah Smith", position: "WR", overall: 96, team_key: 20, team_name: "Ohio State" },
        ],
      }],
    }),
  }));
  assert.equal(allAm.pulseTiles[0].key, "ALL-AMERICAN");
  assert.equal(allAm.pulseTiles[0].value, "Jeremiah Smith (WR) · Ohio State");

  // 3. Falls through to Heisman Watch
  const heisman = await cardData.buildWeekAdvanceCardInput(ann, emptyDeps({
    listHeismanWatch: async () => ({
      data: [
        { rank: 1, name: "CPU Star", position: "QB", team_key: 555, team_name: "CPU U", user_team: false },
        { rank: 2, name: "Dante Moore", position: "QB", team_key: 10, team_name: "Oregon", user_team: true },
      ],
    }),
  }));
  assert.equal(heisman.pulseTiles[0].key, "HEISMAN WATCH");
  assert.equal(heisman.pulseTiles[0].value, "#2 Dante Moore (QB) · Oregon");

  // 4. Falls through to NIL leader and NEVER reads dev_trait
  const makePlayerWithDevTraitTrap = (teamKey, nil, ovr) => {
    const p = { player_key: 1, team_key: teamKey, name: "P", position: "QB", overall: ovr, nil_compensation: nil };
    Object.defineProperty(p, "dev_trait", {
      get() { throw new Error("dev_trait must never be accessed!"); },
      enumerable: true,
    });
    return p;
  };
  const nilRes = await cardData.buildWeekAdvanceCardInput(ann, emptyDeps({
    listRosters: async () => ({
      data: [
        makePlayerWithDevTraitTrap(10, 1200, 88),
        makePlayerWithDevTraitTrap(20, 900, 91),
        makePlayerWithDevTraitTrap(99, 99999, 99), // pc-sync-01 ignored
      ],
    }),
  }));
  assert.equal(nilRes.pulseTiles[0].key, "NIL LEADER");
  assert.equal(nilRes.pulseTiles[0].value, "Oregon · Alonius38");

  // 5. Falls through to 5-star battle
  const battleRes = await cardData.buildWeekAdvanceCardInput(ann, emptyDeps({
    getRecruitingHighlights: async () => ({
      available: true,
      leagueStandings: [],
      nationalTop: [],
      newEvents: [],
      topCommits: [],
      flips: [],
      teamBoards: {},
      battles: [{
        prospectKey: 1, name: "Marcus Bell", position: "WR", stars: 5, nationalRank: 1, stage: "Top 3",
        leagueSchools: [{ teamKey: 10, teamName: "Oregon" }, { teamKey: 20, teamName: "Ohio State" }],
      }],
    }),
  }));
  assert.equal(battleRes.pulseTiles[0].key, "5-STAR BATTLE");
  assert.equal(battleRes.pulseTiles[0].value, "Marcus Bell (5★) · Oregon vs Ohio State");

  // 6. Absent when nothing available
  const emptyRes = await cardData.buildWeekAdvanceCardInput(ann, emptyDeps());
  assert.equal(emptyRes.pulseTiles.length, 0);
});

test("Case B (prior week PvP) excludes pc-sync-01, ignores other weeks, and handles unmappable weeks as 0 PvP", async () => {
  const ann = { periodKey: "5659488:2026:6", previousWeek: 3, currentWeek: 4, deadline: "2026-12-26T01:00:00.000Z" };
  const snapshot = makeSnapshot(6, "2026 REG Wk 4");

  const pvpRes = await cardData.buildWeekAdvanceCardInput(ann, emptyDeps({
    getSnapshot: async () => snapshot,
    listSchedule: async () => ({
      season: 2026,
      data: [
        // Prior week (Week 2 = index 3), played PvP
        {
          key: 10, season: 2026, week: 3, displayed_week: "Week 2", played: true,
          home: { team: "Oregon", team_key: 10, score: 24, user_id: 101, user_name: "Alonius38", rank_at_game: 6 },
          away: { team: "Ohio State", team_key: 20, score: 31, user_id: 102, user_name: "Buckeye3333", rank_at_game: 3 },
        },
        // Prior week, involves pc-sync-01 -> MUST be excluded
        {
          key: 11, season: 2026, week: 3, displayed_week: "Week 2", played: true,
          home: { team: "Akron", team_key: 99, score: 10, user_id: 999, user_name: "pc-sync-01" },
          away: { team: "Oregon", team_key: 10, score: 42, user_id: 101, user_name: "Alonius38" },
        },
        // Different week -> ignored
        {
          key: 12, season: 2026, week: 2, displayed_week: "Week 1", played: true,
          home: { team: "Oregon", team_key: 10, score: 20, user_id: 101, user_name: "Alonius38" },
          away: { team: "Ohio State", team_key: 20, score: 17, user_id: 102, user_name: "Buckeye3333" },
        },
      ],
    }),
  }));
  assert.equal(pvpRes.pulseTiles[0].key, "LAST WEEK");
  assert.equal(pvpRes.pulseTiles[0].value, "1 PvP game · Buckeye3333 took down Alonius38");

  // Unmappable displayed_week -> treated as 0 PvP (no Slot 1 when no fallback)
  const unmappableRes = await cardData.buildWeekAdvanceCardInput(ann, emptyDeps({
    getSnapshot: async () => snapshot,
    listSchedule: async () => ({
      season: 2026,
      data: [{
        key: 99, season: 2026, week: 99, displayed_week: "POST Wk 9", played: true,
        home: { team: "Oregon", team_key: 10, score: 24, user_id: 101, user_name: "Alonius38" },
        away: { team: "Ohio State", team_key: 20, score: 31, user_id: 102, user_name: "Buckeye3333" },
      }],
    }),
  }));
  assert.equal(unmappableRes.pulseTiles.length, 0);
});

test("Case C (mid-season 0 PvP) uses Recruiting Watch fallback or omits Slot 1 without filler", async () => {
  const ann = { periodKey: "5659488:2026:6", previousWeek: 3, currentWeek: 4 };
  const snapshot = makeSnapshot(6, "2026 REG Wk 4");

  const withRec = await cardData.buildWeekAdvanceCardInput(ann, emptyDeps({
    getSnapshot: async () => snapshot,
    getRecruitingHighlights: async () => ({
      available: true,
      leagueStandings: [{ teamKey: 10, teamName: "Oregon", isLeagueTeam: true, rank: 2, conferenceRank: 1, conference: "B1G", points: 250, commits: { total: 8, five_star: 2, four_star: 4, three_star: 2, two_star: 0, one_star: 0 }, nilCommitted: 0 }],
      nationalTop: [],
      newEvents: [],
      flips: [{ key: "f1", kind: "flip", prospectKey: 1, name: "Jayden Ross", position: "CB", stars: 5, nationalRank: 4, teamKey: 10, teamName: "Oregon", isLeagueTeam: true, previousIsLeagueTeam: false, transfer: false, periodId: 6, seasonText: "Week 3" }],
      topCommits: [],
      battles: [],
      teamBoards: {},
    }),
  }));
  assert.equal(withRec.pulseTiles[0].key, "RECRUITING WATCH");
  assert.equal(withRec.pulseTiles[0].value, "Flip: Jayden Ross → Oregon");

  const withoutRec = await cardData.buildWeekAdvanceCardInput(ann, emptyDeps({
    getSnapshot: async () => snapshot,
  }));
  assert.equal(withoutRec.pulseTiles.length, 0);
  for (const tile of withoutRec.pulseTiles) {
    assert.doesNotMatch(tile.value, /No games played|Preseason complete|No PvP games/i);
  }
});

test("stale live period guard switches bodyMode to programs and skips current-week matchups", async () => {
  const ann = { periodKey: "5659488:2026:3", previousWeek: 0, currentWeek: 1 };
  const staleSnap = makeSnapshot(5, "2026 REG Wk 3"); // period 5 != 3
  const res = await cardData.buildWeekAdvanceCardInput(ann, emptyDeps({
    getSnapshot: async () => staleSnap,
  }));
  assert.equal(res.bodyMode, "programs");
  assert.equal(res.matchups, undefined);
  assert.equal(res.programs.length, 2); // pc-sync-01 excluded
});

test("all optional sources rejecting degrades gracefully without throwing", async () => {
  const ann = { periodKey: "5659488:2026:3", previousWeek: 0, currentWeek: 1 };
  const res = await cardData.buildWeekAdvanceCardInput(ann, {
    getSnapshot: async () => { throw new Error("down"); },
    getLeague: async () => { throw new Error("down"); },
    listSchedule: async () => { throw new Error("down"); },
    listStandings: async () => { throw new Error("down"); },
    listAllAmericans: async () => { throw new Error("down"); },
    listHeismanWatch: async () => { throw new Error("down"); },
    listRosters: async () => { throw new Error("down"); },
    getEloRankings: async () => { throw new Error("down"); },
    getRecruitingHighlights: async () => { throw new Error("down"); },
    getLatestPublishedEdition: async () => { throw new Error("down"); },
  });
  assert.equal(res.previousWeek, 0);
  assert.equal(res.currentWeek, 1);
  assert.ok(res.callouts.length >= 2);
});
