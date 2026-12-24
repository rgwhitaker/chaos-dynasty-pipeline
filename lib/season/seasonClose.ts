import type { InsertSeasonArchiveInput } from "@/lib/season/archiveStore";
import { countPayloadItems, extractDataArray, type DynastyEndpointFetcher } from "@/lib/season/periodSnapshots";
import {
  buildSeasonSnapshot,
  type BuiltSeasonSnapshot,
  type SeasonSnapshotInput,
  type VinnySeasonLedger,
} from "@/lib/season/rollover";
import type { CloseSeasonPayload } from "@/lib/season/types";

export interface BuildSeasonCloseBundleInput {
  dynastyId: string;
  leagueId: number;
  outgoingSeasonYear: number;
  seasonNumber: number | null;
  finalPeriodKey: string | null;
  fetchEndpoint: DynastyEndpointFetcher;
  finalEloRatings?: SeasonSnapshotInput["finalEloRatings"];
  singleSeasonRecords?: readonly unknown[];
  vinnySeasonLedger?: VinnySeasonLedger;
  deliveredEpisodeCount?: number;
  coachNameByTeamId?: ReadonlyMap<number, string>;
  logger?: {
    warn?: (message: string) => void;
  };
}

export interface BuiltSeasonCloseBundle {
  snapshot: BuiltSeasonSnapshot;
  closeSeasonPayload: CloseSeasonPayload;
  archiveInput: InsertSeasonArchiveInput;
}

interface ExtractedChampion {
  championTeamId: number | null;
  championTeamName: string | null;
  championCoachName: string | null;
}

function isSyncBotCoach(value: unknown): boolean {
  return typeof value === "string" && value.trim().toLowerCase() === "pc-sync-01";
}

export function extractNationalChampion(
  historyPayload: unknown,
  outgoingSeasonYear: number,
  coachNameByTeamId?: ReadonlyMap<number, string>,
): ExtractedChampion {
  const rows = extractDataArray(historyPayload) ?? [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const rec = row as Record<string, unknown>;
    const rowSeason = typeof rec.season === "number" ? rec.season : Number(rec.season);
    if (Number.isFinite(rowSeason) && rowSeason !== outgoingSeasonYear) continue;

    const kind = typeof rec.kind === "string" ? rec.kind.toLowerCase() : "";
    const title = typeof rec.title === "string" ? rec.title.toLowerCase() : "";
    const isNatty =
      kind === "national_championship" ||
      kind === "national_champion" ||
      title.includes("national champion");
    if (!isNatty) continue;

    const rawTeamId = rec.team_key ?? rec.team_id ?? rec.winner_team_id;
    const championTeamId =
      typeof rawTeamId === "number" && Number.isFinite(rawTeamId)
        ? rawTeamId
        : typeof rawTeamId === "string" && rawTeamId.trim() !== "" && Number.isFinite(Number(rawTeamId))
          ? Number(rawTeamId)
          : null;

    const rawTeamName = rec.team ?? rec.team_name ?? rec.winner ?? rec.school;
    const championTeamName =
      typeof rawTeamName === "string" && rawTeamName.trim() !== "" ? rawTeamName.trim() : null;

    const rawCoach =
      (championTeamId !== null ? coachNameByTeamId?.get(championTeamId) : undefined) ??
      rec.user ??
      rec.coach ??
      rec.user_name;
    const championCoachName =
      typeof rawCoach === "string" && rawCoach.trim() !== "" && !isSyncBotCoach(rawCoach)
        ? rawCoach.trim()
        : null;

    return { championTeamId, championTeamName, championCoachName };
  }

  return { championTeamId: null, championTeamName: null, championCoachName: null };
}

async function safeFetch(
  fetchEndpoint: DynastyEndpointFetcher,
  path: string,
  label: string,
  warn?: (msg: string) => void,
): Promise<unknown | null> {
  try {
    return await fetchEndpoint(path);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    warn?.(`Season close fetch failed for ${label} (${path}): ${detail}`);
    return null;
  }
}

/**
 * Assemble the complete season-close payload (for dynasty_seasons) and immutable
 * season archive bundle (for dynasty_season_archives) for an outgoing season.
 * Calls buildSeasonSnapshot from lib/season/rollover.ts.
 */
