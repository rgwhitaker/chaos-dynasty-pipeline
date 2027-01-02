/* Bot wrapper for per-period Dynasty API snapshot capture and season-close archival. */

import type { Client } from "discord.js";
import { isPeriodGateReleasedDegraded } from "@/bot/analyticsRecompute";
import { getDynastyApiKey } from "@/bot/config";
import type { DynastyStatusSnapshot } from "@/bot/dynastyStatus";
import { getApiPeriodKey } from "@/bot/dynastyWeekSync";
import { logBot, logError, logWarn } from "@/bot/logger";
import { getBlitzRoomStore } from "@/bot/store/blitzRoomStore";
import { getDynastyMemberLinkStore } from "@/bot/store/dynastyMemberLinks";
import { getEloStore } from "@/bot/store/eloStore";
import { getRecordBookStore } from "@/bot/store/recordBookStore";
import type { SyncGateStore } from "@/bot/store/syncGateStore";
import type { WeekSyncGateRow } from "@/lib/pacing/syncGate";
import {
  archiveFullRosterToStorage,
  pruneStoredFullRosters,
  pruneStoredPeriodSnapshots,
  buildSeasonCloseBundle,
  capturePeriodSnapshots,
  createSupabaseFullRosterObjectStorage,
  emptyVinnySeasonLedger,
  InMemorySeasonArchiveStore,
  parsePeriodKey,
  SupabaseSeasonArchiveStore,
  SupabaseFullRosterStorageIndexStore,
  type CloseSeasonPayload,
  type FullRosterObjectStorage,
  type FullRosterStorageIndexStore,
  type DynastyEndpointFetcher,
  type SeasonArchiveStore,
  type VinnySeasonLedger,
} from "@/lib/season";
import { getSupabaseServiceClient, hasSupabaseServiceCredentials } from "@/lib/supabase/service";

export const PERIOD_SNAPSHOT_TIMEOUT_MS = 90_000;
const DEFAULT_DYNASTY_API_BASE = "https://dynasty.prestonchoate.dev/v1";

const globalForArchive = globalThis as typeof globalThis & {
  seasonArchiveStore?: SeasonArchiveStore;
};

export function getSeasonArchiveStore(): SeasonArchiveStore {
  if (!globalForArchive.seasonArchiveStore) {
    globalForArchive.seasonArchiveStore = hasSupabaseServiceCredentials()
      ? new SupabaseSeasonArchiveStore(getSupabaseServiceClient())
      : new InMemorySeasonArchiveStore();
  }
  return globalForArchive.seasonArchiveStore;
}

export function createLiveDynastyEndpointFetcher(
  apiKey: string | undefined = getDynastyApiKey(),
  baseUrl: string = process.env.DYNASTY_API_BASE_URL?.trim() || DEFAULT_DYNASTY_API_BASE,
): DynastyEndpointFetcher {
  if (!apiKey) {
    throw new Error("DYNASTY_API_KEY is required to capture Dynasty API snapshots.");
  }
  const normalizedBase = baseUrl.replace(/\/+$/, "");
  return async (path: string): Promise<unknown> => {
    const url = `${normalizedBase}${path.startsWith("/") ? path : `/${path}`}`;
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      throw new Error(`Dynasty API ${path} returned HTTP ${res.status}`);
    }
    return res.json();
  };
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

export const FULL_ROSTER_STORAGE_TIMEOUT_MS = 120_000;

/**
 * Save the full league roster (scope=all) for this period to private Storage.
 * Non fatal: any failure is logged and retried by the next scheduler catch-up.
 */
export async function archiveFullRosterForPeriod(input: {
  dynastyId: string;
  leagueId: number;
  seasonYear: number;
  weekIndex: number | null;
  periodKey: string;
  apiPeriodId: number | null;
  trigger: "gate_release" | "scheduler";
}): Promise<void> {
  if (!hasSupabaseServiceCredentials() || !getDynastyApiKey()) return;
  try {
    const client = getSupabaseServiceClient();
    const indexStore: FullRosterStorageIndexStore = new SupabaseFullRosterStorageIndexStore(client);
    const storage: FullRosterObjectStorage = createSupabaseFullRosterObjectStorage(client);
    const result = await withTimeout(
      archiveFullRosterToStorage({
        dynastyId: input.dynastyId,
        leagueId: input.leagueId,
        seasonYear: input.seasonYear,
        weekIndex: input.weekIndex,
        periodKey: input.periodKey,
        apiPeriodId: input.apiPeriodId,
        indexStore,
        storage,
        fetchEndpoint: createLiveDynastyEndpointFetcher(),
        logger: { warn: (msg) => logWarn(msg) },
        afterUpload: async () => {
          await pruneStoredFullRosters(client, input.dynastyId, { warn: (msg) => logWarn(msg) });
        },
      }),
      FULL_ROSTER_STORAGE_TIMEOUT_MS,
      "Full roster storage archive",
    );
    if (result.status !== "skipped_indexed") {
      logBot(
        `Full roster storage archive (${input.trigger}, ${input.periodKey}): status=${result.status}, path=${result.storagePath}, items=${result.itemCount}, raw=${(result.rawBytes / 1024 / 1024).toFixed(2)}MB, stored=${(result.storedBytes / 1024 / 1024).toFixed(2)}MB`,
      );
    }
  } catch (error) {
    logError(`Full roster storage archive (${input.trigger}, ${input.periodKey}) failed; will retry on catch-up`, error);
  }
}

