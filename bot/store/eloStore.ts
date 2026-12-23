import type { SupabaseClient } from "@supabase/supabase-js";
import type { EloMember } from "@/bot/eloLedger";
import { compareEloPeriods } from "@/lib/elo";
import type { EloCoach, EloGame, EloHistoryEntry, EloPeriod, EloRating, EloReplay } from "@/lib/elo";
import { getSupabaseServiceClient, hasSupabaseServiceCredentials } from "@/lib/supabase/service";

const RECENT_HISTORY_ROWS = 20;

export interface EloSyncState {
  kFactor?: number;
  /** Set once every cached season and `/history` have been processed. */
  backfilledAt?: string;
  syncedSeasons: number[];
  members: EloMember[];
  /** Weeks up to this one never get a ranking-movement note. */
  noteBaseline?: EloPeriod;
}

export interface EloState extends EloSyncState {
  /** 0 until the first commit; used to detect concurrent updates. */
  revision: number;
  coaches: EloCoach[];
  games: EloGame[];
}

export interface EloRankingData {
  leagueId: number;
  kFactor: number;
  backfilledAt?: string;
  coaches: EloCoach[];
  ratings: EloRating[];
  /** Every row from the latest rated week plus the newest rows, in order. */
  history: EloHistoryEntry[];
}

export interface EloStore {
  load(leagueId: number): Promise<EloState>;
  /** Replace the league's Elo data. False when another update got there first. */
  commit(leagueId: number, state: EloState, replay: EloReplay): Promise<boolean>;
  /** Defaults to the most recently updated league. */
  loadRankings(leagueId?: number): Promise<EloRankingData | undefined>;
}

function emptyState(): EloState {
  return { revision: 0, syncedSeasons: [], members: [], coaches: [], games: [] };
}

export class InMemoryEloStore implements EloStore {
  private readonly leagues = new Map<number, { state: EloState; replay: EloReplay }>();
  private latestLeagueId?: number;

  async load(leagueId: number): Promise<EloState> {
    return structuredClone(this.leagues.get(leagueId)?.state ?? emptyState());
  }

  async commit(leagueId: number, state: EloState, replay: EloReplay): Promise<boolean> {
    if ((this.leagues.get(leagueId)?.state.revision ?? 0) !== state.revision) return false;
    this.leagues.set(leagueId, structuredClone({
      state: { ...state, revision: state.revision + 1 }, replay,
    }));
    this.latestLeagueId = leagueId;
    return true;
  }

  async loadRankings(leagueId = this.latestLeagueId): Promise<EloRankingData | undefined> {
    const league = leagueId === undefined ? undefined : this.leagues.get(leagueId);
    if (leagueId === undefined || !league || league.state.kFactor === undefined) return undefined;
    const { state, replay } = league;
    const latest = replay.history.at(-1);
    const firstRecent = replay.history.length - RECENT_HISTORY_ROWS;
    return structuredClone({
      leagueId,
      kFactor: league.state.kFactor,
      backfilledAt: state.backfilledAt,
      coaches: state.coaches,
      ratings: replay.ratings,
      history: replay.history.filter((entry, index) =>
        index >= firstRecent || (latest && compareEloPeriods(entry, latest) === 0)),
    });
  }
}

/** RPCs return one JSON value, so results are not cut off at Supabase's row limit. */
export class SupabaseEloStore implements EloStore {
  constructor(private readonly client: SupabaseClient) {}

  async load(leagueId: number): Promise<EloState> {
    const { data, error } = await this.client.rpc("load_elo_state", { p_league_id: leagueId });
    if (error) throw new Error(`Failed to load Elo state: ${error.message}`);
    return (data as EloState | null) ?? emptyState();
  }

  async commit(leagueId: number, state: EloState, replay: EloReplay): Promise<boolean> {
    const { revision, coaches, games, ...syncState } = state;
    const { data, error } = await this.client.rpc("commit_elo_state", {
      p_league_id: leagueId,
      p_expected_revision: revision,
      p_state: syncState,
      p_coaches: coaches,
      p_games: games,
      p_ratings: replay.ratings,
      p_history: replay.history,
    });
    if (error) throw new Error(`Failed to save Elo ratings: ${error.message}`);
    if (typeof data !== "boolean") throw new Error("Invalid Elo save response.");
    return data;
  }

  async loadRankings(leagueId?: number): Promise<EloRankingData | undefined> {
    const { data, error } = await this.client.rpc("load_elo_rankings", {
      p_league_id: leagueId ?? null,
      p_recent: RECENT_HISTORY_ROWS,
    });
    if (error) throw new Error(`Failed to load Elo rankings: ${error.message}`);
    return (data as EloRankingData | null) ?? undefined;
  }
}

const globalForElo = globalThis as typeof globalThis & { eloStore?: EloStore };

export function getEloStore(): EloStore {
  if (!globalForElo.eloStore) {
    globalForElo.eloStore = hasSupabaseServiceCredentials()
      ? new SupabaseEloStore(getSupabaseServiceClient())
      : new InMemoryEloStore();
  }
  return globalForElo.eloStore;
}
