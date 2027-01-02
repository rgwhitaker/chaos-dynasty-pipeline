import type { Client } from "discord.js";
import { areMatchupPreviewsEnabled, getDynastyApiKey, getLeagueConfig, isOrganicPacingEnabled, isSyncGateEnabled } from "@/bot/config";
import { logBot, logError } from "@/bot/logger";
import { pruneExpiredMemories } from "@/bot/memory";
import { updateStatusDashboard } from "@/bot/statusDashboard";
import { getDynastyStatusSnapshot } from "@/bot/dynastyStatus";
import type { DynastyStatusSnapshot } from "@/bot/dynastyStatus";
import { getApiPeriodKey, syncDynastyWeekFromSnapshot } from "@/bot/dynastyWeekSync";
import { retryRecentSeasonTransitionFailures, syncSeasonContextFromSnapshot } from "@/bot/seasonContext";
import { processDynastyAdvanceNotifications } from "@/bot/dynastyAdvanceNotifications";
import { processDynastyEarlyAdvance } from "@/bot/dynastyEarlyAdvance";
import { processScheduledNewsletter } from "@/bot/newsletter";
import { processRecruitingNews } from "@/bot/recruiting";
import { processRosterAnalysis } from "@/bot/rosterAnalysis";
import { maybeCatchUpCfbAnalytics } from "@/bot/analyticsRecompute";
import { maybeCatchUpPeriodSnapshots } from "@/bot/periodSnapshots";
import { syncEloRankings } from "@/bot/elo";
import { processLeagueRecordBook } from "@/bot/records";
import { processBlitzEpisodes } from "@/bot/blitzRoom";
import { processBlitzXposts } from "@/bot/blitzRoomXposts";
import { processWeekAnnouncements } from "@/bot/weekAnnouncementDelivery";
import { stopAllBurstWatches } from "@/bot/instantAdvance";
import { processRequesterShipNotifications } from "@/bot/requesterShipNotifier";
import { processScheduledDrops } from "@/bot/scheduledDrops";
import { ensureSyncGateTickRunning, evaluateActiveGates, isPeriodGateWaiting, openOrSupersedeGateForTransition, stopSyncGateTick } from "@/bot/syncGate";
import { MS_PER_MINUTE } from "@/bot/time";
import { processWatchPartyLive } from "@/bot/watchParty";
import { processPvpSchedulerFastTick, processPvpSchedulerTick } from "@/bot/pvpScheduler";

export const MEMORY_PRUNE_INTERVAL_MS = 30 * MS_PER_MINUTE;
export const API_STATUS_REFRESH_MS = 5 * MS_PER_MINUTE;
export const WEEK_ANNOUNCEMENT_CHECK_MS = 30_000;
export const WATCH_PARTY_CHECK_MS = 2 * MS_PER_MINUTE;
let watchPartyLastRunMs = 0;
let watchPartyRunning = false;
let pvpLastRunMs = 0;
let pvpRunning = false;

const globalForScheduler = globalThis as typeof globalThis & {
  botSchedulerStarted?: boolean;
  memoryPruneTimer?: ReturnType<typeof setInterval>;
  apiStatusRefreshTimer?: ReturnType<typeof setInterval>;
  apiStatusPollRunning?: boolean;
  weekAnnouncementTimer?: ReturnType<typeof setInterval>;
  weekAnnouncementRunning?: boolean;
  weekAnnouncementPromise?: Promise<void>;
  matchupPreviewRunning?: boolean;
  newsletterRunning?: boolean;
  recordBookRunning?: boolean;
  blitzRoomRunning?: boolean;
};

async function runScheduledMatchups(client: Client): Promise<void> {
  if (!areMatchupPreviewsEnabled() || globalForScheduler.matchupPreviewRunning) return;
  globalForScheduler.matchupPreviewRunning = true;
  try {
    const { generateAndPostMatchups } = await import("@/bot/matchups");
    const result = await generateAndPostMatchups(client);
    if (result.posted > 0) {
      logBot(`Posted ${result.posted} scheduled matchup preview(s).`);
    }
  } catch (error) {
    logError("Failed to process scheduled matchup previews", error);
  } finally {
    globalForScheduler.matchupPreviewRunning = false;
  }
}

