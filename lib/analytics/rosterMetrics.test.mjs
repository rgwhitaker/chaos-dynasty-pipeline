import assert from "node:assert/strict";
import test from "node:test";
import { createTsLoader } from "../season/testLoader.mjs";

const loader = createTsLoader();
const { SCOUTED_RATING_KEYS } = loader.load("lib/analytics/ratingKeys.ts");
const { buildTeamPositionalProfile } = loader.load("lib/analytics/scouting.ts");
const { computeTeamRosterAnalytics, resolveTrackedTeams } = loader.load("lib/analytics/rosterMetrics.ts");

function makePlayer(overrides) {
  return {
    player_key: overrides.player_key,
    team_key: overrides.team_key,
    first_name: overrides.first_name ?? "Test",
    last_name: overrides.last_name ?? `Player${overrides.player_key}`,
    position: overrides.position,
    overall: overrides.overall ?? 85,
    injured: overrides.injured ?? false,
    period_id: 1,
    ratings: overrides.ratings ?? { speed: 88, acceleration: 89 },
  };
}

test("SCOUTED_RATING_KEYS has the exact 53 verified keys", () => {
  assert.equal(SCOUTED_RATING_KEYS.length, 53);
  assert.equal(new Set(SCOUTED_RATING_KEYS).size, 53);
  assert.ok(SCOUTED_RATING_KEYS.includes("speed"));
  assert.ok(SCOUTED_RATING_KEYS.includes("throwPower"));
  assert.ok(SCOUTED_RATING_KEYS.includes("passBlockFinesse"));
  assert.ok(SCOUTED_RATING_KEYS.includes("zoneCoverage"));
});

test("starter selection skips injured === true from units but includes them in talent counts and excludes pc-sync-01", () => {
  const members = [
    { user_id: 1, user_name: "JPATT", team_key: 100, team_name: "Georgia" },
    { user_id: 2, user_name: "pc-sync-01", team_key: 999, team_name: "Sync Bot" },
    { user_id: 3, user_name: "rob_user", team_key: 200, team_name: "Ohio State" },
  ];
  const rosters = [
    makePlayer({ player_key: 1, team_key: 100, position: "QB", overall: 95, injured: true, ratings: { speed: 96, throwPower: 97 } }),
    makePlayer({ player_key: 2, team_key: 100, position: "QB", overall: 88, injured: false, ratings: { speed: 85, throwPower: 92 } }),
    makePlayer({ player_key: 3, team_key: 100, position: "WR", overall: 91, injured: false, ratings: { speed: 95, acceleration: 94, routeRunningShort: 88, routeRunningMed: 86, routeRunningDeep: 90 } }),
    makePlayer({ player_key: 4, team_key: 100, position: "CB", overall: 90, injured: false, ratings: { speed: 91, manCoverage: 89, zoneCoverage: 87, press: 86 } }),
    makePlayer({ player_key: 99, team_key: 999, position: "QB", overall: 99, injured: false, ratings: { speed: 99, throwPower: 99 } }),
  ];

  const inputs = {
    dynastyId: "default",
    seasonNumber: 1,
    seasonYear: 2026,
    weekIndex: 1,
    isCurrentWeek: true,
    sourceDataVersion: 42,
    statsPeriodId: 1,
    members,
    memberLinks: [
      { member_user_id: 1, team_key: 100, display_name: "JPATT" },
      { member_user_id: 3, team_key: 200, display_name: "Rob" },
    ],
    rosters,
    schedule: [],
    standings: [
      { team_key: 100, name: "Georgia", conference: "SEC", wins: 0, losses: 0 },
      { team_key: 200, name: "Ohio State", conference: "Big Ten", wins: 0, losses: 0 },
    ],
    teamStats: [],
    playerStats: [],
  };

  const tracked = resolveTrackedTeams(inputs);
  assert.equal(tracked.length, 2);
  assert.equal(tracked.some((t) => t.teamId === 999), false);
  assert.equal(tracked.find((t) => t.teamId === 100).coachDisplayName, "JPATT");
  assert.equal(tracked.find((t) => t.teamId === 200).coachDisplayName, "Rob");

  const { rows, profilesByTeam } = computeTeamRosterAnalytics(inputs, tracked);
  assert.equal(rows.length, 2);

  const uga = rows.find((r) => r.team_id === 100);
  const ugaProfile = buildTeamPositionalProfile(100, rosters.filter((p) => p.team_key === 100));
  assert.equal(profilesByTeam.get(100).qb1[0].player_key, ugaProfile.qb1[0].player_key);
  assert.equal(uga.qb1_player_key, 2);
  assert.equal(uga.qb1_throw_power, 92);
  assert.equal(uga.qb1_throw_power_band, "real_arm");
  assert.equal(uga.qb1_mobility_band, "scrambler");
  assert.equal(uga.injured_count, 1);
  /* Injured 95 OVR / 96 speed QB counts toward talent counts. */
  assert.equal(uga.players_speed_95_plus, 2);
  assert.equal(uga.players_ovr_90_plus, 3);
  assert.equal(uga.wr_top3_route_avg, 88);

  /* Team with no roster rows yields roster_available false and null metrics. */
  const osu = rows.find((r) => r.team_id === 200);
  assert.equal(osu.roster_available, false);
  assert.equal(osu.team_speed_avg, null);
  assert.equal(osu.qb1_throw_power, null);
  assert.equal(osu.offense_unit_rating, null);
});

test("missing rating key yields null and never substitutes overall", () => {
  const inputs = {
    dynastyId: "default",
    seasonNumber: 1,
    seasonYear: 2026,
    weekIndex: 1,
    isCurrentWeek: true,
    sourceDataVersion: 1,
    statsPeriodId: 1,
    members: [{ user_id: 1, user_name: "coach1", team_key: 100, team_name: "Texas" }],
    rosters: [
      makePlayer({ player_key: 10, team_key: 100, position: "QB", overall: 96, ratings: { speed: 84 } }),
    ],
    schedule: [],
    standings: [],
    teamStats: [],
    playerStats: [],
  };
  const tracked = resolveTrackedTeams(inputs);
  const { rows } = computeTeamRosterAnalytics(inputs, tracked);
  assert.equal(rows[0].qb1_throw_power, null);
  assert.equal(rows[0].qb1_throw_power_band, null);
  assert.equal(rows[0].qb1_acc_short, null);
  assert.equal(rows[0].qb1_speed, 84);
  assert.equal(rows[0].qb1_mobility_band, "pocket_passer");
});
