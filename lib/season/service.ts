import { isValidWeekIndex } from "@/lib/weekSchedule";
import { resolveWeekCursorPure } from "./cursor";
import { apiPeriodToScheduleIndex, formatInGameWeekLabel, parsePeriodKey } from "./labels";
import { classifySeasonPhase, isPlayableWeek, stageIndexForScheduleIndex } from "./phase";
import type { SeasonRepository } from "./repository";
import { resolveSeasonScopeList } from "./scope";
import { classifyTransition } from "./stateMachine";
import type {
  ActiveSeasonContext,
  AdvanceSeasonOptions,
  DynastyCalendarOverrideSnapshot,
  EffectiveDeadlineLike,
  IncomingApiSnapshot,
  ResolvedSeasonScope,
  ResolvedWeekCursor,
  SeasonContext,
  SeasonContextService,
  SeasonScope,
  SeasonSummary,
  SeasonSurface,
  SeasonTransitionEvent,
  SeasonTransitionResult,
  SurfaceReceiptStatus,
  WeekCursorInput,
} from "./types";

/**
 * Rollout feature flag (Section 6): defaults to false until each step is verified.
 */
export function isSeasonContextReadsEnabled(): boolean {
  return typeof process !== "undefined" && process.env.SEASON_CONTEXT_READS_ENABLED === "true";
}

export interface CreateSeasonContextServiceOptions {
  repository: SeasonRepository;
  resolveEffectiveDeadline?: (
    override: DynastyCalendarOverrideSnapshot,
    isGameWeek: boolean,
  ) => EffectiveDeadlineLike;
  onTransition?: (event: SeasonTransitionEvent) => Promise<void> | void;
  revalidate?: (tags: string[]) => Promise<void> | void;
  logger?: { warn?: (message: string) => void };
}

function defaultResolveDeadline(override: DynastyCalendarOverrideSnapshot | null): EffectiveDeadlineLike {
  if (!override) return { kind: "none" };
  if (override.overridePaused) return { kind: "paused" };
  if (override.deadline) {
    return {
      kind: "deadline",
      iso: override.deadline,
      source: override.overrideDeadlineSet ? "commissioner" : "calendar",
    };
  }
  return { kind: "none" };
}

const MAX_STALE_RETRIES = 2;

