import { randomUUID } from "node:crypto";
import type { Client, MessageCreateOptions } from "discord.js";
import { fetchSendableTextChannel } from "@/bot/channels";
import { notifyCommissioners } from "@/bot/commissionerNotifications";
import { getAnnounceChannelId, getLeagueConfig } from "@/bot/config";
import { logBot, logError } from "@/bot/logger";
import { getWeekAnnouncementStore, type ClaimedWeekAnnouncement } from "@/bot/store/weekAnnouncementStore";
import { formatDeadline } from "@/bot/ui/weekDeadline";
import { getWeekName } from "@/lib/weekSchedule";

async function postAnnouncement(client: Client, announcement: ClaimedWeekAnnouncement): Promise<void> {
  const channelId = getAnnounceChannelId();
  if (!channelId) throw new Error("ANNOUNCE_CHANNEL_ID is not configured.");
  const channel = await fetchSendableTextChannel(client, channelId);
  if (!channel) throw new Error(`Announcement channel ${channelId} is unavailable.`);
  const { leagueRoleId } = getLeagueConfig();
  const mention = leagueRoleId ? `<@&${leagueRoleId}>` : "@everyone";
  const allowedMentions: NonNullable<MessageCreateOptions["allowedMentions"]> = leagueRoleId
    ? { roles: [leagueRoleId] }
    : { parse: ["everyone"] };
  const deadlineText = formatDeadline(announcement.deadline);
  const deadlineLine = deadlineText ? `\n🗓️ Deadline: ${deadlineText}` : "";
  await channel.send({
    content: `${mention}\n📢 Dynasty API detected a new week: **${getWeekName(announcement.previousWeek)} → ` +
      `${getWeekName(announcement.currentWeek)}**.${deadlineLine}`,
    allowedMentions,
  });
}

async function escalate(client: Client, announcement: ClaimedWeekAnnouncement): Promise<boolean> {
  const leagueIdText = announcement.periodKey.split(":")[0];
  if (!/^\d+$/.test(leagueIdText) || !Number.isSafeInteger(Number(leagueIdText))) {
    throw new Error("Cannot determine the league ID for the failed week announcement.");
  }
  return notifyCommissioners(
    client, Number(leagueIdText), announcement.periodKey, "week-announcement",
    `The announcement for ${getWeekName(announcement.previousWeek)} → ${getWeekName(announcement.currentWeek)} ` +
      "failed three times. Please notify the league and check the announcement channel and bot permissions.",
  );
}

export async function processWeekAnnouncements(client: Client): Promise<void> {
  const store = getWeekAnnouncementStore();
  const dynastyId = getLeagueConfig().dynastyId;
  for (let count = 0; count < 50; count++) {
    const announcement = await store.claim(dynastyId, randomUUID());
    if (!announcement) return;
    if (announcement.previousWeek === announcement.currentWeek) {
      // Same in-bot week under a new API period (e.g. PRE Wk 1 -> PRE Wk 2): nothing to announce or escalate.
      logBot(
        `Skipping same-week announcement for ${announcement.periodKey} (${getWeekName(announcement.currentWeek)}).`,
      );
      await store.finish(announcement, true);
      continue;
    }
    let success = false;
    try {
      if (announcement.status === "pending") {
        await postAnnouncement(client, announcement);
        success = true;
      } else {
        success = await escalate(client, announcement);
      }
    } catch (error) {
      logError(`Failed to ${announcement.status === "pending" ? "post" : "escalate"} week announcement for ${announcement.periodKey}`, error);
    }
    await store.finish(announcement, success);
  }
}
