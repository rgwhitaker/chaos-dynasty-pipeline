import type { MembersResponse, ScheduleResponse } from "cfb27-dynasty";
import { isDynastySyncAccount, listActiveHumanCoaches } from "@/bot/dynastyMembers";
import type { DynastyMemberLink } from "@/bot/store/dynastyMemberLinks";
import {
  buildCoachDisplayNameByTeamKey,
  buildCoachDisplayNameMap,
  coachDisplayNameForMember,
} from "@/lib/dynasty/coachName";
import { resolveWatchPartyWeek } from "@/lib/watchParty/rules";

export interface PvpGameSide {
  memberUserId: number;
  teamName: string;
  discordUserId: string | null;
  coachName: string;
}

export interface PvpGameCandidate {
  gameKey: number;
  weekIndex: number;
  weekLabel: string;
  played: boolean;
  home: PvpGameSide;
  away: PvpGameSide;
}

export function findPvpGamesForPeriod(input: {
  schedule: ScheduleResponse;
  members: MembersResponse;
  links: readonly DynastyMemberLink[];
  currentWeekIndex: number;
}): PvpGameCandidate[] {
  const { schedule, members, currentWeekIndex } = input;
  if (schedule.league_id !== members.league_id || schedule.season !== members.period.season) return [];

  const syncIds = new Set(
    members.data.filter((m) => isDynastySyncAccount(m)).map((m) => m.user_id),
  );
  const humans = new Map(listActiveHumanCoaches(members.data).map((m) => [m.user_id, m]));
  const links = input.links.filter((l) => l.leagueId === undefined || l.leagueId === members.league_id);
  const byMember = buildCoachDisplayNameMap(links);
  const byTeam = buildCoachDisplayNameByTeamKey(links);
  const syncDiscordIds = new Set(
    links.filter((l) => syncIds.has(l.memberUserId)).map((l) => l.discordUserId),
  );

  const seen = new Set<number>();
  const result: PvpGameCandidate[] = [];
  for (const game of schedule.data) {
    if (game.kind !== "user_vs_user" || game.played !== false) continue;
    if (!Number.isSafeInteger(game.key) || game.key <= 0 || seen.has(game.key)) continue;
    if (game.season !== members.period.season) continue;
    const week = resolveWatchPartyWeek(game.displayed_week, game.week, game.season);
    if (week.weekIndex !== currentWeekIndex) continue;
    if (game.home.user_id === game.away.user_id) continue;

    const resolveSide = (side: typeof game.home): PvpGameSide | null => {
      if (!(side.user_id > 0) || syncIds.has(side.user_id)) return null;
      if (side.user_name && isDynastySyncAccount({ user_name: side.user_name })) return null;
      const member = humans.get(side.user_id);
      if (!member) return null;
      const link = links.find((l) => l.memberUserId === member.user_id);
      let name = coachDisplayNameForMember(member, byMember, byTeam);
      if (isDynastySyncAccount({ user_name: name })) name = "Coach";
      const discord = link?.discordUserId || null;
      return {
        memberUserId: member.user_id,
        teamName: side.team || member.team_name,
        discordUserId: discord && !syncDiscordIds.has(discord) ? discord : null,
        coachName: name,
      };
    };

    const home = resolveSide(game.home);
    const away = resolveSide(game.away);
    if (!home || !away) continue;
    seen.add(game.key);
    result.push({ gameKey: game.key, weekIndex: week.weekIndex, weekLabel: week.weekLabel, played: false, home, away });
  }
  return result;
}
