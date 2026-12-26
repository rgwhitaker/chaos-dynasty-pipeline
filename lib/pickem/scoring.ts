import { computeAtsWinnerSide } from "./slate";
import type {
  PickemGameRow,
  PickemPickResultStatus,
  PickemPickRow,
  PickemTiebreakerRow,
  SeasonLeaderboardEntry,
  WeeklyLeaderboardEntry,
} from "./types";

export interface ScoredPickOutcome {
  resultStatus: PickemPickResultStatus;
  pointsAwarded: number;
}

export function scorePickAgainstGame(
  game: Pick<
    PickemGameRow,
    "isPlayed" | "homeScore" | "awayScore" | "winnerTeamKey" | "spreadHome" | "atsWinnerSide"
  >,
  pick: Pick<PickemPickRow, "pickedTeamKey" | "pickedSide" | "pickMode">,
): ScoredPickOutcome {
  if (!game.isPlayed || game.homeScore === null || game.awayScore === null) {
    return { resultStatus: "pending", pointsAwarded: 0 };
  }

  if (pick.pickMode === "ats" && game.spreadHome !== null) {
    const atsSide =
      game.atsWinnerSide ?? computeAtsWinnerSide(game.homeScore, game.awayScore, game.spreadHome);
    if (atsSide === "push") {
      return { resultStatus: "push", pointsAwarded: 0.5 };
    }
    if (atsSide === pick.pickedSide) {
      return { resultStatus: "win", pointsAwarded: 1 };
    }
    return { resultStatus: "loss", pointsAwarded: 0 };
  }

  if (game.winnerTeamKey === null) {
    return { resultStatus: "push", pointsAwarded: 0.5 };
  }
  if (pick.pickedTeamKey === game.winnerTeamKey) {
    return { resultStatus: "win", pointsAwarded: 1 };
  }
  return { resultStatus: "loss", pointsAwarded: 0 };
}

export function computeWeeklyLeaderboard(
  picks: PickemPickRow[],
  tiebreakers: PickemTiebreakerRow[],
  actualTiebreakerTotal: number | null,
): WeeklyLeaderboardEntry[] {
  const byUser = new Map<string, WeeklyLeaderboardEntry>();
  const tbByUser = new Map(tiebreakers.map((tb) => [tb.discordUserId, tb]));

  for (const pick of picks) {
    let entry = byUser.get(pick.discordUserId);
    if (!entry) {
      const tb = tbByUser.get(pick.discordUserId);
      const predicted = tb ? tb.predictedTotal : null;
      const diff =
        predicted !== null && actualTiebreakerTotal !== null
          ? Math.abs(predicted - actualTiebreakerTotal)
          : null;
      entry = {
        discordUserId: pick.discordUserId,
        coachDisplayName: pick.coachDisplayName,
        coachTeamKey: pick.coachTeamKey,
        points: 0,
        wins: 0,
        losses: 0,
        pushes: 0,
        pending: 0,
        picksCount: 0,
        tiebreakerPrediction: predicted,
        tiebreakerDiff: diff,
        rank: 1,
        isWinner: false,
      };
      byUser.set(pick.discordUserId, entry);
    }

    entry.picksCount += 1;
    entry.points = Number((entry.points + pick.pointsAwarded).toFixed(1));
    if (pick.resultStatus === "win") entry.wins += 1;
    else if (pick.resultStatus === "loss") entry.losses += 1;
    else if (pick.resultStatus === "push") entry.pushes += 1;
    else entry.pending += 1;
  }

  const list = Array.from(byUser.values());
  list.sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (b.wins !== a.wins) return b.wins - a.wins;
    const diffA = a.tiebreakerDiff ?? Number.POSITIVE_INFINITY;
    const diffB = b.tiebreakerDiff ?? Number.POSITIVE_INFINITY;
    if (diffA !== diffB) return diffA - diffB;
    return a.coachDisplayName.localeCompare(b.coachDisplayName);
  });

  const hasScoredPicks = list.some((e) => e.wins + e.losses + e.pushes > 0);
  for (let i = 0; i < list.length; i += 1) {
    const curr = list[i];
    if (i === 0) {
      curr.rank = 1;
    } else {
      const prev = list[i - 1];
      const tied =
        curr.points === prev.points &&
        curr.wins === prev.wins &&
        (curr.tiebreakerDiff ?? Number.POSITIVE_INFINITY) ===
          (prev.tiebreakerDiff ?? Number.POSITIVE_INFINITY);
      curr.rank = tied ? prev.rank : i + 1;
    }
    curr.isWinner = hasScoredPicks && curr.rank === 1;
  }

  return list;
}

