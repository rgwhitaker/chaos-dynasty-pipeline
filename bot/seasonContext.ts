import { getLeagueConfig } from "@/bot/config";
import type { DynastyStatusSnapshot } from "@/bot/dynastyStatus";
import { getDynastyStatusSnapshot } from "@/bot/dynastyStatus";
import { resolveEffectiveDeadline } from "@/bot/effectiveDeadline";
import { logBot, logError, logWarn } from "@/bot/logger";
import { getSeasonArchiveStore, prepareSeasonCloseAndArchive } from "@/bot/periodSnapshots";
import { getBlitzMemoryStore } from "@/bot/store/blitzMemoryStore";
import { getEloStore } from "@/bot/store/eloStore";
import { getReadyStore } from "@/bot/store/readyStore";
import { getRecordBookStore } from "@/bot/store/recordBookStore";
import {
  createSeasonContextService,
  ELO_OFFSEASON_REVERSION,
  InMemorySeasonRepository,
  isSeasonContextReadsEnabled,
  SeasonTransitionDispatcher,
  SupabaseSeasonRepository,
  type CloseSeasonPayload,
  type SeasonContextService,
  type SeasonRepository,
  type SeasonTransitionEvent,
  type SeasonTransitionResult,
} from "@/lib/season";
import { queueHallOfFameProposalsForSeasonClose } from "@/lib/hof/rollover";
import { syncCoachTenures } from "@/lib/coaches/tenureSync";
import { getSupabaseServiceClient, hasSupabaseServiceCredentials } from "@/lib/supabase/service";

const globalForSeason = globalThis as typeof globalThis & {
  seasonContextService?: SeasonContextService;
  seasonRepository?: SeasonRepository;
  seasonDispatcher?: SeasonTransitionDispatcher;
};

export function getSeasonTransitionDispatcher(): SeasonTransitionDispatcher {
  if (!globalForSeason.seasonDispatcher) {
    const dispatcher = new SeasonTransitionDispatcher();

    dispatcher.register("blitz_room", async (event: SeasonTransitionEvent) => {
      if (!event.isSeasonRollover || !event.from) {
        return "skipped";
      }
      await getBlitzMemoryStore().applySeasonRolloverCarryover({
        dynastyId: event.dynastyId,
        fromSeasonYear: event.from.seasonYear,
        toSeasonYear: event.to.seasonYear,
      });
      return "ok";
    });

    dispatcher.register("record_book", async (event: SeasonTransitionEvent) => {
      if (!event.isSeasonRollover || !event.from) {
        return "skipped";
      }
      if (event.leagueId) {
        await getRecordBookStore().getSyncState(event.leagueId);
      }
      logBot(
        `Record Book rollover listener completed: Season ${event.from.seasonYear} to ${event.to.seasonYear}.`,
      );
      return "ok";
    });

    dispatcher.register("elo", async (event: SeasonTransitionEvent) => {
      if (!event.isSeasonRollover || !event.from) {
        return "skipped";
      }
      if (event.leagueId) {
        await getEloStore().loadRankings(event.leagueId);
      }
      logBot(
        `Elo rollover listener completed (reversion=${ELO_OFFSEASON_REVERSION}): Season ${event.from.seasonYear} to ${event.to.seasonYear}.`,
      );
      return "ok";
    });

    dispatcher.register("website", async (event: SeasonTransitionEvent) => {
      if (!event.isSeasonRollover || !event.from) {
        return "skipped";
      }
      /* Ensure the immutable season archive exists for the outgoing season as a safety net. */
      const existing = await getSeasonArchiveStore().getSeasonArchive(
        event.dynastyId,
        event.from.seasonYear,
      );
      if (!existing && event.leagueId) {
        await prepareSeasonCloseAndArchive({
          dynastyId: event.dynastyId,
          leagueId: event.leagueId,
          outgoingSeasonYear: event.from.seasonYear,
          seasonNumber: null,
          finalPeriodKey: null,
        });
      }
      logBot(
        `Website rollover listener completed: Season ${event.from.seasonYear} archived and Season ${event.to.seasonYear} active.`,
      );
      return "ok";
    });

    dispatcher.register("bot", async (event: SeasonTransitionEvent) => {
      if (!event.isSeasonRollover || !event.from) {
        return "skipped";
      }
      logBot(
        `Bot rollover listener completed: Season ${event.from.seasonYear} closed, Season ${event.to.seasonYear} (${event.to.label}) active.`,
      );
      return "ok";
    });

    dispatcher.register("hall_of_fame", async (event: SeasonTransitionEvent) => {
      if (!event.isSeasonRollover || !event.from) {
        return "skipped";
      }
      /* Proposals read the closing season's tenures first, then tenures roll forward to the new season. */
      const res = await queueHallOfFameProposalsForSeasonClose({
        dynastyId: event.dynastyId,
        leagueId: event.leagueId,
        closingSeasonYear: event.from.seasonYear,
      });
      try {
        const tenureSync = await syncCoachTenures({
          seasonYear: event.to.seasonYear,
          dynastyId: event.dynastyId,
          rollover: true,
        });
        logBot(
          "Coach tenure sync at rollover: " + tenureSync.openedTenures + " opened, " + tenureSync.closedTenures + " closed, " + tenureSync.createdCoaches + " new coach(es).",
        );
      } catch (error) {
        logError("Coach tenure sync at season rollover failed", error);
      }
      logBot(
        `Hall of Fame rollover listener queued ${res.inserted} proposal(s) (skipped ${res.skipped}) for Season ${event.from.seasonYear}.`,
      );
      return "ok";
    });

    globalForSeason.seasonDispatcher = dispatcher;
  }
  return globalForSeason.seasonDispatcher;
}

