import assert from "node:assert/strict";
import test from "node:test";
import { createTsLoader } from "../season/testLoader.mjs";

const loader = createTsLoader();
const { resolveTrackedTeams } = loader.load("lib/analytics/rosterMetrics.ts");
const { computeTeamSeasonAnalytics } = loader.load("lib/analytics/teamEfficiency.ts");

test("zero played games and unplayed games with nonzero scores produce null rates and 0 counters", () => {
  const inputs = {
    dynastyId: "default",
    seasonNumber: 1,
    seasonYear: 2026,
    weekIndex: 1,
    isCurrentWeek: true,
    sourceDataVersion: 5,
    statsPeriodId: 1,
    members: [{ user_id: 1, user_name: "rob", team_key: 100, team_name: "Ohio State" }],
    rosters: [],
    schedule: [
      {
        key: 101,
        season: 2026,
        week: 1,
        played: false,
        kind: "user_vs_cpu",
        home: { team: "Ohio State", team_key: 100, score: 21, user_id: 1 },
        away: { team: "CPU", team_key: 500, score: 14, user_id: -1 },
      },
    ],
    standings: [],
    teamStats: [],
    playerStats: [],
  };

  const tracked = resolveTrackedTeams(inputs);
  const { rows } = computeTeamSeasonAnalytics(inputs, tracked);
  assert.equal(rows.length, 1);
  const r = rows[0];
  assert.equal(r.games_played, 0);
  assert.equal(r.wins, 0);
  assert.equal(r.points_for, 0);
  assert.equal(r.points_for_per_game, null);
  assert.equal(r.point_differential_per_game, null);
  assert.equal(r.scoring_pace_index, null);
  assert.equal(r.sos_opponent_elo_avg, null);
  assert.equal(r.def_yards_per_play, null);
  assert.equal(r.def_yards_per_play_source, "unavailable");
  assert.equal(r.stats_source, "baseline");
});

test("played games compute one score (8 yes, 9 no), home/away splits, SOS, scoring pace index, and schedule_only backfill", () => {
  const baseInputs = {
    dynastyId: "default",
    seasonNumber: 1,
    seasonYear: 2026,
    weekIndex: 2,
    isCurrentWeek: true,
    sourceDataVersion: 12,
    statsPeriodId: 2,
    members: [
      { user_id: 1, user_name: "rob", team_key: 100, team_name: "Ohio State" },
      { user_id: 2, user_name: "JPATT", team_key: 200, team_name: "Georgia" },
    ],
    memberLinks: [
      { discord_user_id: "111", member_user_id: 1, team_key: 100, display_name: "Rob" },
      { discord_user_id: "222", member_user_id: 2, team_key: 200, display_name: "JPATT" },
    ],
    rosters: [],
    schedule: [
      {
        key: 1001,
        season: 2026,
        week: 1,
        played: true,
        kind: "user_vs_user",
        home: { team: "Ohio State", team_key: 100, score: 28, user_id: 1 },
        away: { team: "Georgia", team_key: 200, score: 20, user_id: 2 },
      },
      {
        key: 1002,
        season: 2026,
        week: 2,
        played: true,
        kind: "user_vs_cpu",
        home: { team: "CPU State", team_key: 500, score: 20, user_id: -1 },
        away: { team: "Ohio State", team_key: 100, score: 29, user_id: 1 },
      },
    ],
    standings: [
      { team_key: 100, name: "Ohio State", wins: 2, losses: 0 },
      { team_key: 200, name: "Georgia", wins: 1, losses: 1 },
      { team_key: 500, name: "CPU State", wins: 0, losses: 2 },
    ],
    teamStats: [
      {
        team_key: 100,
        name: "Ohio State",
        games_played: 2,
        stats: {
          OffTotalYards: 900,
          OffYardsPerGame: 450,
          OffYardsPerPlay: 7.2,
          DefSacks: 6,
          OffSacksAllowed: 2,
          TurnoverTakeaways: 4,
          TurnoverGiveaways: 1,
          TurnoverDiff: 3,
        },
      },
      { team_key: 200, name: "Georgia", games_played: 1, stats: { OffYardsPerPlay: 6.4 } },
      { team_key: 500, name: "CPU State", games_played: 1, stats: { OffYardsPerPlay: 5.0 } },
    ],
    playerStats: [
      {
        player_key: 1,
        team_key: 100,
        position: "QB",
        stats: { gamesPlayed: 2, passYards: 500, passAttempts: 50, rushYards: 100, rushAttempts: 20 },
      },
    ],
    eloHistory: [
      { game_key: "schedule:2026:1001", player_key: "discord:222", opponent_key: "discord:111", rating_before: 1540 },
    ],
  };

  const tracked = resolveTrackedTeams(baseInputs);
  const { rows } = computeTeamSeasonAnalytics(baseInputs, tracked);
  const osu = rows.find((r) => r.team_id === 100);
  assert.equal(osu.wins, 2);
  assert.equal(osu.one_score_wins, 1); /* 28-20 is margin 8 (counts); 29-20 is margin 9 (does not) */
  assert.equal(osu.home_wins, 1);
  assert.equal(osu.away_wins, 1);
  assert.equal(osu.sos_opponent_elo_avg, 1540);
  assert.equal(osu.sos_opponent_win_pct_avg, 0.25); /* avg of 0.5 and 0.0 */
  assert.equal(osu.off_yards_per_pass_attempt, 10);
  assert.equal(osu.off_yards_per_rush, 5);
  assert.equal(osu.sack_differential, 4);
  assert.equal(osu.turnover_margin, 3);
  assert.equal(osu.def_yards_per_play, null);
  assert.equal(osu.def_yards_per_play_faced_avg, 5.7); /* avg of 6.4 and 5.0 */
  assert.equal(osu.stats_source, "api_cumulative");
  /* League avg game total = (48 + 49) / 2 = 48.5; OSU avg = 48.5 -> pace index 100. */
  assert.equal(osu.scoring_pace_index, 100);

  /* Historical week backfill uses schedule_only and nulls cumulative efficiency fields. */
  const backfill = computeTeamSeasonAnalytics(
    { ...baseInputs, weekIndex: 1, isCurrentWeek: false },
    tracked,
  );
  const osuWk1 = backfill.rows.find((r) => r.team_id === 100);
  assert.equal(osuWk1.games_played, 1);
  assert.equal(osuWk1.stats_source, "schedule_only");
  assert.equal(osuWk1.off_yards_per_play, null);
  assert.equal(osuWk1.turnover_margin, null);
  assert.equal(osuWk1.points_for, 28);
});
