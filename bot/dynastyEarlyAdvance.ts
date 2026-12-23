import type { MembersResponse, ScheduleResponse } from "cfb27-dynasty";
import type { Client } from "discord.js";
import { fetchSendableTextChannel } from "@/bot/channels";
import { getAnnounceChannelId } from "@/bot/config";
import { notifyCommissioners } from "@/bot/commissionerNotifications";
import { getDynastyApiClient, type DynastyStatusSnapshot } from "@/bot/dynastyStatus";
import { listActiveHumanCoaches } from "@/bot/dynastyMembers";
import { getApiPeriodKey } from "@/bot/dynastyWeekSync";
import { logError, logWarn } from "@/bot/logger";
import { getDynastyAdvanceStore } from "@/bot/store/dynastyAdvanceStore";
import { getReadyStore } from "@/bot/store/readyStore";
import { MS_PER_HOUR } from "@/bot/time";
import { formatDeadline } from "@/bot/ui/weekDeadline";

export function allMemberGamesPlayed(
  response: MembersResponse,
  periodName: string,
  schedule: ScheduleResponse,
): boolean {
  const members = listActiveHumanCoaches(response.data);
  if (!members.length || schedule.league_id !== response.league_id || schedule.season !== response.period.season) return false;
  const games = schedule.data.filter((game) =>
    game.displayed_week.trim().toLowerCase() === periodName.trim().toLowerCase(),
  );
  let actualGames = 0;
  for (const member of members) {
    const teamGames = games.filter((game) =>
      game.home.team_key === member.team_key || game.away.team_key === member.team_key,
    );
    if (member.opponent.trim().toLowerCase() === "bye") {
      if (teamGames.length !== 0) return false;
    } else {
      if (teamGames.length !== 1 || !teamGames[0].played) return false;
      actualGames++;
    }
  }
  return actualGames > 0;
}

export async function processDynastyEarlyAdvance(client: Client, snapshot: DynastyStatusSnapshot): Promise<void> {
  const { response } = snapshot;
  const periodKey = getApiPeriodKey(response);
  const week = await getReadyStore().getWeekState();
  if (week.overridePaused || week.overrideDeadlineSet) return;
  if (!week.isGameWeek || week.apiPeriodKey !== periodKey || !week.advancedAt) return;
  const start = Date.parse(week.advancedAt);
  if (!Number.isFinite(start)) {
    logWarn("The current Dynasty week has no valid start time; early advance is unavailable.");
    return;
  }

  const api = getDynastyApiClient();
  const [league, schedule] = await Promise.all([
    api.getLeague(),
    api.listSchedule({ season: response.period.season }),
  ]);
  if (league.league_id !== response.league_id || league.data.current_period?.id !== response.period.id ||
      league.data.current_period.season !== response.period.season ||
      league.data_version !== response.data_version || schedule.data_version !== response.data_version) {
    logWarn("Dynasty API snapshots changed during the early-advance check; retrying on the next poll.");
    return;
  }
  if (!schedule.data.some((game) =>
    game.displayed_week.trim().toLowerCase() === snapshot.periodDisplayName.trim().toLowerCase(),
  )) {
    logWarn("Dynasty API schedule has no games matching the current period; early advance was not evaluated.");
    return;
  }
  if (!allMemberGamesPlayed(response, snapshot.periodDisplayName, schedule)) return;

  const store = getDynastyAdvanceStore();
  const deadline = await store.ensureDeadline(
    response.league_id, periodKey, new Date(Math.max(start + 24 * MS_PER_HOUR, Date.now())).toISOString(),
  );
  if (await store.claimNotification(response.league_id, periodKey, "announcement")) {
    try {
      const channelId = getAnnounceChannelId();
      if (!channelId) throw new Error("ANNOUNCE_CHANNEL_ID is required to announce an early deadline.");
      const channel = await fetchSendableTextChannel(client, channelId);
      if (!channel) throw new Error("The early-advance announcement channel is unavailable.");
      await channel.send({
        content: `All member games are complete. The new advance deadline is ${formatDeadline(deadline)}.`,
        allowedMentions: { parse: [] },
      });
      await store.completeNotification(response.league_id, periodKey, "announcement");
    } catch (error) {
      logError("Failed to announce the Dynasty early-advance deadline", error);
      await store.releaseNotification(response.league_id, periodKey, "announcement");
      throw error;
    }
  }
  if (!await store.notificationSent(response.league_id, periodKey, "announcement") || Date.now() < Date.parse(deadline)) return;

  const syncs = await api.listSyncRuns();
  if (syncs.league_id !== response.league_id || syncs.data_version !== response.data_version ||
      !syncs.data.some((run) => (run.kind === "light" || run.kind === "weekly") &&
        run.status === "ok" && Boolean(run.finished_at) &&
        Date.parse(run.started_at) >= Date.parse(deadline))) {
    return;
  }
  // Deduplicate Commissioner force-advance DM if all-ready already pinged @Commissioner for this period
  // (suppress for 6h so Rob gets one clean signal per advance, then allow a follow-up if still unadvanced).
  const ALL_READY_DM_DELAY_MS = 6 * MS_PER_HOUR;
  const allReadySentAt = store.getNotificationSentAt
    ? await store.getNotificationSentAt(response.league_id, periodKey, "all-ready")
    : undefined;
  if (allReadySentAt) {
    const sentAtMs = Date.parse(allReadySentAt);
    if (Number.isFinite(sentAtMs) && Date.now() - sentAtMs < ALL_READY_DM_DELAY_MS) {
      return;
    }
  } else if (await store.notificationSent(response.league_id, periodKey, "all-ready")) {
    return;
  }

  await notifyCommissioners(
    client, response.league_id, periodKey, "dm",
    `The ${snapshot.periodDisplayName} advance deadline has passed. ` +
      "The latest Dynasty API sync still shows this week and all member games complete; please force the advance.",
  );
}
