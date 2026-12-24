import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseServiceClient, hasSupabaseServiceCredentials } from "@/lib/supabase/service";

export interface WeekAnnouncement {
  dynastyId: string;
  periodKey: string;
  previousWeek: number;
  currentWeek: number;
  deadline?: string;
}

export interface ClaimedWeekAnnouncement extends WeekAnnouncement {
  status: "pending" | "escalating";
  attempts: number;
  leaseToken: string;
}

interface WeekAnnouncementStore {
  enqueue(announcement: WeekAnnouncement): Promise<void>;
  claim(dynastyId: string, token: string): Promise<ClaimedWeekAnnouncement | undefined>;
  finish(announcement: ClaimedWeekAnnouncement, success: boolean): Promise<void>;
  release(announcement: ClaimedWeekAnnouncement): Promise<void>;
}

interface MemoryRow extends WeekAnnouncement {
  status: "pending" | "sent" | "escalating" | "escalated";
  attempts: number;
  nextAttemptAt: number;
  leaseToken?: string;
  leaseUntil?: number;
}

export class InMemoryWeekAnnouncementStore implements WeekAnnouncementStore {
  private readonly rows = new Map<string, MemoryRow>();

  private key(dynastyId: string, periodKey: string): string {
    return JSON.stringify([dynastyId, periodKey]);
  }

  async enqueue(announcement: WeekAnnouncement): Promise<void> {
    const key = this.key(announcement.dynastyId, announcement.periodKey);
    if (!this.rows.has(key)) {
      this.rows.set(key, { ...announcement, status: "pending", attempts: 0, nextAttemptAt: Date.now() });
    }
  }

  async claim(dynastyId: string, token: string): Promise<ClaimedWeekAnnouncement | undefined> {
    const now = Date.now();
    const row = [...this.rows.values()].filter((item) =>
      item.dynastyId === dynastyId && (item.status === "pending" || item.status === "escalating") &&
      item.nextAttemptAt <= now && (!item.leaseUntil || item.leaseUntil < now),
    ).sort((a, b) => a.nextAttemptAt - b.nextAttemptAt || a.periodKey.localeCompare(b.periodKey))[0];
    if (!row || (row.status !== "pending" && row.status !== "escalating")) return undefined;
    if (row.status === "pending") {
      if (row.attempts >= 3) row.status = "escalating";
      else row.attempts++;
    }
    row.leaseToken = token;
    row.leaseUntil = now + 120_000;
    return {
      dynastyId: row.dynastyId, periodKey: row.periodKey, previousWeek: row.previousWeek,
      currentWeek: row.currentWeek, deadline: row.deadline, status: row.status,
      attempts: row.attempts, leaseToken: token,
    };
  }

  async finish(announcement: ClaimedWeekAnnouncement, success: boolean): Promise<void> {
    const row = this.rows.get(this.key(announcement.dynastyId, announcement.periodKey));
    if (!row || row.leaseToken !== announcement.leaseToken ||
        (row.status !== "pending" && row.status !== "escalating")) {
      throw new Error("Week announcement claim was lost.");
    }
    if (row.status === "pending") {
      if (success) row.status = "sent";
      else if (row.attempts >= 3) row.status = "escalating";
    } else if (success) {
      row.status = "escalated";
    }
    row.nextAttemptAt = Date.now() + (!success && announcement.status === "pending" && row.attempts >= 3 ? 0 : 60_000);
    row.leaseToken = undefined;
    row.leaseUntil = undefined;
  }

  async release(announcement: ClaimedWeekAnnouncement): Promise<void> {
    const row = this.rows.get(this.key(announcement.dynastyId, announcement.periodKey));
    if (!row || row.leaseToken !== announcement.leaseToken) return;
    if (row.status === "pending" && row.attempts > 0) {
      row.attempts -= 1;
    }
    row.nextAttemptAt = Date.now();
    row.leaseToken = undefined;
    row.leaseUntil = undefined;
  }
}

interface WeekAnnouncementRow {
  dynasty_id: string;
  period_key: string;
  previous_week: number;
  current_week: number;
  deadline: string | null;
  status: "pending" | "escalating";
  attempts: number;
}

function isWeekAnnouncementRow(value: unknown): value is WeekAnnouncementRow {
  if (!isRecord(value)) return false;
  const row = value;
  return (row.status === "pending" || row.status === "escalating") &&
    typeof row.dynasty_id === "string" && typeof row.period_key === "string" &&
    Number.isInteger(row.previous_week) && Number.isInteger(row.current_week) &&
    Number.isInteger(row.attempts) && (row.deadline === null || typeof row.deadline === "string");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export class SupabaseWeekAnnouncementStore implements WeekAnnouncementStore {
  constructor(private readonly client: SupabaseClient) {}

  async enqueue(): Promise<void> {
    throw new Error("Supabase week announcements must be enqueued atomically by the API week sync.");
  }

  async claim(dynastyId: string, token: string): Promise<ClaimedWeekAnnouncement | undefined> {
    const { data, error } = await this.client.rpc("claim_week_announcement", {
      p_dynasty_id: dynastyId, p_token: token,
    });
    if (error) throw new Error(`Failed to claim week announcement: ${error.message}`);
    if (!Array.isArray(data) || data.length > 1) throw new Error("Invalid week announcement claim response.");
    const row: unknown = data[0];
    if (row === undefined) return undefined;
    if (!isWeekAnnouncementRow(row)) {
      throw new Error("Invalid week announcement returned by the database.");
    }
    return {
      dynastyId: row.dynasty_id, periodKey: row.period_key, previousWeek: row.previous_week,
      currentWeek: row.current_week, deadline: row.deadline ?? undefined, status: row.status,
      attempts: row.attempts, leaseToken: token,
    };
  }

  async finish(announcement: ClaimedWeekAnnouncement, success: boolean): Promise<void> {
    const { data, error } = await this.client.rpc("finish_week_announcement", {
      p_dynasty_id: announcement.dynastyId, p_period_key: announcement.periodKey,
      p_token: announcement.leaseToken, p_success: success,
    });
    if (error) throw new Error(`Failed to finish week announcement: ${error.message}`);
    if (data !== true) throw new Error("Week announcement claim was lost.");
  }

  async release(announcement: ClaimedWeekAnnouncement): Promise<void> {
    const { error } = await this.client.rpc("release_week_announcement", {
      p_dynasty_id: announcement.dynastyId,
      p_period_key: announcement.periodKey,
      p_token: announcement.leaseToken,
    });
    if (error) throw new Error(`Failed to release week announcement: ${error.message}`);
  }
}

const globalForAnnouncements = globalThis as typeof globalThis & {
  weekAnnouncementStore?: WeekAnnouncementStore;
};

export function getWeekAnnouncementStore(): WeekAnnouncementStore {
  if (!globalForAnnouncements.weekAnnouncementStore) {
    globalForAnnouncements.weekAnnouncementStore = hasSupabaseServiceCredentials()
      ? new SupabaseWeekAnnouncementStore(getSupabaseServiceClient())
      : new InMemoryWeekAnnouncementStore();
  }
  return globalForAnnouncements.weekAnnouncementStore;
}

