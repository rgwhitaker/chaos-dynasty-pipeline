import test from "node:test";
import assert from "node:assert/strict";
import { createTsLoader } from "./testLoader.mjs";

const season = createTsLoader().load("lib/season/index.ts");

function makeFixtures(stage) {
  const isOffseason = stage === "offseason";
  const isNattyOrLater = stage === "natty" || isOffseason;

  return {
    "/league": {
      league_id: 5659488,
      name: "ChaosTwo",
      calendar_year: 2026,
      season_text: isOffseason ? "2026 OFF Stg 3" : stage === "natty" ? "2026 National Championship" : "2026 Wk 2",
      status: "ok",
    },
    "/periods": {
      league_id: 5659488,
      data: [
        { id: isOffseason ? 4900 : stage === "natty" ? 4800 : 4340, season: 2026, season_text: isOffseason ? "2026 OFF Stg 3" : "2026 Wk 2" },
      ],
    },
    "/sync": { league_id: 5659488, data: [{ id: 1, status: "ok" }] },
    "/standings": {
      league_id: 5659488,
      data: [
        { team_key: 101, team: "Georgia", wins: isNattyOrLater ? 15 : 1, losses: 0, poll_rank: 1 },
        { team_key: 102, team: "Ohio State", wins: isNattyOrLater ? 13 : 1, losses: isNattyOrLater ? 2 : 0, poll_rank: 2 },
      ],
    },
    "/team-stats": {
      league_id: 5659488,
      data: [{ team_key: 101, points_for: 510 }, { team_key: 102, points_for: 470 }],
    },
    "/members": {
      league_id: 5659488,
      data: [
        { user_id: 1, user_name: "robw", team_key: 101, ready: true },
        { user_id: 2, user_name: "coach2", team_key: 102, ready: true },
        { user_id: 99, user_name: "pc-sync-01", team_key: 999, ready: false },
      ],
    },
    "/player-stats": {
      league_id: 5659488,
      data: [{ player_key: 5001, team_key: 101, pass_yds: 3900 }],
    },
    "/awards?season=2026": {
      league_id: 5659488,
      data: [{ week: 1, player_key: 5001, award: "Offensive POTW" }],
    },
    "/recruits?type=recruits": {
      league_id: 5659488,
      data: [
        { recruit_id: 7001, name: "Five Star QB", stars: 5, dealbreaker: "Playing Time", top_schools: [101, 102] },
      ],
    },
    "/recruits?type=transfers": {
      league_id: 5659488,
      data: isOffseason
        ? [{ recruit_id: 8001, name: "Portal Edge", stars: 4, dealbreaker: "Championship Contender" }]
        : [],
    },
    "/recruits/commits?season=2026&type=overall": {
      league_id: 5659488,
      data: [{ recruit_id: 7001, kind: "sign", school: 101 }],
    },
    "/recruits/classes?type=overall": {
      league_id: 5659488,
      data: [{ team_key: 101, national_rank: 1, class_points: 312.5 }],
    },
    "/rosters?season=2026": {
      league_id: 5659488,
      data_version: isOffseason ? 90 : 47,
      data: [
        { player_key: 5001, team_key: 101, name: "QB One", ovr: isOffseason ? 95 : 92, dev_trait: "Elite" },
        { player_key: 5002, team_key: 101, name: "WR One", ovr: 91, dev_trait: "Star" },
        { player_key: 6001, team_key: 102, name: "HB One", ovr: 93, dev_trait: "Impact" },
        { player_key: 9999, team_key: 999, name: "Sync Bot Player", ovr: 70 },
      ],
    },
    "/rosters/skills?season=2026": {
      league_id: 5659488,
      data: [{ player_key: 5001, team_key: 101, unspent_points: 4 }],
    },
    "/draft-results?season=2026": {
      league_id: 5659488,
      data: isOffseason ? [{ player_key: 5001, team_key: 101, round: 1, name: "QB One" }] : [],
    },
    "/school-grades": { league_id: 5659488, data: [{ grade: "Championship Contender", schools: [{ team_key: 101, rank: 1 }] }] },
    "/school-grades/playing-style": { league_id: 5659488, data: [{ archetype: "QB", schools: [{ team_key: 101, rank: 2 }] }] },
    "/school-grades/pro-potential": { league_id: 5659488, data: [{ position_group: "QB", schools: [{ team_key: 101, rank: 1 }] }] },
    "/awards/heisman": { league_id: 5659488, data: [{ rank: 1, player_key: 5001, name: "QB One" }] },
    "/awards/watch?tab=watch": { league_id: 5659488, data: [{ award: "Maxwell Award", candidates: [{ player_key: 5001 }] }] },
    "/awards/watch?tab=winners": { league_id: 5659488, data: [{ award: "Maxwell Award", candidates: [{ player_key: 5001 }] }] },
    "/awards/all-american?season=2026": {
      league_id: 5659488,
      data: [{ conference: "National", team: isNattyOrLater ? "Final 1st" : "Preseason 1st", players: [{ player_key: 5001 }] }],
    },
    "/schedule?season=2026": {
      league_id: 5659488,
      data: [{ key: "g1", week: 1, home_team: 101, away_team: 102, home_score: 31, away_score: 24 }],
    },
    "/history?season=2026": {
      league_id: 5659488,
      data: isNattyOrLater
        ? [{ season: 2026, kind: "national_championship", team_key: 101, team: "Georgia", user: "robw" }]
        : [],
    },
    "/careers?year=2026": {
      league_id: 5659488,
      data: isOffseason ? [{ player_key: 5001, team_key: 101, seasons: [{ year: 2026, pass_yds: 3900 }] }] : [],
    },
  };
}

