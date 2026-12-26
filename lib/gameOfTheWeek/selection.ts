import { formatGranularWeekLabel } from "@/lib/season/labels";

/**
 * Pure Game of the Week selection.
 *
 * Order, deterministic:
 * 1. Coach vs coach. Closest Elo gap wins, then the closest line, then the lowest game key.
 * 2. Ranked member vs ranked opponent. Best combined poll rank wins, then the closest line, then the lowest game key.
 * 3. Highest stakes member game: Record Book stakes, rivalry, top 25 involvement and closeness.
 * The sync account is never a coach.
 */

export type GameOfTheWeekTier = "coach_vs_coach" | "ranked_vs_ranked" | "member_game";

export interface GotwSideInput {
  teamKey: number;
  teamName: string;
  /** League member id, or null for CPU and the sync account. */
  memberUserId: number | null;
  coachName: string | null;
  rank: number | null;
  elo: number | null;
  record: string | null;
  score: number | null;
}

export interface GotwCandidateInput {
  gameKey: number;
  weekIndex: number;
  played: boolean;
  home: GotwSideInput;
  away: GotwSideInput;
  spreadHome: number | null;
  recordStakes: number;
  rivalry: boolean;
}

export interface GotwSelection {
  gameKey: number;
  tier: GameOfTheWeekTier;
  reason: string;
}

export function weekLabelFor(weekIndex: number): string {
  return formatGranularWeekLabel(weekIndex);
}

function isMember(side: GotwSideInput): boolean {
  return side.memberUserId !== null;
}

function isRanked(rank: number | null): boolean {
  return typeof rank === "number" && rank >= 1 && rank <= 25;
}

function sideLabel(side: GotwSideInput): string {
  const rank = isRanked(side.rank) ? "No. " + side.rank + " " : "";
  return side.coachName ? side.coachName + "'s " + rank + side.teamName : rank + side.teamName;
}

export function matchupLabel(game: Pick<GotwCandidateInput, "home" | "away">): string {
  return sideLabel(game.away) + " at " + sideLabel(game.home);
}

function spreadGap(game: GotwCandidateInput): number {
  return game.spreadHome === null || !Number.isFinite(game.spreadHome) ? 99 : Math.abs(game.spreadHome);
}

function eloGap(game: GotwCandidateInput): number {
  if (game.home.elo === null || game.away.elo === null) return 9999;
  return Math.abs(game.home.elo - game.away.elo);
}

function rankSum(game: GotwCandidateInput): number {
  return (game.home.rank ?? 30) + (game.away.rank ?? 30);
}

export function stakesScore(game: GotwCandidateInput): number {
  let score = game.recordStakes * 3;
  if (game.rivalry) score += 2;
  if (isRanked(game.home.rank)) score += 2 + (26 - (game.home.rank ?? 25)) / 25;
  if (isRanked(game.away.rank)) score += 2 + (26 - (game.away.rank ?? 25)) / 25;
  const memberRanked = (isMember(game.home) && isRanked(game.home.rank)) || (isMember(game.away) && isRanked(game.away.rank));
  if (memberRanked) score += 1;
  score += Math.max(0, 1 - spreadGap(game) / 30);
  return Number(score.toFixed(4));
}

export function classifyTier(game: GotwCandidateInput): GameOfTheWeekTier | null {
  const homeMember = isMember(game.home);
  const awayMember = isMember(game.away);
  if (!homeMember && !awayMember) return null;
  if (homeMember && awayMember) return "coach_vs_coach";
  if (isRanked(game.home.rank) && isRanked(game.away.rank)) return "ranked_vs_ranked";
  return "member_game";
}

