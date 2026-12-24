/* Re-exports the canonical 53 scouted rating keys from lib/blitzRoom/metaRules.ts,
   plus live Dynasty API stat key constants. */

export { SCOUTED_RATING_KEYS, type ScoutedRatingKey } from "@/lib/blitzRoom/metaRules";

/** Live GET /v1/team-stats keys verified against the Dynasty API. */
export const LIVE_TEAM_STAT_KEYS = {
  offTotalYards: ["OffTotalYards", "offTotalYards"],
  offYardsPerGame: ["OffYardsPerGame", "offYardsPerGame"],
  offYardsPerPlay: ["OffYardsPerPlay", "offYardsPerPlay"],
  offPassYardsPerGame: ["OffPassYardsPerGame", "offPassYardsPerGame"],
  offRushYardsPerGame: ["OffRushYardsPerGame", "offRushYardsPerGame"],
  offSacksAllowed: ["OffSacksAllowed", "offSacksAllowed"],
  defTotalYards: ["DefTotalYards", "defTotalYards"],
  defYardsPerGame: ["DefYardsPerGame", "defYardsPerGame"],
  defPassYardsPerGame: ["DefPassYardsPerGame", "defPassYardsPerGame"],
  defRushYardsPerGame: ["DefRushYardsPerGame", "defRushYardsPerGame"],
  defSacks: ["DefSacks", "defSacks"],
  turnoverTakeaways: ["TurnoverTakeaways", "turnoverTakeaways"],
  turnoverGiveaways: ["TurnoverGiveaways", "turnoverGiveaways"],
  turnoverDiff: ["TurnoverDiff", "turnoverDiff"],
} as const;

/** Live GET /v1/player-stats keys (read live keys first, then fall back to legacy aliases). */
export const LIVE_PLAYER_STAT_KEYS = {
  gamesPlayed: ["gamesPlayed", "games_played"],
  passYards: ["passYards", "passingYards", "pass_yards"],
  passAttempts: ["passAttempts", "pass_attempts"],
  passCompletion: ["passCompletion", "passCompletions", "pass_completions"],
  passTD: ["passTD", "passTDs", "passingTDs", "pass_td"],
  passINT: ["passINT", "passInts", "passINTs", "pass_int"],
  passerRating: ["passerRating", "passer_rating"],
  passYardsPerAttempt: ["passYardsPerAttempt", "pass_yards_per_attempt"],
  rushYards: ["rushYards", "rushingYards", "rush_yards"],
  rushAttempts: ["rushAttempts", "rush_attempts"],
  rushTD: ["rushTD", "rushTDs", "rushingTDs", "rush_td"],
  receivingYards: ["receivingYards", "recYards", "receiving_yards"],
  receiveReceptions: ["receiveReceptions", "receptions", "rec"],
  receiveTouchdowns: ["receiveTouchdowns", "recTDs", "recTD", "receivingTDs"],
  defenseTacklesForLoss: ["defenseTacklesForLoss", "defTacklesForLoss", "tfl"],
  defenseSacks: ["defenseSacks", "defSacks", "sacks"],
  defenseInterceptions: ["defenseInterceptions", "defenseInts", "defenseINTs", "defInts"],
} as const;

export function readNumericStat(
  stats: Record<string, number> | null | undefined,
  keys: readonly string[],
): number | null {
  if (!stats || typeof stats !== "object") return null;
  for (const key of keys) {
    const val = stats[key];
    if (typeof val === "number" && Number.isFinite(val)) {
      return val;
    }
  }
  return null;
}
