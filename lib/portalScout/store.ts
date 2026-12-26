import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseServiceClient, hasSupabaseServiceCredentials } from "@/lib/supabase/service";
import type {
  PortalDataSourceMode,
  PortalScoutAiPick,
  PortalScoutAiResult,
  PortalScoutMode,
  PortalShortlistEntry,
} from "./types";

export interface UpsertShortlistInput {
  dynastyId: string;
  seasonYear: number;
  discordUserId: string;
  teamKey: number;
  prospectKey: number;
  prospectName: string;
  position: string;
  archetype: string;
  stars: number;
  transferFrom: string | null;
  desiredNil: number;
  plannedNil?: number | null;
  sourceMode: PortalDataSourceMode;
  note?: string | null;
}

export interface SaveAiCacheInput {
  dynastyId: string;
  periodKey: string;
  discordUserId: string;
  teamKey: number;
  mode: PortalScoutMode;
  upsideWeight: number;
  sourceMode: PortalDataSourceMode;
  filtersHash: string;
  model: string;
  summary: string;
  picks: PortalScoutAiPick[];
  promptTokens: number | null;
  completionTokens: number | null;
}

export interface PortalScoutStore {
  listShortlist(input: {
    dynastyId: string;
    seasonYear: number;
    discordUserId: string;
    sourceMode: PortalDataSourceMode;
  }): Promise<PortalShortlistEntry[]>;
  upsertShortlistItem(input: UpsertShortlistInput): Promise<PortalShortlistEntry>;
  removeShortlistItem(input: {
    dynastyId: string;
    seasonYear: number;
    discordUserId: string;
    prospectKey: number;
    sourceMode: PortalDataSourceMode;
  }): Promise<void>;
  getAiCache(input: {
    dynastyId: string;
    periodKey: string;
    discordUserId: string;
    mode: PortalScoutMode;
    sourceMode: PortalDataSourceMode;
    filtersHash: string;
  }): Promise<PortalScoutAiResult | null>;
  saveAiCache(input: SaveAiCacheInput): Promise<PortalScoutAiResult>;
}

function mapShortlistRow(raw: Record<string, unknown>): PortalShortlistEntry {
  return {
    prospectKey: Number(raw.prospect_key),
    prospectName: String(raw.prospect_name ?? ""),
    position: String(raw.position ?? ""),
    archetype: String(raw.archetype ?? ""),
    stars: Number(raw.stars ?? 0),
    transferFrom: raw.transfer_from ? String(raw.transfer_from) : null,
    desiredNil: Number(raw.desired_nil ?? 0),
    plannedNil:
      raw.planned_nil === null || raw.planned_nil === undefined
        ? null
        : Number(raw.planned_nil),
    sourceMode: String(raw.source_mode ?? "portal") as PortalDataSourceMode,
    note: raw.note ? String(raw.note) : null,
    createdAt: String(raw.created_at ?? new Date().toISOString()),
  };
}

function mapAiCacheRow(raw: Record<string, unknown>): PortalScoutAiResult {
  const picks = Array.isArray(raw.picks_json) ? (raw.picks_json as PortalScoutAiPick[]) : [];
  return {
    mode: String(raw.mode ?? "balanced") as PortalScoutMode,
    upsideWeight: Number(raw.upside_weight ?? 50),
    sourceMode: String(raw.source_mode ?? "portal") as PortalDataSourceMode,
    periodKey: String(raw.period_key ?? ""),
    model: String(raw.model ?? "grok"),
    summary: String(raw.summary ?? ""),
    picks,
    cached: true,
    promptTokens:
      raw.prompt_tokens === null || raw.prompt_tokens === undefined
        ? null
        : Number(raw.prompt_tokens),
    completionTokens:
      raw.completion_tokens === null || raw.completion_tokens === undefined
        ? null
        : Number(raw.completion_tokens),
    createdAt: String(raw.created_at ?? new Date().toISOString()),
  };
}

export class SupabasePortalScoutStore implements PortalScoutStore {
  constructor(private readonly client: SupabaseClient) {}

