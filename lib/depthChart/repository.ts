import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  DepthChartAiRunRecord,
  DepthChartAiSource,
  DepthChartPreviousReason,
  DepthChartRationaleItem,
  DepthChartRecord,
  DepthChartSlots,
  DepthChartStrategy,
} from "./types";

export interface DepthChartOwnerKey {
  dynastyId: string;
  seasonNumber: number;
  teamKey: number;
  discordUserId: string;
}

export interface SaveManualDepthChartInput extends DepthChartOwnerKey {
  expectedVersion: number;
  activeStrategy: DepthChartStrategy;
  rosterHash: string;
  slotsJson: DepthChartSlots;
}

export interface SaveAiDepthChartInput extends DepthChartOwnerKey {
  expectedVersion: number;
  activeStrategy: DepthChartStrategy;
  rosterHash: string;
  slotsJson: DepthChartSlots;
  aiSlotsJson: DepthChartSlots;
  aiRationaleJson: DepthChartRationaleItem[];
  aiSummary: string;
  aiSource: DepthChartAiSource;
  aiRosterHash: string;
  aiGeneratedAt: string;
}

export interface ResetDepthChartInput extends DepthChartOwnerKey {
  expectedVersion: number;
  activeStrategy: DepthChartStrategy;
  rosterHash: string;
  slotsJson: DepthChartSlots;
  reason?: "ai_optimize" | "reset";
}

export interface PreviousOrderPatch {
  previousSlotsJson: Partial<Record<string, number[]>>;
  previousIsCustomEdited: boolean;
  previousStrategy: DepthChartStrategy;
  previousReason: DepthChartPreviousReason;
  previousSavedAt: string;
}

export interface RevertDepthChartInput extends DepthChartOwnerKey {
  expectedVersion: number;
  rosterHash: string;
  slotsJson: DepthChartSlots;
  isCustomEdited: boolean;
  activeStrategy: DepthChartStrategy;
  previousPatch: PreviousOrderPatch;
}

export type SaveDepthChartResult =
  | { ok: true; record: DepthChartRecord }
  | { ok: false; conflict: true; current: DepthChartRecord | null };

export interface DepthChartRepository {
  getByOwner(key: DepthChartOwnerKey): Promise<DepthChartRecord | null>;
  getLatestByTeam(
    dynastyId: string,
    seasonNumber: number,
    teamKey: number,
  ): Promise<DepthChartRecord | null>;
  saveManual(input: SaveManualDepthChartInput): Promise<SaveDepthChartResult>;
  saveAi(input: SaveAiDepthChartInput): Promise<SaveDepthChartResult>;
  resetToSlots(input: ResetDepthChartInput): Promise<SaveDepthChartResult>;
  revertToPrevious(input: RevertDepthChartInput): Promise<SaveDepthChartResult>;
  listRecentRuns(discordUserId: string, sinceIso: string): Promise<DepthChartAiRunRecord[]>;
  insertAiRun(run: Omit<DepthChartAiRunRecord, "id" | "createdAt"> & { createdAt?: string }): Promise<void>;
}

interface DepthChartDbRow {
  id: number;
  dynasty_id: string;
  season_number: number;
  team_key: number;
  discord_user_id: string;
  active_strategy: DepthChartStrategy;
  roster_hash: string | null;
  slots_json: Partial<Record<string, number[]>>;
  ai_slots_json: Partial<Record<string, number[]>> | null;
  ai_rationale_json: DepthChartRationaleItem[] | null;
  ai_summary: string | null;
  ai_source: DepthChartAiSource | null;
  ai_roster_hash: string | null;
  is_custom_edited: boolean;
  version: number;
  ai_generated_at: string | null;
  previous_slots_json: Partial<Record<string, number[]>> | null;
  previous_is_custom_edited: boolean | null;
  previous_strategy: DepthChartStrategy | null;
  previous_reason: DepthChartPreviousReason | null;
  previous_saved_at: string | null;
  created_at: string;
  updated_at: string;
}

