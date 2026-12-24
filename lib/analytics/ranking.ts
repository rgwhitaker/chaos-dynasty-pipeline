/* Competition ranking (1, 2, 2, 4) and percentile helpers for CFB analytics. */

import type { AnalyticsRankEntry } from "./types";
import { round1 } from "./scouting";

export type RankDirection = "higher" | "lower";

export const TEAM_SEASON_METRIC_DIRECTIONS: Record<string, RankDirection> = {
  points_for_per_game: "higher",
  points_against_per_game: "lower",
  point_differential: "higher",
  point_differential_per_game: "higher",
  off_yards_per_game: "higher",
  off_yards_per_play: "higher",
  off_pass_yards_per_game: "higher",
  off_rush_yards_per_game: "higher",
  off_yards_per_pass_attempt: "higher",
  off_yards_per_rush: "higher",
  def_yards_per_game: "lower",
  def_yards_per_play_faced_avg: "lower",
  def_pass_yards_per_game: "lower",
  def_rush_yards_per_game: "lower",
  sacks_made: "higher",
  sacks_allowed: "lower",
  sack_differential: "higher",
  turnovers_forced: "higher",
  turnover_margin: "higher",
  sos_opponent_elo_avg: "higher",
  sos_opponent_win_pct_avg: "higher",
  scoring_pace_index: "higher",
};

export function getTeamSeasonMetricDirection(metric: string): RankDirection {
  return TEAM_SEASON_METRIC_DIRECTIONS[metric] ?? "higher";
}

/**
 * Compute competition ranks (1 is best; ties share rank and skip next) and
 * percentiles (100 * countStrictlyWorse / (n - 1), rounded to 1 decimal).
 * Returns null for entries with null/non-finite value.
 * Percentile is null when population size is fewer than 2.
 */
export function computeCompetitionRanks<K extends string | number>(
  items: ReadonlyArray<{ key: K; value: number | null | undefined }>,
  direction: RankDirection = "higher",
): Map<K, AnalyticsRankEntry> {
  const valid = items.filter(
    (item): item is { key: K; value: number } =>
      typeof item.value === "number" && Number.isFinite(item.value),
  );
  const result = new Map<K, AnalyticsRankEntry>();
  const populationSize = valid.length;
  if (populationSize === 0) return result;

  const sorted = valid.slice().sort((a, b) => {
    if (a.value === b.value) return 0;
    return direction === "higher" ? b.value - a.value : a.value - b.value;
  });

  for (let i = 0; i < sorted.length; i += 1) {
    const cur = sorted[i];
    let rank = 1;
    if (i > 0 && cur.value === sorted[i - 1].value) {
      rank = result.get(sorted[i - 1].key)!.rank;
    } else {
      rank = i + 1;
    }

    let strictlyWorse = 0;
    for (let j = 0; j < sorted.length; j += 1) {
      const other = sorted[j].value;
      if (direction === "higher" ? other < cur.value : other > cur.value) {
        strictlyWorse += 1;
      }
    }

    const percentile =
      populationSize >= 2 ? round1((100 * strictlyWorse) / (populationSize - 1)) : null;

    result.set(cur.key, {
      rank,
      percentile,
      of: populationSize,
    });
  }

  return result;
}
