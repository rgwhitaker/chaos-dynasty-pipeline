import { formatInGameWeekLabel } from "@/lib/season/labels";
import { stageIndexForScheduleIndex } from "@/lib/season/phase";
import type { BlitzMode } from "./types";

/**
 * WEEK_SCHEDULE indices in lib/weekSchedule.ts:
 * 0: Preseason
 * 1..16: Week 0..Week 15
 * 17: Conference Championships
 * 18..20: Bowl Week 1..3
 * 21: National Championship
 * 22: End of Season Recap
 * 23+: Players Leaving / Offseason weeks
 */
export function isOffseasonWeek(weekIndex: number): boolean {
  return weekIndex >= 23;
}

export function isPostseasonWeek(weekIndex: number): boolean {
  return weekIndex >= 17 && weekIndex <= 22;
}

/**
 * Championship or Draft weeks get the elevated 3-card shared #lobby X-post cap.
 */
export function isChampionshipOrDraftWeek(weekIndex: number): boolean {
  return weekIndex === 17 || weekIndex === 21 || weekIndex === 22 || weekIndex >= 23;
}

export function stageIndexForWeek(weekIndex: number): number {
  return stageIndexForScheduleIndex(weekIndex);
}

export function selectBlitzMode(options: {
  weekIndex: number;
  completedPriorGames: number;
  isPilot?: boolean;
}): BlitzMode {
  if (options.isPilot) return "preseason_pilot";
  if (options.weekIndex === 0 || options.completedPriorGames <= 0) {
    return "preseason";
  }
  if (isPostseasonWeek(options.weekIndex)) {
    return "postseason";
  }
  return "regular";
}

export function buildEpisodeKey(options: {
  seasonYear: number;
  stageIndex: number;
  weekIndex: number;
  mode: BlitzMode;
  revision?: number;
  isDryRun?: boolean;
  dryRunId?: string;
}): string {
  if (options.mode === "preseason_pilot") {
    if (options.isDryRun) {
      const suffix = options.dryRunId ?? String(Date.now());
      return options.seasonYear + ":pilot:dry:" + suffix;
    }
    return options.seasonYear + ":pilot:" + (options.revision ?? 1);
  }
  return [
    options.seasonYear,
    options.stageIndex,
    options.weekIndex,
    options.mode,
  ].join(":");
}

export function formatBlitzWeekLabel(weekIndex: number): string {
  return formatInGameWeekLabel(weekIndex);
}
