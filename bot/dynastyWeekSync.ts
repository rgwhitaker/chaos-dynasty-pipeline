import type { Client } from "discord.js";
import type { MembersResponse } from "cfb27-dynasty";
import { logBot, logWarn } from "@/bot/logger";
import { getReadyStore } from "@/bot/store/readyStore";
import {
  apiPeriodToScheduleIndex,
  formatGranularWeekLabel,
  formatGranularWeekLabelFromRaw,
} from "@/lib/season/labels";

export function getWeekIndexFromApiPeriod(
  period: MembersResponse["period"],
): number | undefined {
  return apiPeriodToScheduleIndex(period.season, period.season_text);
}

export function getApiPeriodDisplayName(period: MembersResponse["period"]): string {
  const weekIndex = getWeekIndexFromApiPeriod(period);
  if (weekIndex !== undefined) return formatGranularWeekLabel(weekIndex);
  const raw = period.season_text;
  /* Raw text that mentions a PRE period still maps to the granular index 0 label. */
  if (/pre/i.test(raw)) {
    const mapped = formatGranularWeekLabelFromRaw(raw);
    return /^\d{4}\s+/.test(mapped) || /^preseason(?!\s+setup)/i.test(mapped) ? "Preseason Setup" : mapped;
  }
  return raw;
}

export function getApiPeriodKey(response: MembersResponse): string {
  return `${response.league_id}:${response.period.season}:${response.period.id}`;
}

const globalForWeekSync = globalThis as typeof globalThis & {
  lastUnmatchedApiPeriodText?: string;
};

export async function syncDynastyWeekFromSnapshot(
  _client: Client,
  snapshot: { response: MembersResponse },
): Promise<void> {
  const { response } = snapshot;
  const weekNumber = getWeekIndexFromApiPeriod(response.period);
  if (weekNumber === undefined) {
    // Polls, /status, and dashboard refreshes all sync, so warn once per unmatched label.
    if (globalForWeekSync.lastUnmatchedApiPeriodText !== response.period.season_text) {
      globalForWeekSync.lastUnmatchedApiPeriodText = response.period.season_text;
      logWarn(
        `Dynasty API period "${response.period.season_text}" does not match the season schedule; ` +
          "the calendar was not changed.",
      );
    }
    return;
  }
  globalForWeekSync.lastUnmatchedApiPeriodText = undefined;

  const periodKey = getApiPeriodKey(response);
  const result = await getReadyStore().syncWeekFromApi(periodKey, weekNumber);
  if (result.initialized) {
    logBot(`Initialized the in-bot calendar from Dynasty API period "${response.period.season_text}".`);
    return;
  }
  if (!result.changed) {
    return;
  }
  bumpWebsitePeriodCache();

  logBot(
    `Dynasty API period changed to "${response.period.season_text}"; ` +
      `synchronized the calendar to ${result.weekState.weekName}.`,
  );
}

/*
 * Bumps the website period cache generation without importing the website
 * module, because several bot test loaders reject new static dependencies.
 * Mirrors bumpPeriodCacheGeneration in lib/website/periodCache.ts.
 */
function bumpWebsitePeriodCache(): void {
  const g = globalThis as typeof globalThis & {
    chaosPeriodCache?: { generation: number; entries: Map<string, unknown>; lastGood: Map<string, unknown> };
  };
  if (!g.chaosPeriodCache) {
    g.chaosPeriodCache = { generation: 1, entries: new Map(), lastGood: new Map() };
    return;
  }
  g.chaosPeriodCache.generation += 1;
  g.chaosPeriodCache.entries.clear();
}