async function runStep(label: string, step: () => Promise<unknown>): Promise<void> {
  try {
    await step();
  } catch (error) {
    logError(label, error);
  }
}

async function runEloSync(client: Client, snapshot: DynastyStatusSnapshot): Promise<void> {
  await runStep("Failed to update Elo rankings from Dynasty API data", () =>
    syncEloRankings(client, snapshot),
  );
}

async function runRecordBook(client: Client, snapshot: DynastyStatusSnapshot): Promise<void> {
  if (globalForScheduler.recordBookRunning) return;
  globalForScheduler.recordBookRunning = true;
  try {
    await processLeagueRecordBook(client, snapshot);
  } catch (error) {
    logError("Failed to process the League Record Book", error);
  } finally {
    globalForScheduler.recordBookRunning = false;
  }
}

async function runScheduledNewsletter(
  client: Client,
  snapshot: DynastyStatusSnapshot,
): Promise<void> {
  if (globalForScheduler.newsletterRunning) return;
  globalForScheduler.newsletterRunning = true;
  try {
    await processScheduledNewsletter(client, snapshot);
  } finally {
    globalForScheduler.newsletterRunning = false;
  }
}

async function runBlitzRoomWorker(client: Client): Promise<void> {
  if (globalForScheduler.blitzRoomRunning) return;
  globalForScheduler.blitzRoomRunning = true;
  try {
    await processBlitzEpisodes(client);
  } catch (error) {
    logError("Failed to process Chaos Blitz Room episodes", error);
  } finally {
    globalForScheduler.blitzRoomRunning = false;
  }
}

async function runWeekAnnouncements(client: Client, waitForRunning = false): Promise<void> {
  if (globalForScheduler.weekAnnouncementPromise) {
    // The 5 second retry timer skips when a delivery is already running (no overlap).
    if (!waitForRunning) return;
    // The poll waits, so later phases never start while an advance card is still being posted.
    while (globalForScheduler.weekAnnouncementPromise) {
      await globalForScheduler.weekAnnouncementPromise.catch(() => undefined);
    }
  }
  const run = (async () => {
    globalForScheduler.weekAnnouncementRunning = true;
    try {
      await processWeekAnnouncements(client);
    } finally {
      globalForScheduler.weekAnnouncementRunning = false;
    }
  })();
  globalForScheduler.weekAnnouncementPromise = run;
  try {
    await run;
  } finally {
    if (globalForScheduler.weekAnnouncementPromise === run) {
      globalForScheduler.weekAnnouncementPromise = undefined;
    }
  }
}

