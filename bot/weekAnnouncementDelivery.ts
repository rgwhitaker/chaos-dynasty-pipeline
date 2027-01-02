import { randomUUID } from "node:crypto";
import { AttachmentBuilder, type Client, type MessageCreateOptions } from "discord.js";
import { fetchSendableTextChannel } from "@/bot/channels";
import { notifyCommissioners } from "@/bot/commissionerNotifications";
import { getAnnounceChannelId, getLeagueConfig, isOrganicPacingEnabled, isSyncGateEnabled } from "@/bot/config";
import { buildWeekAdvancedActionRow } from "@/bot/instantAdvanceButtons";
import { isPeriodGateWaiting } from "@/bot/syncGate";
import { siteUrl } from "@/lib/website/siteLinks";
import { logBot, logError, logWarn } from "@/bot/logger";
import { getWeekAnnouncementStore, type ClaimedWeekAnnouncement } from "@/bot/store/weekAnnouncementStore";
import {
  formatEasternDeadline,
  getDeadlineCaption,
  renderWeekAdvanceCard,
} from "@/bot/ui/weekAdvanceCard";
import { formatDeadline } from "@/bot/ui/weekDeadline";
import { buildWeekAdvanceButtons } from "@/bot/weekAdvanceButtons";
import { getReadyStore } from "@/bot/store/readyStore";
import { deriveHolidayName, holidayReasonLine } from "@/lib/holidays";
import {
  buildWeekAdvanceCardInput,
  parseAnnouncementPeriodKey,
} from "@/bot/weekAdvanceCardData";
import { enqueueBlitzEpisode } from "@/bot/blitzRoom";
import { getSeasonRepository } from "@/bot/seasonContext";
import { parsePeriodKey } from "@/lib/season/labels";
import { getWeekName } from "@/lib/weekSchedule";

/* Display only: schedule index 0 shows the granular label "Preseason Setup". */
function displayWeekName(index: number): string {
  return index === 0 ? "Preseason Setup" : getWeekName(index);
}

const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;

function buildCardAttachmentFilename(periodKey: string): string {
  const parsed = parseAnnouncementPeriodKey(periodKey);
  if (parsed) {
    return `week-advance-${parsed.season}-${parsed.periodId}.png`;
  }
  return "week-advance.png";
}

function buildCardAltText(announcement: ClaimedWeekAnnouncement): string {
  const prevName = displayWeekName(announcement.previousWeek);
  const currName = displayWeekName(announcement.currentWeek);
  const formattedDeadline = formatEasternDeadline(announcement.deadline);
  if (!formattedDeadline) {
    return `Week advance: ${prevName} to ${currName}.`;
  }
  const caption = getDeadlineCaption(announcement.currentWeek, true).toLowerCase();
  const normalizedCaption = caption.charAt(0).toUpperCase() + caption.slice(1);
  const cleanDeadline = formattedDeadline.replace(/\s+·\s+/g, ", ");
  return `Week advance: ${prevName} to ${currName}. ${normalizedCaption} ${cleanDeadline}.`;
}


/**
 * Determine whether a week announcement with identical schedule indices should be skipped.
 * Same schedule index within the SAME season (e.g. PRE Wk 1 -> PRE Wk 2) is skipped.
 * Same schedule index across DIFFERENT seasons (e.g. 2026 Preseason -> 2027 Preseason)
 * is a season rollover and must NOT be skipped.
 */
export function shouldSkipSameWeekAnnouncement(input: {
  previousWeek: number;
  currentWeek: number;
  previousSeasonYear?: number | null;
  currentSeasonYear?: number | null;
}): { skip: boolean; isSeasonRollover: boolean } {
  const isSeasonRollover =
    typeof input.previousSeasonYear === "number" &&
    typeof input.currentSeasonYear === "number" &&
    input.currentSeasonYear > input.previousSeasonYear;

  if (isSeasonRollover) {
    return { skip: false, isSeasonRollover: true };
  }
  return {
    skip: input.previousWeek === input.currentWeek,
    isSeasonRollover: false,
  };
}

async function resolvePreviousSeasonYearForAnnouncement(
  dynastyId: string,
  periodKey: string,
): Promise<number | null> {
  try {
    const transitions = await getSeasonRepository().listTransitions(dynastyId, { limit: 10 });
    const match = transitions.find(
      (t) => t.status === "accepted" && t.idempotencyKey.includes(`:${periodKey}:`),
    );
    if (match && match.fromSeasonYear !== null) {
      return match.fromSeasonYear;
    }
    const latestRollover = transitions.find(
      (t) => t.status === "accepted" && t.transitionType === "season_rollover",
    );
    const parsed = parsePeriodKey(periodKey);
    if (latestRollover && parsed && latestRollover.toSeasonYear === parsed.season) {
      return latestRollover.fromSeasonYear;
    }
  } catch {
    /* Fall back to same-season behavior when transition log is unavailable. */
  }
  return null;
}

