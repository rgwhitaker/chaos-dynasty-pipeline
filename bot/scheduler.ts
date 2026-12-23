import type { Client } from "discord.js";
import { areMatchupPreviewsEnabled, getDynastyApiKey } from "@/bot/config";
import { logBot, logError } from "@/bot/logger";
import { pruneExpiredMemories } from "@/bot/memory";
import { updateStatusDashboard } from "@/bot/statusDashboard";
import { getDynastyStatusSnapshot } from "@/bot/dynastyStatus";
import type { DynastyStatusSnapshot } from "@/bot/dynastyStatus";
import { syncDynastyWeekFromSnapshot } from "@/bot/dynastyWeekSync";
import { processDynastyAdvanceNotifications } from "@/bot/dynastyAdvanceNotifications";
import { processDynastyEarlyAdvance } from "@/bot/dynastyEarlyAdvance";
import { processScheduledNewsletter } from "@/bot/newsletter";
import { processRecruitingNews } from "@/bot/recruiting";
import { processRosterAnalysis } from "@/bot/rosterAnalysis";
import { syncEloRankings } from "@/bot/elo";
import { processLeagueRecordBook } from "@/bot/records";
import { processBlitzEpisodes } from "@/bot/blitzRoom";
import { processBlitzXposts } from "@/bot/blitzRoomXposts";
import { processWeekAnnouncements } from "@/bot/weekAnnouncementDelivery";
import { MS_PER_MINUTE } from "@/bot/time";

export const MEMORY_PRUNE_INTERVAL_MS = 30 * MS_PER_MINUTE;
export const API_STATUS_REFRESH_MS = 5 * MS_PER_MINUTE;
export const WEEK_ANNOUNCEMENT_CHECK_MS = 5_000;

const globalForScheduler = globalThis as typeof globalThis & {
  botSchedulerStarted?: boolean;
  memoryPruneTimer?: ReturnType<typeof setInterval>;
  apiStatusRefreshTimer?: ReturnType<typeof setInterval>;
  apiStatusPollRunning?: boolean;
  weekAnnouncementTimer?: ReturnType<typeof setInterval>;
  weekAnnouncementRunning?: boolean;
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

async function runEloThenRecordBook(
  client: Client,
  snapshot: DynastyStatusSnapshot,
): Promise<void> {
  try {
    await syncEloRankings(client, snapshot);
  } catch (error) {
    logError("Failed to update Elo rankings from Dynasty API data", error);
  }
  if (globalForScheduler.recordBookRunning) return;
  globalForScheduler.recordBookRunning = true;
  try {
    await processLeagueRecordBook(client, snapshot);
  } catch (error) {
    logError("Failed to process the League Record Book", error);
  } finally {
    globalForScheduler.recordBookRunning = false;
  }
  try {
    await processBlitzXposts(client, snapshot);
  } catch (error) {
    logError("Failed to process Chaos Blitz Room mid-week X-posts", error);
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

async function runWeekAnnouncements(client: Client): Promise<void> {
  if (globalForScheduler.weekAnnouncementRunning) return;
  globalForScheduler.weekAnnouncementRunning = true;
  try {
    await processWeekAnnouncements(client);
  } finally {
    globalForScheduler.weekAnnouncementRunning = false;
  }
  void runBlitzRoomWorker(client);
}

async function pollDynastyApi(client: Client): Promise<void> {
  let snapshot: DynastyStatusSnapshot;
  try {
    snapshot = await getDynastyStatusSnapshot();
  } catch (error) {
    logError("Failed to poll Dynasty API for week changes", error);
    await updateStatusDashboard(client);
    return;
  }

  try {
    await syncDynastyWeekFromSnapshot(client, snapshot);
    await runWeekAnnouncements(client);
    void runScheduledMatchups(client).catch((error) =>
      logError("Failed to process scheduled matchup previews", error),
    );
  } catch (error) {
    logError("Failed to synchronize the calendar from Dynasty API data", error);
  }

  try {
    await processDynastyEarlyAdvance(client, snapshot);
  } catch (error) {
    logError("Failed to process the Dynasty early-advance deadline", error);
  }

  try {
    await processDynastyAdvanceNotifications(client, snapshot);
  } catch (error) {
    logError("Failed to process Dynasty advance notifications", error);
  }

  await updateStatusDashboard(client, snapshot);
  // Not awaited: a first-time backfill must not hold up week detection.
  void runEloThenRecordBook(client, snapshot);

  void runScheduledNewsletter(client, snapshot).catch((error) =>
    logError("Failed to process the weekly Daily Drive edition", error),
  );

  try {
    await processRosterAnalysis(client, snapshot);
  } catch (error) {
    logError("Failed to post the preseason roster analysis", error);
  }

  void processRecruitingNews(client, snapshot).catch((error) =>
    logError("Failed to process recruiting news", error),
  );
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

  void runWeekAnnouncements(client).catch((error) => logError("Week announcement processing failed", error));
  const announcementTimer = setInterval(() => {
    void runWeekAnnouncements(client).catch((error) => logError("Week announcement processing failed", error));
  }, WEEK_ANNOUNCEMENT_CHECK_MS);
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
  globalForScheduler.botSchedulerStarted = false;
}
