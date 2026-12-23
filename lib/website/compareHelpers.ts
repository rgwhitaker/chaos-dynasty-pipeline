import type { CoachPowerRow } from "./dashboardHelpers";

export type SeasonPhaseId =
  | "preseason"
  | "regular"
  | "conf_champs"
  | "bowls_cfp"
  | "offseason";

export interface SeasonPhaseDef {
  id: SeasonPhaseId;
  label: string;
}

export const SEASON_PHASES: readonly SeasonPhaseDef[] = [
  { id: "preseason", label: "Preseason" },
  { id: "regular", label: "Regular Season" },
  { id: "conf_champs", label: "Conf Champs" },
  { id: "bowls_cfp", label: "Bowls & CFP" },
  { id: "offseason", label: "Offseason" },
];

export function resolveSeasonPhase(weekLabel?: string | null): SeasonPhaseId {
  const cleaned = (weekLabel ?? "").trim().toLowerCase();
  if (!cleaned || cleaned.includes("preseason") || cleaned === "week 0") {
    return "preseason";
  }
  if (cleaned.includes("conference champ") || cleaned.includes("conf champ") || cleaned === "ccg") {
    return "conf_champs";
  }
  if (
    cleaned.includes("bowl") ||
    cleaned.includes("national champ") ||
    cleaned.includes("playoff") ||
    cleaned.includes("cfp") ||
    cleaned.includes("postseason")
  ) {
    return "bowls_cfp";
  }
  if (
    cleaned.includes("offseason") ||
    cleaned.includes("players leaving") ||
    cleaned.includes("portal") ||
    cleaned.includes("draft") ||
    cleaned.includes("position changes") ||
    cleaned.includes("training") ||
    cleaned.includes("encourage transfers")
  ) {
    return "offseason";
  }
  return "regular";
}

export function computeEloWinProbability(
  eloA: number,
  eloB: number,
): { probA: number; probB: number; exactA: number } {
  const safeA = Number.isFinite(eloA) ? eloA : 1500;
  const safeB = Number.isFinite(eloB) ? eloB : 1500;
  const exactA = 1 / (1 + 10 ** ((safeB - safeA) / 400));
  const probA = Math.round(exactA * 100);
  return { probA, probB: 100 - probA, exactA };
}

export interface H2hMeeting {
  gameKey: string;
  season: number;
  weekLabel: string;
  slugA: string;
  slugB: string;
  scoreA?: number;
  scoreB?: number;
  winnerSlug: string | "tie";
  eloSwingA?: number;
}

export interface H2hCell {
  wins: number;
  losses: number;
  ties: number;
  meetings: H2hMeeting[];
}

export interface RawH2hGame {
  gameKey: string;
  season: number;
  weekLabel: string;
  played: boolean;
  homeTeamKey: number;
  homeMemberUserId?: number;
  homeUserName?: string;
  homeScore?: number;
  awayTeamKey: number;
  awayMemberUserId?: number;
  awayUserName?: string;
  awayScore?: number;
  homeEloSwing?: number;
}

export function normalizeCompareSlug(raw?: string | null): string {
  const cleaned = (raw ?? "").trim().toLowerCase();
  if (cleaned === "miami-fl") return "miami";
  return cleaned;
}

export function resolveSelectedPair(
  coaches: readonly Pick<CoachPowerRow, "teamSlug">[],
  rawA?: string | null,
  rawB?: string | null,
): { slugA: string; slugB: string } {
  const slugs = coaches.map((c) => c.teamSlug);
  if (slugs.length === 0) return { slugA: "", slugB: "" };
  if (slugs.length === 1) return { slugA: slugs[0], slugB: slugs[0] };

  const normA = normalizeCompareSlug(rawA);
  const normB = normalizeCompareSlug(rawB);
  const slugA = slugs.includes(normA) ? normA : slugs[0];
  let slugB = slugs.includes(normB) && normB !== slugA ? normB : "";
  if (!slugB) {
    slugB = slugs.find((s) => s !== slugA) ?? slugs[0];
  }
  return { slugA, slugB };
}

export function buildHeadToHeadMatrix(params: {
  coaches: readonly Pick<CoachPowerRow, "memberUserId" | "teamKey" | "teamSlug">[];
  games: readonly RawH2hGame[];
}): { matrix: Record<string, Record<string, H2hCell>>; totalMeetings: number } {
  const byMember = new Map<number, string>();
  const byTeam = new Map<number, string>();
  const matrix: Record<string, Record<string, H2hCell>> = {};

  for (const c of params.coaches) {
    byMember.set(c.memberUserId, c.teamSlug);
    byTeam.set(c.teamKey, c.teamSlug);
    matrix[c.teamSlug] = {};
    for (const opp of params.coaches) {
      matrix[c.teamSlug][opp.teamSlug] = { wins: 0, losses: 0, ties: 0, meetings: [] };
    }
  }

  let totalMeetings = 0;
  const seenKeys = new Set<string>();

  for (const g of params.games) {
    if (!g.played) continue;
    if (seenKeys.has(g.gameKey)) continue;
    if (
      g.homeUserName?.trim().toLowerCase() === "pc-sync-01" ||
      g.awayUserName?.trim().toLowerCase() === "pc-sync-01"
    ) {
      continue;
    }

    const homeSlug =
      (g.homeMemberUserId !== undefined ? byMember.get(g.homeMemberUserId) : undefined) ??
      byTeam.get(g.homeTeamKey);
    const awaySlug =
      (g.awayMemberUserId !== undefined ? byMember.get(g.awayMemberUserId) : undefined) ??
      byTeam.get(g.awayTeamKey);

    if (!homeSlug || !awaySlug || homeSlug === awaySlug) continue;
    seenKeys.add(g.gameKey);
    totalMeetings += 1;

    const hs = g.homeScore ?? 0;
    const as = g.awayScore ?? 0;
    const winnerSlug: string | "tie" = hs > as ? homeSlug : as > hs ? awaySlug : "tie";

    const homeCell = matrix[homeSlug][awaySlug];
    const awayCell = matrix[awaySlug][homeSlug];

    if (winnerSlug === homeSlug) {
      homeCell.wins += 1;
      awayCell.losses += 1;
    } else if (winnerSlug === awaySlug) {
      homeCell.losses += 1;
      awayCell.wins += 1;
    } else {
      homeCell.ties += 1;
      awayCell.ties += 1;
    }

    homeCell.meetings.push({
      gameKey: g.gameKey,
      season: g.season,
      weekLabel: g.weekLabel,
      slugA: homeSlug,
      slugB: awaySlug,
      scoreA: g.homeScore,
      scoreB: g.awayScore,
      winnerSlug,
      eloSwingA: g.homeEloSwing,
    });

    awayCell.meetings.push({
      gameKey: g.gameKey,
      season: g.season,
      weekLabel: g.weekLabel,
      slugA: awaySlug,
      slugB: homeSlug,
      scoreA: g.awayScore,
      scoreB: g.homeScore,
      winnerSlug,
      eloSwingA: g.homeEloSwing !== undefined ? -g.homeEloSwing : undefined,
    });
  }

  return { matrix, totalMeetings };
}