export function getSeasonRepository(): SeasonRepository {
  if (!globalForSeason.seasonRepository) {
    globalForSeason.seasonRepository = hasSupabaseServiceCredentials()
      ? new SupabaseSeasonRepository(getSupabaseServiceClient())
      : new InMemorySeasonRepository();
  }
  return globalForSeason.seasonRepository;
}

export function getSeasonContextService(): SeasonContextService {
  if (!globalForSeason.seasonContextService) {
    const repository = getSeasonRepository();
    const dispatcher = getSeasonTransitionDispatcher();
    const service = createSeasonContextService({
      repository,
      resolveEffectiveDeadline: (override, isGameWeek) =>
        resolveEffectiveDeadline({
          week: {
            isGameWeek,
            deadline: override.deadline ?? undefined,
            overrideActive: override.overrideActive,
            overridePaused: override.overridePaused,
            overrideDeadlineSet: override.overrideDeadlineSet,
          },
        }),
      onTransition: async (event) => {
        await dispatcher.dispatch(service, event);
      },
      logger: {
        warn: (msg) => logWarn(msg),
      },
    });
    globalForSeason.seasonContextService = service;
  }
  return globalForSeason.seasonContextService;
}

/**
 * Retry any rollover or transition listeners that failed within the 7-day retry window.
 */
export async function retryRecentSeasonTransitionFailures(
  dynastyId: string = getLeagueConfig().dynastyId,
): Promise<void> {
  if (!hasSupabaseServiceCredentials()) return;
  const repository = getSeasonRepository();
  const service = getSeasonContextService();
  const dispatcher = getSeasonTransitionDispatcher();
  const recent = await repository.listTransitions(dynastyId, { limit: 25 });
  await dispatcher.retryRecentFailures(service, recent);
}

/**
 * Dual-write season context sync called right after syncDynastyWeekFromSnapshot.
 * Records season transitions, builds closeSeasonPayload and immutable archive on rollover,
 * and performs a shadow parity check against dynasty_state.current_week.
 */
export async function syncSeasonContextFromSnapshot(
  snapshot: DynastyStatusSnapshot,
): Promise<SeasonTransitionResult> {
  const dynastyId = getLeagueConfig().dynastyId;
  const service = getSeasonContextService();
  const repository = getSeasonRepository();
  const weekState = await getReadyStore().getWeekState();

  let closeSeasonPayload: CloseSeasonPayload | undefined;
  try {
    const previous = await repository.getStatePointer(dynastyId);
    if (previous && snapshot.response.period.season > previous.activeSeasonYear) {
      const seasons = await repository.listSeasons(dynastyId).catch(() => []);
      const outgoing = seasons.find((s) => s.seasonYear === previous.activeSeasonYear);
      closeSeasonPayload = await prepareSeasonCloseAndArchive({
        dynastyId,
        leagueId: snapshot.response.league_id,
        outgoingSeasonYear: previous.activeSeasonYear,
        seasonNumber: outgoing?.seasonNumber ?? null,
        finalPeriodKey: previous.apiPeriodKey ?? null,
      });
    }
  } catch (error) {
    logError("Failed to prepare season close payload before rollover", error);
  }

  const result = await service.advanceSeasonState(
    dynastyId,
    {
      leagueId: snapshot.response.league_id,
      period: {
        id: snapshot.response.period.id,
        season: snapshot.response.period.season,
        season_text: snapshot.response.period.season_text,
      },
      effectiveWeekIndex: weekState.weekNumber,
      apiDeadline: weekState.deadline ?? null,
      overrideActive: Boolean(weekState.overrideActive),
      observedAt: snapshot.pulledAt,
    },
    closeSeasonPayload ? { closeSeasonPayload } : undefined,
  );

  if (result.changed && result.event) {
    logBot(
      `Season context transition (${result.outcome}): Season ${result.event.to.seasonYear} ${result.event.to.label}.`,
    );
  }

  /* Shadow parity check: compare dynasty_season_state.active_week_index with dynasty_state.current_week. */
  try {
    const active = await service.getActiveSeasonContext(dynastyId);
    if (active.weekIndex !== weekState.weekNumber) {
      logWarn(
        `Season context shadow mismatch for "${dynastyId}": season_state.weekIndex=${active.weekIndex} vs dynasty_state.current_week=${weekState.weekNumber}.`,
      );
    }
  } catch (error) {
    logError("Season context shadow check failed", error);
  }

  return result;
}

/**
 * Resolve the active season year without ever falling back to new Date().getFullYear() or a hardcoded year.
 */
export async function resolveActiveSeasonYear(
  dynastyId: string = getLeagueConfig().dynastyId,
  fallbackSeason?: number,
): Promise<number> {
  if (isSeasonContextReadsEnabled() || hasSupabaseServiceCredentials()) {
    try {
      const ctx = await getSeasonContextService().getActiveSeasonContext(dynastyId);
      return ctx.seasonYear;
    } catch {
      /* Fall through to live snapshot or explicit fallback. */
    }
  }

  if (typeof fallbackSeason === "number" && Number.isInteger(fallbackSeason)) {
    return fallbackSeason;
  }

  try {
    const snapshot = await getDynastyStatusSnapshot({ cacheMaxAgeMs: 60_000, timeoutMs: 8_000 });
    return snapshot.response.period.season;
  } catch {
    /* Last resort: check seasons list from repository if populated. */
    const seasons = await getSeasonContextService().listSeasons(dynastyId).catch(() => []);
    if (seasons.length > 0) {
      return seasons[0].seasonYear;
    }
    throw new Error(`Unable to resolve active season year for dynasty "${dynastyId}".`);
  }
}
