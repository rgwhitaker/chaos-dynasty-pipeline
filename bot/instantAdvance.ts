import type { Client, Message } from "discord.js";
import type { MembersResponse } from "cfb27-dynasty";
import {
  getInstantAdvanceCooldownSeconds,
  getLeagueConfig,
  isInstantAdvanceBurstWatchEnabled,
  isInstantAdvanceEnabled,
  isSyncGateEnabled,
} from "@/bot/config";
import {
  getDynastyApiClient,
  type DynastyStatusSnapshot,
} from "@/bot/dynastyStatus";
import {
  getApiPeriodDisplayName,
  getApiPeriodKey,
  syncDynastyWeekFromSnapshot,
} from "@/bot/dynastyWeekSync";
import { logBot, logError } from "@/bot/logger";
import { getSeasonContextService, syncSeasonContextFromSnapshot } from "@/bot/seasonContext";
import { getDynastyMemberLinkStore } from "@/bot/store/dynastyMemberLinks";
import { getInstantAdvanceStore, type InstantAdvanceStore } from "@/bot/store/instantAdvanceStore";
import { getReadyStore } from "@/bot/store/readyStore";
import { getSyncGateStore, type SyncGateStore } from "@/bot/store/syncGateStore";
import {
  evaluateActiveGates,
  openOrSupersedeGateForTransition,
} from "@/bot/syncGate";
import { parseAdvanceIntent } from "@/lib/pacing/advanceIntent";
import { createDynastySyncProbe, type DynastySyncProbe } from "@/lib/pacing/dynastySyncProbe";
import {
  runInstantAdvanceCheck,
  type InstantAdvanceCheckResult,
  type InstantAdvanceSource,
} from "@/lib/pacing/instantAdvance";
import { formatInGameWeekLabel } from "@/lib/season/labels";

const BURST_WATCH_INTERVAL_MS = 60_000;
const BURST_WATCH_MAX_TICKS = 10;

const globalForBurst = globalThis as typeof globalThis & {
  burstWatchTimers?: Map<string, ReturnType<typeof setInterval>>;
};

function getBurstWatchMap(): Map<string, ReturnType<typeof setInterval>> {
  if (!globalForBurst.burstWatchTimers) {
    globalForBurst.burstWatchTimers = new Map();
  }
  return globalForBurst.burstWatchTimers;
}

export function stopBurstWatch(dynastyId: string): void {
  const map = getBurstWatchMap();
  const timer = map.get(dynastyId);
  if (timer) {
    clearInterval(timer);
    map.delete(dynastyId);
  }
}

export function stopAllBurstWatches(): void {
  const map = getBurstWatchMap();
  for (const timer of map.values()) {
    clearInterval(timer);
  }
  map.clear();
}

function startBurstWatch(client: Client, dynastyId: string): void {
  if (!isInstantAdvanceBurstWatchEnabled()) return;
  const map = getBurstWatchMap();
  if (map.has(dynastyId)) return;

  let ticks = 0;
  const timer = setInterval(() => {
    ticks += 1;
    if (ticks > BURST_WATCH_MAX_TICKS) {
      stopBurstWatch(dynastyId);
      return;
    }
    void (async () => {
      try {
        const probe = createDynastySyncProbe(getDynastyApiClient());
        const { members } = await probe.readCurrent();
        const synced = await applySnapshotToSharedSyncPath(client, members, "poll");
        if (synced.changed) {
          logBot(`Burst watch detected new period ${synced.periodKey} (${synced.newLabel}).`);
          stopBurstWatch(dynastyId);
        }
      } catch (error) {
        logError("Instant advance burst watch tick failed", error);
      }
    })();
  }, BURST_WATCH_INTERVAL_MS);
  timer.unref?.();
  map.set(dynastyId, timer);
}

async function buildSnapshotFromMembers(members: MembersResponse): Promise<DynastyStatusSnapshot> {
  const links = await getDynastyMemberLinkStore()
    .listForLeague(members.league_id)
    .catch(() => []);
  return {
    response: members,
    links,
    pulledAt: new Date().toISOString(),
    periodDisplayName: getApiPeriodDisplayName(members.period),
  };
}

