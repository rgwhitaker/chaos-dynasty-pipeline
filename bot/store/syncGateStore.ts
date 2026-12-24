import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  ReadinessReport,
  SyncGateDetectedBy,
  SyncGateState,
  WeekSyncGateRow,
} from "@/lib/pacing/syncGate";
import type { SeasonPhase } from "@/lib/season/types";
import { getSupabaseServiceClient, hasSupabaseServiceCredentials } from "@/lib/supabase/service";

export const SYNC_GATE_COLUMNS = [
  "id",
  "dynasty_id",
  "period_key",
  "transition_id",
  "season_year",
  "week_index",
  "phase",
  "api_period_id",
  "period_first_seen_at",
  "detected_at",
  "detected_by",
  "state",
  "deadline_at",
  "check_count",
  "next_check_at",
  "weekly_sync_started_at",
  "weekly_sync_finished_at",
  "readiness_report",
  "last_sync_error",
  "opened_at",
  "degraded_at",
  "commissioner_alerted_at",
  "lobby_card_posted_at",
  "status_card_updated_at",
  "drops_planned_at",
  "fanout_completed_at",
].join(", ");

export interface UpsertWeekSyncGateInput {
  dynastyId: string;
  periodKey: string;
  transitionId: number | null;
  seasonYear: number;
  weekIndex: number;
  phase: SeasonPhase;
  apiPeriodId: number | null;
  periodFirstSeenAt: string;
  detectedBy: SyncGateDetectedBy;
  deadlineAt: string;
}

export interface UpdateWeekSyncGateInput {
  state?: SyncGateState;
  checkCount?: number;
  nextCheckAt?: string;
  weeklySyncStartedAt?: string | null;
  weeklySyncFinishedAt?: string | null;
  readinessReport?: ReadinessReport | null;
  lastSyncError?: string | null;
  openedAt?: string | null;
  degradedAt?: string | null;
  commissionerAlertedAt?: string | null;
  lobbyCardPostedAt?: string | null;
  statusCardUpdatedAt?: string | null;
  dropsPlannedAt?: string | null;
  fanoutCompletedAt?: string | null;
}

export interface SyncGateStore {
  upsertGate(input: UpsertWeekSyncGateInput): Promise<WeekSyncGateRow>;
  getGateByPeriod(dynastyId: string, periodKey: string): Promise<WeekSyncGateRow | null>;
  getLatestGate(dynastyId: string): Promise<WeekSyncGateRow | null>;
  listActiveGates(dynastyId?: string): Promise<WeekSyncGateRow[]>;
  updateGate(id: string, patch: UpdateWeekSyncGateInput): Promise<WeekSyncGateRow | null>;
}

function mapGateRow(row: Record<string, unknown>): WeekSyncGateRow {
  return {
    id: String(row.id),
    dynastyId: String(row.dynasty_id),
    periodKey: String(row.period_key),
    transitionId: typeof row.transition_id === "number" ? row.transition_id : null,
    seasonYear: Number(row.season_year),
    weekIndex: Number(row.week_index),
    phase: row.phase as SeasonPhase,
    apiPeriodId: typeof row.api_period_id === "number" ? row.api_period_id : null,
    periodFirstSeenAt: String(row.period_first_seen_at),
    detectedAt: String(row.detected_at),
    detectedBy: row.detected_by as SyncGateDetectedBy,
    state: row.state as SyncGateState,
    deadlineAt: String(row.deadline_at),
    checkCount: Number(row.check_count ?? 0),
    nextCheckAt: String(row.next_check_at),
    weeklySyncStartedAt: typeof row.weekly_sync_started_at === "string" ? row.weekly_sync_started_at : null,
    weeklySyncFinishedAt: typeof row.weekly_sync_finished_at === "string" ? row.weekly_sync_finished_at : null,
    readinessReport: (row.readiness_report as ReadinessReport | null) ?? null,
    lastSyncError: typeof row.last_sync_error === "string" ? row.last_sync_error : null,
    openedAt: typeof row.opened_at === "string" ? row.opened_at : null,
    degradedAt: typeof row.degraded_at === "string" ? row.degraded_at : null,
    commissionerAlertedAt: typeof row.commissioner_alerted_at === "string" ? row.commissioner_alerted_at : null,
    lobbyCardPostedAt: typeof row.lobby_card_posted_at === "string" ? row.lobby_card_posted_at : null,
    statusCardUpdatedAt: typeof row.status_card_updated_at === "string" ? row.status_card_updated_at : null,
    dropsPlannedAt: typeof row.drops_planned_at === "string" ? row.drops_planned_at : null,
    fanoutCompletedAt: typeof row.fanout_completed_at === "string" ? row.fanout_completed_at : null,
  };
}

export class InMemorySyncGateStore implements SyncGateStore {
  private readonly rows = new Map<string, WeekSyncGateRow>();

