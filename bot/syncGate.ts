import { filterActiveRecords } from "@/lib/records/types";
import type { Client } from "discord.js";
import type { MembersResponse } from "cfb27-dynasty";
import { notifyCommissioners } from "@/bot/commissionerNotifications";
import {
  getLeagueConfig,
  getSyncGateCeilingMinutes,
  getSyncGateDegradedMaxHours,
  getSyncGateTickSeconds,
  isOrganicPacingEnabled,
  isSyncGateEnabled,
} from "@/bot/config";
import { getDynastyApiClient, getDynastyStatusSnapshot } from "@/bot/dynastyStatus";
import { recomputeCfbAnalyticsForGate } from "@/bot/analyticsRecompute";
import { capturePeriodSnapshotsForGate } from "@/bot/periodSnapshots";
import { generateRumorMillForGate } from "@/bot/rumorMill";
import { processPickemAndSurvivorForGate } from "@/bot/pickemSurvivor";
import { syncCoachTenuresForGate } from "@/lib/coaches/tenureSync";
import { syncEloRankings } from "@/bot/elo";
import { logBot, logError, logWarn } from "@/bot/logger";
import { processLeagueRecordBook } from "@/bot/records";
import { getSeasonContextService } from "@/bot/seasonContext";
import { updateStatusDashboard } from "@/bot/statusDashboard";
import { getBlitzRoomStore } from "@/bot/store/blitzRoomStore";
import { getRecordBookStore } from "@/bot/store/recordBookStore";
import { getRumorMillStore } from "@/lib/rumorMill";
import { getScheduledDropStore, type ScheduledDropStore } from "@/bot/store/scheduledDropStore";
import { getSyncGateStore, type SyncGateStore } from "@/bot/store/syncGateStore";
import { processWeekAnnouncements } from "@/bot/weekAnnouncementDelivery";
import { buildPlannedDrops } from "@/lib/pacing/dropPlanner";
import { createDynastySyncProbe, type DynastySyncProbe } from "@/lib/pacing/dynastySyncProbe";
import {
  evaluateGate,
  type SyncGateDetectedBy,
  type WeekSyncGateRow,
} from "@/lib/pacing/syncGate";
import { formatInGameWeekLabel, parsePeriodKey } from "@/lib/season/labels";
import type { SeasonPhase } from "@/lib/season/types";

const globalForGate = globalThis as typeof globalThis & {
  syncGateTimer?: ReturnType<typeof setInterval>;
  syncGateTickRunning?: boolean;
};

export interface OpenGateInput {
  dynastyId: string;
  periodKey: string;
  transitionId: number | null;
  seasonYear: number;
  weekIndex: number;
  phase: SeasonPhase;
  apiPeriodId: number | null;
  periodFirstSeenAt: string;
  detectedBy: SyncGateDetectedBy;
}

export interface SyncGateDeps {
  gateStore?: SyncGateStore;
  dropStore?: ScheduledDropStore;
  probe?: DynastySyncProbe;
  now?: () => Date;
  postLobbyAnnouncements?: (client: Client) => Promise<void>;
  refreshStatusDashboard?: (client: Client) => Promise<void>;
  runSilentComputations?: (client: Client, gate: WeekSyncGateRow) => Promise<void>;
  syncEloOnRelease?: (client: Client, gate: WeekSyncGateRow) => Promise<void>;
  processRecordBookOnRelease?: (client: Client, gate: WeekSyncGateRow) => Promise<void>;
  recomputeAnalytics?: (client: Client, gate: WeekSyncGateRow) => Promise<void>;
  capturePeriodSnapshots?: (client: Client, gate: WeekSyncGateRow) => Promise<void>;
  generateRumorMill?: (client: Client, gate: WeekSyncGateRow) => Promise<void>;
  processPickemSurvivor?: (client: Client, gate: WeekSyncGateRow) => Promise<void>;
  syncCoachTenures?: (gate: WeekSyncGateRow) => Promise<unknown>;
  notifyCommissioner?: (
    client: Client,
    leagueId: number,
    periodKey: string,
    key: string,
    message: string,
  ) => Promise<boolean>;
  getEffectiveDeadline?: (dynastyId: string) => Promise<Date | null>;
  getSharedCapCounts?: (
    leagueId: number,
    seasonYear: number,
    weekIndex: number,
    weekLabel: string,
  ) => Promise<{ recordBookPosted: number; blitzPosted: number; pendingRecordBook: number; rumorMillPosted?: number; pendingRumorMill?: number }>;
  cancelPriorBlitzEpisodes?: (dynastyId: string, currentPeriodKey: string) => Promise<number>;
  dispatchDueDrops?: (client: Client) => Promise<unknown>;
}

