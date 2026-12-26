import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseServiceClient, hasSupabaseServiceCredentials } from "@/lib/supabase/service";
import type { GameOfTheWeekTier } from "./selection";

export interface GameOfTheWeekRow {
  dynastyId: string;
  seasonYear: number;
  weekIndex: number;
  gameKey: number;
  autoGameKey: number | null;
  tier: GameOfTheWeekTier;
  reason: string;
  commissionerOverride: boolean;
  overriddenBy: string | null;
  overriddenAt: string | null;
  updatedAt: string;
}

export interface GameOfTheWeekStore {
  get(dynastyId: string, seasonYear: number, weekIndex: number): Promise<GameOfTheWeekRow | null>;
  listSeason(dynastyId: string, seasonYear: number): Promise<GameOfTheWeekRow[]>;
  upsert(row: Omit<GameOfTheWeekRow, "updatedAt">): Promise<void>;
}

function mapRow(raw: Record<string, unknown>): GameOfTheWeekRow {
  return {
    dynastyId: String(raw.dynasty_id),
    seasonYear: Number(raw.season_year),
    weekIndex: Number(raw.week_index),
    gameKey: Number(raw.game_key),
    autoGameKey: raw.auto_game_key === null || raw.auto_game_key === undefined ? null : Number(raw.auto_game_key),
    tier: String(raw.selection_tier) as GameOfTheWeekTier,
    reason: String(raw.selection_reason ?? ""),
    commissionerOverride: Boolean(raw.commissioner_override),
    overriddenBy: raw.overridden_by ? String(raw.overridden_by) : null,
    overriddenAt: raw.overridden_at ? String(raw.overridden_at) : null,
    updatedAt: String(raw.updated_at ?? ""),
  };
}

export class SupabaseGameOfTheWeekStore implements GameOfTheWeekStore {
  constructor(private readonly client: SupabaseClient) {}

  async get(dynastyId: string, seasonYear: number, weekIndex: number) {
    const { data, error } = await this.client
      .from("game_of_the_week")
      .select("*")
      .eq("dynasty_id", dynastyId)
      .eq("season_year", seasonYear)
      .eq("week_index", weekIndex)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data ? mapRow(data as Record<string, unknown>) : null;
  }

  async listSeason(dynastyId: string, seasonYear: number) {
    const { data, error } = await this.client
      .from("game_of_the_week")
      .select("*")
      .eq("dynasty_id", dynastyId)
      .eq("season_year", seasonYear)
      .order("week_index", { ascending: false });
    if (error) throw new Error(error.message);
    return (data ?? []).map((r) => mapRow(r as Record<string, unknown>));
  }

  async upsert(row: Omit<GameOfTheWeekRow, "updatedAt">) {
    const { error } = await this.client.from("game_of_the_week").upsert(
      {
        dynasty_id: row.dynastyId,
        season_year: row.seasonYear,
        week_index: row.weekIndex,
        game_key: row.gameKey,
        auto_game_key: row.autoGameKey,
        selection_tier: row.tier,
        selection_reason: row.reason,
        commissioner_override: row.commissionerOverride,
        overridden_by: row.overriddenBy,
        overridden_at: row.overriddenAt,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "dynasty_id,season_year,week_index" },
    );
    if (error) throw new Error(error.message);
  }
}

export class MemoryGameOfTheWeekStore implements GameOfTheWeekStore {
  private rows = new Map<string, GameOfTheWeekRow>();
  private key(d: string, s: number, w: number) {
    return d + ":" + s + ":" + w;
  }
  async get(d: string, s: number, w: number) {
    return this.rows.get(this.key(d, s, w)) ?? null;
  }
  async listSeason(d: string, s: number) {
    return [...this.rows.values()]
      .filter((r) => r.dynastyId === d && r.seasonYear === s)
      .sort((a, b) => b.weekIndex - a.weekIndex);
  }
  async upsert(row: Omit<GameOfTheWeekRow, "updatedAt">) {
    this.rows.set(this.key(row.dynastyId, row.seasonYear, row.weekIndex), { ...row, updatedAt: new Date().toISOString() });
  }
}

let cached: GameOfTheWeekStore | null = null;

export function getGameOfTheWeekStore(): GameOfTheWeekStore | null {
  if (!hasSupabaseServiceCredentials()) return null;
  if (!cached) cached = new SupabaseGameOfTheWeekStore(getSupabaseServiceClient());
  return cached;
}
