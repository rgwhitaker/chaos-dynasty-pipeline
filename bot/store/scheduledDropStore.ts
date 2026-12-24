import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { PlannedDropInsert } from "@/lib/pacing/dropPlanner";
import type { OrganicDropKind } from "@/lib/pacing/windows";
import type { SeasonPhase } from "@/lib/season/types";
import { getSupabaseServiceClient, hasSupabaseServiceCredentials } from "@/lib/supabase/service";

export type ScheduledDropStatus =
  | "scheduled"
  | "claimed"
  | "posted"
  | "failed"
  | "canceled_early_advance"
  | "skipped_phase"
  | "skipped_cap"
  | "skipped_stale"
  | "skipped_no_window";

export interface ScheduledDropRow {
  id: string;
  dynastyId: string;
  periodKey: string;
  gateId: string | null;
  seasonYear: number;
  weekIndex: number;
  phase: SeasonPhase;
  kind: OrganicDropKind;
  slot: number;
  sourceRef: string | null;
  scheduledFor: string;
  status: ScheduledDropStatus;
  attempts: number;
  claimToken: string | null;
  leaseUntil: string | null;
  discordChannelId: string | null;
  discordMessageId: string | null;
  lastError: string | null;
  postedAt: string | null;
}

export const SCHEDULED_DROP_COLUMNS = [
  "id",
  "dynasty_id",
  "period_key",
  "gate_id",
  "season_year",
  "week_index",
  "phase",
  "kind",
  "slot",
  "source_ref",
  "scheduled_for",
  "status",
  "attempts",
  "claim_token",
  "lease_until",
  "discord_channel_id",
  "discord_message_id",
  "last_error",
  "posted_at",
].join(", ");

export interface ScheduledDropStore {
  insertPlannedDrops(drops: readonly PlannedDropInsert[]): Promise<number>;
  claimDueDrop(dynastyId: string, claimToken: string, currentPeriodKey: string): Promise<ScheduledDropRow | null>;
  finishDrop(input: {
    id: string;
    claimToken: string;
    status: Exclude<ScheduledDropStatus, "scheduled" | "claimed">;
    channelId?: string | null;
    messageId?: string | null;
    error?: string | null;
  }): Promise<boolean>;
  cancelStaleDrops(dynastyId: string, currentPeriodKey: string): Promise<number>;
  markStaleDrops(dynastyId: string, cutoffIso: string): Promise<number>;
  listDropsForPeriod(dynastyId: string, periodKey: string): Promise<ScheduledDropRow[]>;
}

function mapDropRow(row: Record<string, unknown>): ScheduledDropRow {
  return {
    id: String(row.id),
    dynastyId: String(row.dynasty_id),
    periodKey: String(row.period_key),
    gateId: typeof row.gate_id === "string" ? row.gate_id : null,
    seasonYear: Number(row.season_year),
    weekIndex: Number(row.week_index),
    phase: row.phase as SeasonPhase,
    kind: row.kind as OrganicDropKind,
    slot: Number(row.slot ?? 0),
    sourceRef: typeof row.source_ref === "string" ? row.source_ref : null,
    scheduledFor: String(row.scheduled_for),
    status: row.status as ScheduledDropStatus,
    attempts: Number(row.attempts ?? 0),
    claimToken: typeof row.claim_token === "string" ? row.claim_token : null,
    leaseUntil: typeof row.lease_until === "string" ? row.lease_until : null,
    discordChannelId: typeof row.discord_channel_id === "string" ? row.discord_channel_id : null,
    discordMessageId: typeof row.discord_message_id === "string" ? row.discord_message_id : null,
    lastError: typeof row.last_error === "string" ? row.last_error : null,
    postedAt: typeof row.posted_at === "string" ? row.posted_at : null,
  };
}

export class InMemoryScheduledDropStore implements ScheduledDropStore {
  private readonly rows = new Map<string, ScheduledDropRow>();

  constructor(private readonly now: () => Date = () => new Date()) {}

  private uniqueKey(d: Pick<ScheduledDropRow, "dynastyId" | "periodKey" | "kind" | "slot">): string {
    return `${d.dynastyId}|${d.periodKey}|${d.kind}|${d.slot}`;
  }