test("rollover rehearsal: replays recorded periods through season close with complete, idempotent snapshots, archive, and listener retry", async () => {
  const repo = new season.InMemorySeasonRepository();
  const archiveStore = new season.InMemorySeasonArchiveStore();
  const dispatcher = new season.SeasonTransitionDispatcher();

  const listenerRuns = [];
  let failEloOnce = true;

  dispatcher.register("blitz_room", async (ev) => {
    if (!ev.isSeasonRollover) return "skipped";
    listenerRuns.push(`blitz_room:${ev.from?.seasonYear}->${ev.to.seasonYear}`);
    return "ok";
  });
  dispatcher.register("record_book", async (ev) => {
    if (!ev.isSeasonRollover) return "skipped";
    listenerRuns.push(`record_book:${ev.from?.seasonYear}->${ev.to.seasonYear}`);
    return "ok";
  });
  dispatcher.register("elo", async (ev) => {
    if (!ev.isSeasonRollover) return "skipped";
    if (failEloOnce) {
      failEloOnce = false;
      throw new Error("simulated transient elo failure");
    }
    listenerRuns.push(`elo:${ev.from?.seasonYear}->${ev.to.seasonYear}`);
    return "ok";
  });
  dispatcher.register("website", async (ev) => {
    if (!ev.isSeasonRollover) return "skipped";
    listenerRuns.push(`website:${ev.from?.seasonYear}->${ev.to.seasonYear}`);
    return "ok";
  });
  dispatcher.register("bot", async (ev) => {
    if (!ev.isSeasonRollover) return "skipped";
    listenerRuns.push(`bot:${ev.from?.seasonYear}->${ev.to.seasonYear}`);
    return "ok";
  });

  const svc = season.createSeasonContextService({
    repository: repo,
    onTransition: async (event) => {
      await dispatcher.dispatch(svc, event);
    },
  });

  /* Step 1: 2026 Week 1 (regular season) */
  await svc.advanceSeasonState("default", {
    leagueId: 5659488,
    period: { id: 4340, season: 2026, season_text: "2026 Wk 2" },
    effectiveWeekIndex: 2,
    apiDeadline: null,
    overrideActive: false,
    observedAt: "2026-12-24T14:25:00Z",
  });

  const wk1Fixtures = makeFixtures("wk1");
  const wk1Res = await season.capturePeriodSnapshots({
    dynastyId: "default",
    leagueId: 5659488,
    seasonYear: 2026,
    weekIndex: 2,
    periodKey: "5659488:2026:4340",
    apiPeriodId: 4340,
    store: archiveStore,
    fetchEndpoint: async (p) => wk1Fixtures[p],
  });

  assert.equal(wk1Res.status, "captured");
  assert.equal(wk1Res.failedEndpoints.length, 0);
  /* Only 2 member teams (101, 102); pc-sync-01 team 999 must be excluded */
  assert.equal(wk1Res.rosterTeamCount, 2);
  /* All 21 endpoints + 2 member team roster snapshots = 23 rows */
  assert.equal(wk1Res.capturedCount, 23);

  /* Idempotent replay on same periodKey must skip everything and insert 0 new rows */
  const wk1Replay = await season.capturePeriodSnapshots({
    dynastyId: "default",
    leagueId: 5659488,
    seasonYear: 2026,
    weekIndex: 2,
    periodKey: "5659488:2026:4340",
    apiPeriodId: 4340,
    store: archiveStore,
    fetchEndpoint: async () => {
      throw new Error("should not re-fetch already captured period snapshots");
    },
  });
  assert.equal(wk1Replay.status, "skipped_complete");
  assert.equal(wk1Replay.capturedCount, 0);

  const wk1Rows = await archiveStore.listPeriodSnapshots("default", "5659488:2026:4340");
  assert.equal(wk1Rows.length, 23);
  const rosterScopes = wk1Rows.filter((r) => r.endpoint === "rosters").map((r) => r.scope).sort();
  assert.deepEqual(rosterScopes, ["team:101", "team:102"]);
  const decodedRoster101 = season.decodeGzipPayload(
    wk1Rows.find((r) => r.endpoint === "rosters" && r.scope === "team:101").payloadGzipBase64,
  );
  assert.equal(decodedRoster101.data.length, 2);
  assert.equal(decodedRoster101.data[0].ovr, 92);

  /* Step 2: 2026 Offseason Stage 3 (portal + draft results populated, rosters upgraded) */
  await svc.advanceSeasonState("default", {
    leagueId: 5659488,
    period: { id: 4900, season: 2026, season_text: "2026 OFF Stg 3" },
    effectiveWeekIndex: 24,
    apiDeadline: null,
    overrideActive: false,
    observedAt: "2027-01-15T14:25:00Z",
  });

  const offFixtures = makeFixtures("offseason");
  const offRes = await season.capturePeriodSnapshots({
    dynastyId: "default",
    leagueId: 5659488,
    seasonYear: 2026,
    weekIndex: 24,
    periodKey: "5659488:2026:4900",
    apiPeriodId: 4900,
    store: archiveStore,
    fetchEndpoint: async (p) => offFixtures[p],
  });
  assert.equal(offRes.status, "captured");
  /* All 21 endpoints + 2 member team rosters = 23 rows (transfers + draft-results now captured!) */
  assert.equal(offRes.capturedCount, 23);

  /* Step 3: Season Rollover 2026 -> 2027 with closeSeasonPayload + immutable archive */
  const bundle = await season.buildSeasonCloseBundle({
    dynastyId: "default",
    leagueId: 5659488,
    outgoingSeasonYear: 2026,
    seasonNumber: 1,
    finalPeriodKey: "5659488:2026:4900",
    fetchEndpoint: async (p) => offFixtures[p],
    finalEloRatings: [
      { playerKey: "p1", name: "Rob", rating: 1620, games: 15, wins: 15, losses: 0, ties: 0 },
      { playerKey: "p2", name: "Coach2", rating: 1540, games: 15, wins: 13, losses: 2, ties: 0 },
    ],
    singleSeasonRecords: [{ recordKey: "pass_yds_season", value: 3900 }],
    vinnySeasonLedger: {
      atsWins: 18, atsLosses: 10, atsPushes: 1,
      ouWins: 15, ouLosses: 14, ouPushes: 0,
      lockWins: 8, lockLosses: 2, lockPushes: 0,
    },
    deliveredEpisodeCount: 16,
    coachNameByTeamId: new Map([[101, "Rob"]]),
  });

  const archiveInsert1 = await archiveStore.insertSeasonArchive(bundle.archiveInput);
  assert.equal(archiveInsert1.inserted, true);

  /* Duplicate archive insert is idempotent and immutable */
  const archiveInsert2 = await archiveStore.insertSeasonArchive(bundle.archiveInput);
  assert.equal(archiveInsert2.inserted, false);

  const rollResult = await svc.advanceSeasonState(
    "default",
    {
      leagueId: 5659488,
      period: { id: 5001, season: 2027, season_text: "2027 PRE Wk 1" },
      effectiveWeekIndex: 0,
      apiDeadline: null,
      overrideActive: false,
      observedAt: "2027-01-20T14:25:00Z",
    },
    { closeSeasonPayload: bundle.closeSeasonPayload },
  );

  assert.equal(rollResult.changed, true);
  assert.equal(rollResult.outcome, "season_rollover");

  /* Verify dynasty_seasons closed row has champion, final Elo, and summary */
  const s2026 = await svc.getSeasonContext("default", 2026);
  const s2027 = await svc.getSeasonContext("default", 2027);
  assert.ok(s2026 && s2027);
  assert.equal(s2026.status, "completed");
  assert.equal(s2026.championTeamId, 101);
  assert.equal(s2026.championTeamName, "Georgia");
  assert.equal(s2026.championCoachName, "Rob");
  assert.equal(s2026.finalEloSnapshot.length, 2);
  assert.equal(s2026.finalEloSnapshot[0].rank, 1);
  assert.equal(s2026.summary.deliveredEpisodeCount, 16);
  assert.equal(s2027.status, "active");

  /* Verify immutable dynasty_season_archives row and decompressed bundle */
  const archive = await archiveStore.getSeasonArchive("default", 2026);
  assert.ok(archive);
  assert.equal(archive.championTeamName, "Georgia");
  assert.equal(archive.championCoachName, "Rob");
  assert.equal(archive.completenessJson.championResolved, true);
  assert.equal(archive.completenessJson.draftResults, 1);
  assert.equal(archive.completenessJson.rosters, 4);
  const decodedArchive = season.decodeGzipPayload(archive.archivePayloadGzipBase64);
  assert.equal(decodedArchive.schedule.data.length, 1);
  assert.equal(decodedArchive.draftResults.data.length, 1);
  assert.equal(decodedArchive.recruitingClasses.data.length, 1);
  assert.equal(decodedArchive.allAmerican.data[0].team, "Final 1st");

  /* Verify rollover listeners: 4 succeeded on first pass, elo failed and recovers on retryRecentFailures */
  assert.deepEqual(listenerRuns, [
    "blitz_room:2026->2027",
    "record_book:2026->2027",
    "website:2026->2027",
    "bot:2026->2027",
  ]);

  const transitions = await repo.listTransitions("default", { limit: 10 });
  const rollTransition = transitions.find((t) => t.transitionType === "season_rollover");
  assert.ok(rollTransition);
  assert.equal(rollTransition.processedSurfaces.elo.result, "failed");

  await dispatcher.retryRecentFailures(svc, transitions, Date.now());
  assert.deepEqual(listenerRuns, [
    "blitz_room:2026->2027",
    "record_book:2026->2027",
    "website:2026->2027",
    "bot:2026->2027",
    "elo:2026->2027",
  ]);

  const transitionsAfter = await repo.listTransitions("default", { limit: 10 });
  const rollAfter = transitionsAfter.find((t) => t.transitionType === "season_rollover");
  assert.equal(rollAfter.processedSurfaces.elo.result, "ok");
  assert.equal(rollAfter.processedSurfaces.blitz_room.result, "ok");
  assert.equal(rollAfter.processedSurfaces.record_book.result, "ok");
  assert.equal(rollAfter.processedSurfaces.website.result, "ok");
  assert.equal(rollAfter.processedSurfaces.bot.result, "ok");
});
