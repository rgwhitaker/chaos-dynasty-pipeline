import {
  snapshotKey,
  type SeasonArchiveStore,
} from "@/lib/season/archiveStore";

export type DynastyEndpointFetcher = (path: string) => Promise<unknown>;

export interface PeriodSnapshotEndpointSpec {
  endpoint: string;
  scope: string;
  buildPath: (seasonYear: number) => string;
  skipIfEmpty?: boolean;
}

export const PERIOD_SNAPSHOT_ENDPOINT_SPECS: readonly PeriodSnapshotEndpointSpec[] = [
  { endpoint: "league", scope: "all", buildPath: () => "/league" },
  { endpoint: "periods", scope: "all", buildPath: () => "/periods" },
  { endpoint: "sync", scope: "all", buildPath: () => "/sync" },
  { endpoint: "standings", scope: "all", buildPath: () => "/standings" },
  { endpoint: "team-stats", scope: "all", buildPath: () => "/team-stats" },
  { endpoint: "members", scope: "all", buildPath: () => "/members" },
  { endpoint: "player-stats", scope: "user", buildPath: () => "/player-stats" },
  { endpoint: "awards-weekly", scope: "all", buildPath: (y) => `/awards?season=${y}` },
  { endpoint: "recruits", scope: "all", buildPath: () => "/recruits?type=recruits" },
  { endpoint: "recruits-transfers", scope: "all", buildPath: () => "/recruits?type=transfers" },
  { endpoint: "recruits-commits", scope: "all", buildPath: (y) => `/recruits/commits?season=${y}&type=overall` },
  { endpoint: "recruits-classes", scope: "all", buildPath: () => "/recruits/classes?type=overall" },
  { endpoint: "rosters-skills", scope: "user", buildPath: (y) => `/rosters/skills?season=${y}` },
  { endpoint: "draft-results", scope: "all", buildPath: (y) => `/draft-results?season=${y}` },
  { endpoint: "school-grades", scope: "all", buildPath: () => "/school-grades" },
  { endpoint: "school-grades-playing-style", scope: "all", buildPath: () => "/school-grades/playing-style" },
  { endpoint: "school-grades-pro-potential", scope: "all", buildPath: () => "/school-grades/pro-potential" },
  { endpoint: "awards-heisman", scope: "all", buildPath: () => "/awards/heisman" },
  { endpoint: "awards-watch", scope: "all", buildPath: () => "/awards/watch?tab=watch" },
  { endpoint: "awards-winners", scope: "all", buildPath: () => "/awards/watch?tab=winners" },
  { endpoint: "awards-all-american", scope: "all", buildPath: (y) => `/awards/all-american?season=${y}` },
];

const SYNC_BOT_NAMES = new Set(["pc-sync-01"]);

function isSyncBotName(value: unknown): boolean {
  if (typeof value !== "string") return false;
  return SYNC_BOT_NAMES.has(value.trim().toLowerCase());
}

export function extractDataArray(payload: unknown): unknown[] | null {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === "object" && "data" in payload) {
    const data = (payload as { data?: unknown }).data;
    if (Array.isArray(data)) return data;
  }
  return null;
}

export function countPayloadItems(payload: unknown): number {
  const arr = extractDataArray(payload);
  if (arr) return arr.length;
  if (payload && typeof payload === "object") return 1;
  return 0;
}

export interface CapturePeriodSnapshotsInput {
  dynastyId: string;
  leagueId: number;
  seasonYear: number;
  weekIndex: number | null;
  periodKey: string;
  apiPeriodId: number | null;
  store: SeasonArchiveStore;
  fetchEndpoint: DynastyEndpointFetcher;
  /** Optional explicit member team keys; when omitted, derived from /members excluding sync accounts. */
  memberTeamKeys?: readonly number[];
  logger?: {
    warn?: (message: string) => void;
  };
}

export interface CapturePeriodSnapshotsResult {
  status: "captured" | "skipped_complete" | "partial";
  periodKey: string;
  capturedCount: number;
  skippedCount: number;
  rosterTeamCount: number;
  failedEndpoints: string[];
  totalRawBytes: number;
  totalStoredBytes: number;
}

function extractSyncBotTeamKeys(membersPayload: unknown): Set<number> {
  const excluded = new Set<number>();
  const rows = extractDataArray(membersPayload);
  if (!rows) return excluded;
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const rec = row as Record<string, unknown>;
    const isSyncAccount =
      isSyncBotName(rec.user_name) ||
      isSyncBotName(rec.username) ||
      isSyncBotName(rec.name) ||
      isSyncBotName(rec.display_name);
    if (isSyncAccount && typeof rec.team_key === "number") {
      excluded.add(rec.team_key);
    }
  }
  return excluded;
}

function groupRosterByTeam(
  rostersPayload: unknown,
  excludedTeamKeys: ReadonlySet<number>,
  allowedTeamKeys?: ReadonlySet<number>,
): Map<number, unknown[]> {
  const byTeam = new Map<number, unknown[]>();
  const players = extractDataArray(rostersPayload);
  if (!players) return byTeam;

  for (const player of players) {
    if (!player || typeof player !== "object") continue;
    const rec = player as Record<string, unknown>;
    const rawKey = rec.team_key ?? rec.team_id;
    const teamKey = typeof rawKey === "number" ? rawKey : Number(rawKey);
    if (!Number.isFinite(teamKey) || teamKey <= 0) continue;
    if (excludedTeamKeys.has(teamKey)) continue;
    if (allowedTeamKeys && allowedTeamKeys.size > 0 && !allowedTeamKeys.has(teamKey)) continue;
    const list = byTeam.get(teamKey) ?? [];
    list.push(player);
    byTeam.set(teamKey, list);
  }
  return byTeam;
}

