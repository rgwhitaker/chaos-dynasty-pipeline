/* Pure calculator for dynasty_matchup_speed_analytics directional PvP rows. */

import { formatInGameWeekLabel } from "@/lib/season/labels";
import {
  buildSpeedGapVerdict,
  buildTeamPositionalProfile,
  classifySpeedGap,
  classifyThrowPower,
  isMismatchOrCooked,
  isSyncAccountUserName,
  meanNullable,
  readPlayerRating,
  resolveFullPlayerName,
  round1,
  type TeamPositionalProfile,
} from "./scouting";
import type {
  AnalyticsInputs,
  AnalyticsRosterPlayerInput,
  MatchupSpeedAnalyticsRow,
  SpeedGapVerdict,
  TrackedTeamInfo,
} from "./types";

function avgRating(players: readonly AnalyticsRosterPlayerInput[], key: string): number | null {
  return meanNullable(players.map((p) => readPlayerRating(p, key)), 1);
}

function buildDirectionalRow(params: {
  inputs: AnalyticsInputs;
  computedAt: string;
  gameKey: number;
  gameWeekIndex: number;
  gameWeekLabel: string;
  isPlayed: boolean;
  offenseTeamId: number;
  defenseTeamId: number;
  offenseIsHome: boolean;
  offenseCoachName: string | null;
  defenseCoachName: string | null;
  offProfile: TeamPositionalProfile;
  defProfile: TeamPositionalProfile;
}): MatchupSpeedAnalyticsRow {
  const {
    inputs,
    computedAt,
    gameKey,
    gameWeekIndex,
    gameWeekLabel,
    isPlayed,
    offenseTeamId,
    defenseTeamId,
    offenseIsHome,
    offenseCoachName,
    defenseCoachName,
    offProfile,
    defProfile,
  } = params;

  const offAvail = offProfile.rosterAvailable;
  const defAvail = defProfile.rosterAvailable;

  if (!offAvail || !defAvail) {
    return {
      dynasty_id: inputs.dynastyId,
      season_number: inputs.seasonNumber,
      season_year: inputs.seasonYear,
      week_index: inputs.weekIndex,
      game_key: gameKey,
      game_week_index: gameWeekIndex,
      game_week_label: gameWeekLabel,
      is_played: isPlayed,
      offense_team_id: offenseTeamId,
      defense_team_id: defenseTeamId,
      offense_is_home: offenseIsHome,
      offense_coach_display_name: offenseCoachName,
      defense_coach_display_name: defenseCoachName,
      offense_roster_available: offAvail,
      defense_roster_available: defAvail,
      wr_top3_speed_avg: null,
      cb_starters_speed_avg: null,
      wr_cb_unit_speed_gap: null,
      fastest_wr_player_key: null,
      fastest_wr_name: null,
      fastest_wr_speed: null,
      fastest_wr_vs_slowest_cb_gap: null,
      wr_cb_speed_tier: null,
      wr_cb_mismatch_flag: null,
      wr_safety_speed_tier: null,
      rb_lb_speed_gap: null,
      rb_lb_speed_tier: null,
      offense_qb_throw_power: null,
      offense_qb_throw_power_band: null,
      pass_rush_finesse_edge: null,
      pass_rush_power_edge: null,
      pass_rush_vs_ol_edge: null,
      verdict_json: {},
      computed_at: computedAt,
    };
  }

  const wrTop3SpeedAvg = avgRating(offProfile.wrTop3, "speed");
  const cbStartersSpeedAvg = avgRating(defProfile.cbStarters, "speed");
  const wrCbUnitGap =
    wrTop3SpeedAvg !== null && cbStartersSpeedAvg !== null
      ? round1(wrTop3SpeedAvg - cbStartersSpeedAvg)
      : null;

  /* Fastest of offense wrTop3 by speed, ties broken by starter order. */
  let fastestWr: AnalyticsRosterPlayerInput | null = null;
  let fastestWrSpeed: number | null = null;
  for (const wr of offProfile.wrTop3) {
    const spd = readPlayerRating(wr, "speed");
    if (spd === null) continue;
    if (fastestWrSpeed === null || spd > fastestWrSpeed) {
      fastestWr = wr;
      fastestWrSpeed = spd;
    }
  }

  const cbDefenders = defProfile.cbStarters
    .map((cb) => {
      const spd = readPlayerRating(cb, "speed");
      if (spd === null) return null;
      return {
        name: resolveFullPlayerName(cb),
        speed: spd,
        acceleration: readPlayerRating(cb, "acceleration"),
      };
    })
    .filter((d): d is { name: string; speed: number; acceleration: number | null } => d !== null);

  let wrCbVerdict: SpeedGapVerdict | null = null;
  let fastestWrVsSlowestCbGap: number | null = null;
  if (fastestWr && fastestWrSpeed !== null && cbDefenders.length > 0) {
    const slowestCbSpeed = cbDefenders.reduce((min, d) => Math.min(min, d.speed), cbDefenders[0].speed);
    fastestWrVsSlowestCbGap = round1(fastestWrSpeed - slowestCbSpeed);
    wrCbVerdict = buildSpeedGapVerdict({
      comparisonId: `g${gameKey}:wr_vs_cb:${offenseTeamId}`,
      matchupKind: "wr_vs_cb",
      attackerName: resolveFullPlayerName(fastestWr),
      attackerSpeed: fastestWrSpeed,
      attackerAcceleration: readPlayerRating(fastestWr, "acceleration"),
      defenders: cbDefenders,
      unitAverageGap: wrCbUnitGap,
    });
  }

  /* Safeties inside defense secondary (FS, SS, S). */
  const safetyPositions = new Set(["FS", "SS", "S"]);
  const secondarySafeties = defProfile.secondary.filter((p) =>
    safetyPositions.has((p.position || "").toUpperCase()),
  );
  const safetyPool = secondarySafeties.length > 0 ? secondarySafeties : defProfile.safetyStarters;
  const safetyDefenders = safetyPool
    .map((s) => {
      const spd = readPlayerRating(s, "speed");
      if (spd === null) return null;
      return {
        name: resolveFullPlayerName(s),
        speed: spd,
        acceleration: readPlayerRating(s, "acceleration"),
      };
    })
    .filter((d): d is { name: string; speed: number; acceleration: number | null } => d !== null);

  const wrSafetyVerdict =
    fastestWr && fastestWrSpeed !== null && safetyDefenders.length > 0
      ? buildSpeedGapVerdict({
          comparisonId: `g${gameKey}:wr_vs_safety:${offenseTeamId}`,
          matchupKind: "wr_vs_safety",
          attackerName: resolveFullPlayerName(fastestWr),
          attackerSpeed: fastestWrSpeed,
          attackerAcceleration: readPlayerRating(fastestWr, "acceleration"),
          defenders: safetyDefenders,
        })
      : null;

  /* RB1 vs LB starters average speed. */
  const rb1 = offProfile.rb1[0] ?? null;
  const rb1Speed = rb1 ? readPlayerRating(rb1, "speed") : null;
  const lbSpeedAvg = avgRating(defProfile.lbStarters, "speed");
  const rbLbGap =
    rb1Speed !== null && lbSpeedAvg !== null ? round1(rb1Speed - lbSpeedAvg) : null;
  const rbLbTier = rbLbGap !== null ? classifySpeedGap(rbLbGap) : null;

  const lbDefenders = defProfile.lbStarters
    .map((lb) => {
      const spd = readPlayerRating(lb, "speed");
      if (spd === null) return null;
      return {
        name: resolveFullPlayerName(lb),
        speed: spd,
        acceleration: readPlayerRating(lb, "acceleration"),
      };
    })
    .filter((d): d is { name: string; speed: number; acceleration: number | null } => d !== null);

  const rbLbVerdict =
    rb1 && rb1Speed !== null && lbDefenders.length > 0
      ? buildSpeedGapVerdict({
          comparisonId: `g${gameKey}:rb_vs_lb:${offenseTeamId}`,
          matchupKind: "rb_vs_lb",
          attackerName: resolveFullPlayerName(rb1),
          attackerSpeed: rb1Speed,
          attackerAcceleration: readPlayerRating(rb1, "acceleration"),
          defenders: lbDefenders,
          unitAverageGap: rbLbGap,
        })
      : null;

  /* QB1 throw power and band. */
  const qb1 = offProfile.qb1[0] ?? null;
  const qbThrowPowerRaw = qb1 ? readPlayerRating(qb1, "throwPower") : null;
  const qbThrowPower = qbThrowPowerRaw !== null ? Math.round(qbThrowPowerRaw) : null;
  const qbThrowPowerBand = classifyThrowPower(qbThrowPower);

  /* Pass rush needle movers: defense passRush finesseMoves/powerMoves vs offense tackles passBlockFinesse/passBlockPower. */
  const defFinesse = avgRating(defProfile.passRush, "finesseMoves");
  const offTackleFinesse = avgRating(offProfile.tackles, "passBlockFinesse");
  const finesseEdge =
    defFinesse !== null && offTackleFinesse !== null ? round1(defFinesse - offTackleFinesse) : null;

  const defPower = avgRating(defProfile.passRush, "powerMoves");
  const offTacklePower = avgRating(offProfile.tackles, "passBlockPower");
  const powerEdge =
    defPower !== null && offTacklePower !== null ? round1(defPower - offTacklePower) : null;

  const passRushVsOlEdge = meanNullable([finesseEdge, powerEdge], 1);

  const wrCbTier = wrCbVerdict ? wrCbVerdict.tier : null;
  const verdictJson: Record<string, unknown> = {};
  if (wrCbVerdict) verdictJson.wr_vs_cb = wrCbVerdict;
  if (wrSafetyVerdict) verdictJson.wr_vs_safety = wrSafetyVerdict;
  if (rbLbVerdict) verdictJson.rb_vs_lb = rbLbVerdict;

  return {
    dynasty_id: inputs.dynastyId,
    season_number: inputs.seasonNumber,
    season_year: inputs.seasonYear,
    week_index: inputs.weekIndex,
    game_key: gameKey,
    game_week_index: gameWeekIndex,
    game_week_label: gameWeekLabel,
    is_played: isPlayed,
    offense_team_id: offenseTeamId,
    defense_team_id: defenseTeamId,
    offense_is_home: offenseIsHome,
    offense_coach_display_name: offenseCoachName,
    defense_coach_display_name: defenseCoachName,
    offense_roster_available: true,
    defense_roster_available: true,
    wr_top3_speed_avg: wrTop3SpeedAvg,
    cb_starters_speed_avg: cbStartersSpeedAvg,
    wr_cb_unit_speed_gap: wrCbUnitGap,
    fastest_wr_player_key: fastestWr ? fastestWr.player_key : null,
    fastest_wr_name: fastestWr ? resolveFullPlayerName(fastestWr) : null,
    fastest_wr_speed: fastestWrSpeed !== null ? Math.round(fastestWrSpeed) : null,
    fastest_wr_vs_slowest_cb_gap: fastestWrVsSlowestCbGap,
    wr_cb_speed_tier: wrCbTier,
    wr_cb_mismatch_flag: wrCbTier !== null ? isMismatchOrCooked(wrCbTier) : null,
    wr_safety_speed_tier: wrSafetyVerdict ? wrSafetyVerdict.tier : null,
    rb_lb_speed_gap: rbLbGap,
    rb_lb_speed_tier: rbLbTier,
    offense_qb_throw_power: qbThrowPower,
    offense_qb_throw_power_band: qbThrowPowerBand,
    pass_rush_finesse_edge: finesseEdge,
    pass_rush_power_edge: powerEdge,
    pass_rush_vs_ol_edge: passRushVsOlEdge,
    verdict_json: verdictJson,
    computed_at: computedAt,
  };
}

