import { NotFoundError } from "cfb27-dynasty";
import { getDynastyApiKey } from "@/bot/config";
import { getDynastyApiClient, getDynastyMembersResponse } from "@/bot/dynastyStatus";
import { logError, logWarn } from "@/bot/logger";
import { getDynastyMemberLinkStore } from "@/bot/store/dynastyMemberLinks";
import { MS_PER_MINUTE } from "@/bot/time";
import { buildRosterTalentReport, type RosterTalentReport } from "@/lib/roster/talent";

export const ROSTER_TALENT_CACHE_MS = 10 * MS_PER_MINUTE;

/** A fresh dynasty's roster endpoints return 404 not_synced until the first sync. */
export function isDynastyNotSyncedError(error: unknown): boolean {
  return error instanceof NotFoundError && error.status === 404 && error.code === "not_synced";
}
/** Full rosters and careers are far larger than the other API responses. */
const ROSTER_TIMEOUT_MS = 30_000;

let cached: { apiKey: string; fetchedAt: number; report: RosterTalentReport } | undefined;
let pending: { apiKey: string; promise: Promise<RosterTalentReport> } | undefined;

async function fetchReport(apiKey: string): Promise<RosterTalentReport> {
  const api = getDynastyApiClient();
  const [members, rosters, careers] = await Promise.all([
    getDynastyMembersResponse({ cacheMaxAgeMs: MS_PER_MINUTE }),
    api.listRosters(undefined, { timeoutMs: ROSTER_TIMEOUT_MS }),
    api.listCareers(undefined, { timeoutMs: ROSTER_TIMEOUT_MS }).catch((error) => {
      if (isDynastyNotSyncedError(error)) return undefined;
      logError("Failed to load player careers; returning-talent notes will use class year only", error);
      return undefined;
    }),
  ]);
  if (rosters.league_id !== members.league_id) {
    throw new Error("Dynasty API rosters and members are from different leagues.");
  }
  const links = await getDynastyMemberLinkStore()
    .listForLeague(rosters.league_id)
    .catch((error) => {
      logError("Failed to load Dynasty member links for roster talent; falling back to gamertags", error);
      return [];
    });
  const report = buildRosterTalentReport({
    leagueId: rosters.league_id,
    season: rosters.season,
    dataVersion: rosters.data_version,
    members: members.data,
    players: rosters.data,
    careers: careers?.league_id === rosters.league_id ? careers.data : undefined,
    links,
  });
  if (report.unmappedPositions.length) {
    logWarn(`Rosters contain positions without a known group: ${report.unmappedPositions.join(", ")}.`);
  }
  cached = { apiKey, fetchedAt: Date.now(), report };
  return report;
}

/**
 * Structured talent aggregates for every user team. Shared by chat, the Week 0
 * report, and any other feature that needs roster strength: results are cached
 * briefly and concurrent callers share one request. Treat the report as
 * read-only. Pass `cacheMaxAgeMs: 0` to require fresh data.
 */
export async function getRosterTalentReport(options?: {
  cacheMaxAgeMs?: number;
}): Promise<RosterTalentReport> {
  const apiKey = getDynastyApiKey();
  if (!apiKey) {
    throw new Error("DYNASTY_API_KEY is required to compare rosters.");
  }
  const maxAge = options?.cacheMaxAgeMs ?? ROSTER_TALENT_CACHE_MS;
  if (cached?.apiKey === apiKey && maxAge > 0 && Date.now() - cached.fetchedAt <= maxAge) {
    return cached.report;
  }
  if (pending?.apiKey === apiKey) return pending.promise;

  const request = { apiKey, promise: fetchReport(apiKey) };
  pending = request;
  try {
    return await request.promise;
  } finally {
    if (pending === request) pending = undefined;
  }
}