function getDefaultProbe(): DynastySyncProbe {
  return createDynastySyncProbe(getDynastyApiClient());
}

function parseLeagueId(periodKey: string): number | null {
  const parsed = parsePeriodKey(periodKey);
  return parsed ? parsed.leagueId : null;
}

/**
 * Open (or find) a Weekly Sync Completion Gate on an accepted period transition,
 * supersede any older waiting gates, cancel stale scheduled drops and undelivered prior Blitz episodes.
 */
export async function openOrSupersedeGateForTransition(
  client: Client | null,
  input: OpenGateInput,
  deps: SyncGateDeps = {},
): Promise<WeekSyncGateRow> {
  const gateStore = deps.gateStore ?? getSyncGateStore();
  const dropStore = deps.dropStore ?? getScheduledDropStore();
  const now = deps.now ? deps.now() : new Date();
  const ceilingMin = getSyncGateCeilingMinutes();
  const deadlineAt = new Date(now.getTime() + ceilingMin * 60_000).toISOString();

  const gate = await gateStore.upsertGate({
    dynastyId: input.dynastyId,
    periodKey: input.periodKey,
    transitionId: input.transitionId,
    seasonYear: input.seasonYear,
    weekIndex: input.weekIndex,
    phase: input.phase,
    apiPeriodId: input.apiPeriodId,
    periodFirstSeenAt: input.periodFirstSeenAt,
    detectedBy: input.detectedBy,
    deadlineAt,
  });

  const canceledDrops = await dropStore.cancelStaleDrops(input.dynastyId, input.periodKey);
  const cancelBlitz = deps.cancelPriorBlitzEpisodes
    ?? ((d, p) => getBlitzRoomStore().cancelQueuedEpisodesForPriorPeriods(d, p));
  const canceledEpisodes = await cancelBlitz(input.dynastyId, input.periodKey).catch((err) => {
    logError("Failed to cancel prior-period queued Blitz episodes", err);
    return 0;
  });

  if (canceledDrops > 0 || canceledEpisodes > 0) {
    logBot(
      `Early advance cleanup for ${input.periodKey}: canceled ${canceledDrops} stale drop(s) and ${canceledEpisodes} queued episode(s).`,
    );
  }

  if (client && gate.state === "waiting") {
    ensureSyncGateTickRunning(client);
  }
  return gate;
}

/**
 * Returns true if the given period has a persisted sync gate currently in the waiting state.
 */
export async function isPeriodGateWaiting(
  dynastyId: string,
  periodKey: string,
  gateStore: SyncGateStore = getSyncGateStore(),
): Promise<boolean> {
  if (!isSyncGateEnabled()) return false;
  const gate = await gateStore.getGateByPeriod(dynastyId, periodKey);
  return gate?.state === "waiting";
}

