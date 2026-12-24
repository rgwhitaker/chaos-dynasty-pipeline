import assert from "node:assert/strict";
import test from "node:test";
import { createTsLoader } from "../season/testLoader.mjs";

const loader = createTsLoader();
const { classifySpeedGap } = loader.load("lib/analytics/scouting.ts");
const { computeAnalyticsSnapshot } = loader.load("lib/analytics/computeSnapshot.ts");

test("speed gap tier boundaries match classifySpeedGap exactly", () => {
  const cases = [
    [6, "cooked"],
    [5, "mismatch"],
    [4, "mismatch"],
    [3, "edge"],
    [2, "edge"],
    [1, "even"],
    [0, "even"],
    [-1, "even"],
    [-2, "defender_edge"],
    [-3, "defender_edge"],
    [-4, "speed_neutralized"],
  ];
  for (const [gap, expected] of cases) {
    assert.equal(classifySpeedGap(gap), expected, `gap ${gap} should be ${expected}`);
  }
});

test("worked example: Jeremiah Smith 95 speed vs Georgia corners at 91 gives mismatch, plus pass rush needle movers only", () => {
  const snapshot = computeAnalyticsSnapshot({
    dynastyId: "default",
    seasonNumber: 1,
    seasonYear: 2026,
    weekIndex: 1,
    isCurrentWeek: true,
    sourceDataVersion: 10,
    statsPeriodId: 1,
    members: [
      { user_id: 1, user_name: "rob", team_key: 100, team_name: "Ohio State" },
      { user_id: 2, user_name: "JPATT", team_key: 200, team_name: "Georgia" },
    ],
    rosters: [
      { player_key: 1, team_key: 100, first_name: "Jeremiah", last_name: "Smith", position: "WR", overall: 99, ratings: { speed: 95, acceleration: 96 } },
      { player_key: 2, team_key: 100, first_name: "Julian", last_name: "Sayin", position: "QB", overall: 90, ratings: { speed: 82, throwPower: 95 } },
      { player_key: 3, team_key: 100, first_name: "Austin", last_name: "Siereveld", position: "LT", overall: 88, ratings: { speed: 70, passBlock: 99, passBlockFinesse: 80, passBlockPower: 82 } },
      { player_key: 4, team_key: 100, first_name: "Back", last_name: "One", position: "HB", overall: 89, ratings: { speed: 92 } },
      { player_key: 11, team_key: 200, first_name: "Ellis", last_name: "Robinson IV", position: "CB", overall: 92, ratings: { speed: 91, acceleration: 92 } },
      { player_key: 12, team_key: 200, first_name: "Demello", last_name: "Jones", position: "CB", overall: 85, ratings: { speed: 91, acceleration: 91 } },
      { player_key: 13, team_key: 200, first_name: "KJ", last_name: "Bolden", position: "FS", overall: 91, ratings: { speed: 93, acceleration: 93 } },
      { player_key: 14, team_key: 200, first_name: "Edge", last_name: "Rusher", position: "LEDG", overall: 91, ratings: { speed: 85, finesseMoves: 90, powerMoves: 86 } },
      { player_key: 15, team_key: 200, first_name: "Middle", last_name: "Backer", position: "MIKE", overall: 88, ratings: { speed: 86 } },
    ],
    schedule: [
      {
        key: 5001,
        season: 2026,
        week: 1,
        played: false,
        kind: "user_vs_user",
        home: { team: "Ohio State", team_key: 100, score: 0, user_id: 1, user_name: "rob" },
        away: { team: "Georgia", team_key: 200, score: 0, user_id: 2, user_name: "JPATT" },
      },
    ],
    standings: [],
    teamStats: [],
    playerStats: [],
  });

  assert.equal(snapshot.matchupRows.length, 2);
  const osuOff = snapshot.matchupRows.find((r) => r.offense_team_id === 100);
  assert.equal(osuOff.fastest_wr_name, "Jeremiah Smith");
  assert.equal(osuOff.fastest_wr_speed, 95);
  assert.equal(osuOff.fastest_wr_vs_slowest_cb_gap, 4);
  assert.equal(osuOff.wr_cb_speed_tier, "mismatch");
  assert.equal(osuOff.wr_cb_mismatch_flag, true);
  assert.equal(osuOff.wr_safety_speed_tier, "edge");
  assert.equal(osuOff.rb_lb_speed_gap, 6);
  assert.equal(osuOff.rb_lb_speed_tier, "cooked");
  assert.equal(osuOff.offense_qb_throw_power, 95);
  assert.equal(osuOff.offense_qb_throw_power_band, "cannon");
  /* Pass rush uses finesseMoves (90 - 80 = 10) and powerMoves (86 - 82 = 4), ignoring passBlock 99. */
  assert.equal(osuOff.pass_rush_finesse_edge, 10);
  assert.equal(osuOff.pass_rush_power_edge, 4);
  assert.equal(osuOff.pass_rush_vs_ol_edge, 7);
});

test("missing roster side yields roster_available false, null tiers, and no player names", () => {
  const snapshot = computeAnalyticsSnapshot({
    dynastyId: "default",
    seasonNumber: 1,
    seasonYear: 2026,
    weekIndex: 1,
    isCurrentWeek: true,
    sourceDataVersion: 1,
    statsPeriodId: 1,
    members: [
      { user_id: 1, user_name: "a", team_key: 100, team_name: "Team A" },
      { user_id: 2, user_name: "b", team_key: 200, team_name: "Team B" },
    ],
    rosters: [
      { player_key: 1, team_key: 100, first_name: "Fast", last_name: "Guy", position: "WR", overall: 95, ratings: { speed: 98 } },
    ],
    schedule: [
      {
        key: 6001,
        season: 2026,
        week: 2,
        played: false,
        kind: "user_vs_user",
        home: { team: "Team A", team_key: 100, score: 0, user_id: 1, user_name: "a" },
        away: { team: "Team B", team_key: 200, score: 0, user_id: 2, user_name: "b" },
      },
    ],
    standings: [],
    teamStats: [],
    playerStats: [],
  });

  const aOff = snapshot.matchupRows.find((r) => r.offense_team_id === 100);
  assert.equal(aOff.offense_roster_available, true);
  assert.equal(aOff.defense_roster_available, false);
  assert.equal(aOff.wr_cb_speed_tier, null);
  assert.equal(aOff.fastest_wr_name, null);
  assert.deepEqual(aOff.verdict_json, {});
});
