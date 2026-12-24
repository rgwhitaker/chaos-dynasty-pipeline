import { isValidWeekIndex, LAST_WEEK_INDEX } from "@/lib/weekSchedule";
import { apiPeriodToScheduleIndex, formatInGameWeekLabel } from "./labels";
import { classifySeasonPhase, isPlayableWeek, stageIndexForScheduleIndex } from "./phase";
import type {
  AdvanceSeasonOptions,
  IncomingApiSnapshot,
  SeasonPhase,
  SeasonStatePointer,
  SeasonTransitionDbType,
  SeasonTransitionOutcome,
  SeasonTransitionStatus,
} from "./types";

export interface TransitionDecision {
  outcome: SeasonTransitionOutcome;
  dbType: SeasonTransitionDbType | null;
  status: SeasonTransitionStatus;
  shouldPersistTransition: boolean;
  shouldEmitEvent: boolean;
  isSeasonRollover: boolean;
  source: "api_sync" | "commissioner" | "backfill";
  reason: string | null;
  apiPeriodKey: string;
  idempotencyKey: string;
  from: {
    seasonYear: number;
    stageIndex: number;
    weekIndex: number;
    label: string;
  } | null;
  to: {
    seasonYear: number;
    stageIndex: number;
    weekIndex: number;
    label: string;
    phase: SeasonPhase;
    isPlayable: boolean;
  };
  skippedWeekIndexes: number[];
  skippedSeasons: number[];
  lastResolved: boolean;
}

export function buildApiPeriodKey(leagueId: number, season: number, periodId: number): string {
  return `${leagueId}:${season}:${periodId}`;
}

export function buildTransitionIdempotencyKey(
  dynastyId: string,
  apiPeriodKey: string,
  effectiveWeekIndex: number,
  outcome: SeasonTransitionOutcome,
): string {
  return `${dynastyId}:${apiPeriodKey}:${effectiveWeekIndex}:${outcome}`;
}

function rangeExclusive(start: number, end: number): number[] {
  const out: number[] = [];
  for (let i = start + 1; i < end; i++) {
    out.push(i);
  }
  return out;
}

/**
 * Pure transition classifier implementing Section 4.2 and 4.3 rules.
 */