async function runDefaultSilentComputations(
  client: Client,
  gate: WeekSyncGateRow,
  deps: SyncGateDeps = {},
): Promise<void> {
  try {
    const needsSnapshot = !deps.syncEloOnRelease || !deps.processRecordBookOnRelease;
    const snapshot = needsSnapshot
      ? await getDynastyStatusSnapshot({ cacheMaxAgeMs: 30_000 })
      : null;
    if (deps.syncEloOnRelease) {
      await deps.syncEloOnRelease(client, gate).catch((err) =>
        logError("Silent Elo recompute on gate release failed", err),
      );
    } else if (snapshot) {
      await syncEloRankings(client, snapshot).catch((err) =>
        logError("Silent Elo recompute on gate release failed", err),
      );
    }
    if (deps.processRecordBookOnRelease) {
      await deps.processRecordBookOnRelease(client, gate).catch((err) =>
        logError("Silent Record Book evaluation on gate release failed", err),
      );
    } else if (snapshot) {
      await processLeagueRecordBook(client, snapshot).catch((err) =>
        logError("Silent Record Book evaluation on gate release failed", err),
      );
    }
    const recomputeAnalytics = deps.recomputeAnalytics ?? recomputeCfbAnalyticsForGate;
    await recomputeAnalytics(client, gate).catch((err) =>
      logError("CFB analytics recompute on gate release failed", err),
    );
    const captureSnapshots = deps.capturePeriodSnapshots ?? capturePeriodSnapshotsForGate;
    await captureSnapshots(client, gate).catch((err) =>
      logError("Period snapshot capture on gate release failed", err),
    );
    const generateRumors = deps.generateRumorMill ?? generateRumorMillForGate;
    await generateRumors(client, gate).catch((err) =>
      logError("Rumor Mill generation on gate release failed", err),
    );
    const syncTenures = deps.syncCoachTenures ?? syncCoachTenuresForGate;
    await syncTenures(gate).catch((err) =>
      logError("Coach tenure sync on gate release failed", err),
    );
    const runPickemSurvivor = deps.processPickemSurvivor ?? processPickemAndSurvivorForGate;
    await runPickemSurvivor(client, gate).catch((err) =>
      logError("Pick'em and Survivor processing on gate release failed", err),
    );
    await import("@/lib/gameOfTheWeek/service")
      .then(({ selectGameOfTheWeekForGate }) => selectGameOfTheWeekForGate(gate))
      .catch((err) => logError("Game of the Week selection on gate release failed", err));
    // The Daily Drive runs after the Rumor Mill so it can quote this week's rumors.
    // It is not awaited: a slow or failed edition never holds up the release or Blitz.
    if (snapshot) {
      // Mark the run so the Blitz episode, which is dispatched after this, knows an edition is on the way.
      const drivePeriod = snapshot.response.period;
      const driveKey = { leagueId: snapshot.response.league_id, season: drivePeriod.season, periodId: drivePeriod.id };
      const driveRun = await import("@/lib/blitzRoom/dailyDriveWait");
      const driveRunKey = driveRun.dailyDriveRunKey(driveKey.leagueId, driveKey.season, driveKey.periodId);
      driveRun.markDailyDriveRun(driveRunKey, "running");
      void import("@/bot/newsletter")
        .then(({ processScheduledNewsletter }) => processScheduledNewsletter(client, snapshot))
        .then(async () => {
          const { getNewsletterEditionStore } = await import("@/bot/store/newsletterEditionStore");
          const edition = await getNewsletterEditionStore().get(driveKey).catch(() => undefined);
          driveRun.settleDailyDriveRun(driveRunKey, edition);
        })
        .catch((err) => {
          driveRun.markDailyDriveRun(driveRunKey, "failed");
          logError("Daily Drive generation on gate release failed", err);
        });
    }
    if (!deps.syncEloOnRelease && !deps.processRecordBookOnRelease && !deps.recomputeAnalytics) {
      const service = getSeasonContextService();
      await service.getActiveSeasonContext(gate.dynastyId).catch(() => undefined);
    }
  } catch (error) {
    logError("Failed to run silent computations on gate release", error);
  }
}

