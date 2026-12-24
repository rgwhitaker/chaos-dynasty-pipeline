/** Used only when neither dynasty_seasons nor the active season gives a valid year. */
export const DYNASTY_START_FALLBACK_YEAR = 2026;

function toIntegerYear(value: unknown): number | undefined {
  if (typeof value === "number") {
    return Number.isInteger(value) ? value : undefined;
  }
  if (typeof value === "string" && /^\d{4}$/.test(value.trim())) {
    return Number(value.trim());
  }
  return undefined;
}

function isValidSeasonYear(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1000 && value <= 9999;
}

/**
 * True only when the year is a known integer season at or after the dynasty start.
 * Missing, null, non numeric, and pre dynasty years all return false.
 */
export function isDynastySeasonYear(year: unknown, dynastyStartYear: number): boolean {
  const n = toIntegerYear(year);
  return n !== undefined && Number.isInteger(dynastyStartYear) && n >= dynastyStartYear;
}

export interface ResolveDynastyStartYearDeps {
  listSeasons?: (dynastyId: string) => Promise<ReadonlyArray<{ seasonYear: unknown }>>;
  dynastyId?: string;
}

/**
 * Earliest dynasty_seasons year for the configured dynasty. The floor never moves
 * past the active season, and falls back to the active season (or 2026) when the
 * season list is empty or cannot be read.
 */
export async function resolveDynastyStartYear(
  currentSeason: number,
  deps?: ResolveDynastyStartYearDeps,
): Promise<number> {
  const fallback = isValidSeasonYear(currentSeason) ? currentSeason : DYNASTY_START_FALLBACK_YEAR;
  try {
    /* Loaded lazily so pure Record Book compute stays free of bot and database modules */
    const dynastyId = deps?.dynastyId ?? (await import("@/bot/config")).getLeagueConfig().dynastyId;
    const seasons = deps?.listSeasons
      ? await deps.listSeasons(dynastyId)
      : await (await import("@/bot/seasonContext")).getSeasonContextService().listSeasons(dynastyId);
    const years = (seasons ?? [])
      .map((s) => s?.seasonYear)
      .filter((y): y is number => isValidSeasonYear(y));
    if (years.length === 0) return fallback;
    const earliest = Math.min(...years);
    return isValidSeasonYear(currentSeason) ? Math.min(earliest, currentSeason) : earliest;
  } catch {
    return fallback;
  }
}
