import { loadCanonicalCoaches } from "@/lib/coaches/identity";
import { loadHistoryData } from "@/lib/website/historyData";
import { buildCoachResolver } from "@/lib/website/historyHelpers";
import {
  buildRivalries,
  type RivalryCoachInput,
  type RivalryMeetingInput,
  type RivalryUpcomingInput,
  type RivalryView,
} from "./compute";
import { listRivalryRenames } from "./store";

export interface RivalriesPageData {
  nav: { weekLabel: string; syncKind: "Light" | "Weekly"; leagueName: string; seasonYear: number };
  rivalries: RivalryView[];
  coaches: { slug: string; displayName: string }[];
}

export async function loadRivalriesPageData(): Promise<RivalriesPageData> {
  const [history, canonical, renames] = await Promise.all([
    loadHistoryData({ season: "all" }),
    loadCanonicalCoaches(),
    listRivalryRenames(),
  ]);

  const resolver = buildCoachResolver(history.coaches);
  const discordByMember = new Map<number, string>();
  for (const c of history.coaches) if (c.discordUserId) discordByMember.set(c.memberUserId, c.discordUserId);

  const coaches: RivalryCoachInput[] = canonical.map((c) => {
    const hist = resolver.byDiscord.get(c.discordUserId) ?? (c.memberUserId !== null ? resolver.byMember.get(c.memberUserId) : undefined);
    const memberUserId = hist?.memberUserId ?? c.memberUserId;
    if (memberUserId !== null && memberUserId !== undefined) discordByMember.set(memberUserId, c.discordUserId);
    return {
      discordUserId: c.discordUserId,
      slug: c.slug,
      displayName: c.displayName,
      teamName: hist?.teamName || c.teamName,
      memberUserId: memberUserId ?? null,
    };
  });

  // Rebuild the played meetings from the all-time rivalry log, which already excludes pc-sync-01.
  const meetings: RivalryMeetingInput[] = history.rivalryLog.map((g) => {
    const winnerIndex: 0 | 1 | 2 = g.winnerId === "tie" ? 0 : g.winnerId === g.coachA ? 1 : 2;
    return {
      gameKey: g.gameKey,
      season: g.season,
      stage: g.sortStage,
      week: g.sortWeek,
      weekLabel: "Season " + g.seasonNumber + ", " + g.weekLabel,
      discordA: discordByMember.get(g.coachA),
      discordB: discordByMember.get(g.coachB),
      memberA: g.coachA,
      memberB: g.coachB,
      teamA: g.teamA,
      teamB: g.teamB,
      ...(g.scoreA !== undefined ? { scoreA: g.scoreA } : {}),
      ...(g.scoreB !== undefined ? { scoreB: g.scoreB } : {}),
      winnerIndex,
    };
  });

  const upcoming: RivalryUpcomingInput[] = history.upcoming.map((u) => ({
    season: u.season,
    week: u.week,
    weekLabel: u.weekLabel,
    memberA: u.coachA,
    memberB: u.coachB,
    teamA: u.teamA,
    teamB: u.teamB,
  }));

  return {
    nav: history.nav,
    rivalries: buildRivalries({ coaches, meetings, upcoming, renames }),
    coaches: [...coaches]
      .sort((a, b) => a.displayName.localeCompare(b.displayName))
      .map((c) => ({ slug: c.slug, displayName: c.displayName })),
  };
}