async function planDropsForGate(
  gate: WeekSyncGateRow,
  openedAt: Date,
  now: Date,
  deps: SyncGateDeps,
): Promise<number> {
  if (!isOrganicPacingEnabled()) return 0;
  const dropStore = deps.dropStore ?? getScheduledDropStore();
  const leagueId = parseLeagueId(gate.periodKey) ?? 0;
  const weekLabel = formatInGameWeekLabel(gate.weekIndex);

  let deadline: Date | null = null;
  if (deps.getEffectiveDeadline) {
    deadline = await deps.getEffectiveDeadline(gate.dynastyId);
  } else {
    try {
      const ctx = await getSeasonContextService().getActiveSeasonContext(gate.dynastyId);
      if (ctx.effectiveDeadline && ctx.effectiveDeadline.kind === "deadline") {
        const ms = Date.parse(ctx.effectiveDeadline.iso);
        if (Number.isFinite(ms)) deadline = new Date(ms);
      }
    } catch {
      /* Deadline is optional for window planning. */
    }
  }

  let counts: {
    recordBookPosted: number;
    blitzPosted: number;
    pendingRecordBook: number;
    rumorMillPosted?: number;
    pendingRumorMill?: number;
  } = {
    recordBookPosted: 0,
    blitzPosted: 0,
    pendingRecordBook: 0,
    rumorMillPosted: 0,
    pendingRumorMill: undefined,
  };
  if (deps.getSharedCapCounts) {
    counts = await deps.getSharedCapCounts(leagueId, gate.seasonYear, gate.weekIndex, weekLabel);
  } else if (leagueId > 0) {
    const blitzStore = getBlitzRoomStore();
    const rbStore = getRecordBookStore();
    const rumorStore = getRumorMillStore();
    const [rbPosted, blitzPosted, pendingRb, rumorPosted, pendingRumors] = await Promise.all([
      blitzStore.countPostedRecordBookAlertsForWeek(leagueId, gate.seasonYear, weekLabel).catch(() => 0),
      blitzStore.countPostedBlitzXpostsForWeek(leagueId, gate.seasonYear, gate.weekIndex).catch(() => 0),
      rbStore.listPendingEvents(leagueId).then(filterActiveRecords).catch(() => []),
      rumorStore.countPostedForWeek(gate.dynastyId, gate.seasonYear, gate.weekIndex).catch(() => 0),
      rumorStore.countPendingForPeriod(gate.dynastyId, gate.periodKey).catch(() => 0),
    ]);
    counts = {
      recordBookPosted: rbPosted,
      blitzPosted,
      pendingRecordBook: pendingRb.length,
      rumorMillPosted: rumorPosted,
      pendingRumorMill: pendingRumors,
    };
  }

  const planned = buildPlannedDrops({
    dynastyId: gate.dynastyId,
    periodKey: gate.periodKey,
    gateId: gate.id,
    seasonYear: gate.seasonYear,
    weekIndex: gate.weekIndex,
    phase: gate.phase,
    openedAt,
    now,
    deadline,
    recordBookPostedCount: counts.recordBookPosted,
    blitzXpostsPostedCount: counts.blitzPosted,
    pendingRecordBookCount: counts.pendingRecordBook,
    rumorMillPostedCount: counts.rumorMillPosted ?? 0,
    pendingRumorMillCount: counts.pendingRumorMill,
  });

  if (planned.length === 0) return 0;
  return dropStore.insertPlannedDrops(planned);
}

/**
 * Execute the ordered, receipt-guarded release sequence for an open or commissioner-released gate.
 */
export async function executeGateRelease(
  client: Client,
  gate: WeekSyncGateRow,
  deps: SyncGateDeps = {},
): Promise<WeekSyncGateRow> {
  const gateStore = deps.gateStore ?? getSyncGateStore();
  const now = deps.now ? deps.now() : new Date();
  let current = gate;

  const postLobby = deps.postLobbyAnnouncements ?? ((c) => processWeekAnnouncements(c));
  const refreshStatus = deps.refreshStatusDashboard ?? ((c) => updateStatusDashboard(c));
  const runSilent = deps.runSilentComputations ?? ((c, g) => runDefaultSilentComputations(c, g, deps));

  if (!current.lobbyCardPostedAt) {
    await postLobby(client);
    current = (await gateStore.updateGate(current.id, {
      lobbyCardPostedAt: now.toISOString(),
    })) ?? current;
  }

  if (!current.statusCardUpdatedAt) {
    await refreshStatus(client);
    current = (await gateStore.updateGate(current.id, {
      statusCardUpdatedAt: now.toISOString(),
    })) ?? current;
  }

  const isFullRelease = current.state === "open" || current.state === "released_by_commissioner";
  if (isFullRelease) {
    await runSilent(client, current);
    bumpWebsitePeriodCache();

    if (!current.dropsPlannedAt) {
      const openedAt = current.openedAt ? new Date(current.openedAt) : now;
      const inserted = await planDropsForGate(current, openedAt, now, deps);
      logBot(`Planned ${inserted} organic drop(s) for ${current.periodKey} (phase=${current.phase}).`);
      current = (await gateStore.updateGate(current.id, {
        dropsPlannedAt: now.toISOString(),
      })) ?? current;
    }

    if (!current.fanoutCompletedAt) {
      current = (await gateStore.updateGate(current.id, {
        fanoutCompletedAt: now.toISOString(),
      })) ?? current;
    }

    /* Last step after sync data, Elo, records, and analytics: dispatch any due drop now (the Blitz episode) instead of waiting for the next poll tick. */
    const dispatchDue = deps.dispatchDueDrops ?? (async (c: Client) => {
      const { processScheduledDrops } = await import("@/bot/scheduledDrops");
      return processScheduledDrops(c);
    });
    await dispatchDue(client).catch((err) =>
      logError("Immediate scheduled drop dispatch after gate release failed", err),
    );
  }

  return current;
}