export async function capturePeriodSnapshotsForGate(
  _client: Client,
  gate: WeekSyncGateRow,
): Promise<void> {
  if (!hasSupabaseServiceCredentials() || !getDynastyApiKey()) return;
  const parsed = parsePeriodKey(gate.periodKey);
  const leagueId = parsed?.leagueId ?? 0;
  if (leagueId <= 0) return;

  try {
  const result = await withTimeout(
    capturePeriodSnapshots({
      dynastyId: gate.dynastyId,
      leagueId,
      seasonYear: gate.seasonYear,
      weekIndex: gate.weekIndex,
      periodKey: gate.periodKey,
      apiPeriodId: gate.apiPeriodId,
      store: getSeasonArchiveStore(),
      fetchEndpoint: createLiveDynastyEndpointFetcher(),
      logger: { warn: (msg) => logWarn(msg) },
    }),
    PERIOD_SNAPSHOT_TIMEOUT_MS,
    "Period snapshot gate capture",
  );

  if (result.status !== "skipped_complete") {
    logBot(
      `Period snapshot gate capture (${gate.periodKey}): status=${result.status}, captured=${result.capturedCount}, rosters=${result.rosterTeamCount}, skipped=${result.skippedCount}, failed=${result.failedEndpoints.length}, stored=${(result.totalStoredBytes / 1024).toFixed(1)}KB`,
    );
  }
  } catch (error) {
    logError(`Period snapshot gate capture (${gate.periodKey}) failed; will retry on catch-up`, error);
  }


  try {
    if (hasSupabaseServiceCredentials()) {
      await pruneStoredPeriodSnapshots(getSupabaseServiceClient(), gate.dynastyId, { warn: (msg) => logWarn(msg) });
    }
  } catch (error) {
    logError("Period snapshot prune failed", error);
  }

  await archiveFullRosterForPeriod({
    dynastyId: gate.dynastyId,
    leagueId,
    seasonYear: gate.seasonYear,
    weekIndex: gate.weekIndex,
    periodKey: gate.periodKey,
    apiPeriodId: gate.apiPeriodId,
    trigger: "gate_release",
  });
}

export async function maybeCatchUpPeriodSnapshots(
  dynastyId: string,
  snapshot: DynastyStatusSnapshot,
  weekIndex: number | null = null,
  gateStore?: SyncGateStore,
): Promise<void> {
  if (!hasSupabaseServiceCredentials() || !getDynastyApiKey()) return;
  const periodKey = getApiPeriodKey(snapshot.response);
  try {
    const degraded = await isPeriodGateReleasedDegraded(dynastyId, periodKey, gateStore).catch(() => false);
    if (degraded) return;

    const result = await withTimeout(
      capturePeriodSnapshots({
        dynastyId,
        leagueId: snapshot.response.league_id,
        seasonYear: snapshot.response.period.season,
        weekIndex,
        periodKey,
        apiPeriodId: snapshot.response.period.id,
        store: getSeasonArchiveStore(),
        fetchEndpoint: createLiveDynastyEndpointFetcher(),
        logger: { warn: (msg) => logWarn(msg) },
      }),
      PERIOD_SNAPSHOT_TIMEOUT_MS,
      "Period snapshot scheduler catch-up",
    );

    if (result.status !== "skipped_complete") {
      logBot(
        `Period snapshot catch-up (${periodKey}): status=${result.status}, captured=${result.capturedCount}, rosters=${result.rosterTeamCount}, skipped=${result.skippedCount}, failed=${result.failedEndpoints.length}, stored=${(result.totalStoredBytes / 1024).toFixed(1)}KB`,
      );
    }
  } catch (error) {
    logError("Period snapshot scheduler catch-up failed", error);
  }


  try {
    if (hasSupabaseServiceCredentials()) {
      await pruneStoredPeriodSnapshots(getSupabaseServiceClient(), dynastyId, { warn: (msg) => logWarn(msg) });
    }
  } catch (error) {
    logError("Period snapshot prune failed", error);
  }

  await archiveFullRosterForPeriod({
    dynastyId,
    leagueId: snapshot.response.league_id,
    seasonYear: snapshot.response.period.season,
    weekIndex,
    periodKey,
    apiPeriodId: snapshot.response.period.id,
    trigger: "scheduler",
  });
}

