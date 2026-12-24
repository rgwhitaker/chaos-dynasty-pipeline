import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  DynastyCalendarOverrideSnapshot,
  SeasonContext,
  SeasonStatePointer,
  SeasonSummary,
  SeasonSurface,
  SeasonTransitionDbType,
  SeasonTransitionRecord,
  SurfaceReceipt,
  SurfaceReceiptStatus,
} from "./types";

export interface ApplyTransitionPayload {
  dynastyId: string;
  leagueId: number | null;
  transition: {
    transition_type: SeasonTransitionDbType;
    status: "accepted" | "rejected" | "observed";
    from_season_year: number | null;
    from_stage_index: number | null;
    from_week_index: number | null;
    to_season_year: number;
    to_stage_index: number;
    to_week_index: number;
    from_label: string | null;
    to_label: string;
    skipped_week_indexes: number[];
    source: "api_sync" | "commissioner" | "backfill";
    actor_discord_id: string | null;
    reason: string | null;
    idempotency_key: string;
  };
  closeSeason: {
    champion_team_id?: number | null;
    champion_team_name?: string | null;
    champion_coach_name?: string | null;
    final_elo_snapshot_json?: unknown;
    summary_json?: Record<string, unknown>;
  } | null;
  openSeason: {
    season_number?: number;
    skipped_seasons?: number[];
  } | null;
  state: {
    active_season_year: number;
    active_stage_index: number;
    active_week_index: number;
    in_game_week_label: string;
    phase: string;
    is_playable_week: boolean;
    api_period_key: string | null;
    api_period_id: number | null;
    api_season_text: string | null;
    api_advance_deadline: string | null;
    last_resolved: boolean;
    last_synced_at: string;
  };
}

export interface ApplyTransitionRpcResult {
  changed: boolean;
  stale: boolean;
  idempotent?: boolean;
  transitionId: number | null;
}

export interface SeasonRepository {
  getStatePointer(dynastyId: string): Promise<SeasonStatePointer | null>;
  touchLastSynced(dynastyId: string, syncedAt: string): Promise<void>;
  getSeason(dynastyId: string, seasonYear: number): Promise<(SeasonSummary & { finalEloSnapshot: unknown | null; summary: Record<string, unknown> }) | null>;
  listSeasons(dynastyId: string): Promise<SeasonSummary[]>;
  listTransitions(dynastyId: string, options?: { limit?: number; seasonYear?: number }): Promise<SeasonTransitionRecord[]>;
  getTransitionById(transitionId: number): Promise<SeasonTransitionRecord | null>;
  getDynastyCalendarOverride(dynastyId: string): Promise<DynastyCalendarOverrideSnapshot | null>;
  applyTransition(payload: ApplyTransitionPayload): Promise<ApplyTransitionRpcResult>;
  markSurfaceProcessed(
    transitionId: number,
    surface: SeasonSurface,
    receipt: SurfaceReceipt,
  ): Promise<void>;
}

interface StoredSeasonRow extends SeasonSummary {
  finalEloSnapshot: unknown | null;
  summary: Record<string, unknown>;
}

/**
 * Full-fidelity in-memory repository for unit tests and local fallback without Supabase.
 */
export class InMemorySeasonRepository implements SeasonRepository {
  private readonly seasons = new Map<string, StoredSeasonRow>();
  private readonly pointers = new Map<string, SeasonStatePointer>();
  private readonly transitions: SeasonTransitionRecord[] = [];
  private readonly overrides = new Map<string, DynastyCalendarOverrideSnapshot>();
  private nextTransitionId = 1;

  private seasonKey(dynastyId: string, seasonYear: number): string {
    return `${dynastyId}:${seasonYear}`;
  }

  setDynastyCalendarOverride(dynastyId: string, snapshot: DynastyCalendarOverrideSnapshot): void {
    this.overrides.set(dynastyId, snapshot);
  }

  seedSeason(row: StoredSeasonRow): void {
    this.seasons.set(this.seasonKey(row.dynastyId, row.seasonYear), { ...row });
  }

  async getStatePointer(dynastyId: string): Promise<SeasonStatePointer | null> {
    const p = this.pointers.get(dynastyId);
    return p ? { ...p } : null;
  }