async function pollDynastyApi(client: Client): Promise<void> {
  let snapshot: DynastyStatusSnapshot;
  try {
    snapshot = await getDynastyStatusSnapshot();
  } catch (error) {
    logError("Failed to poll Dynasty API for week changes", error);
    await updateStatusDashboard(client);
    // No advance cycle ran, so pending Chaos Blitz Room episodes can still drain.
    await runBlitzRoomWorker(client);
    return;
  }

  // Phase 1: open any weekly sync gate before enqueuing week announcements so announcementTimer cannot race it.
  let transitionResult: Awaited<ReturnType<typeof syncSeasonContextFromSnapshot>> | undefined;
  await runStep("Failed to synchronize shared season context", async () => {
    transitionResult = await syncSeasonContextFromSnapshot(snapshot);
  });
  await runStep("Failed to retry failed season transition listeners", () =>
    retryRecentSeasonTransitionFailures(getLeagueConfig().dynastyId),
  );
  const dynastyId = getLeagueConfig().dynastyId;
  const periodKey = getApiPeriodKey(snapshot.response);
  if (isSyncGateEnabled()) {
    if (transitionResult?.changed && transitionResult.outcome !== "initial_sync" && transitionResult.event) {
      await runStep("Failed to open weekly sync completion gate", () =>
        openOrSupersedeGateForTransition(client, {
          dynastyId,
          periodKey,
          transitionId: transitionResult!.transitionId,
          seasonYear: transitionResult!.event!.to.seasonYear,
          weekIndex: transitionResult!.event!.to.weekIndex,
          phase: transitionResult!.event!.to.phase,
          apiPeriodId: snapshot.response.period.id,
          periodFirstSeenAt: snapshot.response.period.first_seen_at,
          detectedBy: "poll",
        }),
      );
    }
    await runStep("Failed to evaluate active weekly sync gates", () =>
      evaluateActiveGates(client, { existingMembers: snapshot.response }),
    );
  }
  await runStep("Failed to synchronize the calendar from Dynasty API data", () =>
    syncDynastyWeekFromSnapshot(client, snapshot),
  );
  await runStep("Failed to process PvP game scheduling", () =>
    processPvpSchedulerTick(client, snapshot),
  );
  await runEloSync(client, snapshot);
  await runStep("Failed to process the Dynasty early-advance deadline", () =>
    processDynastyEarlyAdvance(client, snapshot),
  );
  await runStep("Failed to process Dynasty advance notifications", () =>
    processDynastyAdvanceNotifications(client, snapshot),
  );

  // Phase 2: primary advance notification and persistent status card, gated while weekly sync is pending.
  await runStep("Week announcement processing failed", () => runWeekAnnouncements(client, true));

  const gateWaiting = isSyncGateEnabled()
    ? await isPeriodGateWaiting(dynastyId, periodKey).catch(() => false)
    : false;
  if (gateWaiting) {
    // Hold persistent status card and Phase 3/4 Discord posts while the Weekly Sync Completion Gate is waiting.
    return;
  }

  await runStep("Failed to catch up CFB analytics snapshot", () =>
    maybeCatchUpCfbAnalytics(dynastyId, periodKey),
  );
  await runStep("Failed to catch up period snapshots", () =>
    maybeCatchUpPeriodSnapshots(dynastyId, snapshot),
  );

  await runStep("Failed to refresh the persistent week advances status card", () =>
    updateStatusDashboard(client, snapshot),
  );

  // Phase 3: secondary league updates. Each step is isolated so one failure never blocks the rest.
  await runRecordBook(client, snapshot);
  // The Daily Drive is a website recap, so it runs every period even when organic pacing is on.
  // It starts here, after the snapshots, and is not awaited, so it never delays Blitz.
  void runStep("Failed to process the weekly Daily Drive edition", () =>
    runScheduledNewsletter(client, snapshot),
  );
  if (!isOrganicPacingEnabled()) {
    // Heavy Discord dumps are retired when organic pacing is enabled; they live on the website and card buttons.
    await runStep("Failed to post the preseason roster analysis", () =>
      processRosterAnalysis(client, snapshot),
    );
    await runScheduledMatchups(client);
    await runStep("Failed to process recruiting news", () => processRecruitingNews(client, snapshot));
  }
  await runStep("Failed to process Chaos Blitz Room mid-week X-posts", () =>
    processBlitzXposts(client, snapshot),
  );

  // Phase 4: the Chaos Blitz Room podcast runs last, after every other step finished.
  await runBlitzRoomWorker(client);
}

async function runDynastyApiPoll(client: Client): Promise<void> {
  if (globalForScheduler.apiStatusPollRunning) return;
  globalForScheduler.apiStatusPollRunning = true;
  try {
    await pollDynastyApi(client);
  } finally {
    globalForScheduler.apiStatusPollRunning = false;
  }
}

