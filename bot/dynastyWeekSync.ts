import type { Client } from "discord.js";
import type { MembersResponse } from "cfb27-dynasty";
import { logBot, logWarn } from "@/bot/logger";
import { getReadyStore } from "@/bot/store/readyStore";
import { findWeekIndexByName, getWeekName } from "@/lib/weekSchedule";

export function getWeekIndexFromApiPeriod(
  period: MembersResponse["period"],
): number | undefined {
  const yearPrefix = new RegExp(`^${period.season}\\s*[-:]?\\s*`, "i");
  const label = period.season_text
    .trim()
    .replace(yearPrefix, "")
    .trim()
    .replace(/\s+/g, " ");

  // 1. Preseason: "PRE", "PRE Wk N", "Preseason", "Pre-Season", etc.
  if (/^pre(?:season|[-\s]?season)?(?:\s*(?:wk\.?|week)\s*\d+)?$/i.test(label)) {
    const preseasonIndex = findWeekIndexByName("Preseason");
    return preseasonIndex >= 0 ? preseasonIndex : undefined;
  }

  // 2. Regular season with a prefix: "REG Wk N", "REG Week N", "Regular Season Wk N", etc.
  const regularSeasonWeek = label.match(
    /^(?:reg(?:ular)?(?:\s*season)?)\s*[-:]?\s*(?:wk\.?|week)\s*(\d+)$/i,
  );
  if (regularSeasonWeek) {
    const apiWeekNumber = Number(regularSeasonWeek[1]);
    // API period labels start at 1; the game's regular-season weeks start at 0.
    const gameWeekNumber = Math.max(0, apiWeekNumber - 1);
    const gameWeekIndex = findWeekIndexByName(`Week ${gameWeekNumber}`);
    return gameWeekIndex >= 0 ? gameWeekIndex : undefined;
  }

  // 3. Conference championship variants.
  if (
    /^(?:(?:post|postseason|post-season)\s+)?(?:conference\s+champ(?:ionship)?s?|conf\.?\s+champ(?:ionship)?s?|ccg)$/i.test(
      label,
    )
  ) {
    const ccgIndex = findWeekIndexByName("Conference Championships");
    return ccgIndex >= 0 ? ccgIndex : undefined;
  }

  // 4. National championship variants.
  if (
    /^(?:(?:post|postseason)\s+)?(?:national\s+champ(?:ionship)?|ncg|natty)$/i.test(label)
  ) {
    const ncgIndex = findWeekIndexByName("National Championship");
    return ncgIndex >= 0 ? ncgIndex : undefined;
  }

  // 5. Named bowl weeks (Bowl Week 1-3).
  const bowlWeek = label.match(
    /^(?:(?:post|postseason)\s+)?bowls?\s*(?:wk\.?|week)?\s*([1-3])$/i,
  );
  if (bowlWeek) {
    const bowlIndex = findWeekIndexByName(`Bowl Week ${bowlWeek[1]}`);
    return bowlIndex >= 0 ? bowlIndex : undefined;
  }

  // 6. Numbered weeks: "Wk N" / "Week N".
  const numberedWeek = label.match(/^(?:wk\.?|week)\s*(\d+)$/i);
  if (numberedWeek) {
    const apiWeekNumber = Number(numberedWeek[1]);
    // API period labels start at 1; the game's regular-season weeks start at 0.
    const gameWeekNumber = Math.max(0, apiWeekNumber - 1);
    const gameWeekIndex = findWeekIndexByName(`Week ${gameWeekNumber}`);
    return gameWeekIndex >= 0 ? gameWeekIndex : undefined;
  }

  // 7. Exact schedule name. Bare "POST Wk N" / "Postseason Week N" labels are intentionally
  // left unmatched because POST numbering is unverified (CCG vs bowl/playoff indexing) and
  // guessing would corrupt the calendar, deadlines, and early-advance checks.
  const exactMatch = findWeekIndexByName(label);
  return exactMatch >= 0 ? exactMatch : undefined;
}

export function getApiPeriodDisplayName(period: MembersResponse["period"]): string {
  const weekIndex = getWeekIndexFromApiPeriod(period);
  return weekIndex === undefined ? period.season_text : getWeekName(weekIndex);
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

  logBot(
    `Dynasty API period changed to "${response.period.season_text}"; ` +
      `synchronized the calendar to ${result.weekState.weekName}.`,
  );
}
