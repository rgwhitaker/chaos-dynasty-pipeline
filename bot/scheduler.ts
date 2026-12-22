import type { Client } from "discord.js";
import { getDynastyApiKey, getStatusChannelId } from "@/bot/config";
import { logBot, logError } from "@/bot/logger";
import { pruneExpiredMemories } from "@/bot/memory";
import { updateStatusDashboard } from "@/bot/statusDashboard";
import { MS_PER_MINUTE } from "@/bot/time";

export const MEMORY_PRUNE_INTERVAL_MS = 30 * MS_PER_MINUTE;
export const API_STATUS_REFRESH_MS = 5 * MS_PER_MINUTE;

const globalForScheduler = globalThis as typeof globalThis & {
  botSchedulerStarted?: boolean;
  memoryPruneTimer?: ReturnType<typeof setInterval>;
  apiStatusRefreshTimer?: ReturnType<typeof setInterval>;
};

export function startScheduler(client: Client): void {
  if (globalForScheduler.botSchedulerStarted) {
    return;
  }
  globalForScheduler.botSchedulerStarted = true;
  logBot("Starting bot maintenance scheduler.");

  void updateStatusDashboard(client);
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

  if (getDynastyApiKey() && getStatusChannelId()) {
    const apiStatusTimer = setInterval(() => {
      void updateStatusDashboard(client);
    }, API_STATUS_REFRESH_MS);
    apiStatusTimer.unref?.();
    globalForScheduler.apiStatusRefreshTimer = apiStatusTimer;
    logBot(`Refreshing Dynasty API status every ${API_STATUS_REFRESH_MS / MS_PER_MINUTE} minutes.`);
  }
}
