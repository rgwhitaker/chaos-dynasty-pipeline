import assert from "node:assert/strict";
import test from "node:test";
import { createTsLoader } from "../season/testLoader.mjs";

const loader = createTsLoader();
const slate = await loader.load("lib/pickem/slate.ts");
const locking = await loader.load("lib/pickem/locking.ts");
const scoring = await loader.load("lib/pickem/scoring.ts");
const survivor = await loader.load("lib/pickem/survivor.ts");

const COACHES = [
  { discordUserId: "u-rob", memberUserId: 101, teamKey: 1, teamName: "Alabama", displayName: "Rob", gamertag: "RibFalcon" },
  { discordUserId: "u-al", memberUserId: 102, teamKey: 2, teamName: "Oregon", displayName: "Al", gamertag: "Alonius38" },
  { discordUserId: "u-tony", memberUserId: 103, teamKey: 3, teamName: "Clemson", displayName: "Tony", gamertag: "vAutoBoard" },
  { discordUserId: "u-sync", memberUserId: 999, teamKey: 99, teamName: "North Dakota State", displayName: "pc-sync-01", gamertag: "pc-sync-01" },
];

function makeGame(overrides) {
  return {
    key: 1000,
    season: 2026,
    week: 1,
    displayed_week: "Week 1",
    date: "2026-09-05",
    matchup: "Away @ Home",
    result: "",
    played: false,
    kind: "regular",
    has_box_score: false,
    updated_at: "2026-09-01T00:00:00Z",
    home: { team: "Alabama", team_key: 1, score: 0, user_id: 101, user_name: "RibFalcon", rank_at_game: 3 },
    away: { team: "Oregon", team_key: 2, score: 0, user_id: 102, user_name: "Alonius38", rank_at_game: 5 },
    ...overrides,
  };
}

test("notable slate includes PvP, member vs ranked CPU, and Top 25, and excludes pc-sync-01 and unranked CPU", () => {
  const games = [
    /* PvP */
    makeGame({ key: 101 }),
    /* Member vs ranked CPU */
    makeGame({
      key: 102,
      home: { team: "Clemson", team_key: 3, score: 0, user_id: 103, user_name: "vAutoBoard", rank_at_game: 12 },
      away: { team: "LSU", team_key: 20, score: 0, user_id: -1, rank_at_game: 14 },
    }),
    /* Top 25 CPU vs CPU */
    makeGame({
      key: 103,
      home: { team: "Notre Dame", team_key: 30, score: 0, user_id: -1, rank_at_game: 8 },
      away: { team: "Penn State", team_key: 31, score: 0, user_id: -1, rank_at_game: 11 },
    }),
    /* Sync account vs ranked CPU must be excluded */
    makeGame({
      key: 104,
      home: { team: "North Dakota State", team_key: 99, score: 0, user_id: 999, user_name: "pc-sync-01" },
      away: { team: "Florida State", team_key: 40, score: 0, user_id: -1, rank_at_game: 18 },
    }),
    /* Unranked CPU vs unranked CPU must be excluded */
    makeGame({
      key: 105,
      home: { team: "Akron", team_key: 50, score: 0, user_id: -1 },
      away: { team: "Kent State", team_key: 51, score: 0, user_id: -1 },
    }),
  ];

  const rows = slate.buildNotableSlate({
    dynastyId: "d1",
    seasonYear: 2026,
    weekIndex: 1,
    games,
    coaches: COACHES,
    spreadLines: [
      { gameKey: 101, homeTeamName: "Alabama", awayTeamName: "Oregon", spreadHome: -4.5, overUnder: 58.5 },
    ],
  });

  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map((r) => [r.gameKey, r.category]), [
    [101, "pvp"],
    [102, "member_vs_ranked"],
    [103, "top25"],
  ]);
  assert.equal(rows[0].isTiebreaker, true);
  assert.equal(rows[0].spreadHome, -4.5);
  assert.equal(rows[0].homeCoachName, "Rob");
  assert.equal(rows[0].awayCoachName, "Al");
});