  constructor(private readonly now: () => Date = () => new Date()) {}

  async upsertGate(input: UpsertWeekSyncGateInput): Promise<WeekSyncGateRow> {
    for (const row of this.rows.values()) {
      if (row.dynastyId === input.dynastyId && row.periodKey !== input.periodKey && row.state === "waiting") {
        row.state = "superseded";
      }
    }

    for (const row of this.rows.values()) {
      if (row.dynastyId === input.dynastyId && row.periodKey === input.periodKey) {
        return { ...row };
      }
    }

    const nowIso = this.now().toISOString();
    const created: WeekSyncGateRow = {
      id: randomUUID(),
      dynastyId: input.dynastyId,
      periodKey: input.periodKey,
      transitionId: input.transitionId,
      seasonYear: input.seasonYear,
      weekIndex: input.weekIndex,
      phase: input.phase,
      apiPeriodId: input.apiPeriodId,
      periodFirstSeenAt: input.periodFirstSeenAt,
      detectedAt: nowIso,
      detectedBy: input.detectedBy,
      state: "waiting",
      deadlineAt: input.deadlineAt,
      checkCount: 0,
      nextCheckAt: nowIso,
      weeklySyncStartedAt: null,
      weeklySyncFinishedAt: null,
      readinessReport: null,
      lastSyncError: null,
      openedAt: null,
      degradedAt: null,
      commissionerAlertedAt: null,
      lobbyCardPostedAt: null,
      statusCardUpdatedAt: null,
      dropsPlannedAt: null,
      fanoutCompletedAt: null,
    };
    this.rows.set(created.id, created);
    return { ...created };
  }

  async getGateByPeriod(dynastyId: string, periodKey: string): Promise<WeekSyncGateRow | null> {
    for (const row of this.rows.values()) {
      if (row.dynastyId === dynastyId && row.periodKey === periodKey) {
        return { ...row };
      }
    }
    return null;
  }

  async getLatestGate(dynastyId: string): Promise<WeekSyncGateRow | null> {
    const matches = [...this.rows.values()]
      .filter((r) => r.dynastyId === dynastyId)
      .sort((a, b) => Date.parse(b.detectedAt) - Date.parse(a.detectedAt));
    return matches[0] ? { ...matches[0] } : null;
  }

  async listActiveGates(dynastyId?: string): Promise<WeekSyncGateRow[]> {
    return [...this.rows.values()]
      .filter((r) => (!dynastyId || r.dynastyId === dynastyId) && (r.state === "waiting" || r.state === "released_degraded"))
      .sort((a, b) => Date.parse(a.detectedAt) - Date.parse(b.detectedAt))
      .map((r) => ({ ...r }));
  }

  async updateGate(id: string, patch: UpdateWeekSyncGateInput): Promise<WeekSyncGateRow | null> {
    const existing = this.rows.get(id);
    if (!existing) return null;
    const updated: WeekSyncGateRow = {
      ...existing,
      ...(patch.state !== undefined ? { state: patch.state } : {}),
      ...(patch.checkCount !== undefined ? { checkCount: patch.checkCount } : {}),
      ...(patch.nextCheckAt !== undefined ? { nextCheckAt: patch.nextCheckAt } : {}),
      ...(patch.weeklySyncStartedAt !== undefined ? { weeklySyncStartedAt: patch.weeklySyncStartedAt } : {}),
      ...(patch.weeklySyncFinishedAt !== undefined ? { weeklySyncFinishedAt: patch.weeklySyncFinishedAt } : {}),
      ...(patch.readinessReport !== undefined ? { readinessReport: patch.readinessReport } : {}),
      ...(patch.lastSyncError !== undefined ? { lastSyncError: patch.lastSyncError } : {}),
      ...(patch.openedAt !== undefined ? { openedAt: patch.openedAt } : {}),
      ...(patch.degradedAt !== undefined ? { degradedAt: patch.degradedAt } : {}),
      ...(patch.commissionerAlertedAt !== undefined ? { commissionerAlertedAt: patch.commissionerAlertedAt } : {}),
      ...(patch.lobbyCardPostedAt !== undefined ? { lobbyCardPostedAt: patch.lobbyCardPostedAt } : {}),
      ...(patch.statusCardUpdatedAt !== undefined ? { statusCardUpdatedAt: patch.statusCardUpdatedAt } : {}),
      ...(patch.dropsPlannedAt !== undefined ? { dropsPlannedAt: patch.dropsPlannedAt } : {}),
      ...(patch.fanoutCompletedAt !== undefined ? { fanoutCompletedAt: patch.fanoutCompletedAt } : {}),
    };
    this.rows.set(id, updated);
    return { ...updated };
  }
}

export class SupabaseSyncGateStore implements SyncGateStore {
  constructor(private readonly client: SupabaseClient) {}