interface AiRunDbRow {
  id: number;
  dynasty_id: string;
  season_number: number;
  discord_user_id: string;
  team_key: number;
  strategy: DepthChartStrategy;
  roster_hash: string;
  cache_hit: boolean;
  force_regenerate: boolean;
  status: DepthChartAiRunRecord["status"];
  model: string | null;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  latency_ms: number | null;
  validation_errors: string[];
  created_at: string;
}

export function sameOrder(
  a: Partial<Record<string, number[]>> | null | undefined,
  b: Partial<Record<string, number[]>> | null | undefined,
): boolean {
  const keys = new Set<string>([
    ...Object.keys(a ?? {}),
    ...Object.keys(b ?? {}),
  ]);
  for (const key of keys) {
    const listA = Array.isArray(a?.[key]) ? a[key]! : [];
    const listB = Array.isArray(b?.[key]) ? b[key]! : [];
    if (listA.length !== listB.length) return false;
    for (let i = 0; i < listA.length; i += 1) {
      if (listA[i] !== listB[i]) return false;
    }
  }
  return true;
}

export function computePreviousPatch(
  existing: DepthChartRecord,
  incomingSlots: Partial<Record<string, number[]>>,
  reason: "ai_optimize" | "reset",
  nowIso = new Date().toISOString(),
): PreviousOrderPatch | null {
  if (sameOrder(existing.slotsJson, incomingSlots)) {
    return null;
  }
  if (existing.isCustomEdited) {
    return {
      previousSlotsJson: structuredClone(existing.slotsJson),
      previousIsCustomEdited: true,
      previousStrategy: existing.activeStrategy,
      previousReason: reason,
      previousSavedAt: nowIso,
    };
  }
  if (existing.previousSlotsJson !== null) {
    return null;
  }
  return {
    previousSlotsJson: structuredClone(existing.slotsJson),
    previousIsCustomEdited: false,
    previousStrategy: existing.activeStrategy,
    previousReason: reason,
    previousSavedAt: nowIso,
  };
}

function toPreviousDbColumns(patch: PreviousOrderPatch | null): Record<string, unknown> {
  if (!patch) return {};
  return {
    previous_slots_json: patch.previousSlotsJson,
    previous_is_custom_edited: patch.previousIsCustomEdited,
    previous_strategy: patch.previousStrategy,
    previous_reason: patch.previousReason,
    previous_saved_at: patch.previousSavedAt,
  };
}

