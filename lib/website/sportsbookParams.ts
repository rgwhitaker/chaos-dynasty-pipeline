import { parseSeasonScopeParam } from "@/lib/season/scope";
import type { SeasonSummary } from "@/lib/season/types";

export type RawParam = string | string[] | undefined;

/** Normalize a possibly repeated query parameter to its first non blank string. */
export function firstParam(value: RawParam): string | undefined {
  if (Array.isArray(value)) return value.find((v) => typeof v === "string" && v.trim() !== "");
  return typeof value === "string" ? value : undefined;
}

export interface ResolvedSportsbookScope {
  seasonYear: number;
  isActiveSeason: boolean;
  warning?: string;
  note?: string;
}

/**
 * Resolve the season scope for /sportsbook. all_time and unknown values fall
 * back to the active season; a 4 digit year is honored when the seasons list
 * is empty (same fallback as the Blitz Room archive page).
 */
export function resolveSportsbookScope(
  rawSeason: RawParam,
  seasons: readonly SeasonSummary[],
  activeSeasonYear: number,
): ResolvedSportsbookScope {
  const seasonParam = firstParam(rawSeason);
  const parsed = parseSeasonScopeParam(seasonParam, seasons);
  const trimmed = seasonParam?.trim() ?? "";

  if (parsed.scope.mode === "season") {
    const year = parsed.scope.seasonYear;
    return { seasonYear: year, isActiveSeason: year === activeSeasonYear, warning: parsed.warning };
  }

  if (parsed.scope.mode === "all_time") {
    return {
      seasonYear: activeSeasonYear,
      isActiveSeason: true,
      note: "Showing the current season.",
    };
  }

  if (/^\d{4}$/.test(trimmed) && seasons.length === 0) {
    const year = Number(trimmed);
    return { seasonYear: year, isActiveSeason: year === activeSeasonYear };
  }

  return { seasonYear: activeSeasonYear, isActiveSeason: true, warning: parsed.warning };
}

/** Format a UTC instant in America/New_York with an ET suffix, for example "Dec 23, 9:45 PM ET". */
export function formatEtTimestamp(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const dayPeriod = get("dayPeriod").toUpperCase();
  return get("month") + " " + get("day") + ", " + get("hour") + ":" + get("minute") + " " + dayPeriod + " ET";
}
