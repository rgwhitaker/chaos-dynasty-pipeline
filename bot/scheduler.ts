import type { Client } from "discord.js";
import { getDynastyApiKey } from "@/bot/config";
import { logBot, logError } from "@/bot/logger";
import { pruneExpiredMemories } from "@/bot/memory";
import { updateStatusDashboard } from "@/bot/statusDashboard";
import { getDynastyStatusSnapshot } from "@/bot/dynastyStatus";
import type { DynastyStatusSnapshot } from "@/bot/dynastyStatus";
import { syncDynastyWeekFromSnapshot } from "@/bot/dynastyWeekSync";
import { MS_PER_MINUTE } from "@/bot/time";

export const MEMORY_PRUNE_INTERVAL_MS = 30 * MS_PER_MINUTE;
export const API_STATUS_REFRESH_MS = 5 * MS_PER_MINUTE;

const globalForScheduler = globalThis as typeof globalThis & {
  botSchedulerStarted?: boolean;
  memoryPruneTimer?: ReturnType<typeof setInterval>;
  apiStatusRefreshTimer?: ReturnType<typeof setInterval>;
};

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
  } catch (error) {
    logError("Failed to synchronize the calendar from Dynasty API data", error);
  }

  await updateStatusDashboard(client, snapshot);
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

  if (getDynastyApiKey()) {
    void pollDynastyApi(client);
    const apiStatusTimer = setInterval(() => {
      void pollDynastyApi(client);
    }, API_STATUS_REFRESH_MS);
    apiStatusTimer.unref?.();
    globalForScheduler.apiStatusRefreshTimer = apiStatusTimer;
    logBot(`Checking Dynasty API for week changes every ${API_STATUS_REFRESH_MS / MS_PER_MINUTE} minutes.`);
  } else {
    void updateStatusDashboard(client);
  }
}
