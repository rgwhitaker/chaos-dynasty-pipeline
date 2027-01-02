import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { createTsLoader } from "../season/testLoader.mjs";

const loader = createTsLoader();
const h = loader.load("lib/website/historyHelpers.ts");
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

const NAMES = ["Rob", "Derek", "JPATT", "Al", "Kevin", "Tony", "Grice"];
const TEAMS = ["Alabama", "Georgia", "Texas", "Oregon", "Ohio State", "Clemson", "Miami"];
const CONFS = ["SEC", "SEC", "SEC", "Big Ten", "Big Ten", "ACC", "ACC"];

function members(extra = []) {
  return [
    ...NAMES.map((n, i) => ({
      user_id: 101 + i,
      user_name: n === "JPATT" ? "Jay Pat" : n.toLowerCase() + "_gt",
      team_key: 11 + i,
      team_name: TEAMS[i],
      ready_to_advance: false,
    })),
    ...extra,
  ];
}

function links() {
  return NAMES.map((n, i) => ({
    memberUserId: 101 + i,
    teamKey: 11 + i,
    displayName: n,
    discordUserId: "d" + (101 + i),
  }));
}

function standings() {
  return TEAMS.map((t, i) => ({ team_key: 11 + i, name: t, conference: CONFS[i] }));
}

function registry(extra = []) {
  const coaches = h.buildCoachRegistry({ members: members(extra), links: links(), standings: standings() });
  return { coaches, resolver: h.buildCoachResolver(coaches) };
}

function eloCoaches() {
  return NAMES.map((n, i) => ({
    discordUserId: "d" + (101 + i),
    memberUserId: 101 + i,
    userName: n,
    coachName: n,
    confirmed: true,
    active: true,
  }));
}

function side(i, score, overrides = {}) {
  return {
    team: TEAMS[i],
    teamKey: 11 + i,
    score,
    memberUserId: 101 + i,
    userName: NAMES[i],
    discordUserId: "d" + (101 + i),
    ...overrides,
  };
}

function eloGame(key, season, stage, week, a, b, scoreA, scoreB, label) {
  return {
    gameKey: key,
    source: key.startsWith("history:") ? "history" : "schedule",
    season,
    stage,
    week,
    weekLabel: label ?? "Week " + week,
    sideOne: side(a, scoreA),
    sideTwo: side(b, scoreB),
    winner: scoreA === scoreB ? 0 : scoreA > scoreB ? 1 : 2,
  };
}

function schedGame(key, season, week, a, b, scoreA, scoreB, played, opts = {}) {
  const mk = (i, score) =>
    i === null
      ? { team: "CPU Team", team_key: 900, score, user_id: -1 }
      : { team: TEAMS[i], team_key: 11 + i, score, user_id: 101 + i, user_name: opts.syncSide === i ? "pc-sync-01" : NAMES[i] };
  return {
    key,
    season,
    week,
    displayed_week: opts.displayed ?? "Week " + week,
    ...(opts.bowl ? { bowl_name: opts.bowl } : {}),
    played,
    home: mk(a, scoreA),
    away: mk(b, scoreB),
    kind: a !== null && b !== null ? "user_vs_user" : "user_vs_cpu",
  };
}

const SEASONS_DAY1 = [{
  dynastyId: "x", leagueId: 1, seasonYear: 2026, seasonNumber: 1, status: "active",
  startedAt: null, completedAt: null, championTeamName: null, championCoachName: null,
}];

function day1Upcoming() {
  return [
    schedGame(1, 2026, 1, 0, 1, 0, 0, false),
    schedGame(2, 2026, 2, 3, 4, 0, 0, false),
    schedGame(3, 2026, 3, 5, 6, 0, 0, false),
  ];
}

