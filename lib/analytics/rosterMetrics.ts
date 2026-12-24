/* Pure calculator for dynasty_team_roster_analytics rows. */

import { buildCoachDisplayNameByTeamKey, resolveCoachDisplayName } from "@/lib/dynasty/coachName";
import { computeCompetitionRanks } from "./ranking";
import { SCOUTED_RATING_KEYS } from "./ratingKeys";
import {
  buildTeamPositionalProfile,
  classifyLbSpeed,
  classifyQbMobility,
  classifyThrowPower,
  isSyncAccountUserName,
  meanNullable,
  readPlayerRating,
  resolveFullPlayerName,
  round1,
  type TeamPositionalProfile,
} from "./scouting";
import type {
  AnalyticsInputs,
  AnalyticsRanksMap,
  AnalyticsRosterPlayerInput,
  TeamRosterAnalyticsRow,
  TrackedTeamInfo,
} from "./types";

export function resolveTrackedTeams(inputs: Pick<AnalyticsInputs, "members" | "memberLinks" | "standings" | "teamStats">): TrackedTeamInfo[] {
  const coachLinks = (inputs.memberLinks ?? []).map((link) => ({
    memberUserId: link.member_user_id,
    teamKey: link.team_key,
    displayName: link.display_name ?? null,
  }));
  const coachNameByTeam = buildCoachDisplayNameByTeamKey(coachLinks);
  const discordByTeam = new Map<number, string>();
  for (const link of inputs.memberLinks ?? []) {
    if (link.discord_user_id) {
      discordByTeam.set(link.team_key, link.discord_user_id);
    }
  }

  const conferenceByTeam = new Map<number, string | null>();
  for (const s of inputs.standings) {
    if (s.conference) conferenceByTeam.set(s.team_key, s.conference);
  }
  for (const ts of inputs.teamStats) {
    if (!conferenceByTeam.has(ts.team_key) && ts.conference) {
      conferenceByTeam.set(ts.team_key, ts.conference);
    }
  }

  const seen = new Set<number>();
  const tracked: TrackedTeamInfo[] = [];

  for (const m of inputs.members) {
    if (isSyncAccountUserName(m.user_name)) continue;
    if (seen.has(m.team_key)) continue;
    seen.add(m.team_key);

    const coachDisplayName = resolveCoachDisplayName({
      displayName: coachNameByTeam.get(m.team_key) ?? null,
      userName: m.user_name,
      fallback: m.team_name,
    });

    tracked.push({
      teamId: m.team_key,
      teamName: m.team_name,
      conference: conferenceByTeam.get(m.team_key) ?? null,
      coachDisplayName,
      memberUserId: m.user_id,
      userName: m.user_name,
      discordUserId: discordByTeam.get(m.team_key) ?? null,
    });
  }

  return tracked.sort((a, b) => a.teamId - b.teamId);
}

function avgRating(players: readonly AnalyticsRosterPlayerInput[], key: string): number | null {
  return meanNullable(players.map((p) => readPlayerRating(p, key)), 1);
}

function avgOverall(players: readonly AnalyticsRosterPlayerInput[]): number | null {
  return meanNullable(
    players.map((p) => (typeof p.overall === "number" && Number.isFinite(p.overall) ? p.overall : null)),
    1,
  );
}

function weightedMean(items: ReadonlyArray<{ value: number | null; weight: number }>): number | null {
  let num = 0;
  let den = 0;
  for (const item of items) {
    if (item.value !== null && Number.isFinite(item.value) && item.weight > 0) {
      num += item.value * item.weight;
      den += item.weight;
    }
  }
  if (den <= 0) return null;
  return round1(num / den);
}

function summarizeUnit(
  players: readonly AnalyticsRosterPlayerInput[],
  ratingKeys: readonly string[],
): Array<Record<string, unknown>> {
  return players.map((p) => {
    const picked: Record<string, number | null> = {};
    for (const k of ratingKeys) {
      picked[k] = readPlayerRating(p, k);
    }
    return {
      player_key: p.player_key,
      name: resolveFullPlayerName(p),
      position: p.position,
      overall: p.overall,
      ratings: picked,
    };
  });
}

function buildRatingKeyCoverage(players: readonly AnalyticsRosterPlayerInput[]): {
  totalKeys: number;
  presentKeys: number;
  missingKeys: string[];
} {
  const present = new Set<string>();
  for (const p of players) {
    if (!p.ratings) continue;
    for (const k of SCOUTED_RATING_KEYS) {
      const v = p.ratings[k];
      if (typeof v === "number" && Number.isFinite(v)) {
        present.add(k);
      }
    }
  }
  const missingKeys = SCOUTED_RATING_KEYS.filter((k) => !present.has(k));
  return {
    totalKeys: SCOUTED_RATING_KEYS.length,
    presentKeys: present.size,
    missingKeys,
  };
}

