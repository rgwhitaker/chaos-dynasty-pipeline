import type {
  SeasonContextService,
  SeasonSurface,
  SeasonTransitionEvent,
  SeasonTransitionRecord,
} from "./types";

export type SeasonTransitionListener = (
  event: SeasonTransitionEvent,
) => Promise<"ok" | "skipped" | void>;

export const LISTENER_RETRY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * In-process event dispatcher for SeasonTransitionEvents.
 * Checks processed_surfaces before executing and records receipts via markSurfaceProcessed.
 */
export class SeasonTransitionDispatcher {
  private readonly listeners = new Map<SeasonSurface, SeasonTransitionListener>();

  register(surface: SeasonSurface, listener: SeasonTransitionListener): void {
    this.listeners.set(surface, listener);
  }

  async dispatch(
    service: Pick<SeasonContextService, "markSurfaceProcessed">,
    event: SeasonTransitionEvent,
    existingReceipts: Record<string, { result: string }> = {},
  ): Promise<void> {
    for (const [surface, listener] of this.listeners.entries()) {
      const prior = existingReceipts[surface];
      if (prior && (prior.result === "ok" || prior.result === "skipped")) {
        continue;
      }
      try {
        const outcome = (await listener(event)) ?? "ok";
        await service.markSurfaceProcessed(event.transitionId, surface, outcome);
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        await service.markSurfaceProcessed(event.transitionId, surface, "failed", detail);
      }
    }
  }

  /**
   * Retry listeners that failed on accepted transitions newer than 7 days.
   */
  async retryRecentFailures(
    service: Pick<SeasonContextService, "markSurfaceProcessed">,
    recentTransitions: readonly SeasonTransitionRecord[],
    nowMs: number = Date.now(),
  ): Promise<void> {
    for (const record of recentTransitions) {
      if (record.status !== "accepted") continue;
      const detectedMs = Date.parse(record.detectedAt);
      if (!Number.isFinite(detectedMs) || nowMs - detectedMs > LISTENER_RETRY_WINDOW_MS) {
        continue;
      }
      const hasFailed = Object.values(record.processedSurfaces).some((r) => r.result === "failed");
      if (!hasFailed) continue;

      const event: SeasonTransitionEvent = {
        transitionId: record.id,
        dynastyId: record.dynastyId,
        leagueId: record.leagueId,
        type: record.transitionType,
        from:
          record.fromSeasonYear !== null && record.fromWeekIndex !== null
            ? {
                seasonYear: record.fromSeasonYear,
                stageIndex: record.fromStageIndex ?? 0,
                weekIndex: record.fromWeekIndex,
                label: record.fromLabel ?? "",
              }
            : null,
        to: {
          seasonYear: record.toSeasonYear,
          stageIndex: record.toStageIndex,
          weekIndex: record.toWeekIndex,
          label: record.toLabel,
          phase: "regular",
        },
        skippedWeekIndexes: record.skippedWeekIndexes,
        isSeasonRollover: record.transitionType === "season_rollover",
        idempotencyKey: record.idempotencyKey,
      };
      await this.dispatch(service, event, record.processedSurfaces);
    }
  }
}