test("1. Day 1 baseline across all panels", () => {
  const { coaches, resolver } = registry();
  assert.equal(coaches.length, 7);
  const upcomingRaw = day1Upcoming();
  const games = h.buildHistoryGames({ eloGames: [], schedules: [upcomingRaw], standings: standings() });
  assert.equal(games.length, 0);
  const scope = h.resolveHistorySeasonScope(undefined, SEASONS_DAY1, 2026);

  const records = h.buildCoachRecords({
    coaches, games, history: [], eloHistory: [], eloCoaches: [], seasonYears: scope.seasonYears, resolver,
  });
  assert.equal(records.length, 7);
  for (const r of records) {
    assert.equal(r.record, "0-0");
    assert.equal(r.winPct, ".000");
    assert.equal(r.confRecord, "0-0");
    assert.equal(r.postRecord, "0-0");
    assert.equal(r.streak, "none");
    assert.equal(r.currentElo, 1500);
    assert.equal(r.peakElo, 1500);
    assert.equal(r.nationalTitles, 0);
  }

  const series = h.buildEloSeries({
    coaches, eloHistory: [], eloCoaches: [], resolver, seasonYears: scope.seasonYears,
    seasonNumberByYear: new Map([[2026, 1]]), firstSeasonYear: 2026,
  });
  assert.equal(series.points.length, 1);
  assert.equal(series.points[0].label, "Season 1 Week 0");
  assert.equal(series.hasGames, false);
  for (const c of coaches) assert.equal(series.points[0].values[String(c.memberUserId)], 1500);

  const cards = h.buildChampionCards({
    seasons: SEASONS_DAY1, activeSeasonYear: 2026, history: [], games, resolver, seasonYears: scope.seasonYears,
  });
  assert.equal(cards.length, 1);
  assert.equal(cards[0].statusLabel, "In Progress");
  assert.equal(cards[0].seasonNumber, 1);
  assert.equal(cards[0].nationalChampion.crowned, false);
  assert.deepEqual(cards[0].conferenceChampions.map((c) => c.label), ["SEC Champion", "Big Ten Champion", "ACC Champion"]);
  assert.ok(cards[0].conferenceChampions.every((c) => !c.crowned));
  assert.equal(cards[0].heisman.name, undefined);

  const upcoming = h.buildUpcomingPvpGames([upcomingRaw], resolver);
  assert.equal(upcoming.length, 3);
  const matrix = h.buildRivalryMatrix({ coaches, games, resolver, seasonYears: scope.seasonYears, upcoming });
  assert.equal(matrix.coaches.length, 7);
  for (const a of matrix.coaches) {
    for (const b of matrix.coaches) {
      assert.equal(matrix.cells[String(a.memberUserId)][String(b.memberUserId)].record, "0-0");
    }
  }
  assert.equal(matrix.cells["101"]["102"].scheduledLabel, "Scheduled Week 1");
  assert.equal(matrix.cells["102"]["101"].scheduledLabel, "Scheduled Week 1");
});

test("2. Multi-season merge keeps archived seasons in All-Time and season scope restricts", () => {
  const seasons = [
    { ...SEASONS_DAY1[0], seasonYear: 2026, seasonNumber: 1, status: "archived" },
    { ...SEASONS_DAY1[0], seasonYear: 2027, seasonNumber: 2, status: "completed" },
    { ...SEASONS_DAY1[0], seasonYear: 2028, seasonNumber: 3, status: "active" },
  ];
  const all = h.resolveHistorySeasonScope("all", seasons, 2028);
  assert.equal(all.isAllTime, true);
  assert.deepEqual(all.seasonYears, [2026, 2027, 2028]);
  const missing = h.resolveHistorySeasonScope(undefined, seasons, 2028);
  assert.deepEqual(missing.seasonYears, [2026, 2027, 2028]);
  const one = h.resolveHistorySeasonScope("2026", seasons, 2028);
  assert.deepEqual(one.seasonYears, [2026]);

  const { coaches, resolver } = registry();
  const eloGames = [
    eloGame("schedule:2026:1", 2026, 0, 1, 0, 1, 30, 20),
    eloGame("schedule:2027:1", 2027, 0, 1, 1, 0, 30, 20),
  ];
  const games = h.buildHistoryGames({ eloGames, schedules: [], standings: standings() });
  const history = [
    { kind: "national_championship", title: "National Championships", season: 2026, conference: "SEC", team: { name: "Alabama", team_key: 11, user: "Rob" } },
  ];
  const allRecords = h.buildCoachRecords({ coaches, games, history, eloHistory: [], eloCoaches: [], seasonYears: all.seasonYears, resolver });
  const rob = allRecords.find((r) => r.coachName === "Rob");
  assert.equal(rob.record, "1-1");
  assert.equal(rob.nationalTitles, 1);
  const s26 = h.buildCoachRecords({ coaches, games, history, eloHistory: [], eloCoaches: [], seasonYears: one.seasonYears, resolver });
  assert.equal(s26.find((r) => r.coachName === "Rob").record, "1-0");
  const s27 = h.buildCoachRecords({ coaches, games, history, eloHistory: [], eloCoaches: [], seasonYears: [2027], resolver });
  assert.equal(s27.find((r) => r.coachName === "Rob").nationalTitles, 0);

  const replay = h.replayFullEloLedger({ games: eloGames, coaches: eloCoaches() });
  const sliced = h.buildEloSeries({
    coaches, eloHistory: replay.history, eloCoaches: eloCoaches(), resolver, seasonYears: [2027],
    seasonNumberByYear: new Map([[2026, 1], [2027, 2]]), firstSeasonYear: 2026,
  });
  assert.ok(sliced.points.every((p) => p.season === 2027));
  assert.equal(sliced.points[0].isBaseline, true);
});