  async insertPlannedDrops(drops: readonly PlannedDropInsert[]): Promise<number> {
    const existingKeys = new Set([...this.rows.values()].map((r) => this.uniqueKey(r)));
    let inserted = 0;
    for (const drop of drops) {
      const k = this.uniqueKey(drop);
      if (existingKeys.has(k)) continue;
      existingKeys.add(k);
      const id = randomUUID();
      this.rows.set(id, {
        id,
        dynastyId: drop.dynastyId,
        periodKey: drop.periodKey,
        gateId: drop.gateId,
        seasonYear: drop.seasonYear,
        weekIndex: drop.weekIndex,
        phase: drop.phase,
        kind: drop.kind,
        slot: drop.slot,
        sourceRef: drop.sourceRef,
        scheduledFor: drop.scheduledFor,
        status: drop.status,
        attempts: 0,
        claimToken: null,
        leaseUntil: null,
        discordChannelId: null,
        discordMessageId: null,
        lastError: null,
        postedAt: null,
      });
      inserted += 1;
    }
    return inserted;
  }

  async claimDueDrop(
    dynastyId: string,
    claimToken: string,
    currentPeriodKey: string,
  ): Promise<ScheduledDropRow | null> {
    const nowMs = this.now().getTime();

    /* Reclaim expired leases */
    for (const row of this.rows.values()) {
      if (
        row.dynastyId === dynastyId &&
        row.status === "claimed" &&
        row.leaseUntil &&
        Date.parse(row.leaseUntil) <= nowMs
      ) {
        row.status = "scheduled";
        row.claimToken = null;
        row.leaseUntil = null;
      }
    }

    /* Cancel stale period scheduled drops */
    for (const row of this.rows.values()) {
      if (
        row.dynastyId === dynastyId &&
        row.periodKey !== currentPeriodKey &&
        row.status === "scheduled"
      ) {
        row.status = "canceled_early_advance";
        row.claimToken = null;
        row.leaseUntil = null;
      }
    }

    const due = [...this.rows.values()]
      .filter(
        (r) =>
          r.dynastyId === dynastyId &&
          r.periodKey === currentPeriodKey &&
          r.status === "scheduled" &&
          Date.parse(r.scheduledFor) <= nowMs,
      )
      .sort((a, b) => Date.parse(a.scheduledFor) - Date.parse(b.scheduledFor) || a.slot - b.slot)[0];

    if (!due) return null;
    due.status = "claimed";
    due.claimToken = claimToken;
    due.leaseUntil = new Date(nowMs + 15 * 60_000).toISOString();
    return { ...due };
  }

  async finishDrop(input: {
    id: string;
    claimToken: string;
    status: Exclude<ScheduledDropStatus, "scheduled" | "claimed">;
    channelId?: string | null;
    messageId?: string | null;
    error?: string | null;
  }): Promise<boolean> {
    const row = this.rows.get(input.id);
    if (!row || row.claimToken !== input.claimToken || row.status !== "claimed") {
      return false;
    }
    const now = this.now();
    if (input.status === "posted") {
      row.status = "posted";
      row.discordChannelId = input.channelId ?? null;
      row.discordMessageId = input.messageId ?? null;
      row.lastError = null;
      row.postedAt = now.toISOString();
    } else if (input.status === "failed") {
      row.attempts += 1;
      row.lastError = input.error ?? null;
      if (row.attempts < 3) {
        row.status = "scheduled";
        row.scheduledFor = new Date(now.getTime() + 10 * 60_000).toISOString();
      } else {
        row.status = "failed";
      }
    } else {
      row.status = input.status;
      row.lastError = input.error ?? null;
    }
    row.claimToken = null;
    row.leaseUntil = null;
    return true;
  }

  async cancelStaleDrops(dynastyId: string, currentPeriodKey: string): Promise<number> {
    let count = 0;
    for (const row of this.rows.values()) {
      if (
        row.dynastyId === dynastyId &&
        row.periodKey !== currentPeriodKey &&
        (row.status === "scheduled" || row.status === "claimed")
      ) {
        row.status = "canceled_early_advance";
        row.claimToken = null;
        row.leaseUntil = null;
        count += 1;
      }
    }
    return count;
  }

  async markStaleDrops(dynastyId: string, cutoffIso: string): Promise<number> {
    const cutoffMs = Date.parse(cutoffIso);
    let count = 0;
    for (const row of this.rows.values()) {
      if (
        row.dynastyId === dynastyId &&
        row.status === "scheduled" &&
        Date.parse(row.scheduledFor) < cutoffMs
      ) {
        row.status = "skipped_stale";
        count += 1;
      }
    }
    return count;
  }

