import { findWeekIndexByName, getWeekName } from "@/lib/weekSchedule";
import type { ParsedPeriodLabel } from "./types";

export interface ParsedPeriodKey {
  leagueId: number;
  season: number;
  periodId: number;
}

/**
 * Parse a canonical period_key formatted as "<league_id>:<season>:<period_id>".
 */
export function parsePeriodKey(periodKey: string | null | undefined): ParsedPeriodKey | undefined {
  if (!periodKey) return undefined;
  const parts = periodKey.trim().split(":");
  if (parts.length !== 3) return undefined;
  const [leagueIdText, seasonText, periodIdText] = parts;
  if (!/^\d+$/.test(leagueIdText) || !/^\d+$/.test(seasonText) || !/^\d+$/.test(periodIdText)) {
    return undefined;
  }
  const leagueId = Number(leagueIdText);
  const season = Number(seasonText);
  const periodId = Number(periodIdText);
  if (!Number.isSafeInteger(leagueId) || !Number.isSafeInteger(season) || !Number.isSafeInteger(periodId)) {
    return undefined;
  }
  return { leagueId, season, periodId };
}

/**
 * Canonical schedule index mapper for Dynasty API period labels.
 * API regular-season numbering starts at 1 ("REG Wk 1" / "Wk 1"), which maps
 * to CFB 27 in-game "Week 0" (schedule index 1).
 * Bare "POST Wk N" / "Postseason Week N" labels are intentionally left unmatched.
 */
export function apiPeriodToScheduleIndex(season: number, seasonText: string): number | undefined {
  const yearPrefix = new RegExp(`^${season}\\s*[-:]?\\s*`, "i");
  const label = seasonText
    .trim()
    .replace(yearPrefix, "")
    .trim()
    .replace(/\s+/g, " ");

  if (!label) return undefined;

  /* 1. Preseason: "PRE", "PRE Wk N", "Preseason", "Pre-Season", etc. */
  if (/^pre(?:season|[-\s]?season)?(?:\s*(?:wk\.?|week)\s*\d+)?$/i.test(label)) {
    const preseasonIndex = findWeekIndexByName("Preseason");
    return preseasonIndex >= 0 ? preseasonIndex : undefined;
  }

  /* 2. Regular season with prefix: "REG Wk N", "REG Week N", "Regular Season Wk N", etc. */
  const regularSeasonWeek = label.match(
    /^(?:reg(?:ular)?(?:\s*season)?)\s*[-:]?\s*(?:wk\.?|week)\s*(\d+)$/i,
  );
  if (regularSeasonWeek) {
    const apiWeekNumber = Number(regularSeasonWeek[1]);
    const gameWeekNumber = Math.max(0, apiWeekNumber - 1);
    const gameWeekIndex = findWeekIndexByName(`Week ${gameWeekNumber}`);
    return gameWeekIndex >= 0 ? gameWeekIndex : undefined;
  }

  /* 3. Conference championship variants. */
  if (
    /^(?:(?:post|postseason|post-season)\s+)?(?:conference\s+champ(?:ionship)?s?|conf\.?\s+champ(?:ionship)?s?|ccg)$/i.test(
      label,
    )
  ) {
    const ccgIndex = findWeekIndexByName("Conference Championships");
    return ccgIndex >= 0 ? ccgIndex : undefined;
  }

  /* 4. National championship variants. */
  if (
    /^(?:(?:post|postseason)\s+)?(?:national\s+champ(?:ionship)?|ncg|natty)$/i.test(label)
  ) {
    const ncgIndex = findWeekIndexByName("National Championship");
    return ncgIndex >= 0 ? ncgIndex : undefined;
  }

  /* 5. Named bowl weeks (Bowl Week 1-3). */
  const bowlWeek = label.match(
    /^(?:(?:post|postseason)\s+)?bowls?\s*(?:wk\.?|week)?\s*([1-3])$/i,
  );
  if (bowlWeek) {
    const bowlIndex = findWeekIndexByName(`Bowl Week ${bowlWeek[1]}`);
    return bowlIndex >= 0 ? bowlIndex : undefined;
  }

  /* 6. Numbered weeks: "Wk N" / "Week N". API numbering starts at 1 -> Week 0. */
  const numberedWeek = label.match(/^(?:wk\.?|week)\s*(\d+)$/i);
  if (numberedWeek) {
    const apiWeekNumber = Number(numberedWeek[1]);
    const gameWeekNumber = Math.max(0, apiWeekNumber - 1);
    const gameWeekIndex = findWeekIndexByName(`Week ${gameWeekNumber}`);
    return gameWeekIndex >= 0 ? gameWeekIndex : undefined;
  }

  /* 7. Exact schedule name. Bare "POST Wk N" stays unmatched. */
  const exactMatch = findWeekIndexByName(label);
  return exactMatch >= 0 ? exactMatch : undefined;
}