export async function buildSeasonCloseBundle(
  input: BuildSeasonCloseBundleInput,
): Promise<BuiltSeasonCloseBundle> {
  const y = input.outgoingSeasonYear;
  const warn = input.logger?.warn;

  const [
    history,
    standings,
    teamStats,
    playerStats,
    rosters,
    rostersSkills,
    schedule,
    members,
    recruitingClasses,
    recruitingCommits,
    awardsWeekly,
    allAmerican,
    heisman,
    awardsWatch,
    awardsWinners,
    draftResults,
    careers,
  ] = await Promise.all([
    safeFetch(input.fetchEndpoint, `/history?season=${y}`, "history", warn),
    safeFetch(input.fetchEndpoint, "/standings", "standings", warn),
    safeFetch(input.fetchEndpoint, "/team-stats", "teamStats", warn),
    safeFetch(input.fetchEndpoint, "/player-stats", "playerStats", warn),
    safeFetch(input.fetchEndpoint, `/rosters?season=${y}`, "rosters", warn),
    safeFetch(input.fetchEndpoint, `/rosters/skills?season=${y}`, "rostersSkills", warn),
    safeFetch(input.fetchEndpoint, `/schedule?season=${y}`, "schedule", warn),
    safeFetch(input.fetchEndpoint, "/members", "members", warn),
    safeFetch(input.fetchEndpoint, "/recruits/classes?type=overall", "recruitingClasses", warn),
    safeFetch(input.fetchEndpoint, `/recruits/commits?season=${y}&type=overall`, "recruitingCommits", warn),
    safeFetch(input.fetchEndpoint, `/awards?season=${y}`, "awardsWeekly", warn),
    safeFetch(input.fetchEndpoint, `/awards/all-american?season=${y}`, "allAmerican", warn),
    safeFetch(input.fetchEndpoint, "/awards/heisman", "heisman", warn),
    safeFetch(input.fetchEndpoint, "/awards/watch?tab=watch", "awardsWatch", warn),
    safeFetch(input.fetchEndpoint, "/awards/watch?tab=winners", "awardsWinners", warn),
    safeFetch(input.fetchEndpoint, `/draft-results?season=${y}`, "draftResults", warn),
    safeFetch(input.fetchEndpoint, `/careers?year=${y}`, "careers", warn),
  ]);

  const champion = extractNationalChampion(history, y, input.coachNameByTeamId);
  const standingsRows = extractDataArray(standings) ?? [];

  const snapshot = buildSeasonSnapshot({
    championTeamId: champion.championTeamId,
    championTeamName: champion.championTeamName,
    championCoachName: champion.championCoachName,
    finalEloRatings: input.finalEloRatings,
    standings: standingsRows,
    singleSeasonRecords: input.singleSeasonRecords,
    vinnySeasonLedger: input.vinnySeasonLedger,
    deliveredEpisodeCount: input.deliveredEpisodeCount,
  });

  const closeSeasonPayload: CloseSeasonPayload = {
    championTeamId: snapshot.championTeamId,
    championTeamName: snapshot.championTeamName,
    championCoachName: snapshot.championCoachName,
    finalEloSnapshotJson: snapshot.finalEloSnapshotJson,
    summaryJson: snapshot.summaryJson,
  };

  const archivePayload: Record<string, unknown> = {
    seasonYear: y,
    seasonNumber: input.seasonNumber,
    finalPeriodKey: input.finalPeriodKey,
    champion,
    history,
    standings,
    teamStats,
    playerStats,
    rosters,
    rostersSkills,
    schedule,
    members,
    recruitingClasses,
    recruitingCommits,
    awardsWeekly,
    allAmerican,
    heisman,
    awardsWatch,
    awardsWinners,
    draftResults,
    careers,
    singleSeasonRecords: input.singleSeasonRecords ?? [],
    vinnySeasonLedger: input.vinnySeasonLedger ?? null,
    deliveredEpisodeCount: input.deliveredEpisodeCount ?? 0,
  };

  const completenessJson: Record<string, number | boolean | null> = {
    championResolved: champion.championTeamName !== null,
    eloRatings: snapshot.finalEloSnapshotJson?.length ?? 0,
    history: countPayloadItems(history),
    standings: countPayloadItems(standings),
    teamStats: countPayloadItems(teamStats),
    playerStats: countPayloadItems(playerStats),
    rosters: countPayloadItems(rosters),
    rostersSkills: countPayloadItems(rostersSkills),
    schedule: countPayloadItems(schedule),
    members: countPayloadItems(members),
    recruitingClasses: countPayloadItems(recruitingClasses),
    recruitingCommits: countPayloadItems(recruitingCommits),
    awardsWeekly: countPayloadItems(awardsWeekly),
    allAmerican: countPayloadItems(allAmerican),
    heisman: countPayloadItems(heisman),
    awardsWatch: countPayloadItems(awardsWatch),
    awardsWinners: countPayloadItems(awardsWinners),
    draftResults: countPayloadItems(draftResults),
    careers: countPayloadItems(careers),
    singleSeasonRecords: input.singleSeasonRecords?.length ?? 0,
    deliveredEpisodes: input.deliveredEpisodeCount ?? 0,
  };

  const archiveInput: InsertSeasonArchiveInput = {
    dynastyId: input.dynastyId,
    leagueId: input.leagueId,
    seasonYear: y,
    seasonNumber: input.seasonNumber,
    finalPeriodKey: input.finalPeriodKey,
    championTeamId: snapshot.championTeamId,
    championTeamName: snapshot.championTeamName,
    championCoachName: snapshot.championCoachName,
    finalEloSnapshotJson: snapshot.finalEloSnapshotJson,
    summaryJson: snapshot.summaryJson,
    archivePayload,
    completenessJson,
  };

  return {
    snapshot,
    closeSeasonPayload,
    archiveInput,
  };
}
