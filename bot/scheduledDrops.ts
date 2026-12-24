import { randomUUID } from "node:crypto";
import type { Client } from "discord.js";
import { enqueueBlitzEpisode, processBlitzEpisodes } from "@/bot/blitzRoom";
import { deliverOneBlitzXpostDrop } from "@/bot/blitzRoomXposts";
import {
  getDropMaxLatenessHours,
  getLeagueConfig,
  isMarqueeDropsEnabled,
  isOrganicPacingEnabled,
} from "@/bot/config";
import { logBot, logError } from "@/bot/logger";
import { deliverOneRecordBookAlertDrop } from "@/bot/records";
import { deliverOneRumorMillXpostDrop } from "@/bot/rumorMill";
import { getSeasonContextService } from "@/bot/seasonContext";
import { getReadyStore } from "@/bot/store/readyStore";
import {
  getScheduledDropStore,
  type ScheduledDropRow,
  type ScheduledDropStore,
} from "@/bot/store/scheduledDropStore";

export interface ScheduledDropDispatchDeps {
  dropStore?: ScheduledDropStore;
  getCurrentPeriodKey?: (dynastyId: string) => Promise<string | null>;
  enqueueEpisode?: typeof enqueueBlitzEpisode;
  runBlitzWorker?: (client: Client) => Promise<unknown>;
  deliverBlitzXpost?: (
    client: Client,
    drop: ScheduledDropRow,
  ) => Promise<{ posted: boolean; channelId?: string; messageId?: string; reason?: string }>;
  deliverRecordBookAlert?: (
    client: Client,
    drop: ScheduledDropRow,
  ) => Promise<{ posted: boolean; channelId?: string; messageId?: string; reason?: string }>;
  deliverRumorMillXpost?: (
    client: Client,
    drop: ScheduledDropRow,
  ) => Promise<{ posted: boolean; channelId?: string; messageId?: string; reason?: string }>;
  now?: () => Date;
}

async function resolveCurrentPeriodKey(dynastyId: string): Promise<string | null> {
  try {
    const ctx = await getSeasonContextService().getActiveSeasonContext(dynastyId);
    if (ctx.apiPeriodKey) return ctx.apiPeriodKey;
  } catch {
    /* Fall back to ready store calendar state. */
  }
  try {
    const week = await getReadyStore().getWeekState();
    return week.apiPeriodKey ?? null;
  } catch {
    return null;
  }
}

/**
 * Claim and dispatch due organic scheduled drops for the current period.
 * Called on the 5-second announcement timer when ORGANIC_PACING_ENABLED is true.
 */
export async function processScheduledDrops(
  client: Client,
  deps: ScheduledDropDispatchDeps = {},
): Promise<{ dispatched: number; staleMarked: number }> {
  if (!isOrganicPacingEnabled()) {
    return { dispatched: 0, staleMarked: 0 };
  }

  const dynastyId = getLeagueConfig().dynastyId;
  const dropStore = deps.dropStore ?? getScheduledDropStore();
  const now = deps.now ? deps.now() : new Date();

  const maxLateMs = getDropMaxLatenessHours() * 3600_000;
  const staleCutoffIso = new Date(now.getTime() - maxLateMs).toISOString();
  const staleMarked = await dropStore.markStaleDrops(dynastyId, staleCutoffIso);

  const currentPeriodKey = deps.getCurrentPeriodKey
    ? await deps.getCurrentPeriodKey(dynastyId)
    : await resolveCurrentPeriodKey(dynastyId);

  if (!currentPeriodKey) {
    return { dispatched: 0, staleMarked };
  }

  const claimToken = randomUUID();
  const drop = await dropStore.claimDueDrop(dynastyId, claimToken, currentPeriodKey);
  if (!drop) {
    return { dispatched: 0, staleMarked };
  }

  try {
    if (drop.kind === "blitz_episode") {
      const enqueue = deps.enqueueEpisode ?? enqueueBlitzEpisode;
      const runWorker = deps.runBlitzWorker ?? ((c) => processBlitzEpisodes(c, dynastyId));
      await enqueue({
        dynastyId: drop.dynastyId,
        periodKey: drop.periodKey,
        previousWeek: Math.max(0, drop.weekIndex - 1),
        currentWeek: drop.weekIndex,
      });
      await runWorker(client);
      await dropStore.finishDrop({
        id: drop.id,
        claimToken,
        status: "posted",
      });
      logBot(`Dispatched organic blitz_episode drop for ${drop.periodKey}.`);
      return { dispatched: 1, staleMarked };
    }

    if (drop.kind === "blitz_xpost") {
      const deliver = deps.deliverBlitzXpost ?? deliverOneBlitzXpostDrop;
      const res = await deliver(client, drop);
      if (res.posted) {
        await dropStore.finishDrop({
          id: drop.id,
          claimToken,
          status: "posted",
          channelId: res.channelId ?? null,
          messageId: res.messageId ?? null,
        });
      } else {
        await dropStore.finishDrop({
          id: drop.id,
          claimToken,
          status: res.reason === "cap" ? "skipped_cap" : "skipped_stale",
          error: res.reason ?? "no_pending_candidate",
        });
      }
      return { dispatched: 1, staleMarked };
    }

    if (drop.kind === "record_book_alert") {
      const deliver = deps.deliverRecordBookAlert ?? deliverOneRecordBookAlertDrop;
      const res = await deliver(client, drop);
      if (res.posted) {
        await dropStore.finishDrop({
          id: drop.id,
          claimToken,
          status: "posted",
          channelId: res.channelId ?? null,
          messageId: res.messageId ?? null,
        });
      } else {
        await dropStore.finishDrop({
          id: drop.id,
          claimToken,
          status: res.reason === "cap" ? "skipped_cap" : "skipped_stale",
          error: res.reason ?? "no_pending_alert",
        });
      }
      return { dispatched: 1, staleMarked };
    }

    if (drop.kind === "rumor_mill") {
      const deliver = deps.deliverRumorMillXpost ?? deliverOneRumorMillXpostDrop;
      const res = await deliver(client, drop);
      if (res.posted) {
        await dropStore.finishDrop({
          id: drop.id,
          claimToken,
          status: "posted",
          channelId: res.channelId ?? null,
          messageId: res.messageId ?? null,
        });
      } else {
        await dropStore.finishDrop({
          id: drop.id,
          claimToken,
          status: res.reason === "cap" ? "skipped_cap" : "skipped_stale",
          error: res.reason ?? "no_pending_rumor",
        });
      }
      return { dispatched: 1, staleMarked };
    }

    if (drop.kind === "marquee") {
      if (!isMarqueeDropsEnabled()) {
        await dropStore.finishDrop({
          id: drop.id,
          claimToken,
          status: "skipped_phase",
          error: "MARQUEE_DROPS_ENABLED is false",
        });
        return { dispatched: 0, staleMarked };
      }
      await dropStore.finishDrop({
        id: drop.id,
        claimToken,
        status: "posted",
      });
      return { dispatched: 1, staleMarked };
    }

    await dropStore.finishDrop({
      id: drop.id,
      claimToken,
      status: "skipped_phase",
      error: "Unsupported drop kind",
    });
    return { dispatched: 0, staleMarked };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logError(`Failed to dispatch scheduled drop ${drop.id} (${drop.kind})`, error);
    await dropStore.finishDrop({
      id: drop.id,
      claimToken,
      status: "failed",
      error: message,
    });
    return { dispatched: 0, staleMarked };
  }
}
