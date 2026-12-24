import { isValidWeekIndex, LAST_WEEK_INDEX } from "@/lib/weekSchedule";
import { formatInGameWeekLabel } from "./labels";
import { classifySeasonPhase, stageIndexForScheduleIndex } from "./phase";
import type {
  ActiveSeasonContext,
  ResolvedWeekCursor,
  SeasonSummary,
  SeasonTransitionRecord,
  WeekCursorInput,
} from "./types";

export interface ResolveWeekCursorDeps {
  active: ActiveSeasonContext;
  seasons: readonly SeasonSummary[];
  transitions: readonly SeasonTransitionRecord[];
}

function seasonNumberFor(seasons: readonly SeasonSummary[], seasonYear: number, fallback: number): number {
  return seasons.find((s) => s.seasonYear === seasonYear)?.seasonNumber ?? fallback;
}

/**
 * Pure week cursor resolver supporting "current", "previous", "next", and explicit tuples.
 * "previous" reads accepted transitions (skipping rejected/observed) and crosses season boundaries cleanly.
 * "next" never wraps silently past the end of the season.
 */
export function resolveWeekCursorPure(
  deps: ResolveWeekCursorDeps,
  cursor: WeekCursorInput = "current",
): ResolvedWeekCursor {
  const { active, seasons, transitions } = deps;

  if (cursor === "current") {
    return {
      seasonYear: active.seasonYear,
      seasonNumber: active.seasonNumber,
      stageIndex: active.stageIndex,
      weekIndex: active.weekIndex,
      label: active.weekLabel,
      phase: active.phase,
      isActiveSeason: true,
      isCurrentWeek: true,
      crossedSeasonBoundary: false,
    };
  }

  if (cursor === "next") {
    if (active.weekIndex >= LAST_WEEK_INDEX) {
      return {
        seasonYear: active.seasonYear,
        seasonNumber: active.seasonNumber,
        stageIndex: active.stageIndex,
        weekIndex: active.weekIndex,
        label: active.weekLabel,
        phase: active.phase,
        isActiveSeason: true,
        isCurrentWeek: true,
        crossedSeasonBoundary: false,
        atEndOfSeason: true,
      };
    }
    const nextWeekIndex = active.weekIndex + 1;
    const nextStageIndex = stageIndexForScheduleIndex(nextWeekIndex);
    return {
      seasonYear: active.seasonYear,
      seasonNumber: active.seasonNumber,
      stageIndex: nextStageIndex,
      weekIndex: nextWeekIndex,
      label: formatInGameWeekLabel(nextWeekIndex),
      phase: classifySeasonPhase(nextStageIndex, nextWeekIndex),
      isActiveSeason: true,
      isCurrentWeek: false,
      crossedSeasonBoundary: false,
      atEndOfSeason: false,
    };
  }

  if (cursor === "previous") {
    const acceptedDesc = [...transitions]
      .filter((t) => t.status === "accepted")
      .sort((a, b) => b.id - a.id);

    const latestWithFrom = acceptedDesc.find(
      (t) =>
        t.fromSeasonYear !== null &&
        t.fromWeekIndex !== null &&
        !(t.fromSeasonYear === active.seasonYear && t.fromWeekIndex === active.weekIndex),
    );

    if (latestWithFrom && latestWithFrom.fromSeasonYear !== null && latestWithFrom.fromWeekIndex !== null) {
      const prevSeasonYear = latestWithFrom.fromSeasonYear;
      const prevWeekIndex = latestWithFrom.fromWeekIndex;
      const prevStageIndex = latestWithFrom.fromStageIndex ?? stageIndexForScheduleIndex(prevWeekIndex);
      return {
        seasonYear: prevSeasonYear,
        seasonNumber: seasonNumberFor(seasons, prevSeasonYear, active.seasonNumber),
        stageIndex: prevStageIndex,
        weekIndex: prevWeekIndex,
        label: formatInGameWeekLabel(prevWeekIndex),
        phase: classifySeasonPhase(prevStageIndex, prevWeekIndex),
        isActiveSeason: prevSeasonYear === active.seasonYear,
        isCurrentWeek: false,
        crossedSeasonBoundary: prevSeasonYear !== active.seasonYear,
      };
    }

    if (active.weekIndex > 0) {
      const prevWeekIndex = active.weekIndex - 1;
      const prevStageIndex = stageIndexForScheduleIndex(prevWeekIndex);
      return {
        seasonYear: active.seasonYear,
        seasonNumber: active.seasonNumber,
        stageIndex: prevStageIndex,
        weekIndex: prevWeekIndex,
        label: formatInGameWeekLabel(prevWeekIndex),
        phase: classifySeasonPhase(prevStageIndex, prevWeekIndex),
        isActiveSeason: true,
        isCurrentWeek: false,
        crossedSeasonBoundary: false,
      };
    }

    const priorCompleted = [...seasons]
      .filter((s) => s.seasonYear < active.seasonYear && s.status === "completed")
      .sort((a, b) => b.seasonYear - a.seasonYear)[0];

    if (priorCompleted) {
      const prevWeekIndex = LAST_WEEK_INDEX;
      const prevStageIndex = stageIndexForScheduleIndex(prevWeekIndex);
      return {
        seasonYear: priorCompleted.seasonYear,
        seasonNumber: priorCompleted.seasonNumber,
        stageIndex: prevStageIndex,
        weekIndex: prevWeekIndex,
        label: formatInGameWeekLabel(prevWeekIndex),
        phase: classifySeasonPhase(prevStageIndex, prevWeekIndex),
        isActiveSeason: false,
        isCurrentWeek: false,
        crossedSeasonBoundary: true,
      };
    }

    return {
      seasonYear: active.seasonYear,
      seasonNumber: active.seasonNumber,
      stageIndex: active.stageIndex,
      weekIndex: active.weekIndex,
      label: active.weekLabel,
      phase: active.phase,
      isActiveSeason: true,
      isCurrentWeek: true,
      crossedSeasonBoundary: false,
    };
  }

  /* Explicit historical or targeted cursor */
  if (!isValidWeekIndex(cursor.weekIndex)) {
    throw new RangeError(`Invalid weekIndex ${cursor.weekIndex}: outside WEEK_SCHEDULE range.`);
  }
  const derivedStage = stageIndexForScheduleIndex(cursor.weekIndex);
  if ("stageIndex" in cursor && cursor.stageIndex !== derivedStage) {
    throw new Error(
      `Mismatched stageIndex ${cursor.stageIndex} for weekIndex ${cursor.weekIndex} (expected ${derivedStage}).`,
    );
  }
  const isActiveSeason = cursor.seasonYear === active.seasonYear;
  return {
    seasonYear: cursor.seasonYear,
    seasonNumber: seasonNumberFor(seasons, cursor.seasonYear, active.seasonNumber),
    stageIndex: derivedStage,
    weekIndex: cursor.weekIndex,
    label: formatInGameWeekLabel(cursor.weekIndex),
    phase: classifySeasonPhase(derivedStage, cursor.weekIndex),
    isActiveSeason,
    isCurrentWeek: isActiveSeason && cursor.weekIndex === active.weekIndex,
    crossedSeasonBoundary: !isActiveSeason,
  };
}