export function classifyTransition(
  dynastyId: string,
  previous: SeasonStatePointer | null,
  incoming: IncomingApiSnapshot,
  options: AdvanceSeasonOptions = {},
): TransitionDecision {
  const apiPeriodKey = buildApiPeriodKey(incoming.leagueId, incoming.period.season, incoming.period.id);
  const incomingApiWeekIndex = apiPeriodToScheduleIndex(incoming.period.season, incoming.period.season_text);
  const incomingSeason = incoming.period.season;

  const fromTuple = previous
    ? {
        seasonYear: previous.activeSeasonYear,
        stageIndex: previous.activeStageIndex,
        weekIndex: previous.activeWeekIndex,
        label: previous.inGameWeekLabel,
      }
    : null;

  /* Rule 2: Unmatched API label (e.g. bare "POST Wk 2") */
  if (incomingApiWeekIndex === undefined) {
    const fallbackWeek = previous ? previous.activeWeekIndex : (isValidWeekIndex(incoming.effectiveWeekIndex) ? incoming.effectiveWeekIndex : 0);
    const fallbackStage = stageIndexForScheduleIndex(fallbackWeek);
    const outcome: SeasonTransitionOutcome = "unresolved_label";
    return {
      outcome,
      dbType: "unresolved_label",
      status: "observed",
      shouldPersistTransition: true,
      shouldEmitEvent: false,
      isSeasonRollover: false,
      source: "api_sync",
      reason: `Unmatched API period label: ${incoming.period.season_text}`,
      apiPeriodKey,
      idempotencyKey: buildTransitionIdempotencyKey(dynastyId, apiPeriodKey, fallbackWeek, outcome),
      from: fromTuple,
      to: {
        seasonYear: previous ? previous.activeSeasonYear : incomingSeason,
        stageIndex: fallbackStage,
        weekIndex: fallbackWeek,
        label: previous ? previous.inGameWeekLabel : formatInGameWeekLabel(fallbackWeek),
        phase: classifySeasonPhase(fallbackStage, fallbackWeek),
        isPlayable: isPlayableWeek(fallbackWeek),
      },
      skippedWeekIndexes: [],
      skippedSeasons: [],
      lastResolved: false,
    };
  }

  const effectiveWeek =
    incoming.overrideActive && isValidWeekIndex(incoming.effectiveWeekIndex)
      ? incoming.effectiveWeekIndex
      : incomingApiWeekIndex;
  const targetStage = stageIndexForScheduleIndex(effectiveWeek);
  const targetLabel = formatInGameWeekLabel(effectiveWeek);
  const targetPhase = classifySeasonPhase(targetStage, effectiveWeek);
  const targetPlayable = isPlayableWeek(effectiveWeek);

  /* Rule 1: No pointer row yet -> initial_sync */
  if (!previous) {
    const outcome: SeasonTransitionOutcome = "initial_sync";
    return {
      outcome,
      dbType: "initial_sync",
      status: "accepted",
      shouldPersistTransition: true,
      shouldEmitEvent: false,
      isSeasonRollover: false,
      source: "api_sync",
      reason: options.reason ?? null,
      apiPeriodKey,
      idempotencyKey: buildTransitionIdempotencyKey(dynastyId, apiPeriodKey, effectiveWeek, outcome),
      from: null,
      to: {
        seasonYear: incomingSeason,
        stageIndex: targetStage,
        weekIndex: effectiveWeek,
        label: targetLabel,
        phase: targetPhase,
        isPlayable: targetPlayable,
      },
      skippedWeekIndexes: [],
      skippedSeasons: [],
      lastResolved: true,
    };
  }

  /* Rules 3 & 4: Backwards season regression */
  if (incomingSeason < previous.activeSeasonYear) {
    if (!options.forceReset) {
      const outcome: SeasonTransitionOutcome = "regression_rejected";
      return {
        outcome,
        dbType: "regression_rejected",
        status: "rejected",
        shouldPersistTransition: true,
        shouldEmitEvent: false,
        isSeasonRollover: false,
        source: "api_sync",
        reason:
          options.reason ??
          `Rejected backwards season regression from ${previous.activeSeasonYear} to ${incomingSeason}`,
        apiPeriodKey,
        idempotencyKey: buildTransitionIdempotencyKey(dynastyId, apiPeriodKey, effectiveWeek, outcome),
        from: fromTuple,
        to: {
          seasonYear: incomingSeason,
          stageIndex: targetStage,
          weekIndex: effectiveWeek,
          label: targetLabel,
          phase: targetPhase,
          isPlayable: targetPlayable,
        },
        skippedWeekIndexes: [],
        skippedSeasons: [],
        lastResolved: previous.lastResolved,
      };
    }

    const outcome: SeasonTransitionOutcome = "commissioner_force_reset";
    return {
      outcome,
      dbType: "commissioner_force_reset",
      status: "accepted",
      shouldPersistTransition: true,
      shouldEmitEvent: true,
      isSeasonRollover: false,
      source: "commissioner",
      reason: options.reason ?? "Commissioner force reset",
      apiPeriodKey,
      idempotencyKey: buildTransitionIdempotencyKey(dynastyId, apiPeriodKey, effectiveWeek, outcome),
      from: fromTuple,
      to: {
        seasonYear: incomingSeason,
        stageIndex: targetStage,
        weekIndex: effectiveWeek,
        label: targetLabel,
        phase: targetPhase,
        isPlayable: targetPlayable,
      },
      skippedWeekIndexes: [],
      skippedSeasons: [],
      lastResolved: true,
    };
  }

  /* Rules 10 & 11: Season rollover (checked BEFORE same-week no-op so Preseason -> Preseason rolls over!) */
  if (incomingSeason > previous.activeSeasonYear) {
    const outcome: SeasonTransitionOutcome = "season_rollover";
    const skippedSeasons: number[] = [];
    for (let yr = previous.activeSeasonYear + 1; yr < incomingSeason; yr++) {
      skippedSeasons.push(yr);
    }

    const skippedWeekIndexes: number[] = [];
    for (let idx = previous.activeWeekIndex + 1; idx <= LAST_WEEK_INDEX; idx++) {
      skippedWeekIndexes.push(idx);
    }
    for (let idx = 0; idx < effectiveWeek; idx++) {
      skippedWeekIndexes.push(idx);
    }

    const reason =
      skippedSeasons.length > 0
        ? `Skipped seasons: ${skippedSeasons.join(", ")}`
        : (options.reason ?? null);

    return {
      outcome,
      dbType: "season_rollover",
      status: "accepted",
      shouldPersistTransition: true,
      shouldEmitEvent: true,
      isSeasonRollover: true,
      source: "api_sync",
      reason,
      apiPeriodKey,
      idempotencyKey: buildTransitionIdempotencyKey(dynastyId, apiPeriodKey, effectiveWeek, outcome),
      from: fromTuple,
      to: {
        seasonYear: incomingSeason,
        stageIndex: targetStage,
        weekIndex: effectiveWeek,
        label: targetLabel,
        phase: targetPhase,
        isPlayable: targetPlayable,
      },
      skippedWeekIndexes,
      skippedSeasons,
      lastResolved: true,
    };
  }

  /* Same season from here onward. */
  const previousApiWeekIndex = previous.apiSeasonText
    ? (apiPeriodToScheduleIndex(previous.activeSeasonYear, previous.apiSeasonText) ?? previous.activeWeekIndex)
    : previous.activeWeekIndex;

  /* Rule 5: Same season, same API week index, same effective week -> no_op */
  if (incomingApiWeekIndex === previousApiWeekIndex && effectiveWeek === previous.activeWeekIndex) {
    const outcome: SeasonTransitionOutcome = "no_op";
    return {
      outcome,
      dbType: null,
      status: "accepted",
      shouldPersistTransition: false,
      shouldEmitEvent: false,
      isSeasonRollover: false,
      source: "api_sync",
      reason: null,
      apiPeriodKey,
      idempotencyKey: buildTransitionIdempotencyKey(dynastyId, apiPeriodKey, effectiveWeek, outcome),
      from: fromTuple,
      to: {
        seasonYear: incomingSeason,
        stageIndex: targetStage,
        weekIndex: effectiveWeek,
        label: targetLabel,
        phase: targetPhase,
        isPlayable: targetPlayable,
      },
      skippedWeekIndexes: [],
      skippedSeasons: [],
      lastResolved: true,
    };
  }

  /* Rule 6: Same season, same API week index, effective week differs due to Commissioner override */
  if (incomingApiWeekIndex === previousApiWeekIndex && incoming.overrideActive) {
    const outcome: SeasonTransitionOutcome = "commissioner_week_change";
    return {
      outcome,
      dbType: "commissioner_week_change",
      status: "accepted",
      shouldPersistTransition: true,
      shouldEmitEvent: true,
      isSeasonRollover: false,
      source: "commissioner",
      reason: options.reason ?? "Commissioner week override",
      apiPeriodKey,
      idempotencyKey: buildTransitionIdempotencyKey(dynastyId, apiPeriodKey, effectiveWeek, outcome),
      from: fromTuple,
      to: {
        seasonYear: incomingSeason,
        stageIndex: targetStage,
        weekIndex: effectiveWeek,
        label: targetLabel,
        phase: targetPhase,
        isPlayable: targetPlayable,
      },
      skippedWeekIndexes: [],
      skippedSeasons: [],
      lastResolved: true,
    };
  }

  /* Rule 7 & 8: Forward movement within the same season */
  if (effectiveWeek > previous.activeWeekIndex) {
    const skippedWeekIndexes = rangeExclusive(previous.activeWeekIndex, effectiveWeek);
    const stageChanged = targetStage !== previous.activeStageIndex;
    const outcome: SeasonTransitionOutcome = stageChanged
      ? "stage_change"
      : skippedWeekIndexes.length > 0
        ? "week_skip"
        : "week_advance";

    return {
      outcome,
      dbType: outcome,
      status: "accepted",
      shouldPersistTransition: true,
      shouldEmitEvent: true,
      isSeasonRollover: false,
      source: "api_sync",
      reason: options.reason ?? null,
      apiPeriodKey,
      idempotencyKey: buildTransitionIdempotencyKey(dynastyId, apiPeriodKey, effectiveWeek, outcome),
      from: fromTuple,
      to: {
        seasonYear: incomingSeason,
        stageIndex: targetStage,
        weekIndex: effectiveWeek,
        label: targetLabel,
        phase: targetPhase,
        isPlayable: targetPlayable,
      },
      skippedWeekIndexes,
      skippedSeasons: [],
      lastResolved: true,
    };
  }

  /* Rule 9: Same season, incoming week index < previous, API period key changed, no override -> API correction */
  if (apiPeriodKey !== previous.apiPeriodKey && !incoming.overrideActive) {
    const stageChanged = targetStage !== previous.activeStageIndex;
    const outcome: SeasonTransitionOutcome = stageChanged ? "stage_change" : "week_advance";
    return {
      outcome,
      dbType: outcome,
      status: "accepted",
      shouldPersistTransition: true,
      shouldEmitEvent: true,
      isSeasonRollover: false,
      source: "api_sync",
      reason: options.reason ?? "api_correction",
      apiPeriodKey,
      idempotencyKey: buildTransitionIdempotencyKey(dynastyId, apiPeriodKey, effectiveWeek, outcome),
      from: fromTuple,
      to: {
        seasonYear: incomingSeason,
        stageIndex: targetStage,
        weekIndex: effectiveWeek,
        label: targetLabel,
        phase: targetPhase,
        isPlayable: targetPlayable,
      },
      skippedWeekIndexes: [],
      skippedSeasons: [],
      lastResolved: true,
    };
  }

  /* Fallback no_op */
  const outcome: SeasonTransitionOutcome = "no_op";
  return {
    outcome,
    dbType: null,
    status: "accepted",
    shouldPersistTransition: false,
    shouldEmitEvent: false,
    isSeasonRollover: false,
    source: "api_sync",
    reason: null,
    apiPeriodKey,
    idempotencyKey: buildTransitionIdempotencyKey(dynastyId, apiPeriodKey, effectiveWeek, outcome),
    from: fromTuple,
    to: {
      seasonYear: incomingSeason,
      stageIndex: targetStage,
      weekIndex: effectiveWeek,
      label: targetLabel,
      phase: targetPhase,
      isPlayable: targetPlayable,
    },
    skippedWeekIndexes: [],
    skippedSeasons: [],
    lastResolved: true,
  };
}