export function computeSeasonLeaderboard(
  allPicks: PickemPickRow[],
  allTiebreakers: PickemTiebreakerRow[],
  actualTotalByWeek: Map<number, number | null>,
): SeasonLeaderboardEntry[] {
  const picksByWeek = new Map<number, PickemPickRow[]>();
  const tbByWeek = new Map<number, PickemTiebreakerRow[]>();

  for (const pick of allPicks) {
    const list = picksByWeek.get(pick.weekIndex) ?? [];
    list.push(pick);
    picksByWeek.set(pick.weekIndex, list);
  }
  for (const tb of allTiebreakers) {
    const list = tbByWeek.get(tb.weekIndex) ?? [];
    list.push(tb);
    tbByWeek.set(tb.weekIndex, list);
  }

  const weeklyWinsByUser = new Map<string, number>();
  for (const [weekIdx, weekPicks] of picksByWeek.entries()) {
    const weekBoard = computeWeeklyLeaderboard(
      weekPicks,
      tbByWeek.get(weekIdx) ?? [],
      actualTotalByWeek.get(weekIdx) ?? null,
    );
    for (const row of weekBoard) {
      if (row.isWinner) {
        weeklyWinsByUser.set(row.discordUserId, (weeklyWinsByUser.get(row.discordUserId) ?? 0) + 1);
      }
    }
  }

  const byUser = new Map<
    string,
    {
      discordUserId: string;
      coachDisplayName: string;
      coachTeamKey: number | null;
      totalPoints: number;
      wins: number;
      losses: number;
      pushes: number;
      weeks: Set<number>;
    }
  >();

  for (const pick of allPicks) {
    let entry = byUser.get(pick.discordUserId);
    if (!entry) {
      entry = {
        discordUserId: pick.discordUserId,
        coachDisplayName: pick.coachDisplayName,
        coachTeamKey: pick.coachTeamKey,
        totalPoints: 0,
        wins: 0,
        losses: 0,
        pushes: 0,
        weeks: new Set<number>(),
      };
      byUser.set(pick.discordUserId, entry);
    }
    entry.coachDisplayName = pick.coachDisplayName;
    entry.weeks.add(pick.weekIndex);
    entry.totalPoints = Number((entry.totalPoints + pick.pointsAwarded).toFixed(1));
    if (pick.resultStatus === "win") entry.wins += 1;
    else if (pick.resultStatus === "loss") entry.losses += 1;
    else if (pick.resultStatus === "push") entry.pushes += 1;
  }

  const list: SeasonLeaderboardEntry[] = Array.from(byUser.values()).map((entry) => {
    const decided = entry.wins + entry.losses + entry.pushes;
    const winPct = decided > 0 ? Number(((entry.totalPoints / decided) * 100).toFixed(1)) : 0;
    return {
      discordUserId: entry.discordUserId,
      coachDisplayName: entry.coachDisplayName,
      coachTeamKey: entry.coachTeamKey,
      totalPoints: entry.totalPoints,
      wins: entry.wins,
      losses: entry.losses,
      pushes: entry.pushes,
      winPct,
      weeklyWins: weeklyWinsByUser.get(entry.discordUserId) ?? 0,
      weeksPlayed: entry.weeks.size,
      rank: 1,
    };
  });

  list.sort((a, b) => {
    if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
    if (b.wins !== a.wins) return b.wins - a.wins;
    if (b.weeklyWins !== a.weeklyWins) return b.weeklyWins - a.weeklyWins;
    return a.coachDisplayName.localeCompare(b.coachDisplayName);
  });

  for (let i = 0; i < list.length; i += 1) {
    if (i === 0) {
      list[i].rank = 1;
    } else {
      const prev = list[i - 1];
      const tied = list[i].totalPoints === prev.totalPoints && list[i].wins === prev.wins;
      list[i].rank = tied ? prev.rank : i + 1;
    }
  }

  return list;
}