  async touchLastSynced(dynastyId: string, syncedAt: string): Promise<void> {
    const p = this.pointers.get(dynastyId);
    if (p) {
      p.lastSyncedAt = syncedAt;
    }
  }

  async getSeason(
    dynastyId: string,
    seasonYear: number,
  ): Promise<(SeasonSummary & { finalEloSnapshot: unknown | null; summary: Record<string, unknown> }) | null> {
    const row = this.seasons.get(this.seasonKey(dynastyId, seasonYear));
    return row ? { ...row, summary: { ...row.summary } } : null;
  }

  async listSeasons(dynastyId: string): Promise<SeasonSummary[]> {
    return [...this.seasons.values()]
      .filter((s) => s.dynastyId === dynastyId && s.status !== "archived")
      .sort((a, b) => b.seasonYear - a.seasonYear)
      .map((s) => ({
        dynastyId: s.dynastyId,
        leagueId: s.leagueId,
        seasonYear: s.seasonYear,
        seasonNumber: s.seasonNumber,
        status: s.status,
        startedAt: s.startedAt,
        completedAt: s.completedAt,
        championTeamId: s.championTeamId ?? null,
        championTeamName: s.championTeamName,
        championCoachName: s.championCoachName,
      }));
  }

  async listTransitions(
    dynastyId: string,
    options?: { limit?: number; seasonYear?: number },
  ): Promise<SeasonTransitionRecord[]> {
    let rows = this.transitions
      .filter((t) => t.dynastyId === dynastyId)
      .sort((a, b) => b.id - a.id);
    if (options?.seasonYear !== undefined) {
      rows = rows.filter((t) => t.toSeasonYear === options.seasonYear);
    }
    if (options?.limit !== undefined) {
      rows = rows.slice(0, options.limit);
    }
    return rows.map((r) => ({ ...r, skippedWeekIndexes: [...r.skippedWeekIndexes], processedSurfaces: { ...r.processedSurfaces } }));
  }

  async getTransitionById(transitionId: number): Promise<SeasonTransitionRecord | null> {
    const found = this.transitions.find((t) => t.id === transitionId);
    return found ? { ...found, processedSurfaces: { ...found.processedSurfaces } } : null;
  }

  async getDynastyCalendarOverride(dynastyId: string): Promise<DynastyCalendarOverrideSnapshot | null> {
    const found = this.overrides.get(dynastyId);
    return found ? { ...found } : null;
  }

  private nextSeasonNumber(dynastyId: string): number {
    let maxNum = 0;
    for (const s of this.seasons.values()) {
      if (s.dynastyId === dynastyId && s.seasonNumber > maxNum) {
        maxNum = s.seasonNumber;
      }
    }
    return maxNum + 1;
  }

