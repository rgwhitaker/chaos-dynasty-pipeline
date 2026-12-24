import assert from "node:assert/strict";
import test from "node:test";
import { createTsLoader } from "../season/testLoader.mjs";

const loader = createTsLoader();
const { resolveTrackedTeams } = loader.load("lib/analytics/rosterMetrics.ts");
const { computeNcaaPasserRating, computePlayerSeasonAnalytics } = loader.load("lib/analytics/playerEfficiency.ts");

test("NCAA passer rating known value: 20/30, 300 yds, 3 TD, 1 INT gives 177.0", () => {
  const rating = computeNcaaPasserRating({
    passCompletion: 20,
    passAttempts: 30,
    passYards: 300,
    passTD: 3,
    passINT: 1,
  });
  assert.equal(rating, 177);
});

test("zero attempts yields null rating/YPA, zero INTs yields null TD/INT ratio, live keys are read, and Week 0 yields zero rows", () => {
  const inputs = {
    dynastyId: "default",
    seasonNumber: 1,
    seasonYear: 2026,
    weekIndex: 1,
    isCurrentWeek: true,
    sourceDataVersion: 7,
    statsPeriodId: 1,
    members: [{ user_id: 1, user_name: "rob", team_key: 100, team_name: "Ohio State" }],
    rosters: [],
    schedule: [],
    standings: [],
    teamStats: [],
    playerStats: [
      {
        player_key: 10,
        team_key: 100,
        first_name: "Clean",
        last_name: "QB",
        position: "QB",
        overall: 92,
        stats: { gamesPlayed: 1, passCompletion: 20, passAttempts: 30, passYards: 300, passTD: 3, passINT: 0 },
      },
      {
        player_key: 11,
        team_key: 100,
        first_name: "Backup",
        last_name: "QB",
        position: "QB",
        overall: 80,
        stats: { gamesPlayed: 1, passCompletion: 0, passAttempts: 0, passYards: 0, passTD: 0, passINT: 0 },
      },
      {
        player_key: 12,
        team_key: 100,
        first_name: "Star",
        last_name: "WR",
        position: "WR",
        overall: 95,
        stats: { gamesPlayed: 1, receivingYards: 140, receiveReceptions: 7, receiveTouchdowns: 2, rushTD: 1 },
      },
    ],
  };

  const tracked = resolveTrackedTeams(inputs);
  /* Week 0: hasPlayedSeasonGames = false -> zero rows. */
  assert.equal(computePlayerSeasonAnalytics(inputs, tracked, false).length, 0);

  /* With played games: rows are computed using live keys. */
  const rows = computePlayerSeasonAnalytics(inputs, tracked, true);
  assert.equal(rows.length, 3);

  const cleanQb = rows.find((r) => r.player_key === 10);
  assert.equal(cleanQb.qb_td_int_ratio, null);
  assert.equal(cleanQb.pass_td, 3);
  assert.equal(cleanQb.pass_int, 0);
  assert.equal(cleanQb.rank_category, "qb_passer_rating");
  assert.equal(cleanQb.league_rank, 1);

  const backupQb = rows.find((r) => r.player_key === 11);
  assert.equal(backupQb.qb_passer_rating_ncaa, null);
  assert.equal(backupQb.qb_yards_per_attempt, null);

  const starWr = rows.find((r) => r.player_key === 12);
  assert.equal(starWr.wr_yards_per_reception, 20);
  assert.equal(starWr.wr_yards_per_game, 140);
  assert.equal(starWr.rank_category, "receiving");
  assert.equal(starWr.position_rank, 1);
});