test("week and per-game locking enforce deadline, manual lock, scored status, and played games", () => {
  const now = new Date("2026-12-26T18:00:00Z");

  const openLock = locking.evaluateWeekLock({
    weekStatus: "open",
    lockAtIso: "2026-12-27T00:00:00Z",
    games: [{ isPlayed: false }, { isPlayed: false }],
    now,
  });
  assert.equal(openLock.locked, false);
  assert.equal(locking.isGameLockedForPick(openLock, { isPlayed: false }), false);
  assert.equal(locking.isGameLockedForPick(openLock, { isPlayed: true }), true);

  const deadlineLock = locking.evaluateWeekLock({
    weekStatus: "open",
    lockAtIso: "2026-12-26T17:00:00Z",
    games: [{ isPlayed: false }],
    now,
  });
  assert.equal(deadlineLock.locked, true);
  assert.equal(deadlineLock.reason, "deadline_passed");

  const manualLock = locking.evaluateWeekLock({
    weekStatus: "locked",
    lockAtIso: "2026-12-28T00:00:00Z",
    games: [{ isPlayed: false }],
    now,
  });
  assert.equal(manualLock.locked, true);
  assert.equal(manualLock.reason, "manual_lock");

  const playedLock = locking.evaluateWeekLock({
    weekStatus: "open",
    lockAtIso: "2026-12-28T00:00:00Z",
    games: [{ isPlayed: true }],
    now,
  });
  assert.equal(playedLock.locked, true);
  assert.equal(playedLock.reason, "games_started");
});

test("Pick'em scoring handles straight up, ATS cover/miss/push, tiebreaker, and season leaderboard", () => {
  const game = {
    isPlayed: true,
    homeScore: 31,
    awayScore: 24,
    winnerTeamKey: 1,
    spreadHome: -7.0,
    atsWinnerSide: "push",
  };

  /* Straight up win and loss */
  assert.deepEqual(
    scoring.scorePickAgainstGame(game, { pickedTeamKey: 1, pickedSide: "home", pickMode: "straight" }),
    { resultStatus: "win", pointsAwarded: 1 },
  );
  assert.deepEqual(
    scoring.scorePickAgainstGame(game, { pickedTeamKey: 2, pickedSide: "away", pickMode: "straight" }),
    { resultStatus: "loss", pointsAwarded: 0 },
  );

  /* ATS push awards 0.5 pts */
  assert.deepEqual(
    scoring.scorePickAgainstGame(game, { pickedTeamKey: 1, pickedSide: "home", pickMode: "ats" }),
    { resultStatus: "push", pointsAwarded: 0.5 },
  );

  /* ATS cover */
  const coverGame = {
    isPlayed: true,
    homeScore: 31,
    awayScore: 28,
    winnerTeamKey: 1,
    spreadHome: -6.5,
    atsWinnerSide: "away",
  };
  assert.deepEqual(
    scoring.scorePickAgainstGame(coverGame, { pickedTeamKey: 2, pickedSide: "away", pickMode: "ats" }),
    { resultStatus: "win", pointsAwarded: 1 },
  );

  /* Tiebreaker breaks a points tie */
  const picks = [
    {
      dynastyId: "d1", seasonYear: 2026, weekIndex: 1, gameKey: 101,
      discordUserId: "u-rob", coachDisplayName: "Rob", coachTeamKey: 1,
      pickedTeamKey: 1, pickedSide: "home", pickMode: "straight",
      resultStatus: "win", pointsAwarded: 1, commissionerOverride: false,
      submittedAt: "2026-12-26T00:00:00Z", updatedAt: "2026-12-26T00:00:00Z",
    },
    {
      dynastyId: "d1", seasonYear: 2026, weekIndex: 1, gameKey: 101,
      discordUserId: "u-al", coachDisplayName: "Al", coachTeamKey: 2,
      pickedTeamKey: 1, pickedSide: "home", pickMode: "straight",
      resultStatus: "win", pointsAwarded: 1, commissionerOverride: false,
      submittedAt: "2026-12-26T00:00:00Z", updatedAt: "2026-12-26T00:00:00Z",
    },
  ];
  const tbs = [
    { dynastyId: "d1", seasonYear: 2026, weekIndex: 1, discordUserId: "u-rob", coachDisplayName: "Rob", predictedTotal: 52, updatedAt: "2026-12-26T00:00:00Z" },
    { dynastyId: "d1", seasonYear: 2026, weekIndex: 1, discordUserId: "u-al", coachDisplayName: "Al", predictedTotal: 65, updatedAt: "2026-12-26T00:00:00Z" },
  ];

  const weekly = scoring.computeWeeklyLeaderboard(picks, tbs, 55);
  assert.equal(weekly[0].coachDisplayName, "Rob");
  assert.equal(weekly[0].isWinner, true);
  assert.equal(weekly[1].coachDisplayName, "Al");
  assert.equal(weekly[1].isWinner, false);

  const season = scoring.computeSeasonLeaderboard(picks, tbs, new Map([[1, 55]]));
  assert.equal(season[0].coachDisplayName, "Rob");
  assert.equal(season[0].weeklyWins, 1);
});