  async listDropsForPeriod(dynastyId: string, periodKey: string): Promise<ScheduledDropRow[]> {
    return [...this.rows.values()]
      .filter((r) => r.dynastyId === dynastyId && r.periodKey === periodKey)
      .sort((a, b) => Date.parse(a.scheduledFor) - Date.parse(b.scheduledFor) || a.slot - b.slot)
      .map((r) => ({ ...r }));
  }
}

export class SupabaseScheduledDropStore implements ScheduledDropStore {
  constructor(private readonly client: SupabaseClient) {}

  async insertPlannedDrops(drops: readonly PlannedDropInsert[]): Promise<number> {
    if (drops.length === 0) return 0;
    const payload = drops.map((d) => ({
      dynasty_id: d.dynastyId,
      period_key: d.periodKey,
      gate_id: d.gateId,
      season_year: d.seasonYear,
      week_index: d.weekIndex,
      phase: d.phase,
      kind: d.kind,
      slot: d.slot,
      source_ref: d.sourceRef,
      scheduled_for: d.scheduledFor,
      status: d.status,
    }));
    const { data, error } = await this.client
      .from("dynasty_scheduled_drops")
      .upsert(payload, {
        onConflict: "dynasty_id,period_key,kind,slot",
        ignoreDuplicates: true,
      })
      .select("id");
    if (error) throw new Error("Failed to insert scheduled drops: " + error.message);
    return (data ?? []).length;
  }

  async claimDueDrop(
    dynastyId: string,
    claimToken: string,
    currentPeriodKey: string,
  ): Promise<ScheduledDropRow | null> {
    const { data, error } = await this.client.rpc("claim_scheduled_drop", {
      p_dynasty_id: dynastyId,
      p_claim_token: claimToken,
      p_current_period_key: currentPeriodKey,
    });
    if (error) throw new Error("Failed to claim scheduled drop: " + error.message);
    const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | undefined;
    return row ? mapDropRow(row) : null;
  }

  async finishDrop(input: {
    id: string;
    claimToken: string;
    status: Exclude<ScheduledDropStatus, "scheduled" | "claimed">;
    channelId?: string | null;
    messageId?: string | null;
    error?: string | null;
  }): Promise<boolean> {
    const { data, error } = await this.client.rpc("finish_scheduled_drop", {
      p_id: input.id,
      p_claim_token: input.claimToken,
      p_status: input.status,
      p_channel_id: input.channelId ?? null,
      p_message_id: input.messageId ?? null,
      p_error: input.error ?? null,
    });
    if (error) throw new Error("Failed to finish scheduled drop: " + error.message);
    return data === true;
  }

  async cancelStaleDrops(dynastyId: string, currentPeriodKey: string): Promise<number> {
    const { data, error } = await this.client.rpc("cancel_stale_scheduled_drops", {
      p_dynasty_id: dynastyId,
      p_current_period_key: currentPeriodKey,
    });
    if (error) throw new Error("Failed to cancel stale scheduled drops: " + error.message);
    return typeof data === "number" ? data : 0;
  }

  async markStaleDrops(dynastyId: string, cutoffIso: string): Promise<number> {
    const { data, error } = await this.client
      .from("dynasty_scheduled_drops")
      .update({ status: "skipped_stale", updated_at: new Date().toISOString() })
      .eq("dynasty_id", dynastyId)
      .eq("status", "scheduled")
      .lt("scheduled_for", cutoffIso)
      .select("id");
    if (error) throw new Error("Failed to mark stale scheduled drops: " + error.message);
    return (data ?? []).length;
  }

  async listDropsForPeriod(dynastyId: string, periodKey: string): Promise<ScheduledDropRow[]> {
    const { data, error } = await this.client
      .from("dynasty_scheduled_drops")
      .select(SCHEDULED_DROP_COLUMNS)
      .eq("dynasty_id", dynastyId)
      .eq("period_key", periodKey)
      .order("scheduled_for", { ascending: true });
    if (error) throw new Error("Failed to list scheduled drops: " + error.message);
    return (data ?? []).map((r) => mapDropRow(r as unknown as Record<string, unknown>));
  }
}

const globalForScheduledDrops = globalThis as typeof globalThis & {
  scheduledDropStore?: ScheduledDropStore;
};

export function getScheduledDropStore(): ScheduledDropStore {
  if (!globalForScheduledDrops.scheduledDropStore) {
    globalForScheduledDrops.scheduledDropStore = hasSupabaseServiceCredentials()
      ? new SupabaseScheduledDropStore(getSupabaseServiceClient())
      : new InMemoryScheduledDropStore();
  }
  return globalForScheduledDrops.scheduledDropStore;
}
