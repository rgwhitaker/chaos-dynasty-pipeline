import type { Client, MessageCreateOptions } from "discord.js";
import type { MembersResponse } from "cfb27-dynasty";
import { fetchSendableTextChannel } from "@/bot/channels";
import { getAnnounceChannelId, getLeagueConfig } from "@/bot/config";
import { logBot, logError, logWarn } from "@/bot/logger";
import { getReadyStore } from "@/bot/store/readyStore";
import { formatDeadline } from "@/bot/ui/weekDeadline";
import { findWeekIndexByName, getWeekName } from "@/lib/weekSchedule";

export function getWeekIndexFromApiPeriod(
  period: MembersResponse["period"],
): number | undefined {
  const yearPrefix = new RegExp(`^${period.season}\\s*[-:]?\\s*`, "i");
  const label = period.season_text
    .trim()
    .replace(yearPrefix, "");
  const numberedWeek = label.match(/^(?:wk\.?|week)\s*(\d+)$/i);
  if (numberedWeek) {
    const apiWeekNumber = Number(numberedWeek[1]);
    // API period labels start at 1; the game's regular-season weeks start at 0.
    const gameWeekNumber = Math.max(0, apiWeekNumber - 1);
    const gameWeekIndex = findWeekIndexByName(`Week ${gameWeekNumber}`);
    return gameWeekIndex >= 0 ? gameWeekIndex : undefined;
  }

  const exactMatch = findWeekIndexByName(label);
  return exactMatch >= 0 ? exactMatch : undefined;
}

export function getApiPeriodDisplayName(period: MembersResponse["period"]): string {
  const weekIndex = getWeekIndexFromApiPeriod(period);
  return weekIndex === undefined ? period.season_text : getWeekName(weekIndex);
}

export function getApiPeriodKey(response: MembersResponse): string {
  return `${response.league_id}:${response.period.season}:${response.period.id}`;
}

async function postWeekChangeAnnouncement(
  client: Client,
  previousWeekNumber: number,
  currentWeekName: string,
  deadline?: string,
): Promise<void> {
  const channelId = getAnnounceChannelId();
  if (!channelId) {
    logWarn("Dynasty API week changed, but ANNOUNCE_CHANNEL_ID is not configured; announcement skipped.");
    return;
  }

  try {
    const channel = await fetchSendableTextChannel(client, channelId);
    if (!channel) {
      logError(`Dynasty API week announcement skipped: channel ${channelId} is unavailable.`);
      return;
    }

    const { leagueRoleId } = getLeagueConfig();
    const mention = leagueRoleId ? `<@&${leagueRoleId}>` : "@everyone";
    const allowedMentions: NonNullable<MessageCreateOptions["allowedMentions"]> = leagueRoleId
      ? { roles: [leagueRoleId] }
      : { parse: ["everyone"] };
    const deadlineText = formatDeadline(deadline);
    const deadlineLine = deadlineText ? `\n🗓️ Deadline: ${deadlineText}` : "";
    await channel.send({
      content:
        `${mention}\n📢 Dynasty API detected a new week: **${getWeekName(previousWeekNumber)} → ` +
        `${currentWeekName}**.${deadlineLine}`,
      allowedMentions,
    });
  } catch (error) {
    logError("Failed to post the Dynasty API week-change announcement", error);
  }
}

export async function syncDynastyWeekFromSnapshot(
  client: Client,
  snapshot: { response: MembersResponse },
): Promise<void> {
  const { response } = snapshot;
  const weekNumber = getWeekIndexFromApiPeriod(response.period);
  if (weekNumber === undefined) {
    logWarn(
      `Dynasty API period "${response.period.season_text}" does not match the season schedule; ` +
        "the calendar was not changed.",
    );
    return;
  }

  const periodKey = getApiPeriodKey(response);
  const result = await getReadyStore().syncWeekFromApi(periodKey, weekNumber);
  if (result.initialized) {
    logBot(`Initialized the in-bot calendar from Dynasty API period "${response.period.season_text}".`);
    return;
  }
  if (!result.changed) {
    return;
  }

  logBot(
    `Dynasty API period changed to "${response.period.season_text}"; ` +
      `synchronized the calendar to ${result.weekState.weekName}.`,
  );
  await postWeekChangeAnnouncement(
    client,
    result.previousWeekNumber,
    result.weekState.weekName,
    result.weekState.deadline,
  );
}
