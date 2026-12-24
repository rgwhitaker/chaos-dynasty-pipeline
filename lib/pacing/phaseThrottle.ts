import { getSharedWeeklyXpostCap } from "@/lib/blitzRoom/xposts";
import type { SeasonPhase } from "@/lib/season/types";

export type ThrottleMode = "full" | "minimal";

export interface PhaseThrottlePolicy {
  mode: ThrottleMode;
  postAdvanceCard: true;
  updateStatusCard: true;
  blitzEpisode: boolean;
  maxHighlightDrops: number;
  allowMarquee: boolean;
}

/**
 * Playable game weeks are Week 0 (index 1) through CFP / Bowl games (index 22).
 * Preseason (0) and Offseason (23..30) have no scheduled games to require during readiness checks.
 */
export function isPlayableWeek(weekIndex: number): boolean {
  return Number.isInteger(weekIndex) && weekIndex >= 1 && weekIndex <= 22;
}

export function resolvePhaseThrottlePolicy(
  phase: SeasonPhase,
  weekIndex: number,
): PhaseThrottlePolicy {
  if (
    phase === "regular" ||
    phase === "conference_championship" ||
    phase === "bowl_cfp"
  ) {
    /* Apply Blitz offseason guard consistently if weekIndex is outside playable bounds. */
    const blitzAllowed = weekIndex >= 1 && weekIndex <= 22;
    return {
      mode: "full",
      postAdvanceCard: true,
      updateStatusCard: true,
      blitzEpisode: blitzAllowed,
      maxHighlightDrops: getSharedWeeklyXpostCap(weekIndex),
      allowMarquee: true,
    };
  }

  return {
    mode: "minimal",
    postAdvanceCard: true,
    updateStatusCard: true,
    blitzEpisode: false,
    maxHighlightDrops: 0,
    allowMarquee: true,
  };
}