export function createSeasonContextService(
  options: CreateSeasonContextServiceOptions,
): SeasonContextService {
  const { repository } = options;
  let loggedMissingPointer = false;

  async function getActiveSeasonContext(dynastyId: string): Promise<ActiveSeasonContext> {
    const [pointer, override] = await Promise.all([
      repository.getStatePointer(dynastyId),
      repository.getDynastyCalendarOverride(dynastyId),
    ]);

    if (pointer) {
      const seasonRow = await repository.getSeason(dynastyId, pointer.activeSeasonYear);
      const effectiveWeekIndex =
        override?.overrideActive && isValidWeekIndex(override.currentWeek)
          ? override.currentWeek
          : pointer.activeWeekIndex;
      const effectiveStageIndex = stageIndexForScheduleIndex(effectiveWeekIndex);
      const effectiveLabel = formatInGameWeekLabel(effectiveWeekIndex);
      const effectivePhase = classifySeasonPhase(effectiveStageIndex, effectiveWeekIndex);
      const playable = isPlayableWeek(effectiveWeekIndex);
      const apiWeekIndex = pointer.apiSeasonText
        ? (apiPeriodToScheduleIndex(pointer.activeSeasonYear, pointer.apiSeasonText) ?? pointer.activeWeekIndex)
        : pointer.activeWeekIndex;

      const effectiveDeadline =
        override && options.resolveEffectiveDeadline
          ? options.resolveEffectiveDeadline(override, playable)
          : defaultResolveDeadline(override);

      return {
        dynastyId,
        leagueId: pointer.leagueId ?? seasonRow?.leagueId ?? null,
        seasonYear: pointer.activeSeasonYear,
        seasonNumber: seasonRow?.seasonNumber ?? 1,
        status: seasonRow?.status ?? "active",
        startedAt: seasonRow?.startedAt ?? null,
        completedAt: seasonRow?.completedAt ?? null,
        championTeamId: seasonRow?.championTeamId ?? null,
        championTeamName: seasonRow?.championTeamName ?? null,
        championCoachName: seasonRow?.championCoachName ?? null,
        stageIndex: effectiveStageIndex,
        weekIndex: effectiveWeekIndex,
        apiWeekIndex,
        weekLabel: effectiveLabel,
        phase: effectivePhase,
        isPlayableWeek: playable,
        isOverridden: Boolean(override?.overrideActive),
        isPaused: Boolean(override?.overridePaused),
        apiPeriodKey: pointer.apiPeriodKey,
        apiPeriodId: pointer.apiPeriodId,
        apiSeasonText: pointer.apiSeasonText,
        apiAdvanceDeadline: pointer.apiAdvanceDeadline,
        effectiveDeadline,
        lastResolved: pointer.lastResolved,
        lastSyncedAt: pointer.lastSyncedAt,
        lastTransitionId: pointer.lastTransitionId,
      };
    }

    /* Fallback when pointer row does not yet exist: parse dynasty_state.api_period_key (never wall clock or hardcoded year). */
    if (!loggedMissingPointer) {
      loggedMissingPointer = true;
      options.logger?.warn?.(
        `dynasty_season_state pointer missing for "${dynastyId}"; falling back to dynasty_state.api_period_key.`,
      );
    }

    const parsedKey = parsePeriodKey(override?.apiPeriodKey);
    const seasons = await repository.listSeasons(dynastyId);
    const latestSeason = seasons[0];
    const seasonYear = parsedKey?.season ?? latestSeason?.seasonYear;
    if (seasonYear === undefined) {
      throw new Error(`No active season context available for dynasty "${dynastyId}".`);
    }

    const weekIndex = override && isValidWeekIndex(override.currentWeek) ? override.currentWeek : 0;
    const stageIndex = stageIndexForScheduleIndex(weekIndex);
    const phase = classifySeasonPhase(stageIndex, weekIndex);
    const playable = isPlayableWeek(weekIndex);
    const effectiveDeadline =
      override && options.resolveEffectiveDeadline
        ? options.resolveEffectiveDeadline(override, playable)
        : defaultResolveDeadline(override);

    return {
      dynastyId,
      leagueId: parsedKey?.leagueId ?? latestSeason?.leagueId ?? null,
      seasonYear,
      seasonNumber: latestSeason?.seasonYear === seasonYear ? latestSeason.seasonNumber : 1,
      status: "active",
      startedAt: latestSeason?.startedAt ?? null,
      completedAt: null,
      championTeamId: null,
      championTeamName: null,
      championCoachName: null,
      stageIndex,
      weekIndex,
      apiWeekIndex: weekIndex,
      weekLabel: formatInGameWeekLabel(weekIndex),
      phase,
      isPlayableWeek: playable,
      isOverridden: Boolean(override?.overrideActive),
      isPaused: Boolean(override?.overridePaused),
      apiPeriodKey: override?.apiPeriodKey ?? null,
      apiPeriodId: parsedKey?.periodId ?? null,
      apiSeasonText: null,
      apiAdvanceDeadline: override?.deadline ?? null,
      effectiveDeadline,
      lastResolved: true,
      lastSyncedAt: new Date().toISOString(),
      lastTransitionId: null,
    };
  }

  async function getSeasonContext(dynastyId: string, seasonYear: number): Promise<SeasonContext | null> {
    const season = await repository.getSeason(dynastyId, seasonYear);
    if (!season) return null;

    const transitions = await repository.listTransitions(dynastyId, { seasonYear });
    const seenMap = new Map<number, { weekIndex: number; stageIndex: number; label: string; phase: ActiveSeasonContext["phase"] }>();
    for (const t of transitions) {
      if (t.status !== "accepted") continue;
      if (!seenMap.has(t.toWeekIndex)) {
        seenMap.set(t.toWeekIndex, {
          weekIndex: t.toWeekIndex,
          stageIndex: t.toStageIndex,
          label: formatInGameWeekLabel(t.toWeekIndex),
          phase: classifySeasonPhase(t.toStageIndex, t.toWeekIndex),
        });
      }
    }
    const weeksSeen = [...seenMap.values()].sort((a, b) => a.weekIndex - b.weekIndex);

    return {
      dynastyId: season.dynastyId,
      leagueId: season.leagueId,
      seasonYear: season.seasonYear,
      seasonNumber: season.seasonNumber,
      status: season.status,
      startedAt: season.startedAt,
      completedAt: season.completedAt,
      championTeamId: season.championTeamId ?? null,
      championTeamName: season.championTeamName,
      championCoachName: season.championCoachName,
      weeksSeen,
      finalEloSnapshot: season.finalEloSnapshot,
      summary: season.summary,
    };
  }

  async function listSeasons(dynastyId: string): Promise<SeasonSummary[]> {
    return repository.listSeasons(dynastyId);
  }

  async function resolveWeekCursor(
    dynastyId: string,
    cursor: WeekCursorInput = "current",
  ): Promise<ResolvedWeekCursor> {
    const [active, seasons, transitions] = await Promise.all([
      getActiveSeasonContext(dynastyId),
      repository.listSeasons(dynastyId),
      repository.listTransitions(dynastyId, { limit: 50 }),
    ]);
    return resolveWeekCursorPure({ active, seasons, transitions }, cursor);
  }

  async function resolveSeasonScope(
    dynastyId: string,
    scope: SeasonScope,
  ): Promise<ResolvedSeasonScope> {
    const [active, seasons] = await Promise.all([
      getActiveSeasonContext(dynastyId),
      repository.listSeasons(dynastyId),
    ]);
    return resolveSeasonScopeList(scope, active.seasonYear, seasons);
  }

  async function advanceSeasonState(
    dynastyId: string,
    incoming: IncomingApiSnapshot,
    advanceOptions: AdvanceSeasonOptions = {},
  ): Promise<SeasonTransitionResult> {
    for (let attempt = 0; attempt < MAX_STALE_RETRIES; attempt++) {
      const previous = await repository.getStatePointer(dynastyId);
      const decision = classifyTransition(dynastyId, previous, incoming, advanceOptions);

      if (!decision.shouldPersistTransition || !decision.dbType) {
        if (previous) {
          await repository.touchLastSynced(dynastyId, incoming.observedAt);
        }
        return {
          changed: false,
          outcome: decision.outcome,
          transitionId: null,
          event: null,
        };
      }

      const closeSeason =
        decision.isSeasonRollover && advanceOptions.closeSeasonPayload
          ? {
              champion_team_id: advanceOptions.closeSeasonPayload.championTeamId ?? null,
              champion_team_name: advanceOptions.closeSeasonPayload.championTeamName ?? null,
              champion_coach_name: advanceOptions.closeSeasonPayload.championCoachName ?? null,
              final_elo_snapshot_json: advanceOptions.closeSeasonPayload.finalEloSnapshotJson ?? null,
              summary_json: advanceOptions.closeSeasonPayload.summaryJson ?? {},
            }
          : null;

      const openSeason =
        decision.isSeasonRollover || decision.outcome === "initial_sync"
          ? {
              ...(decision.skippedSeasons.length > 0
                ? { skipped_seasons: decision.skippedSeasons }
                : {}),
            }
          : null;

      const rpc = await repository.applyTransition({
        dynastyId,
        leagueId: incoming.leagueId,
        transition: {
          transition_type: decision.dbType,
          status: decision.status,
          from_season_year: decision.from?.seasonYear ?? null,
          from_stage_index: decision.from?.stageIndex ?? null,
          from_week_index: decision.from?.weekIndex ?? null,
          to_season_year: decision.to.seasonYear,
          to_stage_index: decision.to.stageIndex,
          to_week_index: decision.to.weekIndex,
          from_label: decision.from?.label ?? null,
          to_label: decision.to.label,
          skipped_week_indexes: decision.skippedWeekIndexes,
          source: decision.source,
          actor_discord_id: advanceOptions.actorDiscordId ?? null,
          reason: decision.reason,
          idempotency_key: decision.idempotencyKey,
        },
        closeSeason,
        openSeason,
        state: {
          active_season_year: decision.to.seasonYear,
          active_stage_index: decision.to.stageIndex,
          active_week_index: decision.to.weekIndex,
          in_game_week_label: decision.to.label,
          phase: decision.to.phase,
          is_playable_week: decision.to.isPlayable,
          api_period_key: decision.apiPeriodKey,
          api_period_id: incoming.period.id,
          api_season_text: incoming.period.season_text,
          api_advance_deadline: incoming.apiDeadline,
          last_resolved: decision.lastResolved,
          last_synced_at: incoming.observedAt,
        },
      });

      if (rpc.stale) {
        continue;
      }

      if (!rpc.changed || rpc.transitionId === null) {
        return {
          changed: false,
          outcome: decision.outcome,
          transitionId: rpc.transitionId,
          event: null,
        };
      }

      const event: SeasonTransitionEvent | null = decision.shouldEmitEvent
        ? {
            transitionId: rpc.transitionId,
            dynastyId,
            leagueId: incoming.leagueId,
            type: decision.outcome,
            from: decision.from,
            to: {
              seasonYear: decision.to.seasonYear,
              stageIndex: decision.to.stageIndex,
              weekIndex: decision.to.weekIndex,
              label: decision.to.label,
              phase: decision.to.phase,
            },
            skippedWeekIndexes: decision.skippedWeekIndexes,
            isSeasonRollover: decision.isSeasonRollover,
            idempotencyKey: decision.idempotencyKey,
          }
        : null;

      if (event) {
        if (options.onTransition) {
          await options.onTransition(event);
        }
        if (options.revalidate) {
          const tags = ["season:active", `season:${event.to.seasonYear}`, "seasons:list"];
          if (event.isSeasonRollover && event.from) {
            tags.push(`season:${event.from.seasonYear}`);
          }
          await options.revalidate(tags);
        }
      }

      return {
        changed: true,
        outcome: decision.outcome,
        transitionId: rpc.transitionId,
        event,
      };
    }

    return {
      changed: false,
      outcome: "stale_retry_exhausted",
      transitionId: null,
      event: null,
    };
  }

  async function markSurfaceProcessed(
    transitionId: number,
    surface: SeasonSurface,
    result: SurfaceReceiptStatus,
    detail?: string,
  ): Promise<void> {
    await repository.markSurfaceProcessed(transitionId, surface, {
      result,
      ...(detail ? { detail } : {}),
      processedAt: new Date().toISOString(),
    });
  }

  return {
    getActiveSeasonContext,
    getSeasonContext,
    listSeasons,
    resolveWeekCursor,
    resolveSeasonScope,
    advanceSeasonState,
    markSurfaceProcessed,
  };
}
