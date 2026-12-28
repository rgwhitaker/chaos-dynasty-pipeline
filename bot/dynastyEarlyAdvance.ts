import type { Member, MembersResponse, ScheduleResponse } from "cfb27-dynasty";
import type { Client } from "discord.js";
import { fetchSendableTextChannel } from "@/bot/channels";
import { getAnnounceChannelId } from "@/bot/config";
import { notifyCommissioners } from "@/bot/commissionerNotifications";
import { getDynastyApiClient, type DynastyStatusSnapshot } from "@/bot/dynastyStatus";
import {
  buildCoachDisplayNameByTeamKey,
  buildCoachDisplayNameMap,
  coachDisplayNameForMember,
  listActiveHumanCoaches,
} from "@/bot/dynastyMembers";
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

export interface RemainingCpuGame {
  member: Member;
  teamName: string;
  opponentName: string;
}

export interface RemainingMemberGames {
  /** Every active human coach has played (or is on a bye), and at least one game exists. */
  allPlayed: boolean;
  /** Exactly one member game is unplayed, and it is against a CPU opponent. */
  singleCpuGameLeft: boolean;
  remainingCpuGame?: RemainingCpuGame;
  /** Number of distinct unplayed games involving active human coaches. */
  unplayedGames: number;
}

const NOTHING_REMAINING: RemainingMemberGames = { allPlayed: false, singleCpuGameLeft: false, unplayedGames: 0 };

/**
 * Classify the member games for a period. Uses the same safety checks as
 * allMemberGamesPlayed: a mismatched schedule, or any coach whose scheduled
 * games do not match their bye status, yields no early advance.
 * A PvP game between two active human coaches counts once.
 */
export function classifyRemainingMemberGames(
  response: MembersResponse,
  periodName: string,
  schedule: ScheduleResponse,
): RemainingMemberGames {
  const members = listActiveHumanCoaches(response.data);
  if (!members.length || schedule.league_id !== response.league_id || schedule.season !== response.period.season) {
    return NOTHING_REMAINING;
  }
  const games = schedule.data.filter((game) =>
    game.displayed_week.trim().toLowerCase() === periodName.trim().toLowerCase(),
  );
  const memberGames = new Map<string, (typeof games)[number]>();
  let actualGames = 0;
  for (const member of members) {
    const teamGames = games.filter((game) =>
      game.home.team_key === member.team_key || game.away.team_key === member.team_key,
    );
    if (member.opponent.trim().toLowerCase() === "bye") {
      if (teamGames.length !== 0) return NOTHING_REMAINING;
      continue;
    }
    if (teamGames.length !== 1) return NOTHING_REMAINING;
    const game = teamGames[0];
    const id = typeof game.key === "number"
      ? `key:${game.key}`
      : `teams:${Math.min(game.home.team_key, game.away.team_key)}:${Math.max(game.home.team_key, game.away.team_key)}`;
    memberGames.set(id, game);
    actualGames++;
  }
  if (actualGames === 0) return NOTHING_REMAINING;

  const unplayed = [...memberGames.values()].filter((game) => !game.played);
  if (unplayed.length === 0) return { allPlayed: true, singleCpuGameLeft: false, unplayedGames: 0 };
  if (unplayed.length !== 1) return { allPlayed: false, singleCpuGameLeft: false, unplayedGames: unplayed.length };

  const game = unplayed[0];
  const participants = members.filter((member) =>
    member.team_key === game.home.team_key || member.team_key === game.away.team_key,
  );
  if (participants.length !== 1) return { allPlayed: false, singleCpuGameLeft: false, unplayedGames: 1 };

  const member = participants[0];
  const memberIsHome = game.home.team_key === member.team_key;
  const teamName = (memberIsHome ? game.home.team : game.away.team) || member.team_name;
  const opponentName = (memberIsHome ? game.away.team : game.home.team) || member.opponent;
  return {
    allPlayed: false,
    singleCpuGameLeft: true,
    unplayedGames: 1,
    remainingCpuGame: { member, teamName, opponentName },
  };
}

function coachLabel(snapshot: DynastyStatusSnapshot, remaining: RemainingCpuGame): string {
  const links = snapshot.links ?? [];
  const name = coachDisplayNameForMember(
    remaining.member,
    buildCoachDisplayNameMap(links),
    buildCoachDisplayNameByTeamKey(links),
  );
  return `${name} (${remaining.teamName})`;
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
  const remaining = classifyRemainingMemberGames(response, snapshot.periodDisplayName, schedule);
  const past24Hours = Date.now() >= start + 24 * MS_PER_HOUR;
  // The single CPU game rule only applies once the week has been open for 24 hours.
  const singleCpuDue = remaining.singleCpuGameLeft && Boolean(remaining.remainingCpuGame) && past24Hours;
  if (!remaining.allPlayed && !singleCpuDue) return;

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
      let content = `All member games are complete. The new advance deadline is ${formatDeadline(deadline)}.`;
      if (!remaining.allPlayed && remaining.remainingCpuGame) {
        const cpu = remaining.remainingCpuGame;
        const coach = coachLabel(snapshot, cpu);
        content = `We are 24 hours into ${snapshot.periodDisplayName} with only one CPU game left: ` +
          `${coach} vs ${cpu.opponentName}. ${coach} gets a forced win, and the commissioner will force the advance ` +
          `with injuries off. The new advance deadline is ${formatDeadline(deadline)}.`;
      }
      await channel.send({ content, allowedMentions: { parse: [] } });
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

  // Re-read the games so a coach who finished the last CPU game after the announcement gets the normal DM.
  let dmRemaining = remaining;
  if (!remaining.allPlayed) {
    try {
      const fresh = await api.listSchedule({ season: response.period.season });
      if (fresh.league_id === response.league_id && fresh.season === response.period.season) {
        dmRemaining = classifyRemainingMemberGames(response, snapshot.periodDisplayName, fresh);
      }
    } catch (error) {
      logWarn(`Could not refresh the Dynasty schedule before the early-advance DM: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  let dmText: string;
  if (dmRemaining.allPlayed) {
    dmText = `The ${snapshot.periodDisplayName} advance deadline has passed. ` +
      "The latest Dynasty API sync still shows this week and all member games complete; please force the advance.";
  } else if (dmRemaining.singleCpuGameLeft && dmRemaining.remainingCpuGame) {
    const cpu = dmRemaining.remainingCpuGame;
    dmText = `The ${snapshot.periodDisplayName} advance deadline has passed. ` +
      `The latest Dynasty API sync still shows this week with only one CPU game left: ${coachLabel(snapshot, cpu)} vs ${cpu.opponentName}. ` +
      `Please give ${coachLabel(snapshot, cpu)} a forced win over ${cpu.opponentName} and force the ${snapshot.periodDisplayName} advance with injuries off.`;
  } else {
    // More games are left now than when the early deadline was announced; do not ask for a forced advance.
    return;
  }

  await notifyCommissioners(client, response.league_id, periodKey, "dm", dmText);
}
