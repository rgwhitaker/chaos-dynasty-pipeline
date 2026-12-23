import { randomUUID } from "node:crypto";
import { AttachmentBuilder, type Client, type MessageCreateOptions } from "discord.js";
import { fetchSendableTextChannel } from "@/bot/channels";
import { notifyCommissioners } from "@/bot/commissionerNotifications";
import { getAnnounceChannelId, getLeagueConfig } from "@/bot/config";
import { logBot, logError, logWarn } from "@/bot/logger";
import { getWeekAnnouncementStore, type ClaimedWeekAnnouncement } from "@/bot/store/weekAnnouncementStore";
import {
  formatEasternDeadline,
  getDeadlineCaption,
  renderWeekAdvanceCard,
} from "@/bot/ui/weekAdvanceCard";
import { formatDeadline } from "@/bot/ui/weekDeadline";
import { buildWeekAdvanceButtons } from "@/bot/weekAdvanceButtons";
import {
  buildWeekAdvanceCardInput,
  parseAnnouncementPeriodKey,
} from "@/bot/weekAdvanceCardData";
import { enqueueBlitzEpisode } from "@/bot/blitzRoom";
import { getWeekName } from "@/lib/weekSchedule";

const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;

function buildCardAttachmentFilename(periodKey: string): string {
  const parsed = parseAnnouncementPeriodKey(periodKey);
  if (parsed) {
    return `week-advance-${parsed.season}-${parsed.periodId}.png`;
  }
  return "week-advance.png";
}

function buildCardAltText(announcement: ClaimedWeekAnnouncement): string {
  const prevName = getWeekName(announcement.previousWeek);
  const currName = getWeekName(announcement.currentWeek);
  const formattedDeadline = formatEasternDeadline(announcement.deadline);
  if (!formattedDeadline) {
    return `Week advance: ${prevName} to ${currName}.`;
  }
  const caption = getDeadlineCaption(announcement.currentWeek, true).toLowerCase();
  const normalizedCaption = caption.charAt(0).toUpperCase() + caption.slice(1);
  const cleanDeadline = formattedDeadline.replace(/\s+·\s+/g, ", ");
  return `Week advance: ${prevName} to ${currName}. ${normalizedCaption} ${cleanDeadline}.`;
}

async function postAnnouncement(client: Client, announcement: ClaimedWeekAnnouncement): Promise<void> {
  const channelId = getAnnounceChannelId();
  if (!channelId) throw new Error("ANNOUNCE_CHANNEL_ID is not configured.");
  const channel = await fetchSendableTextChannel(client, channelId);
  if (!channel) throw new Error(`Announcement channel ${channelId} is unavailable.`);
  const { leagueRoleId } = getLeagueConfig();
  if (!leagueRoleId) {
    logWarn("DISCORD_LEAGUE_ROLE_ID is not configured; posting week announcement silently without a role mention.");
  }
  const mention = leagueRoleId ? `<@&${leagueRoleId}>` : "";
  const allowedMentions: NonNullable<MessageCreateOptions["allowedMentions"]> = leagueRoleId
    ? { roles: [leagueRoleId] }
    : { parse: [] };
  const prevName = getWeekName(announcement.previousWeek);
  const currName = getWeekName(announcement.currentWeek);
  const components = [buildWeekAdvanceButtons(announcement.periodKey)];

  let cardBuffer: Buffer | undefined;
  try {
    const cardInput = await buildWeekAdvanceCardInput(announcement);
    const rendered = await renderWeekAdvanceCard(cardInput);
    if (rendered.length > MAX_ATTACHMENT_BYTES) {
      throw new Error(`Rendered week-advance card exceeds 8 MB (${rendered.length} bytes).`);
    }
    cardBuffer = rendered;
  } catch (error) {
    logError(`Failed to build or render week-advance card for ${announcement.periodKey}; falling back to text announcement`, error);
  }

  if (cardBuffer) {
    const attachment = new AttachmentBuilder(cardBuffer, {
      name: buildCardAttachmentFilename(announcement.periodKey),
      description: buildCardAltText(announcement),
    });
    await channel.send({
      content: mention ? `${mention}  📢 **${prevName} → ${currName}**` : `📢 **${prevName} → ${currName}**`,
      files: [attachment],
      components,
      allowedMentions,
    });
    return;
  }

  const deadlineText = formatDeadline(announcement.deadline);
  const deadlineLine = deadlineText ? `\n🗓️ Deadline: ${deadlineText}` : "";
  await channel.send({
    content: mention
      ? `${mention}\n📢 Dynasty API detected a new week: **${prevName} → ${currName}**.${deadlineLine}`
      : `📢 Dynasty API detected a new week: **${prevName} → ${currName}**.${deadlineLine}`,
    components,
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
        // Awaited so the episode is queued before the poll reaches the podcast worker at the end.
        try {
          await enqueueBlitzEpisode({
            dynastyId,
            periodKey: announcement.periodKey,
            previousWeek: announcement.previousWeek,
            currentWeek: announcement.currentWeek,
          });
        } catch (error) {
          logError("Blitz Room enqueue failed", error);
        }
      } else {
        success = await escalate(client, announcement);
      }
    } catch (error) {
      logError(`Failed to ${announcement.status === "pending" ? "post" : "escalate"} week announcement for ${announcement.periodKey}`, error);
    }
    await store.finish(announcement, success);
  }
}
