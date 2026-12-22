import type { SupabaseClient } from "@supabase/supabase-js";
import { getLeagueConfig } from "@/bot/config";
import {
  getSupabaseServiceClient,
  hasSupabaseServiceCredentials,
} from "@/lib/supabase/service";

export interface MatchupPreviewMetadata {
  dynastyId: string;
  season: number;
  week: number;
  homeTeamKey: number;
  awayTeamKey: number;
  homeTeam: string;
  awayTeam: string;
  projection: {
    homeScore: number;
    awayScore: number;
    homeWinProbability: number;
  };
  headToHead?: {
    wins: number;
    losses: number;
    ties: number;
  };
  generatedAt: string;
}

export interface MatchupPreviewStore {
  wasPosted(season: number, week: number, homeTeamKey: number, awayTeamKey: number): Promise<boolean>;
  markPosted(metadata: MatchupPreviewMetadata): Promise<void>;
  listForWeek(season: number, week: number): Promise<MatchupPreviewMetadata[]>;
}

const TABLE = "matchup_previews";

interface MatchupPreviewRow {
  dynasty_id: string;
  season: number;
  week: number;
  home_team_key: number;
  away_team_key: number;
  home_team: string;
  away_team: string;
  projection: MatchupPreviewMetadata["projection"];
  head_to_head: MatchupPreviewMetadata["headToHead"] | null;
  generated_at: string;
}

function mapRow(row: MatchupPreviewRow): MatchupPreviewMetadata {
  return {
    dynastyId: row.dynasty_id,
    season: row.season,
    week: row.week,
    homeTeamKey: row.home_team_key,
    awayTeamKey: row.away_team_key,
    homeTeam: row.home_team,
    awayTeam: row.away_team,
    projection: row.projection,
    headToHead: row.head_to_head ?? undefined,
    generatedAt: row.generated_at,
  };
}

export class InMemoryMatchupPreviewStore implements MatchupPreviewStore {
  constructor(private readonly dynastyId: string) {}
  private readonly records = new Map<string, MatchupPreviewMetadata>();

  private key(season: number, week: number, homeTeamKey: number, awayTeamKey: number): string {
    return `${season}:${week}:${Math.min(homeTeamKey, awayTeamKey)}:${Math.max(homeTeamKey, awayTeamKey)}`;
  }

  async wasPosted(season: number, week: number, homeTeamKey: number, awayTeamKey: number) {
    return this.records.has(this.key(season, week, homeTeamKey, awayTeamKey));
  }

  async markPosted(metadata: MatchupPreviewMetadata) {
    this.records.set(
      this.key(metadata.season, metadata.week, metadata.homeTeamKey, metadata.awayTeamKey),
      { ...metadata, dynastyId: this.dynastyId },
    );
  }

  async listForWeek(season: number, week: number) {
    return [...this.records.values()].filter((record) =>
      record.dynastyId === this.dynastyId && record.season === season && record.week === week,
    );
  }
}

export class SupabaseMatchupPreviewStore implements MatchupPreviewStore {
  constructor(private readonly client: SupabaseClient, private readonly dynastyId: string) {}

  async wasPosted(season: number, week: number, homeTeamKey: number, awayTeamKey: number) {
    const { data, error } = await this.client
      .from(TABLE)
      .select("id")
      .eq("dynasty_id", this.dynastyId)
      .eq("season", season)
      .eq("week", week)
      .or(`and(home_team_key.eq.${homeTeamKey},away_team_key.eq.${awayTeamKey}),and(home_team_key.eq.${awayTeamKey},away_team_key.eq.${homeTeamKey})`)
      .limit(1)
      .maybeSingle();
    if (error) throw new Error(`Failed to check matchup preview deduplication: ${error.message}`);
    return Boolean(data);
  }

  async markPosted(metadata: MatchupPreviewMetadata) {
    const row: MatchupPreviewRow & { id: string } = {
      id: `${this.dynastyId}:${metadata.season}:${metadata.week}:${Math.min(metadata.homeTeamKey, metadata.awayTeamKey)}:${Math.max(metadata.homeTeamKey, metadata.awayTeamKey)}`,
      dynasty_id: this.dynastyId,
      season: metadata.season,
      week: metadata.week,
      home_team_key: metadata.homeTeamKey,
      away_team_key: metadata.awayTeamKey,
      home_team: metadata.homeTeam,
      away_team: metadata.awayTeam,
      projection: metadata.projection,
      head_to_head: metadata.headToHead ?? null,
      generated_at: metadata.generatedAt,
    };
    const { error } = await this.client.from(TABLE).upsert(row, { onConflict: "id" });
    if (error) throw new Error(`Failed to persist matchup preview metadata: ${error.message}`);
  }

  async listForWeek(season: number, week: number) {
    const { data, error } = await this.client
      .from(TABLE)
      .select("dynasty_id,season,week,home_team_key,away_team_key,home_team,away_team,projection,head_to_head,generated_at")
      .eq("dynasty_id", this.dynastyId)
      .eq("season", season)
      .eq("week", week)
      .order("generated_at", { ascending: false })
      .returns<MatchupPreviewRow[]>();
    if (error) throw new Error(`Failed to load matchup preview metadata: ${error.message}`);
    return (data ?? []).map(mapRow);
  }
}

const globalForStore = globalThis as typeof globalThis & { matchupPreviewStore?: MatchupPreviewStore };

export function getMatchupPreviewStore(): MatchupPreviewStore {
  if (!globalForStore.matchupPreviewStore) {
    const config = getLeagueConfig();
    globalForStore.matchupPreviewStore = hasSupabaseServiceCredentials()
      ? new SupabaseMatchupPreviewStore(getSupabaseServiceClient(), config.dynastyId)
      : new InMemoryMatchupPreviewStore(config.dynastyId);
  }
  return globalForStore.matchupPreviewStore;
}