export interface RosterMetricsResult {
  rows: TeamRosterAnalyticsRow[];
  profilesByTeam: Map<number, TeamPositionalProfile>;
}

const RANKED_ROSTER_METRICS: ReadonlyArray<{
  name: string;
  read: (row: TeamRosterAnalyticsRow) => number | null;
}> = [
  { name: "team_speed_avg", read: (r) => r.team_speed_avg },
  { name: "starter_speed_avg", read: (r) => r.starter_speed_avg },
  { name: "wr_top3_speed_avg", read: (r) => r.wr_top3_speed_avg },
  { name: "wr_top3_acceleration_avg", read: (r) => r.wr_top3_acceleration_avg },
  { name: "wr_top3_route_avg", read: (r) => r.wr_top3_route_avg },
  { name: "cb_starters_speed_avg", read: (r) => r.cb_starters_speed_avg },
  { name: "cb_starters_man_avg", read: (r) => r.cb_starters_man_avg },
  { name: "cb_starters_zone_avg", read: (r) => r.cb_starters_zone_avg },
  { name: "safety_starters_speed_avg", read: (r) => r.safety_starters_speed_avg },
  { name: "qb1_throw_power", read: (r) => r.qb1_throw_power },
  { name: "qb1_speed", read: (r) => r.qb1_speed },
  { name: "rb1_speed", read: (r) => r.rb1_speed },
  {
    name: "ol_pass_block_needle",
    read: (r) => meanNullable([r.ol_pass_block_power_avg, r.ol_pass_block_finesse_avg], 1),
  },
  {
    name: "dl_pass_rush_needle",
    read: (r) => meanNullable([r.dl_power_moves_avg, r.dl_finesse_moves_avg], 1),
  },
  { name: "lb_speed_avg", read: (r) => r.lb_speed_avg },
  { name: "offense_unit_rating", read: (r) => r.offense_unit_rating },
  { name: "defense_unit_rating", read: (r) => r.defense_unit_rating },
  { name: "players_speed_95_plus", read: (r) => (r.roster_available ? r.players_speed_95_plus : null) },
  { name: "players_ovr_90_plus", read: (r) => (r.roster_available ? r.players_ovr_90_plus : null) },
  { name: "players_ovr_85_plus", read: (r) => (r.roster_available ? r.players_ovr_85_plus : null) },
];

