/**
 * Default offseason Elo reversion factor.
 * Confirmed by Rob: 0 (pure carryover unchanged across season boundaries).
 */
export const ELO_OFFSEASON_REVERSION = 0;

/**
 * Apply optional offseason mean reversion toward 1500.
 * Default factor is ELO_OFFSEASON_REVERSION (0 = pure carryover).
 * Result is always an integer.
 */
export function applyEloOffseasonReversion(
  oldElo: number,
  factor: number = ELO_OFFSEASON_REVERSION,
): number {
  const clamped = Number.isFinite(factor) ? Math.min(1, Math.max(0, factor)) : 0;
  return Math.round(1500 + (1 - clamped) * (oldElo - 1500));
}

export interface SeasonEloSnapshotEntry {
  playerKey: string;
  discordUserId?: string;
  name: string;
  rating: number;
  rank: number;
  games: number;
  wins: number;
  losses: number;
  ties: number;
}

export interface SeasonSnapshotInput {
  championTeamId?: number | null;
  championTeamName?: string | null;
  championCoachName?: string | null;
  finalEloRatings?: ReadonlyArray<{
    playerKey: string;
    discordUserId?: string;
    name: string;
    rating: number;
    games: number;
    wins: number;
    losses: number;
    ties: number;
  }>;
  standings?: readonly unknown[];
  singleSeasonRecords?: readonly unknown[];
  vinnySeasonLedger?: VinnySeasonLedger;
  deliveredEpisodeCount?: number;
}

export interface BuiltSeasonSnapshot {
  championTeamId: number | null;
  championTeamName: string | null;
  championCoachName: string | null;
  finalEloSnapshotJson: SeasonEloSnapshotEntry[] | null;
  summaryJson: Record<string, unknown>;
}

/**
 * Build the immutable archive snapshot saved on dynasty_seasons when closing a season.
 */
export function buildSeasonSnapshot(input: SeasonSnapshotInput): BuiltSeasonSnapshot {
  const finalEloSnapshotJson = input.finalEloRatings
    ? [...input.finalEloRatings]
        .sort((a, b) => b.rating - a.rating || b.wins - a.wins)
        .map((r, idx) => ({
          playerKey: r.playerKey,
          ...(r.discordUserId ? { discordUserId: r.discordUserId } : {}),
          name: r.name,
          rating: r.rating,
          rank: idx + 1,
          games: r.games,
          wins: r.wins,
          losses: r.losses,
          ties: r.ties,
        }))
    : null;

  return {
    championTeamId: input.championTeamId ?? null,
    championTeamName: input.championTeamName ?? null,
    championCoachName: input.championCoachName ?? null,
    finalEloSnapshotJson,
    summaryJson: {
      standings: input.standings ?? [],
      singleSeasonRecords: input.singleSeasonRecords ?? [],
      vinnyLedger: input.vinnySeasonLedger ?? emptyVinnySeasonLedger(),
      deliveredEpisodeCount: input.deliveredEpisodeCount ?? 0,
    },
  };
}

export type NarrativeCarryoverType = "grudge" | "storyline" | "running_joke" | string;

export interface CarryoverNarrativeInput {
  id: string;
  type: NarrativeCarryoverType;
  status: "active" | "resolved" | "retired";
  subjectCoach: string | null;
  subjectTeam?: string | null;
  title: string;
  detail: string;
  originWeekLabel?: string | null;
  /** Number of episodes elapsed since this narrative was last referenced (0 = last episode, 1 = 2nd-to-last, etc.). */
  episodesSinceLastReference: number;
}

export interface NarrativeCarryoverPlan {
  carryOver: CarryoverNarrativeInput[];
  retireIds: string[];
}

export const GRUDGE_STORYLINE_CARRYOVER_WINDOW = 4;
export const RUNNING_JOKE_CARRYOVER_WINDOW = 2;

/**
 * Determine which Blitz Room narratives carry across a season boundary and which retire.
 * Rules confirmed by Rob:
 * - Resolved or already-retired narratives never carry.
 * - Active "grudge" or "storyline" referenced in the last 4 episodes (episodesSinceLastReference < 4) carry over.
 * - Active "running_joke" referenced in the last 2 episodes (episodesSinceLastReference < 2) carry over.
 * - All other active narratives in the outgoing season are retired.
 */
export function planNarrativeCarryover(
  narratives: readonly CarryoverNarrativeInput[],
): NarrativeCarryoverPlan {
  const carryOver: CarryoverNarrativeInput[] = [];
  const retireIds: string[] = [];

  for (const narrative of narratives) {
    if (narrative.status !== "active") {
      continue;
    }

    const type = narrative.type.toLowerCase();
    const age = narrative.episodesSinceLastReference;

    if (
      (type === "grudge" || type === "storyline") &&
      age >= 0 &&
      age < GRUDGE_STORYLINE_CARRYOVER_WINDOW
    ) {
      carryOver.push(narrative);
    } else if (type === "running_joke" && age >= 0 && age < RUNNING_JOKE_CARRYOVER_WINDOW) {
      carryOver.push(narrative);
    } else {
      retireIds.push(narrative.id);
    }
  }

  return { carryOver, retireIds };
}

export interface CarryoverHostTakeInput {
  id: string;
  speaker: string;
  claim: string;
  outcome: "open" | "hit" | "miss" | "push" | "retired";
  scope?: "season" | "career";
}

export interface HostTakeCarryoverPlan {
  carryOver: CarryoverHostTakeInput[];
  retireIds: string[];
}

/**
 * Single-season open host takes are retired at rollover; career-level open takes carry over.
 */
export function planHostTakeCarryover(
  takes: readonly CarryoverHostTakeInput[],
): HostTakeCarryoverPlan {
  const carryOver: CarryoverHostTakeInput[] = [];
  const retireIds: string[] = [];

  for (const take of takes) {
    if (take.outcome !== "open") continue;
    if (take.scope === "career") {
      carryOver.push(take);
    } else {
      retireIds.push(take.id);
    }
  }

  return { carryOver, retireIds };
}

export interface VinnySeasonLedger {
  atsWins: number;
  atsLosses: number;
  atsPushes: number;
  ouWins: number;
  ouLosses: number;
  ouPushes: number;
  lockWins: number;
  lockLosses: number;
  lockPushes: number;
}

export function emptyVinnySeasonLedger(): VinnySeasonLedger {
  return {
    atsWins: 0,
    atsLosses: 0,
    atsPushes: 0,
    ouWins: 0,
    ouLosses: 0,
    ouPushes: 0,
    lockWins: 0,
    lockLosses: 0,
    lockPushes: 0,
  };
}

/**
 * Aggregate Vinny's career ATS/O-U/Lock ledger across completed seasons.
 */
export function summarizeVinnyCareerLedger(
  seasonLedgers: readonly VinnySeasonLedger[],
): VinnySeasonLedger {
  const total = emptyVinnySeasonLedger();
  for (const ledger of seasonLedgers) {
    total.atsWins += ledger.atsWins;
    total.atsLosses += ledger.atsLosses;
    total.atsPushes += ledger.atsPushes;
    total.ouWins += ledger.ouWins;
    total.ouLosses += ledger.ouLosses;
    total.ouPushes += ledger.ouPushes;
    total.lockWins += ledger.lockWins;
    total.lockLosses += ledger.lockLosses;
    total.lockPushes += ledger.lockPushes;
  }
  return total;
}