  async applyTransition(payload: ApplyTransitionPayload): Promise<ApplyTransitionRpcResult> {
    const existingByKey = this.transitions.find(
      (t) => t.idempotencyKey === payload.transition.idempotency_key,
    );
    if (existingByKey) {
      return {
        changed: false,
        stale: false,
        idempotent: true,
        transitionId: existingByKey.id,
      };
    }

    const existingPointer = this.pointers.get(payload.dynastyId) ?? null;
    if (payload.transition.transition_type === "initial_sync") {
      if (existingPointer) {
        return { changed: false, stale: true, transitionId: null };
      }
    } else if (existingPointer && payload.transition.from_season_year !== null) {
      if (
        existingPointer.activeSeasonYear !== payload.transition.from_season_year ||
        (payload.transition.from_week_index !== null &&
          existingPointer.activeWeekIndex !== payload.transition.from_week_index)
      ) {
        return { changed: false, stale: true, transitionId: null };
      }
    }

    const now = payload.state.last_synced_at || new Date().toISOString();
    const id = this.nextTransitionId++;
    const record: SeasonTransitionRecord = {
      id,
      dynastyId: payload.dynastyId,
      leagueId: payload.leagueId,
      transitionType: payload.transition.transition_type,
      status: payload.transition.status,
      fromSeasonYear: payload.transition.from_season_year,
      fromStageIndex: payload.transition.from_stage_index,
      fromWeekIndex: payload.transition.from_week_index,
      toSeasonYear: payload.transition.to_season_year,
      toStageIndex: payload.transition.to_stage_index,
      toWeekIndex: payload.transition.to_week_index,
      fromLabel: payload.transition.from_label,
      toLabel: payload.transition.to_label,
      skippedWeekIndexes: [...payload.transition.skipped_week_indexes],
      source: payload.transition.source,
      actorDiscordId: payload.transition.actor_discord_id,
      reason: payload.transition.reason,
      idempotencyKey: payload.transition.idempotency_key,
      processedSurfaces: {},
      detectedAt: now,
    };
    this.transitions.push(record);

    if (
      payload.transition.transition_type === "unresolved_label" ||
      payload.transition.transition_type === "regression_rejected"
    ) {
      if (payload.transition.transition_type === "unresolved_label" && existingPointer) {
        existingPointer.lastResolved = false;
        existingPointer.lastSyncedAt = now;
        if (payload.state.api_season_text) {
          existingPointer.apiSeasonText = payload.state.api_season_text;
        }
      }
      return { changed: true, stale: false, transitionId: id };
    }

    if (payload.transition.transition_type === "season_rollover") {
      if (payload.transition.from_season_year !== null) {
        const outgoing = this.seasons.get(
          this.seasonKey(payload.dynastyId, payload.transition.from_season_year),
        );
        if (outgoing) {
          outgoing.status = "completed";
          outgoing.completedAt = outgoing.completedAt ?? now;
          if (payload.closeSeason) {
            if (payload.closeSeason.champion_team_id !== undefined) {
              outgoing.championTeamId = payload.closeSeason.champion_team_id;
            }
            if (payload.closeSeason.champion_team_name !== undefined) {
              outgoing.championTeamName = payload.closeSeason.champion_team_name;
            }
            if (payload.closeSeason.champion_coach_name !== undefined) {
              outgoing.championCoachName = payload.closeSeason.champion_coach_name;
            }
            if (payload.closeSeason.final_elo_snapshot_json !== undefined) {
              outgoing.finalEloSnapshot = payload.closeSeason.final_elo_snapshot_json;
            }
            if (payload.closeSeason.summary_json !== undefined) {
              outgoing.summary = { ...payload.closeSeason.summary_json };
            }
          }
        }
      }

      for (const skipYear of [...(payload.openSeason?.skipped_seasons ?? [])].sort((a, b) => a - b)) {
        const skipKey = this.seasonKey(payload.dynastyId, skipYear);
        if (!this.seasons.has(skipKey)) {
          this.seasons.set(skipKey, {
            dynastyId: payload.dynastyId,
            leagueId: payload.leagueId,
            seasonYear: skipYear,
            seasonNumber: this.nextSeasonNumber(payload.dynastyId),
            status: "completed",
            startedAt: null,
            completedAt: now,
            championTeamId: null,
            championTeamName: null,
            championCoachName: null,
            finalEloSnapshot: null,
            summary: {},
          });
        }
      }

      for (const s of this.seasons.values()) {
        if (s.dynastyId === payload.dynastyId && s.status === "active" && s.seasonYear !== payload.transition.to_season_year) {
          s.status = "completed";
          s.completedAt = s.completedAt ?? now;
        }
      }

      const incomingKey = this.seasonKey(payload.dynastyId, payload.transition.to_season_year);
      const existingIncoming = this.seasons.get(incomingKey);
      if (existingIncoming) {
        existingIncoming.status = "active";
        existingIncoming.startedAt = existingIncoming.startedAt ?? now;
      } else {
        this.seasons.set(incomingKey, {
          dynastyId: payload.dynastyId,
          leagueId: payload.leagueId,
          seasonYear: payload.transition.to_season_year,
          seasonNumber: payload.openSeason?.season_number ?? this.nextSeasonNumber(payload.dynastyId),
          status: "active",
          startedAt: now,
          completedAt: null,
          championTeamId: null,
          championTeamName: null,
          championCoachName: null,
          finalEloSnapshot: null,
          summary: {},
        });
      }
    } else if (
      payload.transition.transition_type === "initial_sync" ||
      (payload.transition.transition_type === "commissioner_force_reset" &&
        payload.transition.from_season_year !== payload.transition.to_season_year)
    ) {
      for (const s of this.seasons.values()) {
        if (s.dynastyId === payload.dynastyId && s.status === "active" && s.seasonYear !== payload.transition.to_season_year) {
          s.status = "completed";
          s.completedAt = s.completedAt ?? now;
        }
      }
      const key = this.seasonKey(payload.dynastyId, payload.transition.to_season_year);
      const existing = this.seasons.get(key);
      if (existing) {
        existing.status = "active";
        existing.startedAt = existing.startedAt ?? now;
      } else {
        this.seasons.set(key, {
          dynastyId: payload.dynastyId,
          leagueId: payload.leagueId,
          seasonYear: payload.transition.to_season_year,
          seasonNumber: payload.openSeason?.season_number ?? this.nextSeasonNumber(payload.dynastyId),
          status: "active",
          startedAt: now,
          completedAt: null,
          championTeamId: null,
          championTeamName: null,
          championCoachName: null,
          finalEloSnapshot: null,
          summary: {},
        });
      }
    }

    this.pointers.set(payload.dynastyId, {
      dynastyId: payload.dynastyId,
      leagueId: payload.leagueId,
      activeSeasonYear: payload.state.active_season_year,
      activeStageIndex: payload.state.active_stage_index,
      activeWeekIndex: payload.state.active_week_index,
      inGameWeekLabel: payload.state.in_game_week_label,
      phase: payload.state.phase as SeasonStatePointer["phase"],
      isPlayableWeek: payload.state.is_playable_week,
      apiPeriodKey: payload.state.api_period_key,
      apiPeriodId: payload.state.api_period_id,
      apiSeasonText: payload.state.api_season_text,
      apiAdvanceDeadline: payload.state.api_advance_deadline,
      lastResolved: payload.state.last_resolved,
      lastSyncedAt: now,
      lastTransitionId: id,
    });

    return { changed: true, stale: false, transitionId: id };
  }