export async function applySnapshotToSharedSyncPath(
  client: Client,
  members: MembersResponse,
  detectedBy: "poll" | "instant_button" | "instant_mention",
): Promise<{
  changed: boolean;
  newLabel: string;
  periodKey: string;
  gateState: import("@/lib/pacing/syncGate").SyncGateState | null;
}> {
  const dynastyId = getLeagueConfig().dynastyId;
  const snapshot = await buildSnapshotFromMembers(members);
  const periodKey = getApiPeriodKey(members);

  const transition = await syncSeasonContextFromSnapshot(snapshot);
  const gateStore = getSyncGateStore();

  const changed = Boolean(transition?.changed && transition.outcome !== "initial_sync");
  if (changed && isSyncGateEnabled() && transition?.event) {
    const weekIndex = transition.event.to.weekIndex;
    const phase = transition.event.to.phase;
    await openOrSupersedeGateForTransition(client, {
      dynastyId,
      periodKey,
      transitionId: transition.transitionId,
      seasonYear: transition.event.to.seasonYear,
      weekIndex,
      phase,
      apiPeriodId: members.period.id,
      periodFirstSeenAt: members.period.first_seen_at,
      detectedBy,
    });
    await evaluateActiveGates(client, { forceAllDue: true, existingMembers: members });
  } else if (isSyncGateEnabled()) {
    await evaluateActiveGates(client, { forceAllDue: true, existingMembers: members });
  }

  await syncDynastyWeekFromSnapshot(client, snapshot);

  const gate = await gateStore.getGateByPeriod(dynastyId, periodKey);
  const weekState = await getReadyStore().getWeekState().catch(() => null);
  const label = weekState
    ? formatInGameWeekLabel(weekState.weekNumber)
    : snapshot.periodDisplayName;

  return {
    changed,
    newLabel: label,
    periodKey,
    gateState: gate?.state ?? null,
  };
}

export async function triggerInstantAdvanceCheck(input: {
  client: Client;
  source: InstantAdvanceSource;
  actorDiscordId: string;
  store?: InstantAdvanceStore;
  gateStore?: SyncGateStore;
  probe?: DynastySyncProbe;
}): Promise<InstantAdvanceCheckResult> {
  const dynastyId = getLeagueConfig().dynastyId;
  const store = input.store ?? getInstantAdvanceStore();
  const gateStore = input.gateStore ?? getSyncGateStore();
  const probe = input.probe ?? createDynastySyncProbe(getDynastyApiClient());
  const detectedBy = input.source === "button" ? "instant_button" : "instant_mention";

  const result = await runInstantAdvanceCheck(
    {
      dynastyId,
      source: input.source,
      actorDiscordId: input.actorDiscordId,
    },
    {
      claimCheck: (args) => store.claimCheck(args),
      finishCheck: (args) => store.finishCheck(args),
      readCurrent: () => probe.readCurrent(),
      getCurrentPeriodInfo: async (dId) => {
        try {
          const ctx = await getSeasonContextService().getActiveSeasonContext(dId);
          const gate = ctx.apiPeriodKey ? await gateStore.getGateByPeriod(dId, ctx.apiPeriodKey) : null;
          return {
            periodKey: ctx.apiPeriodKey,
            label: ctx.weekLabel,
            gateState: gate?.state ?? null,
          };
        } catch {
          const week = await getReadyStore().getWeekState();
          const gate = week.apiPeriodKey ? await gateStore.getGateByPeriod(dId, week.apiPeriodKey) : null;
          return {
            periodKey: week.apiPeriodKey ?? null,
            label: formatInGameWeekLabel(week.weekNumber),
            gateState: gate?.state ?? null,
          };
        }
      },
      syncFromMembers: (members) => applySnapshotToSharedSyncPath(input.client, members, detectedBy),
      cooldownSeconds: getInstantAdvanceCooldownSeconds(),
    },
  );

  if (result.startBurstWatch) {
    startBurstWatch(input.client, dynastyId);
  } else if (result.outcome === "changed") {
    stopBurstWatch(dynastyId);
  }

  return result;
}

/**
 * Mention trigger handler called from bot/chat.ts after feedback intake and before commissioner override.
 */
export async function handleInstantAdvanceMessage(
  message: Message,
  prompt: string,
): Promise<boolean> {
  if (!isInstantAdvanceEnabled() || !parseAdvanceIntent(prompt)) {
    return false;
  }

  const ack = await message.reply({
    content: "Checking the Dynasty API for the new week now...",
    allowedMentions: { parse: [], repliedUser: false },
  });

  try {
    const result = await triggerInstantAdvanceCheck({
      client: message.client,
      source: "mention",
      actorDiscordId: message.author.id,
    });
    await ack.edit({
      content: result.reply,
      allowedMentions: { parse: [] },
    });
  } catch (error) {
    logError("Instant advance mention handler failed", error);
    await ack.edit({
      content: "I couldn't reach the Dynasty API just now. Try again in a minute.",
      allowedMentions: { parse: [] },
    });
  }
  return true;
}
