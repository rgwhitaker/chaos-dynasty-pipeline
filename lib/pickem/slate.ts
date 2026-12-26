import type { Game } from "cfb27-dynasty";
import { isSyncAccount } from "@/lib/website/dashboardHelpers";
import type { PickemCoachInfo, PickemGameCategory, PickemGameRow } from "./types";

export interface SlateSpreadLine {
  gameKey?: number;
  homeTeamName: string;
  awayTeamName: string;
  spreadHome: number | null;
  overUnder: number | null;
}

export interface BuildNotableSlateInput {
  dynastyId: string;
  seasonYear: number;
  weekIndex: number;
  games: Game[];
  coaches: PickemCoachInfo[];
  rankByTeamKey?: Map<number, number>;
  spreadLines?: SlateSpreadLine[];
}

function normalizeName(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, " ");
}

function isHumanSide(
  side: Game["home"],
  coachByTeamKey: Map<number, PickemCoachInfo>,
  coachByMemberId: Map<number, PickemCoachInfo>,
): PickemCoachInfo | null {
  if (isSyncAccount(side.user_name)) {
    return null;
  }
  const byTeam = coachByTeamKey.get(side.team_key);
  if (byTeam && !isSyncAccount(byTeam.gamertag)) {
    return byTeam;
  }
  if (typeof side.user_id === "number" && side.user_id > 0) {
    const byUser = coachByMemberId.get(side.user_id);
    if (byUser && !isSyncAccount(byUser.gamertag)) {
      return byUser;
    }
  }
  return null;
}

function resolveRank(
  side: Game["home"],
  rankByTeamKey?: Map<number, number>,
): number | null {
  if (typeof side.rank_at_game === "number" && side.rank_at_game >= 1 && side.rank_at_game <= 25) {
    return side.rank_at_game;
  }
  const standingRank = rankByTeamKey?.get(side.team_key);
  if (typeof standingRank === "number" && standingRank >= 1 && standingRank <= 25) {
    return standingRank;
  }
  return null;
}

function findSpreadLine(
  game: Game,
  spreadLines: SlateSpreadLine[] | undefined,
): { spreadHome: number | null; overUnder: number | null } {
  if (!spreadLines || spreadLines.length === 0) {
    return { spreadHome: null, overUnder: null };
  }
  const byKey = spreadLines.find((line) => line.gameKey === game.key);
  if (byKey) {
    return { spreadHome: byKey.spreadHome, overUnder: byKey.overUnder };
  }
  const homeNorm = normalizeName(game.home.team);
  const awayNorm = normalizeName(game.away.team);
  const direct = spreadLines.find(
    (line) =>
      normalizeName(line.homeTeamName) === homeNorm &&
      normalizeName(line.awayTeamName) === awayNorm,
  );
  if (direct) {
    return { spreadHome: direct.spreadHome, overUnder: direct.overUnder };
  }
  const flipped = spreadLines.find(
    (line) =>
      normalizeName(line.homeTeamName) === awayNorm &&
      normalizeName(line.awayTeamName) === homeNorm,
  );
  if (flipped) {
    return {
      spreadHome: flipped.spreadHome != null ? Number((-flipped.spreadHome).toFixed(1)) : null,
      overUnder: flipped.overUnder,
    };
  }
  return { spreadHome: null, overUnder: null };
}

export function computeAtsWinnerSide(
  homeScore: number,
  awayScore: number,
  spreadHome: number | null,
): "home" | "away" | "push" | null {
  if (spreadHome == null || !Number.isFinite(spreadHome)) {
    return null;
  }
  const adjustedHome = homeScore + spreadHome;
  if (Math.abs(adjustedHome - awayScore) < 0.001) {
    return "push";
  }
  return adjustedHome > awayScore ? "home" : "away";
}

function categoryPriority(category: PickemGameCategory): number {
  switch (category) {
    case "pvp":
      return 0;
    case "member_vs_ranked":
      return 1;
    case "top25":
      return 2;
    case "member_game":
      return 3;
  }
}

