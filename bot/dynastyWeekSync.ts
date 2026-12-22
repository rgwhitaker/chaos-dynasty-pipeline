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
    .replace(yearPrefix, "");
  const numberedWeek = label.match(/^(?:wk\.?|week)\s*(\d+)$/i);
  if (numberedWeek) {
    const apiWeekNumber = Number(numberedWeek[1]);
    // API period labels start at 1; the game's regular-season weeks start at 0.
    const gameWeekNumber = Math.max(0, apiWeekNumber - 1);
    const gameWeekIndex = findWeekIndexByName(`Week ${gameWeekNumber}`);
    return gameWeekIndex >= 0 ? gameWeekIndex : undefined;
  }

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

export async function syncDynastyWeekFromSnapshot(
  _client: Client,
  snapshot: { response: MembersResponse },
): Promise<void> {
  const { response } = snapshot;
  const weekNumber = getWeekIndexFromApiPeriod(response.period);
  if (weekNumber === undefined) {
    logWarn(
      `Dynasty API period "${response.period.season_text}" does not match the season schedule; ` +
        "the calendar was not changed.",
    );
    return;
  }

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