  async markSurfaceProcessed(
    transitionId: number,
    surface: SeasonSurface,
    receipt: SurfaceReceipt,
  ): Promise<void> {
    const found = this.transitions.find((t) => t.id === transitionId);
    if (!found) return;
    found.processedSurfaces[surface] = receipt;
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function mapSeasonRow(row: Record<string, unknown>): StoredSeasonRow {
  return {
    dynastyId: String(row.dynasty_id),
    leagueId: typeof row.league_id === "number" ? row.league_id : null,
    seasonYear: Number(row.season_year),
    seasonNumber: Number(row.season_number),
    status: String(row.status) as SeasonSummary["status"],
    startedAt: typeof row.started_at === "string" ? row.started_at : null,
    completedAt: typeof row.completed_at === "string" ? row.completed_at : null,
    championTeamId: typeof row.champion_team_id === "number" ? row.champion_team_id : null,
    championTeamName: typeof row.champion_team_name === "string" ? row.champion_team_name : null,
    championCoachName: typeof row.champion_coach_name === "string" ? row.champion_coach_name : null,
    finalEloSnapshot: row.final_elo_snapshot_json ?? null,
    summary: asRecord(row.summary_json),
  };
}

function mapTransitionRow(row: Record<string, unknown>): SeasonTransitionRecord {
  const rawSkipped = Array.isArray(row.skipped_week_indexes)
    ? row.skipped_week_indexes.map((n) => Number(n)).filter((n) => Number.isInteger(n))
    : [];
  const rawSurfaces = asRecord(row.processed_surfaces);
  const processedSurfaces: Record<string, SurfaceReceipt> = {};
  for (const [k, v] of Object.entries(rawSurfaces)) {
    const rec = asRecord(v);
    if (typeof rec.result === "string") {
      processedSurfaces[k] = {
        result: rec.result as SurfaceReceiptStatus,
        ...(typeof rec.detail === "string" ? { detail: rec.detail } : {}),
        processedAt: typeof rec.processedAt === "string" ? rec.processedAt : new Date().toISOString(),
      };
    }
  }
  return {
    id: Number(row.id),
    dynastyId: String(row.dynasty_id),
    leagueId: typeof row.league_id === "number" ? row.league_id : null,
    transitionType: String(row.transition_type) as SeasonTransitionDbType,
    status: String(row.status) as SeasonTransitionRecord["status"],
    fromSeasonYear: typeof row.from_season_year === "number" ? row.from_season_year : null,
    fromStageIndex: typeof row.from_stage_index === "number" ? row.from_stage_index : null,
    fromWeekIndex: typeof row.from_week_index === "number" ? row.from_week_index : null,
    toSeasonYear: Number(row.to_season_year),
    toStageIndex: Number(row.to_stage_index),
    toWeekIndex: Number(row.to_week_index),
    fromLabel: typeof row.from_label === "string" ? row.from_label : null,
    toLabel: String(row.to_label),
    skippedWeekIndexes: rawSkipped,
    source: String(row.source) as SeasonTransitionRecord["source"],
    actorDiscordId: typeof row.actor_discord_id === "string" ? row.actor_discord_id : null,
    reason: typeof row.reason === "string" ? row.reason : null,
    idempotencyKey: String(row.idempotency_key),
    processedSurfaces,
    detectedAt: typeof row.detected_at === "string" ? row.detected_at : new Date().toISOString(),
  };
}

/**
 * Supabase implementation of SeasonRepository. Receives a service-role SupabaseClient from the caller.
 */
export class SupabaseSeasonRepository implements SeasonRepository {
  constructor(private readonly client: SupabaseClient) {}

  async getStatePointer(dynastyId: string): Promise<SeasonStatePointer | null> {
    const { data, error } = await this.client
      .from("dynasty_season_state")
      .select("*")
      .eq("dynasty_id", dynastyId)
      .maybeSingle();
    if (error) throw new Error(`Failed to read dynasty_season_state: ${error.message}`);
    if (!data) return null;
    const row = asRecord(data);
    return {
      dynastyId: String(row.dynasty_id),
      leagueId: typeof row.league_id === "number" ? row.league_id : null,
      activeSeasonYear: Number(row.active_season_year),
      activeStageIndex: Number(row.active_stage_index),
      activeWeekIndex: Number(row.active_week_index),
      inGameWeekLabel: String(row.in_game_week_label),
      phase: String(row.phase) as SeasonStatePointer["phase"],
      isPlayableWeek: Boolean(row.is_playable_week),
      apiPeriodKey: typeof row.api_period_key === "string" ? row.api_period_key : null,
      apiPeriodId: typeof row.api_period_id === "number" ? row.api_period_id : null,
      apiSeasonText: typeof row.api_season_text === "string" ? row.api_season_text : null,
      apiAdvanceDeadline: typeof row.api_advance_deadline === "string" ? row.api_advance_deadline : null,
      lastResolved: row.last_resolved !== false,
      lastSyncedAt: typeof row.last_synced_at === "string" ? row.last_synced_at : new Date().toISOString(),
      lastTransitionId: typeof row.last_transition_id === "number" ? row.last_transition_id : null,
    };
  }

  async touchLastSynced(dynastyId: string, syncedAt: string): Promise<void> {
    const { error } = await this.client
      .from("dynasty_season_state")
      .update({ last_synced_at: syncedAt, updated_at: syncedAt })
      .eq("dynasty_id", dynastyId);
    if (error) throw new Error(`Failed to update last_synced_at: ${error.message}`);
  }

  async getSeason(
    dynastyId: string,
    seasonYear: number,
  ): Promise<(SeasonSummary & { finalEloSnapshot: unknown | null; summary: Record<string, unknown> }) | null> {
    const { data, error } = await this.client
      .from("dynasty_seasons")
      .select("*")
      .eq("dynasty_id", dynastyId)
      .eq("season_year", seasonYear)
      .maybeSingle();
    if (error) throw new Error(`Failed to read dynasty_seasons: ${error.message}`);
    if (!data) return null;
    return mapSeasonRow(asRecord(data));
  }

  async listSeasons(dynastyId: string): Promise<SeasonSummary[]> {
    const { data, error } = await this.client
      .from("dynasty_seasons")
      .select("*")
      .eq("dynasty_id", dynastyId)
      .neq("status", "archived")
      .order("season_year", { ascending: false });
    if (error) throw new Error(`Failed to list dynasty_seasons: ${error.message}`);
    return (data ?? []).map((row) => {
      const mapped = mapSeasonRow(asRecord(row));
      return {
        dynastyId: mapped.dynastyId,
        leagueId: mapped.leagueId,
        seasonYear: mapped.seasonYear,
        seasonNumber: mapped.seasonNumber,
        status: mapped.status,
        startedAt: mapped.startedAt,
        completedAt: mapped.completedAt,
        championTeamId: mapped.championTeamId ?? null,
        championTeamName: mapped.championTeamName,
        championCoachName: mapped.championCoachName,
      };
    });
  }

  async listTransitions(
    dynastyId: string,
    options?: { limit?: number; seasonYear?: number },
  ): Promise<SeasonTransitionRecord[]> {
    let query = this.client
      .from("dynasty_season_transitions")
      .select("*")
      .eq("dynasty_id", dynastyId)
      .order("id", { ascending: false });
    if (options?.seasonYear !== undefined) {
      query = query.eq("to_season_year", options.seasonYear);
    }
    if (options?.limit !== undefined) {
      query = query.limit(options.limit);
    }
    const { data, error } = await query;
    if (error) throw new Error(`Failed to list dynasty_season_transitions: ${error.message}`);
    return (data ?? []).map((row) => mapTransitionRow(asRecord(row)));
  }

  async getTransitionById(transitionId: number): Promise<SeasonTransitionRecord | null> {
    const { data, error } = await this.client
      .from("dynasty_season_transitions")
      .select("*")
      .eq("id", transitionId)
      .maybeSingle();
    if (error) throw new Error(`Failed to read dynasty_season_transitions: ${error.message}`);
    return data ? mapTransitionRow(asRecord(data)) : null;
  }

  async getDynastyCalendarOverride(dynastyId: string): Promise<DynastyCalendarOverrideSnapshot | null> {
    const { data, error } = await this.client
      .from("dynasty_state")
      .select("current_week, deadline, override_api_period_key, override_paused, override_deadline_set, api_period_key")
      .eq("dynasty_id", dynastyId)
      .maybeSingle();
    if (error) throw new Error(`Failed to read dynasty_state: ${error.message}`);
    if (!data) return null;
    const row = asRecord(data);
    return {
      currentWeek: Number(row.current_week ?? 0),
      deadline: typeof row.deadline === "string" ? row.deadline : null,
      overrideActive: Boolean(row.override_api_period_key),
      overridePaused: Boolean(row.override_paused),
      overrideDeadlineSet: Boolean(row.override_deadline_set),
      apiPeriodKey: typeof row.api_period_key === "string" ? row.api_period_key : null,
    };
  }

  async applyTransition(payload: ApplyTransitionPayload): Promise<ApplyTransitionRpcResult> {
    const { data, error } = await this.client.rpc("apply_season_transition", {
      p_dynasty_id: payload.dynastyId,
      p_league_id: payload.leagueId,
      p_transition: payload.transition,
      p_close_season: payload.closeSeason,
      p_open_season: payload.openSeason,
      p_state: payload.state,
    });
    if (error) throw new Error(`apply_season_transition failed: ${error.message}`);
    const rec = asRecord(data);
    return {
      changed: Boolean(rec.changed),
      stale: Boolean(rec.stale),
      idempotent: Boolean(rec.idempotent),
      transitionId: typeof rec.transition_id === "number" ? rec.transition_id : null,
    };
  }

  async markSurfaceProcessed(
    transitionId: number,
    surface: SeasonSurface,
    receipt: SurfaceReceipt,
  ): Promise<void> {
    const existing = await this.getTransitionById(transitionId);
    if (!existing) return;
    const updated = {
      ...existing.processedSurfaces,
      [surface]: receipt,
    };
    const { error } = await this.client
      .from("dynasty_season_transitions")
      .update({ processed_surfaces: updated })
      .eq("id", transitionId);
    if (error) throw new Error(`Failed to update processed_surfaces: ${error.message}`);
  }
}

export type { SeasonContext };