export function buildNotableSlate(input: BuildNotableSlateInput): PickemGameRow[] {
  const humanCoaches = input.coaches.filter((c) => !isSyncAccount(c.gamertag));
  const coachByTeamKey = new Map(humanCoaches.map((c) => [c.teamKey, c]));
  const coachByMemberId = new Map(humanCoaches.map((c) => [c.memberUserId, c]));

  const weekGames = input.games.filter((g) => g.week === input.weekIndex);

  const classified: Array<{
    game: Game;
    category: PickemGameCategory;
    homeCoach: PickemCoachInfo | null;
    awayCoach: PickemCoachInfo | null;
    homeRank: number | null;
    awayRank: number | null;
  }> = [];

  for (const game of weekGames) {
    const homeCoach = isHumanSide(game.home, coachByTeamKey, coachByMemberId);
    const awayCoach = isHumanSide(game.away, coachByTeamKey, coachByMemberId);
    const homeRank = resolveRank(game.home, input.rankByTeamKey);
    const awayRank = resolveRank(game.away, input.rankByTeamKey);

    let category: PickemGameCategory | null = null;
    if (homeCoach && awayCoach) {
      category = "pvp";
    } else if (homeCoach && awayRank !== null) {
      category = "member_vs_ranked";
    } else if (awayCoach && homeRank !== null) {
      category = "member_vs_ranked";
    } else if (homeRank !== null && awayRank !== null) {
      category = "top25";
    }

    if (category) {
      classified.push({ game, category, homeCoach, awayCoach, homeRank, awayRank });
    }
  }

  /* If a light week (like Week 0) has no PvP, member vs ranked, or Top 25 games,
     fall back to human coach games so the week is still playable. */
  if (classified.length === 0) {
    for (const game of weekGames) {
      const homeCoach = isHumanSide(game.home, coachByTeamKey, coachByMemberId);
      const awayCoach = isHumanSide(game.away, coachByTeamKey, coachByMemberId);
      if (homeCoach || awayCoach) {
        classified.push({
          game,
          category: "member_game",
          homeCoach,
          awayCoach,
          homeRank: resolveRank(game.home, input.rankByTeamKey),
          awayRank: resolveRank(game.away, input.rankByTeamKey),
        });
      }
    }
  }

  classified.sort((a, b) => {
    const catDiff = categoryPriority(a.category) - categoryPriority(b.category);
    if (catDiff !== 0) return catDiff;
    const rankSumA = (a.homeRank ?? 30) + (a.awayRank ?? 30);
    const rankSumB = (b.homeRank ?? 30) + (b.awayRank ?? 30);
    if (rankSumA !== rankSumB) return rankSumA - rankSumB;
    return a.game.key - b.game.key;
  });

  return classified.map((item, idx) => {
    const line = findSpreadLine(item.game, input.spreadLines);
    const isPlayed = Boolean(item.game.played);
    const homeScore = isPlayed ? item.game.home.score : null;
    const awayScore = isPlayed ? item.game.away.score : null;
    let winnerTeamKey: number | null = null;
    if (isPlayed && homeScore !== null && awayScore !== null && homeScore !== awayScore) {
      winnerTeamKey = homeScore > awayScore ? item.game.home.team_key : item.game.away.team_key;
    }
    const atsWinnerSide =
      isPlayed && homeScore !== null && awayScore !== null
        ? computeAtsWinnerSide(homeScore, awayScore, line.spreadHome)
        : null;

    return {
      dynastyId: input.dynastyId,
      seasonYear: input.seasonYear,
      weekIndex: input.weekIndex,
      gameKey: item.game.key,
      sortOrder: idx,
      category: item.category,
      homeTeamKey: item.game.home.team_key,
      homeTeamName: item.game.home.team,
      homeCoachName: item.homeCoach?.displayName ?? null,
      homeRank: item.homeRank,
      awayTeamKey: item.game.away.team_key,
      awayTeamName: item.game.away.team,
      awayCoachName: item.awayCoach?.displayName ?? null,
      awayRank: item.awayRank,
      spreadHome: line.spreadHome,
      overUnder: line.overUnder,
      isTiebreaker: idx === 0,
      isPlayed,
      homeScore,
      awayScore,
      winnerTeamKey,
      atsWinnerSide,
      commissionerOverride: false,
    };
  });
}