/* Holiday reason for the current week, only when the posted deadline is the stored calendar deadline. */
async function holidayLineFor(announcement: ClaimedWeekAnnouncement, postedDeadline: string | undefined): Promise<string> {
  if (!postedDeadline) return "";
  try {
    const week = await getReadyStore().getWeekState();
    const holidayName = week ? deriveHolidayName(week) : null;
    if (!holidayName || !week.deadline) return "";
    if (week.apiPeriodKey && week.apiPeriodKey !== announcement.periodKey) return "";
    if (Math.abs(Date.parse(week.deadline) - Date.parse(postedDeadline)) > 1000) return "";
    const line = holidayReasonLine(holidayName, postedDeadline);
    return line ? "\n" + line : "";
  } catch {
    return "";
  }
}

async function postAnnouncement(client: Client, announcement: ClaimedWeekAnnouncement, isSeasonRollover = false): Promise<void> {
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
  const prevName = displayWeekName(announcement.previousWeek);
  const currName = displayWeekName(announcement.currentWeek);
  const components = [
    buildWeekAdvanceButtons(announcement.periodKey),
    buildWeekAdvancedActionRow(announcement.periodKey),
  ];

  let cardBuffer: Buffer | undefined;
  let cardDeadline: string | undefined;
  try {
    const cardInput = await buildWeekAdvanceCardInput(announcement);
    const rendered = await renderWeekAdvanceCard(cardInput);
    if (rendered.length > MAX_ATTACHMENT_BYTES) {
      throw new Error(`Rendered week-advance card exceeds 8 MB (${rendered.length} bytes).`);
    }
    cardBuffer = rendered;
    cardDeadline = cardInput.deadline;
  } catch (error) {
    logError(`Failed to build or render week-advance card for ${announcement.periodKey}; falling back to text announcement`, error);
  }

  if (cardBuffer) {
    const attachment = new AttachmentBuilder(cardBuffer, {
      name: buildCardAttachmentFilename(announcement.periodKey),
      description: buildCardAltText(announcement),
    });
    const holidayLine = await holidayLineFor(announcement, cardDeadline ?? announcement.deadline);
    await channel.send({
      content: (() => {
        const parsedSeason = parsePeriodKey(announcement.periodKey)?.season;
        const heading =
          isSeasonRollover && parsedSeason
            ? `Season ${parsedSeason} begins (${currName})`
            : `${prevName} → ${currName}`;
        const siteLine = `\nFull rosters, Daily Drive, and recruiting boards: ${siteUrl("/")}`;
        return (mention ? `${mention}  📢 **${heading}**` : `📢 **${heading}**`) + holidayLine + siteLine;
      })(),
      files: [attachment],
      components,
      allowedMentions,
    });
    return;
  }

  const deadlineText = formatDeadline(announcement.deadline);
  const deadlineLine = deadlineText ? `\n🗓️ Deadline: ${deadlineText}` : "";
  const holidayLine = deadlineText ? await holidayLineFor(announcement, announcement.deadline) : "";
  const siteLine = `\nFull rosters, Daily Drive, and recruiting boards: ${siteUrl("/")}`;
  await channel.send({
    content: (mention
      ? `${mention}\n📢 Dynasty API detected a new week: **${prevName} → ${currName}**.${deadlineLine}`
      : `📢 Dynasty API detected a new week: **${prevName} → ${currName}**.${deadlineLine}`) + holidayLine + siteLine,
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
    `The announcement for ${displayWeekName(announcement.previousWeek)} → ${displayWeekName(announcement.currentWeek)} ` +
      "failed three times. Please notify the league and check the announcement channel and bot permissions.",
  );
}

export async function processWeekAnnouncements(client: Client): Promise<void> {
  const store = getWeekAnnouncementStore();
  const dynastyId = getLeagueConfig().dynastyId;
  for (let count = 0; count < 50; count++) {
    const announcement = await store.claim(dynastyId, randomUUID());
    if (!announcement) return;
    if (isSyncGateEnabled() && announcement.status === "pending") {
      const waiting = await isPeriodGateWaiting(dynastyId, announcement.periodKey).catch(() => false);
      if (waiting) {
        await store.release(announcement);
        return;
      }
    }
    const currentSeasonYear = parsePeriodKey(announcement.periodKey)?.season ?? null;
    const previousSeasonYear =
      announcement.previousWeek === announcement.currentWeek
        ? await resolvePreviousSeasonYearForAnnouncement(dynastyId, announcement.periodKey)
        : null;
    const skipDecision = shouldSkipSameWeekAnnouncement({
      previousWeek: announcement.previousWeek,
      currentWeek: announcement.currentWeek,
      previousSeasonYear,
      currentSeasonYear,
    });
    if (skipDecision.skip) {
      /* Same in-bot week within the same season (e.g. PRE Wk 1 -> PRE Wk 2): nothing to announce or escalate. */
      logBot(
        `Skipping same-week announcement for ${announcement.periodKey} (${displayWeekName(announcement.currentWeek)}).`,
      );
      await store.finish(announcement, true);
      continue;
    }
    let success = false;
    try {
      if (announcement.status === "pending") {
        await postAnnouncement(client, announcement, skipDecision.isSeasonRollover);
        success = true;
        if (!isOrganicPacingEnabled()) {
          // Legacy mode: enqueue immediately when organic pacing is disabled.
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
