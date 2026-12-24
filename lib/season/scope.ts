import type {
  ParsedSeasonScopeResult,
  ResolvedSeasonScope,
  SeasonScope,
  SeasonSummary,
} from "./types";

/**
 * Parse a query string or user parameter into a unified SeasonScope.
 * - undefined or "" -> { mode: "active" }
 * - "all" (case-insensitive) -> { mode: "all_time" }
 * - 4-digit year present in seasons -> { mode: "season", seasonYear }
 * - anything else -> { mode: "active" } with warning
 */
export function parseSeasonScopeParam(
  value: string | undefined | null,
  seasons: readonly SeasonSummary[],
): ParsedSeasonScopeResult {
  const raw = (value ?? "").trim();
  if (!raw) {
    return { scope: { mode: "active" } };
  }

  if (raw.toLowerCase() === "all" || raw.toLowerCase() === "all_time") {
    return { scope: { mode: "all_time" } };
  }

  if (/^\d{4}$/.test(raw)) {
    const year = Number(raw);
    const known = seasons.some((s) => s.seasonYear === year);
    if (known) {
      return { scope: { mode: "season", seasonYear: year } };
    }
    return {
      scope: { mode: "active" },
      warning: `Unknown season "${raw}". Showing current season.`,
    };
  }

  return {
    scope: { mode: "active" },
    warning: `Invalid season parameter "${raw}". Showing current season.`,
  };
}

/**
 * Serialize a SeasonScope to a URL query value (?season=...).
 * Returns undefined for active scope (omitted query param).
 */
export function seasonScopeToQuery(scope: SeasonScope): string | undefined {
  if (scope.mode === "active") return undefined;
  if (scope.mode === "all_time") return "all";
  return String(scope.seasonYear);
}

/**
 * Resolve a SeasonScope against the active season and known seasons list.
 */
export function resolveSeasonScopeList(
  scope: SeasonScope,
  activeSeasonYear: number,
  seasons: readonly SeasonSummary[],
): ResolvedSeasonScope {
  if (scope.mode === "active") {
    return { seasons: [activeSeasonYear], isAllTime: false };
  }
  if (scope.mode === "all_time") {
    const years = seasons
      .filter((s) => s.status !== "archived")
      .map((s) => s.seasonYear);
    if (years.length === 0) {
      return { seasons: [activeSeasonYear], isAllTime: true };
    }
    return { seasons: years, isAllTime: true };
  }
  const exists = seasons.some((s) => s.seasonYear === scope.seasonYear);
  if (!exists) {
    return { seasons: [], isAllTime: false, notFound: true };
  }
  return { seasons: [scope.seasonYear], isAllTime: false };
}