test("3. Pure Elo carryover across a season boundary with 1500 baseline", () => {
  const { coaches, resolver } = registry();
  const eloGames = [
    eloGame("schedule:2026:1", 2026, 0, 1, 0, 1, 30, 20),
    eloGame("schedule:2026:2", 2026, 0, 2, 0, 2, 30, 20),
    eloGame("schedule:2027:1", 2027, 0, 1, 1, 2, 30, 20),
  ];
  const replay = h.replayFullEloLedger({ games: eloGames, coaches: eloCoaches() });
  const series = h.buildEloSeries({
    coaches, eloHistory: replay.history, eloCoaches: eloCoaches(), resolver, seasonYears: [2026, 2027],
    seasonNumberByYear: new Map([[2026, 1], [2027, 2]]), firstSeasonYear: 2026,
  });
  assert.equal(series.points[0].isBaseline, true);
  for (const c of coaches) assert.equal(series.points[0].values[String(c.memberUserId)], 1500);
  const last2026 = [...series.points].reverse().find((p) => p.season === 2026);
  const first2027 = series.points.find((p) => p.season === 2027);
  assert.equal(first2027.seasonBoundary, true);
  // Rob did not play in 2027 week 1, so his rating must equal his 2026 close exactly.
  assert.equal(first2027.values["101"], last2026.values["101"]);
  assert.ok(last2026.values["101"] > 1500);
});

test("4. Peak Elo never below 1500 and current Elo equals last rating_after", () => {
  const { coaches, resolver } = registry();
  const eloGames = [
    eloGame("schedule:2026:1", 2026, 0, 1, 0, 1, 10, 30),
    eloGame("schedule:2026:2", 2026, 0, 2, 0, 2, 10, 30),
  ];
  const replay = h.replayFullEloLedger({ games: eloGames, coaches: eloCoaches() });
  const records = h.buildCoachRecords({
    coaches, games: [], history: [], eloHistory: replay.history, eloCoaches: eloCoaches(), seasonYears: [2026], resolver,
  });
  const rob = records.find((r) => r.coachName === "Rob");
  assert.ok(rob.currentElo < 1500);
  assert.equal(rob.peakElo, 1500);
  const derekRows = replay.history.filter((r) => r.playerKey === "discord:d102");
  const derek = records.find((r) => r.coachName === "Derek");
  assert.equal(derek.currentElo, Math.round(derekRows[derekRows.length - 1].ratingAfter));
  assert.ok(derek.peakElo >= derek.currentElo);
});

test("5. 7x7 matrix symmetry and diagonal flags", () => {
  const { coaches, resolver } = registry();
  const eloGames = [
    eloGame("schedule:2026:1", 2026, 0, 1, 0, 1, 30, 20),
    eloGame("schedule:2026:2", 2026, 0, 2, 1, 0, 21, 21),
    eloGame("schedule:2026:3", 2026, 0, 3, 3, 4, 14, 28),
    eloGame("schedule:2026:4", 2026, 0, 4, 5, 6, 35, 10),
  ];
  const games = h.buildHistoryGames({ eloGames, schedules: [], standings: standings() });
  const m = h.buildRivalryMatrix({ coaches, games, resolver, seasonYears: [2026] });
  assert.equal(m.totalMeetings, 4);
  for (const a of m.coaches) {
    for (const b of m.coaches) {
      const ab = m.cells[String(a.memberUserId)][String(b.memberUserId)];
      const ba = m.cells[String(b.memberUserId)][String(a.memberUserId)];
      assert.equal(ab.wins, ba.losses);
      assert.equal(ab.losses, ba.wins);
      assert.equal(ab.ties, ba.ties);
      assert.equal(ab.diagonal, a.memberUserId === b.memberUserId);
    }
  }
  assert.equal(m.cells["101"]["102"].record, "1-0-1");
});