export function computeTeamRosterAnalytics(
  inputs: AnalyticsInputs,
  trackedTeams: readonly TrackedTeamInfo[],
): RosterMetricsResult {
  const computedAt = inputs.computedAt ?? new Date().toISOString();
  const rosterByTeam = new Map<number, AnalyticsRosterPlayerInput[]>();
  for (const player of inputs.rosters) {
    const bucket = rosterByTeam.get(player.team_key);
    if (bucket) {
      bucket.push(player);
    } else {
      rosterByTeam.set(player.team_key, [player]);
    }
  }

  const profilesByTeam = new Map<number, TeamPositionalProfile>();
  const rows: TeamRosterAnalyticsRow[] = [];

  for (const team of trackedTeams) {
    const players = rosterByTeam.get(team.teamId) ?? [];
    const profile = buildTeamPositionalProfile(team.teamId, players);
    profilesByTeam.set(team.teamId, profile);

    const rosterAvailable = players.length > 0;
    const rosterPeriodId = players.find((p) => typeof p.period_id === "number")?.period_id ?? null;
    const injuredCount = players.filter((p) => p.injured === true).length;

    const starterMap = new Map<number, AnalyticsRosterPlayerInput>();
    for (const unit of [
      profile.qb1,
      profile.rb1,
      profile.wrTop3,
      profile.ol,
      profile.passRush,
      profile.lbStarters,
      profile.secondary,
      profile.k1,
    ]) {
      for (const p of unit) {
        starterMap.set(p.player_key, p);
      }
    }
    const starterUnion = Array.from(starterMap.values());

    const qb1 = profile.qb1[0] ?? null;
    const rb1 = profile.rb1[0] ?? null;
    const k1 = profile.k1[0] ?? null;

    const wrShort = avgRating(profile.wrTop3, "routeRunningShort");
    const wrMed = avgRating(profile.wrTop3, "routeRunningMed");
    const wrDeep = avgRating(profile.wrTop3, "routeRunningDeep");
    const wrRouteAvg = meanNullable([wrShort, wrMed, wrDeep], 1);

    const qb1ThrowPower = qb1 ? readPlayerRating(qb1, "throwPower") : null;
    const qb1Speed = qb1 ? readPlayerRating(qb1, "speed") : null;
    const lbSpeedAvg = avgRating(profile.lbStarters, "speed");

    const offenseUnitRating = rosterAvailable
      ? weightedMean([
          { value: avgOverall(profile.qb1), weight: 0.25 },
          { value: avgOverall(profile.wrTop3), weight: 0.25 },
          { value: avgOverall(profile.rb1), weight: 0.15 },
          { value: avgOverall(profile.ol), weight: 0.25 },
          { value: avgOverall(profile.te1), weight: 0.1 },
        ])
      : null;

    const defenseUnitRating = rosterAvailable
      ? weightedMean([
          { value: avgOverall(profile.passRush), weight: 0.35 },
          { value: avgOverall(profile.lbStarters), weight: 0.3 },
          { value: avgOverall(profile.secondary), weight: 0.35 },
        ])
      : null;

    const playersSpeed95Plus = players.filter((p) => {
      const spd = readPlayerRating(p, "speed");
      return spd !== null && spd >= 95;
    }).length;
    const playersOvr90Plus = players.filter((p) => (p.overall ?? 0) >= 90).length;
    const playersOvr85Plus = players.filter((p) => (p.overall ?? 0) >= 85).length;

    const metricsJson: Record<string, unknown> = rosterAvailable
      ? {
          units: {
            qb1: summarizeUnit(profile.qb1, [
              "throwPower",
              "throwAccuracyShort",
              "throwAccuracyMid",
              "throwAccuracyDeep",
              "speed",
              "acceleration",
              "changeOfDirection",
            ]),
            rb1: summarizeUnit(profile.rb1, ["speed", "acceleration", "breakTackle"]),
            wrTop3: summarizeUnit(profile.wrTop3, [
              "speed",
              "acceleration",
              "routeRunningShort",
              "routeRunningMed",
              "routeRunningDeep",
            ]),
            te1: summarizeUnit(profile.te1, ["speed", "catching"]),
            ol: summarizeUnit(profile.ol, [
              "passBlockPower",
              "passBlockFinesse",
              "passBlock",
              "runBlockPower",
              "runBlockFinesse",
              "runBlock",
              "impactBlocking",
            ]),
            tackles: summarizeUnit(profile.tackles, ["passBlockPower", "passBlockFinesse"]),
            passRush: summarizeUnit(profile.passRush, ["powerMoves", "finesseMoves", "blockShedding", "speed"]),
            lbStarters: summarizeUnit(profile.lbStarters, ["speed", "tackle", "zoneCoverage"]),
            cbStarters: summarizeUnit(profile.cbStarters, ["speed", "acceleration", "manCoverage", "zoneCoverage", "press"]),
            safetyStarters: summarizeUnit(profile.safetyStarters, ["speed", "manCoverage", "zoneCoverage"]),
            k1: summarizeUnit(profile.k1, ["kickPower", "kickAccuracy"]),
          },
          ratingKeyCoverage: buildRatingKeyCoverage(players),
        }
      : { units: {}, ratingKeyCoverage: { totalKeys: SCOUTED_RATING_KEYS.length, presentKeys: 0, missingKeys: [...SCOUTED_RATING_KEYS] } };

    rows.push({
      dynasty_id: inputs.dynastyId,
      season_number: inputs.seasonNumber,
      season_year: inputs.seasonYear,
      week_index: inputs.weekIndex,
      team_id: team.teamId,
      team_name: team.teamName,
      conference: team.conference,
      coach_display_name: team.coachDisplayName,
      roster_available: rosterAvailable,
      roster_period_id: rosterPeriodId,
      roster_player_count: players.length,
      injured_count: injuredCount,
      team_speed_avg: rosterAvailable ? avgRating(players, "speed") : null,
      starter_speed_avg: rosterAvailable ? avgRating(starterUnion, "speed") : null,
      wr_top3_speed_avg: rosterAvailable ? avgRating(profile.wrTop3, "speed") : null,
      wr_top3_acceleration_avg: rosterAvailable ? avgRating(profile.wrTop3, "acceleration") : null,
      wr_top3_route_short_avg: rosterAvailable ? wrShort : null,
      wr_top3_route_med_avg: rosterAvailable ? wrMed : null,
      wr_top3_route_deep_avg: rosterAvailable ? wrDeep : null,
      wr_top3_route_avg: rosterAvailable ? wrRouteAvg : null,
      cb_starters_speed_avg: rosterAvailable ? avgRating(profile.cbStarters, "speed") : null,
      cb_starters_man_avg: rosterAvailable ? avgRating(profile.cbStarters, "manCoverage") : null,
      cb_starters_zone_avg: rosterAvailable ? avgRating(profile.cbStarters, "zoneCoverage") : null,
      cb_starters_press_avg: rosterAvailable ? avgRating(profile.cbStarters, "press") : null,
      safety_starters_speed_avg: rosterAvailable ? avgRating(profile.safetyStarters, "speed") : null,
      safety_starters_man_avg: rosterAvailable ? avgRating(profile.safetyStarters, "manCoverage") : null,
      safety_starters_zone_avg: rosterAvailable ? avgRating(profile.safetyStarters, "zoneCoverage") : null,
      qb1_player_key: qb1 ? qb1.player_key : null,
      qb1_name: qb1 ? resolveFullPlayerName(qb1) : null,
      qb1_throw_power: qb1ThrowPower !== null ? Math.round(qb1ThrowPower) : null,
      qb1_throw_power_band: classifyThrowPower(qb1ThrowPower),
      qb1_acc_short: qb1 ? readPlayerRating(qb1, "throwAccuracyShort") : null,
      qb1_acc_mid: qb1 ? readPlayerRating(qb1, "throwAccuracyMid") : null,
      qb1_acc_deep: qb1 ? readPlayerRating(qb1, "throwAccuracyDeep") : null,
      qb1_speed: qb1Speed !== null ? Math.round(qb1Speed) : null,
      qb1_mobility_band: classifyQbMobility(qb1Speed),
      rb1_speed: rb1 ? readPlayerRating(rb1, "speed") : null,
      rb1_break_tackle: rb1 ? readPlayerRating(rb1, "breakTackle") : null,
      ol_pass_block_power_avg: rosterAvailable ? avgRating(profile.ol, "passBlockPower") : null,
      ol_pass_block_finesse_avg: rosterAvailable ? avgRating(profile.ol, "passBlockFinesse") : null,
      ol_pass_block_avg: rosterAvailable ? avgRating(profile.ol, "passBlock") : null,
      ol_run_block_avg: rosterAvailable ? avgRating(profile.ol, "runBlock") : null,
      ol_run_block_power_avg: rosterAvailable ? avgRating(profile.ol, "runBlockPower") : null,
      ol_run_block_finesse_avg: rosterAvailable ? avgRating(profile.ol, "runBlockFinesse") : null,
      ol_impact_block_avg: rosterAvailable ? avgRating(profile.ol, "impactBlocking") : null,
      dl_power_moves_avg: rosterAvailable ? avgRating(profile.passRush, "powerMoves") : null,
      dl_finesse_moves_avg: rosterAvailable ? avgRating(profile.passRush, "finesseMoves") : null,
      dl_block_shedding_avg: rosterAvailable ? avgRating(profile.passRush, "blockShedding") : null,
      lb_speed_avg: rosterAvailable ? lbSpeedAvg : null,
      lb_tackle_avg: rosterAvailable ? avgRating(profile.lbStarters, "tackle") : null,
      lb_speed_band: classifyLbSpeed(lbSpeedAvg),
      k1_kick_power: k1 ? readPlayerRating(k1, "kickPower") : null,
      k1_kick_accuracy: k1 ? readPlayerRating(k1, "kickAccuracy") : null,
      offense_unit_rating: offenseUnitRating,
      defense_unit_rating: defenseUnitRating,
      players_speed_95_plus: playersSpeed95Plus,
      players_ovr_90_plus: playersOvr90Plus,
      players_ovr_85_plus: playersOvr85Plus,
      team_speed_rank: null,
      wr_top3_speed_rank: null,
      cb_starters_speed_rank: null,
      qb1_throw_power_rank: null,
      ol_pass_block_rank: null,
      dl_pass_rush_rank: null,
      ranks_json: {},
      metrics_json: metricsJson,
      source_data_version: inputs.sourceDataVersion,
      computed_at: computedAt,
    });
  }

  const ranksByTeam = new Map<number, AnalyticsRanksMap>();
  for (const row of rows) {
    ranksByTeam.set(row.team_id, {});
  }

  for (const metric of RANKED_ROSTER_METRICS) {
    const computed = computeCompetitionRanks(
      rows.map((r) => ({ key: r.team_id, value: metric.read(r) })),
      "higher",
    );
    for (const [teamId, entry] of computed.entries()) {
      ranksByTeam.get(teamId)![metric.name] = entry;
    }
  }

  for (const row of rows) {
    const r = ranksByTeam.get(row.team_id) ?? {};
    row.ranks_json = r;
    row.team_speed_rank = r.team_speed_avg?.rank ?? null;
    row.wr_top3_speed_rank = r.wr_top3_speed_avg?.rank ?? null;
    row.cb_starters_speed_rank = r.cb_starters_speed_avg?.rank ?? null;
    row.qb1_throw_power_rank = r.qb1_throw_power?.rank ?? null;
    row.ol_pass_block_rank = r.ol_pass_block_needle?.rank ?? null;
    row.dl_pass_rush_rank = r.dl_pass_rush_needle?.rank ?? null;
  }

  return { rows, profilesByTeam };
}
