import type { Client, MessageCreateOptions } from "discord.js";
import { fetchSendableTextChannel } from "@/bot/channels";
import { getAnnounceChannelId, getLeagueConfig, getStatusChannelId } from "@/bot/config";
import { logError } from "@/bot/logger";
import { getBotStateStore } from "@/bot/store/botStateStore";
import { getReadyStore } from "@/bot/store/readyStore";
import { formatDeadline } from "@/bot/ui/readyMessage";

const globalForNotifications = globalThis as typeof globalThis & {
  readyNotificationQueue?: Promise<void>;
  earlyAdvanceTimer?: ReturnType<typeof setTimeout>;
  earlyAdvanceTimerKey?: string;
};

function scheduleBoundaryCheck(client: Client, cycle?: string, at?: string): void {
  const delay = at ? Date.parse(at) - Date.now() : NaN;
  const key = cycle && at && delay > 0 ? `${cycle}:${at}` : undefined;
  if (key === globalForNotifications.earlyAdvanceTimerKey) return;
  if (globalForNotifications.earlyAdvanceTimer) clearTimeout(globalForNotifications.earlyAdvanceTimer);
  globalForNotifications.earlyAdvanceTimer = undefined;
  globalForNotifications.earlyAdvanceTimerKey = key;
  if (!key) return;
  const timer = setTimeout(() => {
    globalForNotifications.earlyAdvanceTimer = undefined;
    globalForNotifications.earlyAdvanceTimerKey = undefined;
    void notifyCommissionersIfEveryoneReady(client);
  }, Math.min(delay, 2_147_483_647));
  timer.unref?.();
  globalForNotifications.earlyAdvanceTimer = timer;
}

async function resolveNotifyChannel(client: Client) {
  const channelId = getAnnounceChannelId() ?? getStatusChannelId();
  return channelId ? fetchSendableTextChannel(client, channelId) : undefined;
}

/**
 * Reconcile announcements after readiness/schedule changes and on scheduler
 * ticks. Serialize checks within this bot process to avoid duplicate pings.
 */
export async function notifyCommissionersIfEveryoneReady(client: Client): Promise<void> {
  const previous = globalForNotifications.readyNotificationQueue ?? Promise.resolve();
  const current = previous.then(() => reconcileNotifications(client)).catch((error) => {
    logError("Failed to reconcile ready notifications", error);
  });
  globalForNotifications.readyNotificationQueue = current;
  await current;
}

async function reconcileNotifications(client: Client): Promise<void> {
  const summary = await getReadyStore().getReadySummary();
  const state = getBotStateStore();
  const config = getLeagueConfig();

  if (!summary.isGameWeek) {
    scheduleBoundaryCheck(client);
    const notified = await state.getAllReadyNotifiedWeek();
    const everyoneReady = summary.totalCount > 0 && summary.readyCount === summary.totalCount;
    if (!everyoneReady) {
      if (notified === summary.weekNumber) await state.setAllReadyNotifiedWeek(null);
      return;
    }
    if (notified === summary.weekNumber || !config.commissionerRoleId) return;
    const channel = await resolveNotifyChannel(client);
    if (!channel) {
      logError("All-ready notification skipped: no announce/status channel is available.");
      return;
    }
    await channel.send({
      content: `<@&${config.commissionerRoleId}> ✅ Every team is marked ready for **${summary.weekName}** — time to advance the week in-game.`,
      allowedMentions: { roles: [config.commissionerRoleId] },
    } as MessageCreateOptions);
    await state.setAllReadyNotifiedWeek(summary.weekNumber);
    return;
  }

  const cycle = summary.startedAt ? `${summary.weekNumber}:${summary.startedAt}` : undefined;
  scheduleBoundaryCheck(client, cycle, summary.earlyAdvanceAt);
  let notice = await state.getEarlyAdvanceNotice();
  if (!cycle) return;
  if (notice?.cycle !== cycle) notice = undefined;
  if (!summary.earlyAdvanceAt && !notice) return;

  const channel = await resolveNotifyChannel(client);
  if (!channel) {
    if (summary.earlyAdvanceAt || notice) {
      logError("Early-advance notification skipped: no announce/status channel is available.");
    }
    return;
  }

  const leagueMention = config.leagueRoleId ? `<@&${config.leagueRoleId}>` : "@everyone";
  const leagueMentions = config.leagueRoleId
    ? { roles: [config.leagueRoleId] }
    : { parse: ["everyone"] };

  if (!summary.earlyAdvanceAt) {
    if (notice?.announced && notice.shortened) {
      const deadline = formatDeadline(summary.originalDeadline) ?? "the original deadline";
      await channel.send({
        content: `${leagueMention} The early advance for **${summary.weekName}** is cancelled; the deadline is restored to ${deadline}.`,
        allowedMentions: leagueMentions,
      } as MessageCreateOptions);
    }
    if (notice) await state.setEarlyAdvanceNotice(null);
    return;
  }

  const earlyMs = Date.parse(summary.earlyAdvanceAt);
  const originalMs = summary.originalDeadline ? Date.parse(summary.originalDeadline) : NaN;
  const shortensDeadline = !Number.isFinite(originalMs) || earlyMs < originalMs;
  notice ??= { cycle, announced: false, pinged: false };
  if (!shortensDeadline && notice.announced && notice.shortened) {
    const deadline = formatDeadline(summary.originalDeadline) ?? "the original deadline";
    await channel.send({
      content: `${leagueMention} The early advance for **${summary.weekName}** is cancelled; the deadline is restored to ${deadline}.`,
      allowedMentions: leagueMentions,
    } as MessageCreateOptions);
    notice = { cycle, announced: false, pinged: false };
    await state.setEarlyAdvanceNotice(notice);
  }
  if (!notice.announced || notice.announcedFor !== summary.earlyAdvanceAt) {
    const effectiveMs = shortensDeadline ? earlyMs : originalMs;
    const when = Date.now() >= effectiveMs ? "now" : formatDeadline(summary.deadline);
    const timing = shortensDeadline
      ? `The new advance time is ${when}.`
      : `The existing advance deadline remains ${when}.`;
    await channel.send({
      content: `${leagueMention} All scheduled games are ready for **${summary.weekName}**. ${timing}`,
      allowedMentions: leagueMentions,
    } as MessageCreateOptions);
    notice = { ...notice, announced: true, announcedFor: summary.earlyAdvanceAt, pinged: false, shortened: shortensDeadline };
    await state.setEarlyAdvanceNotice(notice);
  }

  if (Date.now() >= earlyMs && !notice.pinged) {
    if (!config.commissionerRoleId) {
      logError("Early-advance commissioner notification skipped: no commissioner role is configured.");
      return;
    }
    await channel.send({
      content: `<@&${config.commissionerRoleId}> ✅ All scheduled games are ready and 24 hours have passed for **${summary.weekName}** — time to force the advance in-game.`,
      allowedMentions: { roles: [config.commissionerRoleId] },
    } as MessageCreateOptions);
    await state.setEarlyAdvanceNotice({ ...notice, pinged: true });
  }
}