test("6. Elo swing formatting keyed by full game_key", () => {
  const { resolver } = registry();
  const eloGames = [eloGame("schedule:2026:7", 2026, 0, 1, 0, 1, 30, 20)];
  const replay = h.replayFullEloLedger({ games: eloGames, coaches: eloCoaches() });
  const games = h.buildHistoryGames({ eloGames, schedules: [], standings: standings() });
  const log = h.buildRivalryLog({
    games, resolver, seasonYears: [2026], eloHistory: replay.history,
    seasonNumberByYear: new Map([[2026, 1]]), firstSeasonYear: 2026,
  });
  assert.equal(log.length, 1);
  assert.equal(log[0].eloSwing, "+12 / -12");
  assert.equal(h.formatEloSwing("7", replay.history, true), undefined);
  assert.equal(h.formatEloSwing("schedule:2026:7", replay.history, true), "+12 / -12");
});

test("7. played === true guard drops unplayed and 0-0 played games", () => {
  const { coaches, resolver } = registry();
  const schedule = [
    schedGame(1, 2026, 1, 0, null, 0, 0, false),
    schedGame(2, 2026, 2, 0, null, 0, 0, true),
    schedGame(3, 2026, 3, 0, 1, 0, 0, true),
    schedGame(4, 2026, 4, 0, null, 24, 10, true),
  ];
  const games = h.buildHistoryGames({ eloGames: [], schedules: [schedule], standings: standings() });
  assert.equal(games.length, 1);
  assert.equal(games[0].gameKey, "schedule:2026:4");
  const records = h.buildCoachRecords({ coaches, games, history: [], eloHistory: [], eloCoaches: [], seasonYears: [2026], resolver });
  assert.equal(records.find((r) => r.coachName === "Rob").record, "1-0");
  const m = h.buildRivalryMatrix({ coaches, games, resolver, seasonYears: [2026] });
  assert.equal(m.totalMeetings, 0);
});

test("8. pc-sync-01 excluded as member, game side, and history team.user", () => {
  const sync = { user_id: 999, user_name: "PC-Sync-01", team_key: 50, team_name: "Sync", ready_to_advance: false };
  const { coaches, resolver } = registry([sync]);
  assert.equal(coaches.length, 7);
  assert.ok(!coaches.some((c) => /sync/i.test(c.userName)));

  const g = eloGame("schedule:2026:9", 2026, 0, 1, 0, 1, 30, 20);
  g.sideTwo.userName = "pc-sync-01";
  const sched = schedGame(10, 2026, 2, 2, 3, 30, 20, true, { syncSide: 3 });
  const games = h.buildHistoryGames({ eloGames: [g], schedules: [[sched]], standings: standings() });
  assert.equal(games.length, 0);

  const history = [
    { kind: "national_championship", title: "National Championships", season: 2026, conference: "SEC", team: { name: "Alabama", team_key: 11, user: "pc-sync-01" } },
  ];
  const records = h.buildCoachRecords({ coaches, games, history, eloHistory: [], eloCoaches: [], seasonYears: [2026], resolver });
  assert.equal(records.find((r) => r.coachName === "Rob").nationalTitles, 0);
});

test("9. Preferred display names used and JPATT preserved exactly", () => {
  const { coaches } = registry();
  const names = coaches.map((c) => c.coachName).sort();
  assert.deepEqual(names, [...NAMES].sort());
  assert.ok(names.includes("JPATT"));
  assert.ok(!names.some((n) => /jay pat/i.test(n)));
});