export function startScheduler(client: Client): void {
  if (globalForScheduler.botSchedulerStarted) {
    return;
  }
  globalForScheduler.botSchedulerStarted = true;
  logBot("Starting bot maintenance scheduler.");

  void pruneExpiredMemories().catch((error) =>
    logError("Initial bot memory pruning failed", error),
  );

  const pruneTimer = setInterval(() => {
    void pruneExpiredMemories().catch((error) =>
      logError("Bot memory pruning failed", error),
    );
  }, MEMORY_PRUNE_INTERVAL_MS);
  pruneTimer.unref?.();
  globalForScheduler.memoryPruneTimer = pruneTimer;

  // Startup drain: only post pending announcements here. The podcast worker runs at the end of the API poll.
  void runWeekAnnouncements(client).catch((error) => logError("Week announcement processing failed", error));
  void processRequesterShipNotifications(client).catch((error) => logError("Requester ship notification failed", error));
  const announcementTimer = setInterval(() => {
    void runWeekAnnouncements(client).catch((error) => logError("Week announcement processing failed", error));
    void processRequesterShipNotifications(client).catch((error) => logError("Requester ship notification failed", error));
    if (isOrganicPacingEnabled()) {
      void processScheduledDrops(client).catch((error) => logError("Scheduled drop dispatch failed", error));
    }
    if (Date.now() - pvpLastRunMs >= 2 * MS_PER_MINUTE && !pvpRunning) {
      pvpLastRunMs = Date.now();
      pvpRunning = true;
      void processPvpSchedulerFastTick(client)
        .catch((error) => logError("PvP scheduler: fast tick failed", error))
        .finally(() => {
          pvpRunning = false;
        });
    }
    if (Date.now() - watchPartyLastRunMs >= WATCH_PARTY_CHECK_MS && !watchPartyRunning) {
      watchPartyLastRunMs = Date.now();
      watchPartyRunning = true;
      void processWatchPartyLive(client)
        .catch((error) => logError("Watch Party live check failed", error))
        .finally(() => {
          watchPartyRunning = false;
        });
    }
    // Without Dynasty API polling there is no end-of-poll worker, so drain episodes here instead.
    if (!getDynastyApiKey() && !globalForScheduler.apiStatusPollRunning) {
      void runBlitzRoomWorker(client);
    }
  }, WEEK_ANNOUNCEMENT_CHECK_MS);

  if (isSyncGateEnabled()) {
    void evaluateActiveGates(client)
      .then((res) => {
        if (res.waitingRemaining > 0) {
          ensureSyncGateTickRunning(client);
        }
      })
      .catch((error) => logError("Initial sync gate resume failed", error));
  }
  announcementTimer.unref?.();
  globalForScheduler.weekAnnouncementTimer = announcementTimer;

  if (getDynastyApiKey()) {
    void runDynastyApiPoll(client).catch((error) => logError("Dynasty API poll failed", error));
    const apiStatusTimer = setInterval(() => {
      void runDynastyApiPoll(client).catch((error) => logError("Dynasty API poll failed", error));
    }, API_STATUS_REFRESH_MS);
    apiStatusTimer.unref?.();
    globalForScheduler.apiStatusRefreshTimer = apiStatusTimer;
    logBot(`Checking Dynasty API for week changes every ${API_STATUS_REFRESH_MS / MS_PER_MINUTE} minutes.`);
  } else {
    void updateStatusDashboard(client);
    void runBlitzRoomWorker(client);
  }
}

export function stopScheduler(): void {
  if (globalForScheduler.memoryPruneTimer) {
    clearInterval(globalForScheduler.memoryPruneTimer);
    globalForScheduler.memoryPruneTimer = undefined;
  }
  if (globalForScheduler.weekAnnouncementTimer) {
    clearInterval(globalForScheduler.weekAnnouncementTimer);
    globalForScheduler.weekAnnouncementTimer = undefined;
  }
  if (globalForScheduler.apiStatusRefreshTimer) {
    clearInterval(globalForScheduler.apiStatusRefreshTimer);
    globalForScheduler.apiStatusRefreshTimer = undefined;
  }
  stopSyncGateTick();
  stopAllBurstWatches();
  globalForScheduler.botSchedulerStarted = false;
}