test("Survivor enforces no team reuse, elimination by configurable strikes, and excludes pc-sync-01", () => {
  const priorPicks = [
    {
      dynastyId: "d1", seasonYear: 2026, weekIndex: 1, weekLabel: "Week 1",
      discordUserId: "u-rob", coachDisplayName: "Rob", coachTeamKey: 1,
      gameKey: 101, pickedTeamKey: 1, pickedTeamName: "Alabama", opponentTeamName: "Oregon",
      resultStatus: "survived", strikesAdded: 0, commissionerOverride: false,
      submittedAt: "2026-12-26T00:00:00Z", updatedAt: "2026-12-26T00:00:00Z",
    },
    {
      dynastyId: "d1", seasonYear: 2026, weekIndex: 1, weekLabel: "Week 1",
      discordUserId: "u-al", coachDisplayName: "Al", coachTeamKey: 2,
      gameKey: 101, pickedTeamKey: 2, pickedTeamName: "Oregon", opponentTeamName: "Alabama",
      resultStatus: "eliminated", strikesAdded: 1, commissionerOverride: false,
      submittedAt: "2026-12-26T00:00:00Z", updatedAt: "2026-12-26T00:00:00Z",
    },
  ];

  /* Cannot reuse Alabama in Week 2 */
  const reuseBlocked = survivor.validateSurvivorPick({
    discordUserId: "u-rob",
    weekIndex: 2,
    pickedTeamKey: 1,
    priorPicks,
    maxStrikes: 1,
    allowTeamReuse: false,
    gamePlayed: false,
    weekLocked: false,
  });
  assert.equal(reuseBlocked.ok, false);

  /* Can pick a fresh team in Week 2 */
  const freshAllowed = survivor.validateSurvivorPick({
    discordUserId: "u-rob",
    weekIndex: 2,
    pickedTeamKey: 3,
    priorPicks,
    maxStrikes: 1,
    allowTeamReuse: false,
    gamePlayed: false,
    weekLocked: false,
  });
  assert.equal(freshAllowed.ok, true);

  /* Eliminated at 1 strike when maxStrikes = 1, but still alive when maxStrikes = 2 */
  const outAt1 = survivor.validateSurvivorPick({
    discordUserId: "u-al",
    weekIndex: 2,
    pickedTeamKey: 3,
    priorPicks,
    maxStrikes: 1,
    allowTeamReuse: false,
    gamePlayed: false,
    weekLocked: false,
  });
  assert.equal(outAt1.ok, false);

  const aliveAt2 = survivor.validateSurvivorPick({
    discordUserId: "u-al",
    weekIndex: 2,
    pickedTeamKey: 3,
    priorPicks,
    maxStrikes: 2,
    allowTeamReuse: false,
    gamePlayed: false,
    weekLocked: false,
  });
  assert.equal(aliveAt2.ok, true);

  /* Board excludes pc-sync-01 and hides other coaches' unlocked current week picks */
  const week2Pick = {
    dynastyId: "d1", seasonYear: 2026, weekIndex: 2, weekLabel: "Week 2",
    discordUserId: "u-rob", coachDisplayName: "Rob", coachTeamKey: 1,
    gameKey: 201, pickedTeamKey: 3, pickedTeamName: "Clemson", opponentTeamName: "LSU",
    resultStatus: "pending", strikesAdded: 0, commissionerOverride: false,
    submittedAt: "2026-12-27T00:00:00Z", updatedAt: "2026-12-27T00:00:00Z",
  };
  const board = survivor.computeSurvivorBoard({
    coaches: COACHES,
    allPicks: [...priorPicks, week2Pick],
    maxStrikes: 1,
    currentWeekIndex: 2,
    currentWeekLocked: false,
    viewerDiscordUserId: "u-tony",
  });

  assert.equal(board.length, 3);
  assert.equal(board.some((m) => m.coachDisplayName === "pc-sync-01"), false);
  const robRow = board.find((m) => m.coachDisplayName === "Rob");
  const alRow = board.find((m) => m.coachDisplayName === "Al");
  assert.equal(robRow.alive, true);
  assert.equal(robRow.currentWeekPick.hidden, true);
  assert.equal(alRow.alive, false);
  assert.equal(alRow.eliminatedWeekLabel, "Week 1");
});
