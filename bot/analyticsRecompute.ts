/* Bot wrapper for CFB pre-calculated analytics recompute with 60s timeout and non-fatal logging. */

import type { Client } from "discord.js";
import { getDynastyApiClient } from "@/bot/dynastyStatus";
import { logBot, logError } from "@/bot/logger";
import { recomputeCfbAnalyticsSnapshot } from "@/lib/analytics/recompute";
import type { WeekSyncGateRow } from "@/lib/pacing/syncGate";
import { isSyncGateEnabled } from "@/bot/config";
import { getSyncGateStore, type SyncGateStore } from "@/bot/store/syncGateStore";
import { hasSupabaseServiceCredentials } from "@/lib/supabase/service";

export const ANALYTICS_RECOMPUTE_TIMEOUT_MS = 60_000;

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

export async function recomputeCfbAnalyticsForGate(
  _client: Client,
  gate: WeekSyncGateRow,
): Promise<void> {
  if (!hasSupabaseServiceCredentials()) return;
  const result = await withTimeout(
    recomputeCfbAnalyticsSnapshot({
      dynastyId: gate.dynastyId,
      trigger: "gate_release",
      apiClient: getDynastyApiClient(),
      seasonYear: gate.seasonYear,
      weekIndex: gate.weekIndex,
      timeoutMs: ANALYTICS_RECOMPUTE_TIMEOUT_MS,
    }),
    ANALYTICS_RECOMPUTE_TIMEOUT_MS,
    "CFB analytics gate recompute",
  );
  logBot(
    `CFB analytics gate recompute (${gate.seasonYear} wk ${gate.weekIndex}): status=${result.status}, roster=${result.rosterRows}, matchup=${result.matchupRows}, teamSeason=${result.teamSeasonRows}, player=${result.playerRows}`,
  );
}

/**
 * Spec 7.1: a degraded release (released_degraded) does not recompute analytics.
 * The scheduler catch-up must honor that until the gate later opens or the
 * commissioner releases it. When the sync gate is disabled there is no gate.
 */
export async function isPeriodGateReleasedDegraded(
  dynastyId: string,
  periodKey: string,
  gateStore: SyncGateStore = getSyncGateStore(),
): Promise<boolean> {
  if (!isSyncGateEnabled()) return false;
  const gate = await gateStore.getGateByPeriod(dynastyId, periodKey);
  return gate?.state === "released_degraded";
}

export async function maybeCatchUpCfbAnalytics(
  dynastyId: string,
  periodKey?: string,
  gateStore?: SyncGateStore,
): Promise<void> {
  if (!hasSupabaseServiceCredentials()) return;
  try {
    if (periodKey) {
      const degraded = await (gateStore
        ? isPeriodGateReleasedDegraded(dynastyId, periodKey, gateStore)
        : isPeriodGateReleasedDegraded(dynastyId, periodKey)
      ).catch(() => false);
      if (degraded) return;
    }
    const result = await withTimeout(
      recomputeCfbAnalyticsSnapshot({
        dynastyId,
        trigger: "scheduler",
        apiClient: getDynastyApiClient(),
        timeoutMs: ANALYTICS_RECOMPUTE_TIMEOUT_MS,
      }),
      ANALYTICS_RECOMPUTE_TIMEOUT_MS,
      "CFB analytics scheduler catch-up",
    );
    if (result.status !== "skipped_unchanged") {
      logBot(
        `CFB analytics scheduler catch-up (${result.seasonYear} wk ${result.weekIndex}): status=${result.status}, roster=${result.rosterRows}, matchup=${result.matchupRows}, teamSeason=${result.teamSeasonRows}, player=${result.playerRows}`,
      );
    }
  } catch (error) {
    logError("CFB analytics scheduler catch-up failed", error);
  }
}
