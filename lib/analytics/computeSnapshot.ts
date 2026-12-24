/* Pure top-level orchestration: AnalyticsInputs in, four row arrays plus warnings out. */

import { computeMatchupSpeedAnalytics } from "./matchupSpeed";
import { computePlayerSeasonAnalytics } from "./playerEfficiency";
import { computeTeamRosterAnalytics, resolveTrackedTeams } from "./rosterMetrics";
import { computeTeamSeasonAnalytics } from "./teamEfficiency";
import type { AnalyticsInputs, AnalyticsSnapshot } from "./types";

export function computeAnalyticsSnapshot(inputs: AnalyticsInputs): AnalyticsSnapshot {
  const trackedTeams = resolveTrackedTeams(inputs);
  const { rows: rosterRows, profilesByTeam } = computeTeamRosterAnalytics(inputs, trackedTeams);
  const matchupRows = computeMatchupSpeedAnalytics(inputs, trackedTeams, profilesByTeam);
  const {
    rows: teamSeasonRows,
    warnings,
    hasPlayedSeasonGames,
  } = computeTeamSeasonAnalytics(inputs, trackedTeams);
  const playerRows = computePlayerSeasonAnalytics(inputs, trackedTeams, hasPlayedSeasonGames);

  return {
    dynastyId: inputs.dynastyId,
    seasonNumber: inputs.seasonNumber,
    seasonYear: inputs.seasonYear,
    weekIndex: inputs.weekIndex,
    rosterRows,
    matchupRows,
    teamSeasonRows,
    playerRows,
    warnings,
  };
}
