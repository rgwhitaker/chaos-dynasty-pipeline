import { getLeagueConfig } from "@/bot/config";
import type { DynastyStatusSnapshot } from "@/bot/dynastyStatus";
import { getDynastyStatusSnapshot } from "@/bot/dynastyStatus";
import { resolveEffectiveDeadline } from "@/bot/effectiveDeadline";
import { logBot, logError, logWarn } from "@/bot/logger";
import { getBlitzMemoryStore } from "@/bot/store/blitzMemoryStore";
import { getReadyStore } from "@/bot/store/readyStore";
import {
  createSeasonContextService,
  InMemorySeasonRepository,
  isSeasonContextReadsEnabled,
  SeasonTransitionDispatcher,
  SupabaseSeasonRepository,
  type SeasonContextService,
  type SeasonRepository,
  type SeasonTransitionEvent,
  type SeasonTransitionResult,
} from "@/lib/season";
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
 * Dual-write season context sync called right after syncDynastyWeekFromSnapshot.
 * Records season transitions and performs a shadow parity check against dynasty_state.current_week.
 */
export async function syncSeasonContextFromSnapshot(
  snapshot: DynastyStatusSnapshot,
): Promise<SeasonTransitionResult> {
  const dynastyId = getLeagueConfig().dynastyId;
  const service = getSeasonContextService();
  const weekState = await getReadyStore().getWeekState();

  const result = await service.advanceSeasonState(dynastyId, {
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
  });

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