test("10. Coach identity follows member_user_id across a school change", () => {
  const { coaches, resolver } = registry();
  const g1 = eloGame("schedule:2026:1", 2026, 0, 1, 0, 1, 30, 20);
  const g2 = eloGame("schedule:2027:1", 2027, 0, 1, 0, 2, 30, 20);
  g2.sideOne = { ...g2.sideOne, team: "USC", teamKey: 77 };
  const games = h.buildHistoryGames({ eloGames: [g1, g2], schedules: [], standings: standings() });
  const records = h.buildCoachRecords({ coaches, games, history: [], eloHistory: [], eloCoaches: [], seasonYears: [2026, 2027], resolver });
  assert.equal(records.find((r) => r.coachName === "Rob").record, "2-0");
  const m = h.buildRivalryMatrix({ coaches, games, resolver, seasonYears: [2026, 2027] });
  assert.equal(m.cells["101"]["103"].wins, 1);
});

test("11. Repeated query param guard, invalid tab, unknown season warning", () => {
  assert.equal(h.firstQueryValue(["elo", "records"]), "elo");
  assert.equal(h.firstQueryValue("rivalries"), "rivalries");
  assert.equal(h.firstQueryValue(undefined), undefined);
  assert.equal(h.parseHistoryTab(["champions", "elo"]), "champions");
  assert.equal(h.parseHistoryTab("bogus"), "overview");
  assert.equal(h.parseHistoryTab(undefined), "overview");
  const unknown = h.resolveHistorySeasonScope(["1999"], SEASONS_DAY1, 2026);
  assert.ok(unknown.warning && unknown.warning.includes("1999"));
  const arr = h.resolveHistorySeasonScope(["all", "2026"], SEASONS_DAY1, 2026);
  assert.equal(arr.isAllTime, true);
});

test("12. Classification of conference, non conference, championship, and postseason games", () => {
  const conf = new Map(standings().map((s) => [s.team_key, s.conference]));
  const sec1 = { teamKey: 11, teamName: "Alabama" };
  const sec2 = { teamKey: 12, teamName: "Georgia" };
  const big = { teamKey: 14, teamName: "Oregon" };
  const unknown = { teamKey: 500, teamName: "Mystery" };
  assert.equal(h.classifyHistoryGame(0, [sec1, sec2], conf), "conference_game");
  assert.equal(h.classifyHistoryGame(0, [sec1, big], conf), "non_conference");
  assert.equal(h.classifyHistoryGame(0, [sec1, unknown], conf), "unknown");
  assert.equal(h.classifyHistoryGame(1, [sec1, big], conf), "conference_championship");
  assert.equal(h.classifyHistoryGame(2, [sec1, big], conf), "postseason");
  assert.equal(h.classifyHistoryGame(3, [sec1, big], conf), "postseason");

  const { coaches, resolver } = registry();
  const eloGames = [
    eloGame("schedule:2026:1", 2026, 0, 1, 0, 1, 30, 20),
    eloGame("schedule:2026:2", 2026, 0, 2, 0, 3, 30, 20),
    eloGame("history:2026:conference_championship:sec", 2026, 1, 0, 0, 2, 30, 20),
    eloGame("schedule:2026:3", 2026, 3, 0, 0, 4, 30, 20),
  ];
  const games = h.buildHistoryGames({ eloGames, schedules: [], standings: standings() });
  const rob = h.buildCoachRecords({ coaches, games, history: [], eloHistory: [], eloCoaches: [], seasonYears: [2026], resolver })
    .find((r) => r.coachName === "Rob");
  assert.equal(rob.record, "4-0");
  assert.equal(rob.confRecord, "2-0");
  assert.equal(rob.postRecord, "1-0");
});

test("13. Streak computation across season boundaries", () => {
  const { coaches, resolver } = registry();
  const eloGames = [
    eloGame("schedule:2026:1", 2026, 0, 1, 0, 1, 30, 20),
    eloGame("schedule:2026:2", 2026, 0, 2, 0, 2, 10, 20),
    eloGame("schedule:2026:3", 2026, 0, 3, 0, 3, 30, 20),
    eloGame("schedule:2027:1", 2027, 0, 1, 0, 4, 30, 20),
    eloGame("schedule:2027:2", 2027, 0, 2, 0, 5, 31, 20),
  ];
  const games = h.buildHistoryGames({ eloGames, schedules: [], standings: standings() });
  const records = h.buildCoachRecords({ coaches, games, history: [], eloHistory: [], eloCoaches: [], seasonYears: [2026, 2027], resolver });
  assert.equal(records.find((r) => r.coachName === "Rob").streak, "W3");
  assert.equal(h.computeStreak([]), "none");
  assert.equal(h.computeStreak(["W", "L", "L"]), "L2");
});