export function computeMatchupSpeedAnalytics(
  inputs: AnalyticsInputs,
  trackedTeams: readonly TrackedTeamInfo[],
  profilesByTeam: Map<number, TeamPositionalProfile>,
): MatchupSpeedAnalyticsRow[] {
  const computedAt = inputs.computedAt ?? new Date().toISOString();
  const teamById = new Map<number, TrackedTeamInfo>();
  for (const t of trackedTeams) {
    teamById.set(t.teamId, t);
  }

  const syncTeamIds = new Set<number>();
  for (const m of inputs.members) {
    if (isSyncAccountUserName(m.user_name)) {
      syncTeamIds.add(m.team_key);
    }
  }

  const getProfile = (teamId: number): TeamPositionalProfile => {
    const existing = profilesByTeam.get(teamId);
    if (existing) return existing;
    const teamPlayers = inputs.rosters.filter((p) => p.team_key === teamId);
    const created = buildTeamPositionalProfile(teamId, teamPlayers);
    profilesByTeam.set(teamId, created);
    return created;
  };

  const rows: MatchupSpeedAnalyticsRow[] = [];

  for (const game of inputs.schedule) {
    if (game.season !== inputs.seasonYear) continue;
    if (game.kind !== "user_vs_user") continue;
    if (
      isSyncAccountUserName(game.home.user_name) ||
      isSyncAccountUserName(game.away.user_name) ||
      syncTeamIds.has(game.home.team_key) ||
      syncTeamIds.has(game.away.team_key)
    ) {
      continue;
    }
    if (game.home.team_key === game.away.team_key) continue;

    const homeInfo = teamById.get(game.home.team_key);
    const awayInfo = teamById.get(game.away.team_key);
    const homeProfile = getProfile(game.home.team_key);
    const awayProfile = getProfile(game.away.team_key);
    const gameWeekLabel = formatInGameWeekLabel(game.week);

    rows.push(
      buildDirectionalRow({
        inputs,
        computedAt,
        gameKey: game.key,
        gameWeekIndex: game.week,
        gameWeekLabel,
        isPlayed: game.played === true,
        offenseTeamId: game.home.team_key,
        defenseTeamId: game.away.team_key,
        offenseIsHome: true,
        offenseCoachName: homeInfo?.coachDisplayName ?? game.home.user_name ?? null,
        defenseCoachName: awayInfo?.coachDisplayName ?? game.away.user_name ?? null,
        offProfile: homeProfile,
        defProfile: awayProfile,
      }),
      buildDirectionalRow({
        inputs,
        computedAt,
        gameKey: game.key,
        gameWeekIndex: game.week,
        gameWeekLabel,
        isPlayed: game.played === true,
        offenseTeamId: game.away.team_key,
        defenseTeamId: game.home.team_key,
        offenseIsHome: false,
        offenseCoachName: awayInfo?.coachDisplayName ?? game.away.user_name ?? null,
        defenseCoachName: homeInfo?.coachDisplayName ?? game.home.user_name ?? null,
        offProfile: awayProfile,
        defProfile: homeProfile,
      }),
    );
  }

  return rows.sort((a, b) => {
    if (a.game_week_index !== b.game_week_index) return a.game_week_index - b.game_week_index;
    if (a.game_key !== b.game_key) return a.game_key - b.game_key;
    return a.offense_team_id - b.offense_team_id;
  });
}