/**
 * Evaluate a single waiting or degraded gate against the DynastySyncProbe.
 */
export async function evaluateSingleGate(
  client: Client,
  gate: WeekSyncGateRow,
  deps: SyncGateDeps & { existingMembers?: MembersResponse } = {},
): Promise<WeekSyncGateRow> {
  const gateStore = deps.gateStore ?? getSyncGateStore();
  const probe = deps.probe ?? getDefaultProbe();
  const now = deps.now ? deps.now() : new Date();
  const notify = deps.notifyCommissioner ?? notifyCommissioners;

  /* Stop re-checking degraded gates after SYNC_GATE_DEGRADED_MAX_HOURS */
  if (gate.state === "released_degraded" && gate.degradedAt) {
    const maxHours = getSyncGateDegradedMaxHours();
    if (now.getTime() - Date.parse(gate.degradedAt) > maxHours * 3600_000) {
      return gate;
    }
  }

  const observation = await probe.checkReadiness(gate, {
    existingMembers: deps.existingMembers,
  });

  const evalResult = evaluateGate(gate, observation, now, {
    baseTickSeconds: getSyncGateTickSeconds(),
  });

  const wasDegraded = gate.state === "released_degraded";
  const nowIso = now.toISOString();

  const updated = (await gateStore.updateGate(gate.id, {
    state: evalResult.nextState,
    checkCount: gate.checkCount + 1,
    nextCheckAt: evalResult.nextCheckAt.toISOString(),
    weeklySyncStartedAt: evalResult.report.weeklySyncStartedAt,
    weeklySyncFinishedAt: evalResult.report.weeklySyncFinishedAt,
    readinessReport: evalResult.report,
    lastSyncError: evalResult.report.lastSyncError,
    ...(evalResult.nextState === "open" && !gate.openedAt ? { openedAt: nowIso } : {}),
    ...(evalResult.nextState === "released_degraded" && !gate.degradedAt ? { degradedAt: nowIso } : {}),
  })) ?? gate;

  if (evalResult.nextState === "released_degraded" && !wasDegraded) {
    const label = formatInGameWeekLabel(gate.weekIndex);
    const ceilingMin = getSyncGateCeilingMinutes();
    logWarn(
      `Weekly sync gate ${gate.id} (${gate.periodKey}, ${label}) reached ${ceilingMin}m ceiling. Report: ${JSON.stringify(evalResult.report)}`,
    );

    const leagueId = parseLeagueId(gate.periodKey);
    if (leagueId && !updated.commissionerAlertedAt) {
      await notify(
        client,
        leagueId,
        gate.periodKey,
        "sync-gate-degraded",
        `The weekly sync for ${label} has not finished after ${ceilingMin} minutes. I posted the week advance card only. Podcast, highlights, and roster based updates stay held until the data is ready or you release them.`,
      ).catch((err) => logError("Failed to DM commissioner about degraded sync gate", err));
      await gateStore.updateGate(updated.id, { commissionerAlertedAt: nowIso });
    }

    /* Post only the #lobby advance card and refresh the #week-advances card; no drops planned. */
    return executeGateRelease(client, updated, deps);
  }

  if (evalResult.nextState === "open") {
    const released = await executeGateRelease(client, updated, deps);
    if (wasDegraded) {
      const leagueId = parseLeagueId(gate.periodKey);
      const label = formatInGameWeekLabel(gate.weekIndex);
      if (leagueId) {
        await notify(
          client,
          leagueId,
          gate.periodKey,
          "sync-gate-recovered",
          `The weekly sync for ${label} is now complete. Held organic drops are scheduled.`,
        ).catch((err) => logError("Failed to DM commissioner about gate recovery", err));
      }
    }
    return released;
  }

  return updated;
}