function summarizeVinnyPicks(
  picks: ReadonlyArray<{ atsResult?: string | null; ouResult?: string | null; isLock?: boolean | null }>,
): VinnySeasonLedger {
  const ledger = emptyVinnySeasonLedger();
  for (const p of picks) {
    if (p.atsResult === "win") ledger.atsWins++;
    else if (p.atsResult === "loss") ledger.atsLosses++;
    else if (p.atsResult === "push") ledger.atsPushes++;

    if (p.ouResult === "win") ledger.ouWins++;
    else if (p.ouResult === "loss") ledger.ouLosses++;
    else if (p.ouResult === "push") ledger.ouPushes++;

    if (p.isLock) {
      if (p.atsResult === "win") ledger.lockWins++;
      else if (p.atsResult === "loss") ledger.lockLosses++;
      else if (p.atsResult === "push") ledger.lockPushes++;
    }
  }
  return ledger;
}

export async function prepareSeasonCloseAndArchive(input: {
  dynastyId: string;
  leagueId: number;
  outgoingSeasonYear: number;
  seasonNumber: number | null;
  finalPeriodKey: string | null;
}): Promise<CloseSeasonPayload> {
  const store = getSeasonArchiveStore();

  const [eloData, records, deliveredEpisodes, seasonPicks, memberLinks] = await Promise.all([
    getEloStore().loadRankings(input.leagueId).catch(() => undefined),
    getRecordBookStore().listRecords(input.leagueId).catch(() => []),
    getBlitzRoomStore()
      .listDeliveredEpisodes({ dynastyId: input.dynastyId, seasonYear: input.outgoingSeasonYear, limit: 100 })
      .catch(() => []),
    getBlitzRoomStore()
      .listSeasonPvpPicks(input.dynastyId, input.outgoingSeasonYear)
      .catch(() => []),
    getDynastyMemberLinkStore().listForLeague(input.leagueId).catch(() => []),
  ]);

  const coachNameByTeamId = new Map<number, string>();
  for (const link of memberLinks) {
    if (link.teamKey && link.displayName) {
      coachNameByTeamId.set(link.teamKey, link.displayName);
    }
  }

  const finalEloRatings = eloData?.ratings.map((r) => ({
    playerKey: r.playerKey,
    discordUserId: r.discordUserId,
    name: r.name,
    rating: r.rating,
    games: r.games,
    wins: r.wins,
    losses: r.losses,
    ties: r.ties,
  }));

  const singleSeasonRecords = records.filter(
    (r) => r.scope === "single_season" && r.season === input.outgoingSeasonYear,
  );
  const vinnySeasonLedger = summarizeVinnyPicks(seasonPicks);

  const fetchEndpoint = getDynastyApiKey()
    ? createLiveDynastyEndpointFetcher()
    : async () => null;

  const bundle = await buildSeasonCloseBundle({
    dynastyId: input.dynastyId,
    leagueId: input.leagueId,
    outgoingSeasonYear: input.outgoingSeasonYear,
    seasonNumber: input.seasonNumber,
    finalPeriodKey: input.finalPeriodKey,
    fetchEndpoint,
    finalEloRatings,
    singleSeasonRecords,
    vinnySeasonLedger,
    deliveredEpisodeCount: deliveredEpisodes.length,
    coachNameByTeamId,
    logger: { warn: (msg) => logWarn(msg) },
  });

  try {
    const insertRes = await store.insertSeasonArchive(bundle.archiveInput);
    logBot(
      `Season ${input.outgoingSeasonYear} archive ${insertRes.inserted ? "persisted" : "already exists"} (stored=${(insertRes.storedBytes / 1024).toFixed(1)}KB, champion=${bundle.closeSeasonPayload.championTeamName ?? "unresolved"}).`,
    );
  } catch (error) {
    logError(`Failed to persist immutable season archive for ${input.outgoingSeasonYear}`, error);
  }

  return bundle.closeSeasonPayload;
}
