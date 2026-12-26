/* Weekly Chaos Coaches Poll scoring. Pure functions, no I/O. */

export const BALLOT_SIZE = 10;

export interface PollTeam {
  teamKey: number;
  teamName: string;
  conference: string;
  apRank: number | null;
  record: string;
  isMemberTeam: boolean;
  memberName: string | null;
}

export interface BallotRanking {
  rank: number;
  teamKey: number;
  teamName: string;
}

export interface PollBallot {
  discordUserId: string;
  coachDisplayName: string;
  coachTeamKey: number | null;
  rankings: BallotRanking[];
  updatedAt: string;
}

export interface ConsensusRow {
  rank: number;
  teamKey: number;
  teamName: string;
  points: number;
  firstPlaceVotes: number;
  ballotCount: number;
  previousRank: number | null;
  /** Positive means moved up since last week. Null when there is no previous poll. */
  change: number | null;
  isNew: boolean;
  apRank: number | null;
}

export function pointsForRank(rank: number): number {
  if (!Number.isInteger(rank) || rank < 1 || rank > BALLOT_SIZE) return 0;
  return BALLOT_SIZE + 1 - rank;
}

export type ValidateBallotResult =
  | { ok: true; rankings: BallotRanking[] }
  | { ok: false; error: string };

/** Validates a submitted ordered list of team keys against the FBS team list. */
export function validateBallot(
  teamKeys: unknown,
  teamsByKey: Map<number, PollTeam>,
): ValidateBallotResult {
  if (!Array.isArray(teamKeys)) return { ok: false, error: "Rank exactly 10 teams." };
  if (teamKeys.length !== BALLOT_SIZE) return { ok: false, error: "Rank exactly 10 teams." };
  const seen = new Set<number>();
  const rankings: BallotRanking[] = [];
  for (let i = 0; i < teamKeys.length; i += 1) {
    const key = Number(teamKeys[i]);
    if (!Number.isSafeInteger(key)) return { ok: false, error: "Ballot contains an invalid team." };
    const team = teamsByKey.get(key);
    if (!team) return { ok: false, error: "Ballot contains a team that is not an FBS team." };
    if (seen.has(key)) return { ok: false, error: "Each team can only appear once on a ballot." };
    seen.add(key);
    rankings.push({ rank: i + 1, teamKey: key, teamName: team.teamName });
  }
  return { ok: true, rankings };
}

function rankCounts(rankings: BallotRanking[]): number[] {
  const counts = new Array<number>(BALLOT_SIZE + 1).fill(0);
  for (const r of rankings) {
    if (r.rank >= 1 && r.rank <= BALLOT_SIZE) counts[r.rank] += 1;
  }
  return counts;
}

export function computeConsensus(
  ballots: PollBallot[],
  previousConsensus: Array<{ teamKey: number; rank: number }> | null,
  apRankByTeamKey: Map<number, number>,
): ConsensusRow[] {
  const agg = new Map<number, { teamName: string; points: number; firsts: number; count: number; ranks: BallotRanking[] }>();
  for (const ballot of ballots) {
    for (const r of ballot.rankings) {
      if (r.rank < 1 || r.rank > BALLOT_SIZE) continue;
      const entry = agg.get(r.teamKey) ?? { teamName: r.teamName, points: 0, firsts: 0, count: 0, ranks: [] };
      entry.points += pointsForRank(r.rank);
      if (r.rank === 1) entry.firsts += 1;
      entry.count += 1;
      entry.ranks.push(r);
      agg.set(r.teamKey, entry);
    }
  }

  const rows = [...agg.entries()].map(([teamKey, e]) => ({ teamKey, ...e, counts: rankCounts(e.ranks) }));
  rows.sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (b.firsts !== a.firsts) return b.firsts - a.firsts;
    for (let rank = 2; rank <= BALLOT_SIZE; rank += 1) {
      if (b.counts[rank] !== a.counts[rank]) return b.counts[rank] - a.counts[rank];
    }
    return a.teamName.localeCompare(b.teamName);
  });

  const prevByKey = previousConsensus ? new Map(previousConsensus.map((p) => [p.teamKey, p.rank])) : null;

  return rows.map((row, index) => {
    const rank = index + 1;
    const previousRank = prevByKey?.get(row.teamKey) ?? null;
    return {
      rank,
      teamKey: row.teamKey,
      teamName: row.teamName,
      points: row.points,
      firstPlaceVotes: row.firsts,
      ballotCount: row.count,
      previousRank,
      change: previousRank !== null ? previousRank - rank : null,
      isNew: prevByKey !== null && previousRank === null,
      apRank: apRankByTeamKey.get(row.teamKey) ?? null,
    };
  });
}

/** Teams in the in game AP top 25 that no coach ranked, for the comparison view. */
export function apTeamsMissingFromConsensus(
  consensus: ConsensusRow[],
  apTop25: Array<{ teamKey: number; teamName: string; apRank: number }>,
): Array<{ teamKey: number; teamName: string; apRank: number }> {
  const ranked = new Set(consensus.map((c) => c.teamKey));
  return apTop25.filter((t) => !ranked.has(t.teamKey)).sort((a, b) => a.apRank - b.apRank);
}