/**
 * Parse an API period label into its normalized form and resolved schedule index.
 */
export function parseApiPeriodLabel(season: number, seasonText: string): ParsedPeriodLabel {
  const yearPrefix = new RegExp(`^${season}\\s*[-:]?\\s*`, "i");
  const normalizedText = seasonText
    .trim()
    .replace(yearPrefix, "")
    .trim()
    .replace(/\s+/g, " ");
  const weekIndex = apiPeriodToScheduleIndex(season, seasonText);
  return {
    season,
    rawText: seasonText,
    normalizedText,
    weekIndex,
    inGameLabel: weekIndex !== undefined ? getWeekName(weekIndex) : undefined,
    resolved: weekIndex !== undefined,
  };
}

/** Display label for schedule index 0: the PRE period that comes before Week 0. */
export const PRE_WEEK_ZERO_DISPLAY_LABEL = "Preseason Setup";

/**
 * Granular CFB 27 in game display label for a WEEK_SCHEDULE index.
 * Index 0 shows "Preseason Setup"; every other index shows its WEEK_SCHEDULE name.
 */
export function formatGranularWeekLabel(weekIndex: number): string {
  if (weekIndex === 0) return PRE_WEEK_ZERO_DISPLAY_LABEL;
  return getWeekName(weekIndex);
}

/**
 * Canonical in-game week label for a schedule index.
 * Always returns granular CFB 27 in game display labels, never raw API period strings.
 */
export function formatInGameWeekLabel(weekIndex: number): string {
  return formatGranularWeekLabel(weekIndex);
}

/**
 * Canonical raw-string-to-in-game week label formatter used by website, Record Book,
 * and Discord poster wrappers.
 *
 * Rules (locked by Rob):
 * - Preseason ("Preseason", "PRE", "2026 PRE Wk 1", empty) -> "Preseason"
 * - In-game "Week 0" .. "Week 15" stay "Week 0" .. "Week 15"
 * - API strings with "REG Wk N" or bare "Wk N" convert 1-based API numbering to 0-based ("REG Wk 1" -> "Week 0")
 * - Conference Championships, Bowl Week 1-3, National Championship, End of Season Recap, and Offseason names normalize to WEEK_SCHEDULE names.
 */