test("15. history: title ledger row is not double counted with its schedule row", () => {
  const { coaches, resolver } = registry();
  // Rob (Alabama) beats Derek (Georgia) 31 to 24 in the SEC Championship.
  const ledgerRow = eloGame("history:2026:conference_championship:sec", 2026, 1, 0, 0, 1, 31, 24, "SEC Championship");
  ledgerRow.sideOne.userName = "Rob";
  ledgerRow.sideTwo.userName = "Derek";
  const scheduleRow = schedGame(88, 2026, 14, 1, 0, 24, 31, true, { displayed: "SEC Championship" });
  assert.equal(h.stageOfScheduleGame(scheduleRow), 1);

  const games = h.buildHistoryGames({ eloGames: [ledgerRow], schedules: [[scheduleRow]], standings: standings() });
  assert.equal(games.length, 1);
  assert.equal(games[0].gameKey, "history:2026:conference_championship:sec");

  const records = h.buildCoachRecords({ coaches, games, history: [], eloHistory: [], eloCoaches: [], seasonYears: [2026], resolver });
  const rob = records.find((r) => r.coachName === "Rob");
  assert.equal(rob.record, "1-0");
  assert.equal(rob.confRecord, "1-0");
  assert.equal(records.find((r) => r.coachName === "Derek").record, "0-1");

  const m = h.buildRivalryMatrix({ coaches, games, resolver, seasonYears: [2026] });
  assert.equal(m.totalMeetings, 1);
  assert.equal(m.cells["101"]["102"].record, "1-0");
  assert.equal(m.cells["102"]["101"].record, "0-1");

  // A different title game in the same season is still kept.
  const other = schedGame(89, 2026, 14, 3, 4, 20, 27, true, { displayed: "Big Ten Championship" });
  const withOther = h.buildHistoryGames({ eloGames: [ledgerRow], schedules: [[scheduleRow, other]], standings: standings() });
  assert.equal(withOther.length, 2);
});

test("16. Archived season champion falls back to championCoachName", () => {
  const { resolver } = registry();
  const seasons = [{ ...SEASONS_DAY1[0], status: "archived", championTeamName: "Ohio State", championCoachName: "Kevin" }];
  const cards = h.buildChampionCards({ seasons, activeSeasonYear: 2026, history: [], games: [], resolver, seasonYears: [2026] });
  assert.equal(cards[0].nationalChampion.teamName, "Ohio State");
  assert.equal(cards[0].nationalChampion.coachName, "Kevin");
});

test("14. Source scan: no double hyphens or Unicode dashes in new history files", () => {
  const files = [
    "app/history/page.tsx",
    "lib/website/historyData.ts",
    "lib/website/historyHelpers.ts",
    "lib/website/historyHelpers.test.mjs",
    "components/HistoryTabs.tsx",
    "components/HistoryOverview.tsx",
    "components/HistoryCoachRecords.tsx",
    "components/HistoryEloChart.tsx",
    "components/HistoryChampions.tsx",
    "components/HistoryRivalries.tsx",
    "components/SiteNav.tsx",
  ];
  const dbl = "-" + "-";
  const unicodeDash = /[\u2010-\u2015\u2212]/;
  for (const f of files) {
    const src = readFileSync(path.join(rootDir, f), "utf8");
    const lines = src.split("\n");
    lines.forEach((line, i) => {
      const stripped = line.replace(/var\(-[-a-z0-9]+\)/g, "");
      assert.ok(!stripped.includes(dbl), f + ":" + (i + 1) + " contains a double hyphen");
      assert.ok(!unicodeDash.test(line), f + ":" + (i + 1) + " contains a Unicode dash");
    });
  }
  const nav = readFileSync(path.join(rootDir, "lib/website/navConfig.ts"), "utf8");
  assert.ok(nav.indexOf('"History"') > nav.indexOf('"Record Book"'));
  assert.ok(nav.indexOf('"Record Book"') >= 0);
});
