import { filterActiveRecords } from "@/lib/records/types";
import { getRecordBookStore } from "@/bot/store/recordBookStore";
import { CURRENT_GAME_VERSION } from "@/lib/coaches/seed";
import { getCoachStore } from "@/lib/coaches/store";
import { loadHistoryData } from "@/lib/website/historyData";
import { evaluateSeasonHallOfFameProposals } from "./criteria";
import { getHallOfFameStore, type HallOfFameRepository } from "./store";
import type { SeasonCloseCoachMetrics } from "./types";

/** The tenure a coach held during a season, preferring the one active at the end of it. */
export function tenureForSeason<T extends { startSeasonYear: number; endSeasonYear: number | null; isActive: boolean }>(
  tenures: readonly T[],
  seasonYear: number,
): T | null {
  const covering = tenures.filter(
    (t) => t.startSeasonYear <= seasonYear && (t.endSeasonYear === null || t.endSeasonYear >= seasonYear),
  );
  if (covering.length === 0) return null;
  const sorted = [...covering].sort((a, b) => {
    if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
    return b.startSeasonYear - a.startSeasonYear;
  });
  return sorted[0] ?? null;
}

function norm(s: string | null | undefined): string {
  return (s ?? "").trim().toLowerCase();
}

/**
 * Generates deterministic Hall of Fame proposals for a closing season and queues
 * them as "pending" for Commissioner approval. Never auto-publishes.
 */
export async function queueHallOfFameProposalsForSeasonClose(input: {
  dynastyId: string;
  leagueId: number | null;
  closingSeasonYear: number;
  gameVersion?: string;
  hofStore?: HallOfFameRepository;
}): Promise<{ proposed: number; inserted: number; skipped: number }> {
  const gameVersion = input.gameVersion ?? CURRENT_GAME_VERSION;
  const hofStore = input.hofStore ?? getHallOfFameStore();
  const coaches = await getCoachStore().listCoachesWithTenures();
  if (coaches.length === 0) {
    return { proposed: 0, inserted: 0, skipped: 0 };
  }

  const [historyAll, historySeason, recordRows] = await Promise.all([
    loadHistoryData({ season: "all" }),
    loadHistoryData({ season: String(input.closingSeasonYear) }),
    input.leagueId
      ? getRecordBookStore().listRecords(input.leagueId).then(filterActiveRecords).catch(() => [])
      : Promise.resolve([]),
  ]);

  const championCard = historyAll.champions.find((c) => c.seasonYear === input.closingSeasonYear);
  const seasonPoints = historySeason.eloSeries.points.filter((p) => !p.isBaseline);

  /* Count how many weeks each member held the #1 Elo rating during the closing season. */
  const weeksAtOneByMember = new Map<string, number>();
  for (const pt of seasonPoints) {
    let bestKey: string | null = null;
    let bestVal = -Infinity;
    for (const [k, v] of Object.entries(pt.values)) {
      if (typeof v === "number" && v > bestVal) {
        bestVal = v;
        bestKey = k;
      }
    }
    if (bestKey) {
      weeksAtOneByMember.set(bestKey, (weeksAtOneByMember.get(bestKey) ?? 0) + 1);
    }
  }

  const metrics: SeasonCloseCoachMetrics[] = coaches.map((coach) => {
    const seasonTenure = tenureForSeason(coach.tenures, input.closingSeasonYear) ?? coach.activeTenure;
    const memberId = seasonTenure?.memberUserId ?? null;
    const teamKey = seasonTenure?.teamKey ?? null;
    const schoolName = seasonTenure?.schoolName ?? "Unassigned";
    const schoolSlug = seasonTenure?.schoolSlug ?? null;

    const matchRow = (r: { memberUserId: number; coachName: string }) =>
      (memberId !== null && r.memberUserId === memberId) || norm(r.coachName) === norm(coach.displayName);

    const careerRow = historyAll.records.find(matchRow);
    const seasonRow = historySeason.records.find(matchRow);

    const isChampion = Boolean(
      championCard?.nationalChampion.crowned &&
        (norm(championCard.nationalChampion.coachName) === norm(coach.displayName) ||
          norm(championCard.nationalChampion.teamName) === norm(schoolName)),
    );

    const heldRecords = recordRows.filter((r) => {
      if (teamKey && r.holderTeamKey === teamKey) return true;
      if (r.holderUserName && norm(r.holderUserName) === norm(coach.displayName)) return true;
      if (r.holderTeamName && norm(r.holderTeamName) === norm(schoolName)) return true;
      return false;
    });

    const memberKey = memberId !== null ? String(memberId) : "";
    return {
      coachId: coach.id,
      displayName: coach.displayName,
      avatarUrl: coach.avatarUrl,
      schoolName,
      schoolSlug,
      seasonWins: seasonRow?.wins ?? 0,
      seasonLosses: seasonRow?.losses ?? 0,
      careerWins: careerRow?.wins ?? 0,
      isNationalChampion: isChampion,
      championResult: isChampion ? championCard?.nationalChampion.result ?? null : null,
      weeksAtEloOne: memberKey ? weeksAtOneByMember.get(memberKey) ?? 0 : 0,
      totalSeasonWeeks: seasonPoints.length,
      peakElo: seasonRow?.peakElo ?? careerRow?.peakElo ?? 1500,
      recordBookCount: heldRecords.length,
      recordHighlights: heldRecords.slice(0, 3).map((r) => `${r.recordKey}: ${r.displayValue}`),
    };
  });

  const proposals = evaluateSeasonHallOfFameProposals({
    gameVersion,
    dynastyId: input.dynastyId,
    seasonYear: input.closingSeasonYear,
    coaches: metrics,
  });

  const result = await hofStore.queueAutoProposals(proposals);
  return { proposed: proposals.length, ...result };
}