/**
 * Evaluate all due waiting (and eligible degraded) gates for this dynasty.
 */
export async function evaluateActiveGates(
  client: Client,
  deps: SyncGateDeps & { forceAllDue?: boolean; existingMembers?: MembersResponse } = {},
): Promise<{ evaluated: number; waitingRemaining: number }> {
  if (!isSyncGateEnabled()) return { evaluated: 0, waitingRemaining: 0 };
  const gateStore = deps.gateStore ?? getSyncGateStore();
  const dynastyId = getLeagueConfig().dynastyId;
  const now = deps.now ? deps.now() : new Date();
  const active = await gateStore.listActiveGates(dynastyId);

  let evaluated = 0;
  let waitingRemaining = 0;

  for (const gate of active) {
    const isDue = deps.forceAllDue || Date.parse(gate.nextCheckAt) <= now.getTime();
    if (!isDue && gate.state === "waiting") {
      waitingRemaining += 1;
      continue;
    }
    if (!isDue && gate.state === "released_degraded") {
      continue;
    }
    try {
      const after = await evaluateSingleGate(client, gate, deps);
      evaluated += 1;
      if (after.state === "waiting") {
        waitingRemaining += 1;
      }
    } catch (error) {
      logError(`Failed to evaluate sync gate ${gate.id} (${gate.periodKey})`, error);
      if (gate.state === "waiting") waitingRemaining += 1;
    }
  }

  if (waitingRemaining === 0) {
    stopSyncGateTick();
  }
  return { evaluated, waitingRemaining };
}

/**
 * Commissioner manual release ("release held week").
 */
export async function releaseHeldGateByCommissioner(
  client: Client,
  dynastyId: string = getLeagueConfig().dynastyId,
  deps: SyncGateDeps = {},
): Promise<{ released: boolean; label: string | null }> {
  const gateStore = deps.gateStore ?? getSyncGateStore();
  const active = await gateStore.listActiveGates(dynastyId);
  const held = active.find((g) => g.state === "waiting" || g.state === "released_degraded");
  if (!held) {
    return { released: false, label: null };
  }
  const nowIso = (deps.now ? deps.now() : new Date()).toISOString();
  const updated = (await gateStore.updateGate(held.id, {
    state: "released_by_commissioner",
    openedAt: held.openedAt ?? nowIso,
  })) ?? held;
  await executeGateRelease(client, updated, deps);
  return { released: true, label: formatInGameWeekLabel(held.weekIndex) };
}

export function ensureSyncGateTickRunning(client: Client): void {
  if (!isSyncGateEnabled() || globalForGate.syncGateTimer) return;
  const intervalMs = getSyncGateTickSeconds() * 1000;
  const timer = setInterval(() => {
    if (globalForGate.syncGateTickRunning) return;
    globalForGate.syncGateTickRunning = true;
    void evaluateActiveGates(client)
      .catch((error) => logError("Sync gate tick failed", error))
      .finally(() => {
        globalForGate.syncGateTickRunning = false;
      });
  }, intervalMs);
  timer.unref?.();
  globalForGate.syncGateTimer = timer;
}

export function stopSyncGateTick(): void {
  if (globalForGate.syncGateTimer) {
    clearInterval(globalForGate.syncGateTimer);
    globalForGate.syncGateTimer = undefined;
  }
}

/*
 * Bumps the website period cache generation without importing the website
 * module, because several bot test loaders reject new static dependencies.
 * Mirrors bumpPeriodCacheGeneration in lib/website/periodCache.ts.
 */
function bumpWebsitePeriodCache(): void {
  const g = globalThis as typeof globalThis & {
    chaosPeriodCache?: { generation: number; entries: Map<string, unknown>; lastGood: Map<string, unknown> };
  };
  if (!g.chaosPeriodCache) {
    g.chaosPeriodCache = { generation: 1, entries: new Map(), lastGood: new Map() };
    return;
  }
  g.chaosPeriodCache.generation += 1;
  g.chaosPeriodCache.entries.clear();
}