/**
 * Capture compact gzipped raw snapshots of all period-relevant Dynasty API endpoints.
 * Strictly idempotent on (dynasty_id, period_key, endpoint, scope): already-stored keys are skipped.
 * Member rosters (/rosters) are split per member team (endpoint='rosters', scope='team:<team_key>').
 */
export async function capturePeriodSnapshots(
  input: CapturePeriodSnapshotsInput,
): Promise<CapturePeriodSnapshotsResult> {
  const existingKeys = await input.store.listPeriodSnapshotKeys(input.dynastyId, input.periodKey);
  let capturedCount = 0;
  let skippedCount = 0;
  let rosterTeamCount = 0;
  let totalRawBytes = 0;
  let totalStoredBytes = 0;
  const failedEndpoints: string[] = [];

  let membersPayloadForFilter: unknown = null;

  for (const spec of PERIOD_SNAPSHOT_ENDPOINT_SPECS) {
    const key = snapshotKey(spec.endpoint, spec.scope);
    if (existingKeys.has(key)) {
      skippedCount++;
      continue;
    }

    try {
      const payload = await input.fetchEndpoint(spec.buildPath(input.seasonYear));
      if (spec.endpoint === "members") {
        membersPayloadForFilter = payload;
      }
      const itemCount = countPayloadItems(payload);
      if (spec.skipIfEmpty && itemCount === 0) {
        skippedCount++;
        continue;
      }
      const res = await input.store.insertPeriodSnapshot({
        dynastyId: input.dynastyId,
        leagueId: input.leagueId,
        seasonYear: input.seasonYear,
        weekIndex: input.weekIndex,
        periodKey: input.periodKey,
        apiPeriodId: input.apiPeriodId,
        endpoint: spec.endpoint,
        scope: spec.scope,
        payload,
        itemCount,
      });
      if (res.inserted) {
        capturedCount++;
        totalRawBytes += res.rawBytes;
        totalStoredBytes += res.storedBytes;
        existingKeys.add(key);
      } else {
        skippedCount++;
      }
    } catch (error) {
      failedEndpoints.push(spec.endpoint);
      const detail = error instanceof Error ? error.message : String(error);
      input.logger?.warn?.(`Period snapshot failed for ${spec.endpoint} (${input.periodKey}): ${detail}`);
    }
  }

  /* Critical current-state-only endpoint: /rosters has no period param and overwrites each period.
     Store one compact gzipped snapshot per member team. */
  const hasAnyRosterSnapshot = [...existingKeys].some((k) => k.startsWith("rosters::team:"));
  const allowedTeamKeys =
    input.memberTeamKeys && input.memberTeamKeys.length > 0
      ? new Set(input.memberTeamKeys)
      : undefined;

  if (!hasAnyRosterSnapshot) {
    try {
      if (!membersPayloadForFilter && !allowedTeamKeys) {
        membersPayloadForFilter = await input.fetchEndpoint("/members").catch(() => null);
      }
      const excludedTeamKeys = extractSyncBotTeamKeys(membersPayloadForFilter);
      const rostersPayload = await input.fetchEndpoint(`/rosters?season=${input.seasonYear}`);
      const byTeam = groupRosterByTeam(rostersPayload, excludedTeamKeys, allowedTeamKeys);

      const meta =
        rostersPayload && typeof rostersPayload === "object" && !Array.isArray(rostersPayload)
          ? {
              league_id: (rostersPayload as Record<string, unknown>).league_id ?? input.leagueId,
              season: input.seasonYear,
              data_version: (rostersPayload as Record<string, unknown>).data_version ?? null,
            }
          : { league_id: input.leagueId, season: input.seasonYear };

      for (const [teamKey, players] of byTeam.entries()) {
        const scope = `team:${teamKey}`;
        const key = snapshotKey("rosters", scope);
        if (existingKeys.has(key)) {
          skippedCount++;
          continue;
        }
        const res = await input.store.insertPeriodSnapshot({
          dynastyId: input.dynastyId,
          leagueId: input.leagueId,
          seasonYear: input.seasonYear,
          weekIndex: input.weekIndex,
          periodKey: input.periodKey,
          apiPeriodId: input.apiPeriodId,
          endpoint: "rosters",
          scope,
          payload: { ...meta, team_key: teamKey, data: players },
          itemCount: players.length,
        });
        if (res.inserted) {
          capturedCount++;
          rosterTeamCount++;
          totalRawBytes += res.rawBytes;
          totalStoredBytes += res.storedBytes;
          existingKeys.add(key);
        } else {
          skippedCount++;
        }
      }
    } catch (error) {
      failedEndpoints.push("rosters");
      const detail = error instanceof Error ? error.message : String(error);
      input.logger?.warn?.(`Period snapshot failed for rosters (${input.periodKey}): ${detail}`);
    }
  } else {
    skippedCount++;
  }

  const status =
    failedEndpoints.length > 0
      ? "partial"
      : capturedCount === 0
        ? "skipped_complete"
        : "captured";

  return {
    status,
    periodKey: input.periodKey,
    capturedCount,
    skippedCount,
    rosterTeamCount,
    failedEndpoints,
    totalRawBytes,
    totalStoredBytes,
  };
}