function formatLegacyInGameWeekLabelFromRaw(
  rawLabel: string | null | undefined,
  fallbackWeek?: number,
): string {
  const trimmed = (rawLabel ?? "").trim().replace(/\s+/g, " ");
  if (!trimmed) {
    if (typeof fallbackWeek === "number" && fallbackWeek >= 0) {
      return `Week ${fallbackWeek}`;
    }
    return "Preseason";
  }

  const stripped = trimmed.replace(/^\d{4}\s*[-:]?\s*/i, "").trim();
  if (!stripped) {
    return typeof fallbackWeek === "number" && fallbackWeek >= 0
      ? `Week ${fallbackWeek}`
      : "Preseason";
  }

  /* Preseason variants */
  if (/^pre(?:season|[-\s]?season)?(?:\s*(?:wk\.?|week)\s*\d+)?$/i.test(stripped)) {
    return "Preseason";
  }

  /* Already in-game "Week N" (0..15) stays "Week N" unless prefixed with a 4-digit year + "REG" */
  const alreadyInGameWeek = stripped.match(/^week\s*(\d+)$/i);
  if (alreadyInGameWeek && !/^\d{4}\s/i.test(trimmed)) {
    const n = Number(alreadyInGameWeek[1]);
    const idx = findWeekIndexByName(`Week ${n}`);
    return idx >= 0 ? getWeekName(idx) : `Week ${n}`;
  }

  /* Regular season with API prefix: "REG Wk 1" -> "Week 0", "REG Wk 5" -> "Week 4" */
  const regMatch = stripped.match(
    /^(?:reg(?:ular)?(?:\s*season)?)\s*[-:]?\s*(?:wk\.?|week)\s*(\d+)$/i,
  );
  if (regMatch) {
    const gameWeek = Math.max(0, Number(regMatch[1]) - 1);
    const idx = findWeekIndexByName(`Week ${gameWeek}`);
    return idx >= 0 ? getWeekName(idx) : `Week ${gameWeek}`;
  }

  /* Year-prefixed or abbreviated API numbered week: "2026 Wk 5" or "Wk 5" -> "Week 4" */
  const apiWkMatch = stripped.match(/^wk\.?\s*(\d+)$/i);
  if (apiWkMatch) {
    const gameWeek = Math.max(0, Number(apiWkMatch[1]) - 1);
    const idx = findWeekIndexByName(`Week ${gameWeek}`);
    return idx >= 0 ? getWeekName(idx) : `Week ${gameWeek}`;
  }

  const yearNumberedWeek = trimmed.match(/^\d{4}\s*[-:]?\s*(?:wk\.?|week)\s*(\d+)$/i);
  if (yearNumberedWeek) {
    const gameWeek = Math.max(0, Number(yearNumberedWeek[1]) - 1);
    const idx = findWeekIndexByName(`Week ${gameWeek}`);
    return idx >= 0 ? getWeekName(idx) : `Week ${gameWeek}`;
  }

  /* Conference Championship */
  if (
    /^(?:(?:post|postseason|post-season)\s+)?(?:conference\s+champ(?:ionship)?s?|conf\.?\s+champ(?:ionship)?s?|ccg)$/i.test(
      stripped,
    )
  ) {
    return "Conference Championships";
  }

  /* National Championship */
  if (
    /^(?:(?:post|postseason)\s+)?(?:national\s+champ(?:ionship)?|ncg|natty)$/i.test(stripped)
  ) {
    return "National Championship";
  }

  /* Bowl Weeks 1-3 */
  const bowlMatch = stripped.match(
    /^(?:(?:post|postseason)\s+)?bowls?\s*(?:wk\.?|week)?\s*([1-3])$/i,
  );
  if (bowlMatch) {
    return `Bowl Week ${bowlMatch[1]}`;
  }

  /* Exact WEEK_SCHEDULE match (End of Season Recap, Players Leaving, Offseason, etc.) */
  const exactIdx = findWeekIndexByName(stripped);
  if (exactIdx >= 0) {
    return getWeekName(exactIdx);
  }

  return stripped;
}

/**
 * Granular display label for any raw label or API period text.
 * Runs the legacy in game formatter, then maps index 0 "Preseason" to "Preseason Setup".
 * Empty input with a numeric fallback index uses that index's granular label.
 */
export function formatGranularWeekLabelFromRaw(
  rawLabel: string | null | undefined,
  fallbackWeekIndex?: number,
): string {
  const trimmed = (rawLabel ?? "").trim();
  if (!trimmed && typeof fallbackWeekIndex === "number" && fallbackWeekIndex >= 0) {
    return formatGranularWeekLabel(fallbackWeekIndex);
  }
  const legacy = formatLegacyInGameWeekLabelFromRaw(rawLabel, undefined);
  if (!trimmed && typeof fallbackWeekIndex !== "number") {
    return PRE_WEEK_ZERO_DISPLAY_LABEL;
  }
  if (/^preseason$/i.test(legacy) || /^preseason\s+(?:wk\.?|week)\s*\d+$/i.test(legacy)) {
    return PRE_WEEK_ZERO_DISPLAY_LABEL;
  }
  if (/^preseason setup$/i.test(legacy)) {
    return PRE_WEEK_ZERO_DISPLAY_LABEL;
  }
  return legacy;
}

/**
 * Canonical raw-string-to-in-game week label formatter used by website, Record Book,
 * and Discord poster wrappers. Returns granular display labels (index 0 is "Preseason Setup").
 */
export function formatInGameWeekLabelFromRaw(
  rawLabel: string | null | undefined,
  fallbackWeek?: number,
): string {
  return formatGranularWeekLabelFromRaw(rawLabel, fallbackWeek);
}
