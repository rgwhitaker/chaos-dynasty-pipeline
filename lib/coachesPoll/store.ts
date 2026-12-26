import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseServiceClient, hasSupabaseServiceCredentials } from "@/lib/supabase/service";
import type { PollOverride } from "./locking";
import type { BallotRanking } from "./scoring";

export interface ApRankEntry {
  teamKey: number;
  teamName: string;
  apRank: number;
}

export interface PollWeekRow {
  dynastyId: string;
  seasonYear: number;
  weekIndex: number;
  weekLabel: string;
  lockAt: string | null;
  commissionerOverride: PollOverride;
  apRanks: ApRankEntry[];
}

export interface PollBallotRow {
  discordUserId: string;
  coachDisplayName: string;
  coachTeamKey: number | null;
  rankings: BallotRanking[];
  updatedAt: string;
}

export interface CoachesPollStore {
  listWeeks(dynastyId: string, seasonYear: number): Promise<PollWeekRow[]>;
  getWeek(dynastyId: string, seasonYear: number, weekIndex: number): Promise<PollWeekRow | null>;
  upsertWeek(input: {
    dynastyId: string;
    seasonYear: number;
    weekIndex: number;
    weekLabel: string;
    lockAt?: string | null;
    apRanks?: ApRankEntry[];
  }): Promise<PollWeekRow>;
  setOverride(
    dynastyId: string,
    seasonYear: number,
    weekIndex: number,
    override: PollOverride,
    byDiscordId: string,
  ): Promise<void>;
  listBallots(dynastyId: string, seasonYear: number, weekIndex: number): Promise<PollBallotRow[]>;
  upsertBallot(input: {
    dynastyId: string;
    seasonYear: number;
    weekIndex: number;
    discordUserId: string;
    coachDisplayName: string;
    coachTeamKey: number | null;
    rankings: BallotRanking[];
  }): Promise<void>;
}

interface DbWeek {
  dynasty_id: string;
  season_year: number;
  week_index: number;
  week_label: string;
  lock_at: string | null;
  commissioner_override: string | null;
  ap_ranks: unknown;
}

interface DbBallot {
  discord_user_id: string;
  coach_display_name: string;
  coach_team_key: number | string | null;
  rankings: unknown;
  updated_at: string;
}

function parseRankings(value: unknown): BallotRanking[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((v) => v as Partial<BallotRanking>)
    .filter((v) => typeof v.rank === "number" && typeof v.teamKey === "number")
    .map((v) => ({ rank: v.rank as number, teamKey: v.teamKey as number, teamName: String(v.teamName ?? "") }))
    .sort((a, b) => a.rank - b.rank);
}

function parseAp(value: unknown): ApRankEntry[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((v) => v as Partial<ApRankEntry>)
    .filter((v) => typeof v.teamKey === "number" && typeof v.apRank === "number")
    .map((v) => ({ teamKey: v.teamKey as number, teamName: String(v.teamName ?? ""), apRank: v.apRank as number }));
}

function mapWeek(row: DbWeek): PollWeekRow {
  const override = row.commissioner_override === "locked" || row.commissioner_override === "open" ? row.commissioner_override : null;
  return {
    dynastyId: row.dynasty_id,
    seasonYear: row.season_year,
    weekIndex: row.week_index,
    weekLabel: row.week_label,
    lockAt: row.lock_at,
    commissionerOverride: override,
    apRanks: parseAp(row.ap_ranks),
  };
}

function mapBallot(row: DbBallot): PollBallotRow {
  return {
    discordUserId: row.discord_user_id,
    coachDisplayName: row.coach_display_name,
    coachTeamKey: row.coach_team_key === null ? null : Number(row.coach_team_key),
    rankings: parseRankings(row.rankings),
    updatedAt: row.updated_at,
  };
}

export class SupabaseCoachesPollStore implements CoachesPollStore {
  constructor(private readonly client: SupabaseClient) {}

  async listWeeks(dynastyId: string, seasonYear: number): Promise<PollWeekRow[]> {
    const { data, error } = await this.client
      .from("coaches_poll_weeks")
      .select("*")
      .eq("dynasty_id", dynastyId)
      .eq("season_year", seasonYear)
      .order("week_index", { ascending: true });
    if (error) throw new Error(`Failed to list coaches_poll_weeks: ${error.message}`);
    return ((data ?? []) as DbWeek[]).map(mapWeek);
  }