function mapRow(row: DepthChartDbRow): DepthChartRecord {
  return {
    id: Number(row.id),
    dynastyId: row.dynasty_id,
    seasonNumber: Number(row.season_number),
    teamKey: Number(row.team_key),
    discordUserId: row.discord_user_id,
    activeStrategy: row.active_strategy,
    rosterHash: row.roster_hash ?? null,
    slotsJson: row.slots_json ?? {},
    aiSlotsJson: row.ai_slots_json ?? null,
    aiRationaleJson: Array.isArray(row.ai_rationale_json) ? row.ai_rationale_json : null,
    aiSummary: row.ai_summary ?? null,
    aiSource: row.ai_source ?? null,
    aiRosterHash: row.ai_roster_hash ?? null,
    isCustomEdited: Boolean(row.is_custom_edited),
    version: Number(row.version),
    aiGeneratedAt: row.ai_generated_at ?? null,
    previousSlotsJson: row.previous_slots_json ?? null,
    previousIsCustomEdited:
      row.previous_is_custom_edited === null || row.previous_is_custom_edited === undefined
        ? null
        : Boolean(row.previous_is_custom_edited),
    previousStrategy: row.previous_strategy ?? null,
    previousReason: row.previous_reason ?? null,
    previousSavedAt: row.previous_saved_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapRunRow(row: AiRunDbRow): DepthChartAiRunRecord {
  return {
    id: Number(row.id),
    dynastyId: row.dynasty_id,
    seasonNumber: Number(row.season_number),
    discordUserId: row.discord_user_id,
    teamKey: Number(row.team_key),
    strategy: row.strategy,
    rosterHash: row.roster_hash,
    cacheHit: Boolean(row.cache_hit),
    forceRegenerate: Boolean(row.force_regenerate),
    status: row.status,
    model: row.model ?? null,
    promptTokens: row.prompt_tokens ?? null,
    completionTokens: row.completion_tokens ?? null,
    latencyMs: row.latency_ms ?? null,
    validationErrors: Array.isArray(row.validation_errors) ? row.validation_errors : [],
    createdAt: row.created_at,
  };
}

const CHART_COLUMNS =
  "id, dynasty_id, season_number, team_key, discord_user_id, active_strategy, roster_hash, slots_json, ai_slots_json, ai_rationale_json, ai_summary, ai_source, ai_roster_hash, is_custom_edited, version, ai_generated_at, previous_slots_json, previous_is_custom_edited, previous_strategy, previous_reason, previous_saved_at, created_at, updated_at";

const RUN_COLUMNS =
  "id, dynasty_id, season_number, discord_user_id, team_key, strategy, roster_hash, cache_hit, force_regenerate, status, model, prompt_tokens, completion_tokens, latency_ms, validation_errors, created_at";

export class SupabaseDepthChartRepository implements DepthChartRepository {
  constructor(private readonly client: SupabaseClient) {}

  async getByOwner(key: DepthChartOwnerKey): Promise<DepthChartRecord | null> {
    const { data, error } = await this.client
      .from("dynasty_member_depth_charts")
      .select(CHART_COLUMNS)
      .eq("dynasty_id", key.dynastyId)
      .eq("season_number", key.seasonNumber)
      .eq("team_key", key.teamKey)
      .eq("discord_user_id", key.discordUserId)
      .maybeSingle();

    if (error) {
      throw new Error(`Failed to read depth chart: ${error.message}`);
    }
    return data ? mapRow(data as DepthChartDbRow) : null;
  }

  async getLatestByTeam(
    dynastyId: string,
    seasonNumber: number,
    teamKey: number,
  ): Promise<DepthChartRecord | null> {
    const { data, error } = await this.client
      .from("dynasty_member_depth_charts")
      .select(CHART_COLUMNS)
      .eq("dynasty_id", dynastyId)
      .eq("season_number", seasonNumber)
      .eq("team_key", teamKey)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      throw new Error(`Failed to read team depth chart: ${error.message}`);
    }
    return data ? mapRow(data as DepthChartDbRow) : null;
  }

  async saveManual(input: SaveManualDepthChartInput): Promise<SaveDepthChartResult> {
    const existing = await this.getByOwner(input);
    if (!existing) {
      if (input.expectedVersion !== 0) {
        return { ok: false, conflict: true, current: null };
      }
      const { data, error } = await this.client
        .from("dynasty_member_depth_charts")
        .insert({
          dynasty_id: input.dynastyId,
          season_number: input.seasonNumber,
          team_key: input.teamKey,
          discord_user_id: input.discordUserId,
          active_strategy: input.activeStrategy,
          roster_hash: input.rosterHash,
          slots_json: input.slotsJson,
          is_custom_edited: true,
          version: 1,
        })
        .select(CHART_COLUMNS)
        .single();

      if (error) {
        if (error.code === "23505") {
          const latest = await this.getByOwner(input);
          return { ok: false, conflict: true, current: latest };
        }
        throw new Error(`Failed to insert depth chart: ${error.message}`);
      }
      return { ok: true, record: mapRow(data as DepthChartDbRow) };
    }

    if (existing.version !== input.expectedVersion) {
      return { ok: false, conflict: true, current: existing };
    }

    const { data, error } = await this.client
      .from("dynasty_member_depth_charts")
      .update({
        roster_hash: input.rosterHash,
        slots_json: input.slotsJson,
        is_custom_edited: true,
        version: input.expectedVersion + 1,
        updated_at: new Date().toISOString(),
      })
      .eq("id", existing.id)
      .eq("version", input.expectedVersion)
      .select(CHART_COLUMNS)
      .maybeSingle();

    if (error) {
      throw new Error(`Failed to update depth chart: ${error.message}`);
    }
    if (!data) {
      const latest = await this.getByOwner(input);
      return { ok: false, conflict: true, current: latest };
    }
    return { ok: true, record: mapRow(data as DepthChartDbRow) };
  }

  async saveAi(input: SaveAiDepthChartInput): Promise<SaveDepthChartResult> {
    const existing = await this.getByOwner(input);
    if (!existing) {
      if (input.expectedVersion !== 0) {
        return { ok: false, conflict: true, current: null };
      }
      const { data, error } = await this.client
        .from("dynasty_member_depth_charts")
        .insert({
          dynasty_id: input.dynastyId,
          season_number: input.seasonNumber,
          team_key: input.teamKey,
          discord_user_id: input.discordUserId,
          active_strategy: input.activeStrategy,
          roster_hash: input.rosterHash,
          slots_json: input.slotsJson,
          ai_slots_json: input.aiSlotsJson,
          ai_rationale_json: input.aiRationaleJson,
          ai_summary: input.aiSummary,
          ai_source: input.aiSource,
          ai_roster_hash: input.aiRosterHash,
          is_custom_edited: false,
          version: 1,
          ai_generated_at: input.aiGeneratedAt,
        })
        .select(CHART_COLUMNS)
        .single();

      if (error) {
        if (error.code === "23505") {
          const latest = await this.getByOwner(input);
          return { ok: false, conflict: true, current: latest };
        }
        throw new Error(`Failed to insert AI depth chart: ${error.message}`);
      }
      return { ok: true, record: mapRow(data as DepthChartDbRow) };
    }

    if (existing.version !== input.expectedVersion) {
      return { ok: false, conflict: true, current: existing };
    }

    const nowIso = new Date().toISOString();
    const prevPatch = computePreviousPatch(existing, input.slotsJson, "ai_optimize", nowIso);

    const { data, error } = await this.client
      .from("dynasty_member_depth_charts")
      .update({
        active_strategy: input.activeStrategy,
        roster_hash: input.rosterHash,
        slots_json: input.slotsJson,
        ai_slots_json: input.aiSlotsJson,
        ai_rationale_json: input.aiRationaleJson,
        ai_summary: input.aiSummary,
        ai_source: input.aiSource,
        ai_roster_hash: input.aiRosterHash,
        is_custom_edited: false,
        version: input.expectedVersion + 1,
        ai_generated_at: input.aiGeneratedAt,
        updated_at: nowIso,
        ...toPreviousDbColumns(prevPatch),
      })
      .eq("id", existing.id)
      .eq("version", input.expectedVersion)
      .select(CHART_COLUMNS)
      .maybeSingle();

    if (error) {
      throw new Error(`Failed to update AI depth chart: ${error.message}`);
    }
    if (!data) {
      const latest = await this.getByOwner(input);
      return { ok: false, conflict: true, current: latest };
    }
    return { ok: true, record: mapRow(data as DepthChartDbRow) };
  }

  async resetToSlots(input: ResetDepthChartInput): Promise<SaveDepthChartResult> {
    const existing = await this.getByOwner(input);
    if (!existing) {
      if (input.expectedVersion !== 0) {
        return { ok: false, conflict: true, current: null };
      }
      const { data, error } = await this.client
        .from("dynasty_member_depth_charts")
        .insert({
          dynasty_id: input.dynastyId,
          season_number: input.seasonNumber,
          team_key: input.teamKey,
          discord_user_id: input.discordUserId,
          active_strategy: input.activeStrategy,
          roster_hash: input.rosterHash,
          slots_json: input.slotsJson,
          is_custom_edited: false,
          version: 1,
        })
        .select(CHART_COLUMNS)
        .single();

      if (error) {
        if (error.code === "23505") {
          const latest = await this.getByOwner(input);
          return { ok: false, conflict: true, current: latest };
        }
        throw new Error(`Failed to insert reset depth chart: ${error.message}`);
      }
      return { ok: true, record: mapRow(data as DepthChartDbRow) };
    }

    if (existing.version !== input.expectedVersion) {
      return { ok: false, conflict: true, current: existing };
    }

    const nowIso = new Date().toISOString();
    const prevPatch = computePreviousPatch(
      existing,
      input.slotsJson,
      input.reason ?? "reset",
      nowIso,
    );

    const { data, error } = await this.client
      .from("dynasty_member_depth_charts")
      .update({
        roster_hash: input.rosterHash,
        slots_json: input.slotsJson,
        is_custom_edited: false,
        version: input.expectedVersion + 1,
        updated_at: nowIso,
        ...toPreviousDbColumns(prevPatch),
      })
      .eq("id", existing.id)
      .eq("version", input.expectedVersion)
      .select(CHART_COLUMNS)
      .maybeSingle();

    if (error) {
      throw new Error(`Failed to reset depth chart: ${error.message}`);
    }
    if (!data) {
      const latest = await this.getByOwner(input);
      return { ok: false, conflict: true, current: latest };
    }
    return { ok: true, record: mapRow(data as DepthChartDbRow) };
  }

  async revertToPrevious(input: RevertDepthChartInput): Promise<SaveDepthChartResult> {
    const existing = await this.getByOwner(input);
    if (!existing) {
      return { ok: false, conflict: true, current: null };
    }
    if (existing.version !== input.expectedVersion) {
      return { ok: false, conflict: true, current: existing };
    }

    const nowIso = new Date().toISOString();
    const { data, error } = await this.client
      .from("dynasty_member_depth_charts")
      .update({
        active_strategy: input.activeStrategy,
        roster_hash: input.rosterHash,
        slots_json: input.slotsJson,
        is_custom_edited: input.isCustomEdited,
        version: input.expectedVersion + 1,
        updated_at: nowIso,
        ...toPreviousDbColumns(input.previousPatch),
      })
      .eq("id", existing.id)
      .eq("version", input.expectedVersion)
      .select(CHART_COLUMNS)
      .maybeSingle();

    if (error) {
      throw new Error(`Failed to revert depth chart: ${error.message}`);
    }
    if (!data) {
      const latest = await this.getByOwner(input);
      return { ok: false, conflict: true, current: latest };
    }
    return { ok: true, record: mapRow(data as DepthChartDbRow) };
  }

  async listRecentRuns(discordUserId: string, sinceIso: string): Promise<DepthChartAiRunRecord[]> {
    const { data, error } = await this.client
      .from("dynasty_depth_chart_ai_runs")
      .select(RUN_COLUMNS)
      .eq("discord_user_id", discordUserId)
      .gte("created_at", sinceIso)
      .order("created_at", { ascending: false });

    if (error) {
      throw new Error(`Failed to read depth chart AI runs: ${error.message}`);
    }
    return (data ?? []).map((row) => mapRunRow(row as AiRunDbRow));
  }

  async insertAiRun(
    run: Omit<DepthChartAiRunRecord, "id" | "createdAt"> & { createdAt?: string },
  ): Promise<void> {
    const { error } = await this.client.from("dynasty_depth_chart_ai_runs").insert({
      dynasty_id: run.dynastyId,
      season_number: run.seasonNumber,
      discord_user_id: run.discordUserId,
      team_key: run.teamKey,
      strategy: run.strategy,
      roster_hash: run.rosterHash,
      cache_hit: run.cacheHit,
      force_regenerate: run.forceRegenerate,
      status: run.status,
      model: run.model,
      prompt_tokens: run.promptTokens,
      completion_tokens: run.completionTokens,
      latency_ms: run.latencyMs,
      validation_errors: run.validationErrors,
      ...(run.createdAt ? { created_at: run.createdAt } : {}),
    });

    if (error) {
      throw new Error(`Failed to insert depth chart AI run: ${error.message}`);
    }
  }
}

export class InMemoryDepthChartRepository implements DepthChartRepository {
  private nextId = 1;
  private nextRunId = 1;
  public readonly charts = new Map<string, DepthChartRecord>();
  public readonly runs: DepthChartAiRunRecord[] = [];

  private keyOf(key: DepthChartOwnerKey): string {
    return `${key.dynastyId}:${key.seasonNumber}:${key.teamKey}:${key.discordUserId}`;
  }

  async getByOwner(key: DepthChartOwnerKey): Promise<DepthChartRecord | null> {
    const found = this.charts.get(this.keyOf(key));
    return found ? structuredClone(found) : null;
  }

  async getLatestByTeam(
    dynastyId: string,
    seasonNumber: number,
    teamKey: number,
  ): Promise<DepthChartRecord | null> {
    const matches = [...this.charts.values()]
      .filter(
        (c) =>
          c.dynastyId === dynastyId &&
          c.seasonNumber === seasonNumber &&
          c.teamKey === teamKey,
      )
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return matches[0] ? structuredClone(matches[0]) : null;
  }

  async saveManual(input: SaveManualDepthChartInput): Promise<SaveDepthChartResult> {
    const key = this.keyOf(input);
    const existing = this.charts.get(key) ?? null;
    const now = new Date().toISOString();

    if (!existing) {
      if (input.expectedVersion !== 0) {
        return { ok: false, conflict: true, current: null };
      }
      const created: DepthChartRecord = {
        id: this.nextId++,
        dynastyId: input.dynastyId,
        seasonNumber: input.seasonNumber,
        teamKey: input.teamKey,
        discordUserId: input.discordUserId,
        activeStrategy: input.activeStrategy,
        rosterHash: input.rosterHash,
        slotsJson: structuredClone(input.slotsJson),
        aiSlotsJson: null,
        aiRationaleJson: null,
        aiSummary: null,
        aiSource: null,
        aiRosterHash: null,
        isCustomEdited: true,
        version: 1,
        aiGeneratedAt: null,
        previousSlotsJson: null,
        previousIsCustomEdited: null,
        previousStrategy: null,
        previousReason: null,
        previousSavedAt: null,
        createdAt: now,
        updatedAt: now,
      };
      this.charts.set(key, created);
      return { ok: true, record: structuredClone(created) };
    }

    if (existing.version !== input.expectedVersion) {
      return { ok: false, conflict: true, current: structuredClone(existing) };
    }

    const updated: DepthChartRecord = {
      ...existing,
      rosterHash: input.rosterHash,
      slotsJson: structuredClone(input.slotsJson),
      isCustomEdited: true,
      version: input.expectedVersion + 1,
      updatedAt: now,
    };
    this.charts.set(key, updated);
    return { ok: true, record: structuredClone(updated) };
  }

  async saveAi(input: SaveAiDepthChartInput): Promise<SaveDepthChartResult> {
    const key = this.keyOf(input);
    const existing = this.charts.get(key) ?? null;
    const now = new Date().toISOString();

    if (!existing) {
      if (input.expectedVersion !== 0) {
        return { ok: false, conflict: true, current: null };
      }
      const created: DepthChartRecord = {
        id: this.nextId++,
        dynastyId: input.dynastyId,
        seasonNumber: input.seasonNumber,
        teamKey: input.teamKey,
        discordUserId: input.discordUserId,
        activeStrategy: input.activeStrategy,
        rosterHash: input.rosterHash,
        slotsJson: structuredClone(input.slotsJson),
        aiSlotsJson: structuredClone(input.aiSlotsJson),
        aiRationaleJson: structuredClone(input.aiRationaleJson),
        aiSummary: input.aiSummary,
        aiSource: input.aiSource,
        aiRosterHash: input.aiRosterHash,
        isCustomEdited: false,
        version: 1,
        aiGeneratedAt: input.aiGeneratedAt,
        previousSlotsJson: null,
        previousIsCustomEdited: null,
        previousStrategy: null,
        previousReason: null,
        previousSavedAt: null,
        createdAt: now,
        updatedAt: now,
      };
      this.charts.set(key, created);
      return { ok: true, record: structuredClone(created) };
    }

    if (existing.version !== input.expectedVersion) {
      return { ok: false, conflict: true, current: structuredClone(existing) };
    }

    const prevPatch = computePreviousPatch(existing, input.slotsJson, "ai_optimize", now);
    const updated: DepthChartRecord = {
      ...existing,
      activeStrategy: input.activeStrategy,
      rosterHash: input.rosterHash,
      slotsJson: structuredClone(input.slotsJson),
      aiSlotsJson: structuredClone(input.aiSlotsJson),
      aiRationaleJson: structuredClone(input.aiRationaleJson),
      aiSummary: input.aiSummary,
      aiSource: input.aiSource,
      aiRosterHash: input.aiRosterHash,
      isCustomEdited: false,
      version: input.expectedVersion + 1,
      aiGeneratedAt: input.aiGeneratedAt,
      updatedAt: now,
      ...(prevPatch ?? {}),
    };
    this.charts.set(key, updated);
    return { ok: true, record: structuredClone(updated) };
  }

  async resetToSlots(input: ResetDepthChartInput): Promise<SaveDepthChartResult> {
    const key = this.keyOf(input);
    const existing = this.charts.get(key) ?? null;
    const now = new Date().toISOString();

    if (!existing) {
      if (input.expectedVersion !== 0) {
        return { ok: false, conflict: true, current: null };
      }
      const created: DepthChartRecord = {
        id: this.nextId++,
        dynastyId: input.dynastyId,
        seasonNumber: input.seasonNumber,
        teamKey: input.teamKey,
        discordUserId: input.discordUserId,
        activeStrategy: input.activeStrategy,
        rosterHash: input.rosterHash,
        slotsJson: structuredClone(input.slotsJson),
        aiSlotsJson: null,
        aiRationaleJson: null,
        aiSummary: null,
        aiSource: null,
        aiRosterHash: null,
        isCustomEdited: false,
        version: 1,
        aiGeneratedAt: null,
        previousSlotsJson: null,
        previousIsCustomEdited: null,
        previousStrategy: null,
        previousReason: null,
        previousSavedAt: null,
        createdAt: now,
        updatedAt: now,
      };
      this.charts.set(key, created);
      return { ok: true, record: structuredClone(created) };
    }

    if (existing.version !== input.expectedVersion) {
      return { ok: false, conflict: true, current: structuredClone(existing) };
    }

    const prevPatch = computePreviousPatch(
      existing,
      input.slotsJson,
      input.reason ?? "reset",
      now,
    );
    const updated: DepthChartRecord = {
      ...existing,
      rosterHash: input.rosterHash,
      slotsJson: structuredClone(input.slotsJson),
      isCustomEdited: false,
      version: input.expectedVersion + 1,
      updatedAt: now,
      ...(prevPatch ?? {}),
    };
    this.charts.set(key, updated);
    return { ok: true, record: structuredClone(updated) };
  }

  async revertToPrevious(input: RevertDepthChartInput): Promise<SaveDepthChartResult> {
    const key = this.keyOf(input);
    const existing = this.charts.get(key) ?? null;
    if (!existing) {
      return { ok: false, conflict: true, current: null };
    }
    if (existing.version !== input.expectedVersion) {
      return { ok: false, conflict: true, current: structuredClone(existing) };
    }

    const now = new Date().toISOString();
    const updated: DepthChartRecord = {
      ...existing,
      activeStrategy: input.activeStrategy,
      rosterHash: input.rosterHash,
      slotsJson: structuredClone(input.slotsJson),
      isCustomEdited: input.isCustomEdited,
      version: input.expectedVersion + 1,
      updatedAt: now,
      previousSlotsJson: structuredClone(input.previousPatch.previousSlotsJson),
      previousIsCustomEdited: input.previousPatch.previousIsCustomEdited,
      previousStrategy: input.previousPatch.previousStrategy,
      previousReason: input.previousPatch.previousReason,
      previousSavedAt: input.previousPatch.previousSavedAt,
    };
    this.charts.set(key, updated);
    return { ok: true, record: structuredClone(updated) };
  }

  async listRecentRuns(discordUserId: string, sinceIso: string): Promise<DepthChartAiRunRecord[]> {
    return this.runs
      .filter((r) => r.discordUserId === discordUserId && r.createdAt >= sinceIso)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((r) => structuredClone(r));
  }

  async insertAiRun(
    run: Omit<DepthChartAiRunRecord, "id" | "createdAt"> & { createdAt?: string },
  ): Promise<void> {
    this.runs.push({
      ...structuredClone(run),
      id: this.nextRunId++,
      createdAt: run.createdAt ?? new Date().toISOString(),
    });
  }
}