function buildReason(game: GotwCandidateInput, tier: GameOfTheWeekTier): string {
  const label = matchupLabel(game);
  if (tier === "coach_vs_coach") {
    if (game.home.elo !== null && game.away.elo !== null) {
      const gap = Math.round(eloGap(game));
      return "Coach vs coach: " + label + ", the closest coach matchup this week with a " + gap + " point Elo gap.";
    }
    if (game.spreadHome !== null) {
      return "Coach vs coach: " + label + ", the closest coach matchup this week with a " + spreadGap(game).toFixed(1) + " point line.";
    }
    return "Coach vs coach: " + label + ".";
  }
  if (tier === "ranked_vs_ranked") {
    return "No coach vs coach game this week. " + label + " is the best ranked vs ranked member game.";
  }
  const bits: string[] = [];
  if (game.recordStakes > 0) bits.push("Record Book stakes");
  if (game.rivalry) bits.push("a rivalry");
  if (isRanked(game.home.rank) || isRanked(game.away.rank)) bits.push("a top 25 team");
  const tail = bits.length > 0 ? " with " + bits.join(", ") : "";
  return "No coach vs coach or ranked vs ranked game this week. " + label + " is the highest stakes member game" + tail + ".";
}

export function selectGameOfTheWeek(games: readonly GotwCandidateInput[]): GotwSelection | null {
  const tiered = games
    .map((game) => ({ game, tier: classifyTier(game) }))
    .filter((x): x is { game: GotwCandidateInput; tier: GameOfTheWeekTier } => x.tier !== null);
  if (tiered.length === 0) return null;

  const pvp = tiered.filter((x) => x.tier === "coach_vs_coach");
  if (pvp.length > 0) {
    const sorted = [...pvp].sort(
      (a, b) => eloGap(a.game) - eloGap(b.game) || spreadGap(a.game) - spreadGap(b.game) || a.game.gameKey - b.game.gameKey,
    );
    return { gameKey: sorted[0].game.gameKey, tier: "coach_vs_coach", reason: buildReason(sorted[0].game, "coach_vs_coach") };
  }

  const ranked = tiered.filter((x) => x.tier === "ranked_vs_ranked");
  if (ranked.length > 0) {
    const sorted = [...ranked].sort(
      (a, b) => rankSum(a.game) - rankSum(b.game) || spreadGap(a.game) - spreadGap(b.game) || a.game.gameKey - b.game.gameKey,
    );
    return { gameKey: sorted[0].game.gameKey, tier: "ranked_vs_ranked", reason: buildReason(sorted[0].game, "ranked_vs_ranked") };
  }

  const sorted = [...tiered].sort(
    (a, b) => stakesScore(b.game) - stakesScore(a.game) || a.game.gameKey - b.game.gameKey,
  );
  return { gameKey: sorted[0].game.gameKey, tier: "member_game", reason: buildReason(sorted[0].game, "member_game") };
}

export interface GotwRowLike {
  gameKey: number;
  autoGameKey: number | null;
  commissionerOverride: boolean;
}

export type OverrideDecision =
  | { ok: true; gameKey: number; clear: boolean }
  | { ok: false; status: 400; error: string };

/** Validates a Commissioner override. Passing null clears the override and restores the automatic pick. */
export function resolveOverride(
  requestedGameKey: number | null,
  candidateGameKeys: readonly number[],
): OverrideDecision {
  if (requestedGameKey === null) return { ok: true, gameKey: 0, clear: true };
  if (!Number.isSafeInteger(requestedGameKey) || requestedGameKey <= 0) {
    return { ok: false, status: 400, error: "Provide a valid game key." };
  }
  if (!candidateGameKeys.includes(requestedGameKey)) {
    return { ok: false, status: 400, error: "That game is not a league member game in this week." };
  }
  return { ok: true, gameKey: requestedGameKey, clear: false };
}

/** Applies an automatic pick to an existing row without disturbing a Commissioner override. */
export function nextAutoState(
  existing: GotwRowLike | null,
  auto: GotwSelection,
): { gameKey: number; autoGameKey: number; keepOverride: boolean } {
  if (existing?.commissionerOverride) {
    return { gameKey: existing.gameKey, autoGameKey: auto.gameKey, keepOverride: true };
  }
  return { gameKey: auto.gameKey, autoGameKey: auto.gameKey, keepOverride: false };
}