  async getWeek(dynastyId: string, seasonYear: number, weekIndex: number): Promise<PollWeekRow | null> {
    const { data, error } = await this.client
      .from("coaches_poll_weeks")
      .select("*")
      .eq("dynasty_id", dynastyId)
      .eq("season_year", seasonYear)
      .eq("week_index", weekIndex)
      .maybeSingle();
    if (error) throw new Error(`Failed to get coaches_poll_weeks: ${error.message}`);
    return data ? mapWeek(data as DbWeek) : null;
  }

  async upsertWeek(input: {
    dynastyId: string;
    seasonYear: number;
    weekIndex: number;
    weekLabel: string;
    lockAt?: string | null;
    apRanks?: ApRankEntry[];
  }): Promise<PollWeekRow> {
    const existing = await this.getWeek(input.dynastyId, input.seasonYear, input.weekIndex);
    const payload = {
      dynasty_id: input.dynastyId,
      season_year: input.seasonYear,
      week_index: input.weekIndex,
      week_label: input.weekLabel,
      lock_at: input.lockAt !== undefined ? input.lockAt : (existing?.lockAt ?? null),
      ap_ranks: input.apRanks !== undefined ? input.apRanks : (existing?.apRanks ?? []),
      updated_at: new Date().toISOString(),
    };
    const { data, error } = await this.client
      .from("coaches_poll_weeks")
      .upsert(payload, { onConflict: "dynasty_id,season_year,week_index" })
      .select("*")
      .single();
    if (error) throw new Error(`Failed to upsert coaches_poll_weeks: ${error.message}`);
    return mapWeek(data as DbWeek);
  }

  async setOverride(
    dynastyId: string,
    seasonYear: number,
    weekIndex: number,
    override: PollOverride,
    byDiscordId: string,
  ): Promise<void> {
    const { error } = await this.client
      .from("coaches_poll_weeks")
      .update({
        commissioner_override: override,
        overridden_by: byDiscordId,
        overridden_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("dynasty_id", dynastyId)
      .eq("season_year", seasonYear)
      .eq("week_index", weekIndex);
    if (error) throw new Error(`Failed to update coaches_poll_weeks: ${error.message}`);
  }

  async listBallots(dynastyId: string, seasonYear: number, weekIndex: number): Promise<PollBallotRow[]> {
    const { data, error } = await this.client
      .from("coaches_poll_ballots")
      .select("*")
      .eq("dynasty_id", dynastyId)
      .eq("season_year", seasonYear)
      .eq("week_index", weekIndex);
    if (error) throw new Error(`Failed to list coaches_poll_ballots: ${error.message}`);
    return ((data ?? []) as DbBallot[]).map(mapBallot);
  }

  async upsertBallot(input: {
    dynastyId: string;
    seasonYear: number;
    weekIndex: number;
    discordUserId: string;
    coachDisplayName: string;
    coachTeamKey: number | null;
    rankings: BallotRanking[];
  }): Promise<void> {
    const nowIso = new Date().toISOString();
    const { error } = await this.client.from("coaches_poll_ballots").upsert(
      {
        dynasty_id: input.dynastyId,
        season_year: input.seasonYear,
        week_index: input.weekIndex,
        discord_user_id: input.discordUserId,
        coach_display_name: input.coachDisplayName,
        coach_team_key: input.coachTeamKey,
        rankings: input.rankings,
        updated_at: nowIso,
      },
      { onConflict: "dynasty_id,season_year,week_index,discord_user_id" },
    );
    if (error) throw new Error(`Failed to save coaches_poll_ballots: ${error.message}`);
  }
}

let cached: CoachesPollStore | null = null;

export function getCoachesPollStore(): CoachesPollStore {
  if (cached) return cached;
  if (!hasSupabaseServiceCredentials()) {
    throw new Error("Supabase service credentials are required for Coaches Poll storage.");
  }
  cached = new SupabaseCoachesPollStore(getSupabaseServiceClient());
  return cached;
}