  async upsertGate(input: UpsertWeekSyncGateInput): Promise<WeekSyncGateRow> {
    const { data, error } = await this.client.rpc("upsert_week_sync_gate", {
      p_dynasty_id: input.dynastyId,
      p_period_key: input.periodKey,
      p_transition_id: input.transitionId,
      p_season_year: input.seasonYear,
      p_week_index: input.weekIndex,
      p_phase: input.phase,
      p_api_period_id: input.apiPeriodId,
      p_period_first_seen_at: input.periodFirstSeenAt,
      p_detected_by: input.detectedBy,
      p_deadline_at: input.deadlineAt,
    });
    if (error) throw new Error("Failed to upsert week sync gate: " + error.message);
    const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | undefined;
    if (!row) throw new Error("upsert_week_sync_gate returned no row.");
    return mapGateRow(row);
  }

  async getGateByPeriod(dynastyId: string, periodKey: string): Promise<WeekSyncGateRow | null> {
    const { data, error } = await this.client
      .from("dynasty_week_sync_gates")
      .select(SYNC_GATE_COLUMNS)
      .eq("dynasty_id", dynastyId)
      .eq("period_key", periodKey)
      .maybeSingle();
    if (error) throw new Error("Failed to load week sync gate: " + error.message);
    return data ? mapGateRow(data as unknown as Record<string, unknown>) : null;
  }

  async getLatestGate(dynastyId: string): Promise<WeekSyncGateRow | null> {
    const { data, error } = await this.client
      .from("dynasty_week_sync_gates")
      .select(SYNC_GATE_COLUMNS)
      .eq("dynasty_id", dynastyId)
      .order("detected_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw new Error("Failed to load latest week sync gate: " + error.message);
    return data ? mapGateRow(data as unknown as Record<string, unknown>) : null;
  }

  async listActiveGates(dynastyId?: string): Promise<WeekSyncGateRow[]> {
    let query = this.client
      .from("dynasty_week_sync_gates")
      .select(SYNC_GATE_COLUMNS)
      .in("state", ["waiting", "released_degraded"])
      .order("detected_at", { ascending: true });
    if (dynastyId) {
      query = query.eq("dynasty_id", dynastyId);
    }
    const { data, error } = await query;
    if (error) throw new Error("Failed to list active week sync gates: " + error.message);
    return (data ?? []).map((r) => mapGateRow(r as unknown as Record<string, unknown>));
  }

  async updateGate(id: string, patch: UpdateWeekSyncGateInput): Promise<WeekSyncGateRow | null> {
    const payload: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (patch.state !== undefined) payload.state = patch.state;
    if (patch.checkCount !== undefined) payload.check_count = patch.checkCount;
    if (patch.nextCheckAt !== undefined) payload.next_check_at = patch.nextCheckAt;
    if (patch.weeklySyncStartedAt !== undefined) payload.weekly_sync_started_at = patch.weeklySyncStartedAt;
    if (patch.weeklySyncFinishedAt !== undefined) payload.weekly_sync_finished_at = patch.weeklySyncFinishedAt;
    if (patch.readinessReport !== undefined) payload.readiness_report = patch.readinessReport;
    if (patch.lastSyncError !== undefined) payload.last_sync_error = patch.lastSyncError;
    if (patch.openedAt !== undefined) payload.opened_at = patch.openedAt;
    if (patch.degradedAt !== undefined) payload.degraded_at = patch.degradedAt;
    if (patch.commissionerAlertedAt !== undefined) payload.commissioner_alerted_at = patch.commissionerAlertedAt;
    if (patch.lobbyCardPostedAt !== undefined) payload.lobby_card_posted_at = patch.lobbyCardPostedAt;
    if (patch.statusCardUpdatedAt !== undefined) payload.status_card_updated_at = patch.statusCardUpdatedAt;
    if (patch.dropsPlannedAt !== undefined) payload.drops_planned_at = patch.dropsPlannedAt;
    if (patch.fanoutCompletedAt !== undefined) payload.fanout_completed_at = patch.fanoutCompletedAt;

    const { data, error } = await this.client
      .from("dynasty_week_sync_gates")
      .update(payload)
      .eq("id", id)
      .select(SYNC_GATE_COLUMNS)
      .maybeSingle();
    if (error) throw new Error("Failed to update week sync gate: " + error.message);
    return data ? mapGateRow(data as unknown as Record<string, unknown>) : null;
  }
}

const globalForSyncGate = globalThis as typeof globalThis & {
  syncGateStore?: SyncGateStore;
};

export function getSyncGateStore(): SyncGateStore {
  if (!globalForSyncGate.syncGateStore) {
    globalForSyncGate.syncGateStore = hasSupabaseServiceCredentials()
      ? new SupabaseSyncGateStore(getSupabaseServiceClient())
      : new InMemorySyncGateStore();
  }
  return globalForSyncGate.syncGateStore;
}