  async listShortlist(input: {
    dynastyId: string;
    seasonYear: number;
    discordUserId: string;
    sourceMode: PortalDataSourceMode;
  }): Promise<PortalShortlistEntry[]> {
    const { data, error } = await this.client
      .from("portal_scout_shortlists")
      .select("*")
      .eq("dynasty_id", input.dynastyId)
      .eq("season_year", input.seasonYear)
      .eq("discord_user_id", input.discordUserId)
      .eq("source_mode", input.sourceMode)
      .order("created_at", { ascending: false });

    if (error) throw new Error(`Failed to load shortlist: ${error.message}`);
    return (data ?? []).map((row) => mapShortlistRow(row as Record<string, unknown>));
  }

  async upsertShortlistItem(input: UpsertShortlistInput): Promise<PortalShortlistEntry> {
    const nowIso = new Date().toISOString();
    const { data, error } = await this.client
      .from("portal_scout_shortlists")
      .upsert(
        {
          dynasty_id: input.dynastyId,
          season_year: input.seasonYear,
          discord_user_id: input.discordUserId,
          team_key: input.teamKey,
          prospect_key: input.prospectKey,
          prospect_name: input.prospectName,
          position: input.position,
          archetype: input.archetype,
          stars: input.stars,
          transfer_from: input.transferFrom,
          desired_nil: Math.max(0, Math.round(input.desiredNil)),
          planned_nil:
            input.plannedNil === undefined || input.plannedNil === null
              ? null
              : Math.max(0, Math.round(input.plannedNil)),
          source_mode: input.sourceMode,
          note: input.note ?? null,
          updated_at: nowIso,
        },
        { onConflict: "dynasty_id,season_year,discord_user_id,prospect_key,source_mode" },
      )
      .select("*")
      .single();

    if (error) throw new Error(`Failed to save shortlist item: ${error.message}`);
    return mapShortlistRow(data as Record<string, unknown>);
  }

  async removeShortlistItem(input: {
    dynastyId: string;
    seasonYear: number;
    discordUserId: string;
    prospectKey: number;
    sourceMode: PortalDataSourceMode;
  }): Promise<void> {
    const { error } = await this.client
      .from("portal_scout_shortlists")
      .delete()
      .eq("dynasty_id", input.dynastyId)
      .eq("season_year", input.seasonYear)
      .eq("discord_user_id", input.discordUserId)
      .eq("prospect_key", input.prospectKey)
      .eq("source_mode", input.sourceMode);

    if (error) throw new Error(`Failed to remove shortlist item: ${error.message}`);
  }

  async getAiCache(input: {
    dynastyId: string;
    periodKey: string;
    discordUserId: string;
    mode: PortalScoutMode;
    sourceMode: PortalDataSourceMode;
    filtersHash: string;
  }): Promise<PortalScoutAiResult | null> {
    const { data, error } = await this.client
      .from("portal_scout_ai_cache")
      .select("*")
      .eq("dynasty_id", input.dynastyId)
      .eq("period_key", input.periodKey)
      .eq("discord_user_id", input.discordUserId)
      .eq("mode", input.mode)
      .eq("source_mode", input.sourceMode)
      .eq("filters_hash", input.filtersHash)
      .maybeSingle();

    if (error) throw new Error(`Failed to read AI scout cache: ${error.message}`);
    return data ? mapAiCacheRow(data as Record<string, unknown>) : null;
  }

  async saveAiCache(input: SaveAiCacheInput): Promise<PortalScoutAiResult> {
    const nowIso = new Date().toISOString();
    const { data, error } = await this.client
      .from("portal_scout_ai_cache")
      .upsert(
        {
          dynasty_id: input.dynastyId,
          period_key: input.periodKey,
          discord_user_id: input.discordUserId,
          team_key: input.teamKey,
          mode: input.mode,
          upside_weight: input.upsideWeight,
          source_mode: input.sourceMode,
          filters_hash: input.filtersHash,
          model: input.model,
          summary: input.summary,
          picks_json: input.picks,
          prompt_tokens: input.promptTokens,
          completion_tokens: input.completionTokens,
          updated_at: nowIso,
        },
        { onConflict: "dynasty_id,period_key,discord_user_id,mode,source_mode,filters_hash" },
      )
      .select("*")
      .single();

    if (error) throw new Error(`Failed to save AI scout cache: ${error.message}`);
    const mapped = mapAiCacheRow(data as Record<string, unknown>);
    return { ...mapped, cached: false };
  }
}

export function getPortalScoutStore(): PortalScoutStore | null {
  if (!hasSupabaseServiceCredentials()) return null;
  return new SupabasePortalScoutStore(getSupabaseServiceClient());
}
