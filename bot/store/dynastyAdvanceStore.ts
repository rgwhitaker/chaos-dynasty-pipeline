import type { SupabaseClient } from "@supabase/supabase-js";
import { toMemberUserId } from "@/bot/store/memberUserId";
import { getSupabaseServiceClient, hasSupabaseServiceCredentials } from "@/lib/supabase/service";

export interface ReadyDeclaration {
  memberUserId: number;
  discordUserId: string;
}

interface DynastyAdvanceStore {
  listDeclarations(leagueId: number, periodKey: string): Promise<ReadyDeclaration[]>;
  setDeclaration(leagueId: number, periodKey: string, memberUserId: number, discordUserId: string, ready: boolean): Promise<void>;
  getDeadline(leagueId: number, periodKey: string): Promise<string | undefined>;
  ensureDeadline(leagueId: number, periodKey: string, deadline: string): Promise<string>;
  claimNotification(leagueId: number, periodKey: string, key: string): Promise<boolean>;
  completeNotification(leagueId: number, periodKey: string, key: string): Promise<void>;
  releaseNotification(leagueId: number, periodKey: string, key: string): Promise<void>;
  notificationSent(leagueId: number, periodKey: string, key: string): Promise<boolean>;
  getNotificationSentAt?(leagueId: number, periodKey: string, key: string): Promise<string | undefined>;
  resetDeadlineNotifications?(leagueId: number, periodKey: string, options?: { includeAllReady?: boolean }): Promise<void>;
}

export class InMemoryDynastyAdvanceStore implements DynastyAdvanceStore {
  private readonly declarations = new Map<string, ReadyDeclaration>();
  private readonly deadlines = new Map<string, string>();
  private readonly notifications = new Map<string, { sent: boolean; sentAt?: string; leaseUntil: number }>();

  private prefix(leagueId: number, periodKey: string): string {
    return `${leagueId}:${periodKey}:`;
  }

  async listDeclarations(leagueId: number, periodKey: string): Promise<ReadyDeclaration[]> {
    const prefix = this.prefix(leagueId, periodKey);
    return [...this.declarations.entries()]
      .filter(([key]) => key.startsWith(prefix))
      .map(([, declaration]) => ({ ...declaration }));
  }

  async setDeclaration(leagueId: number, periodKey: string, memberUserId: number, discordUserId: string, ready: boolean): Promise<void> {
    const key = `${this.prefix(leagueId, periodKey)}${memberUserId}`;
    if (ready) this.declarations.set(key, { memberUserId, discordUserId });
    else this.declarations.delete(key);
  }

  async getDeadline(leagueId: number, periodKey: string): Promise<string | undefined> {
    return this.deadlines.get(this.prefix(leagueId, periodKey));
  }

  async ensureDeadline(leagueId: number, periodKey: string, deadline: string): Promise<string> {
    const key = this.prefix(leagueId, periodKey);
    if (!this.deadlines.has(key)) this.deadlines.set(key, deadline);
    return this.deadlines.get(key)!;
  }

  async claimNotification(leagueId: number, periodKey: string, key: string): Promise<boolean> {
    const id = this.prefix(leagueId, periodKey) + key;
    const existing = this.notifications.get(id);
    if (existing && (existing.sent || existing.leaseUntil > Date.now())) return false;
    this.notifications.set(id, { sent: false, leaseUntil: Date.now() + 300_000 });
    return true;
  }

  async completeNotification(leagueId: number, periodKey: string, key: string): Promise<void> {
    this.notifications.set(this.prefix(leagueId, periodKey) + key, { sent: true, sentAt: new Date().toISOString(), leaseUntil: 0 });
  }

  async releaseNotification(leagueId: number, periodKey: string, key: string): Promise<void> {
    this.notifications.delete(this.prefix(leagueId, periodKey) + key);
  }

  async notificationSent(leagueId: number, periodKey: string, key: string): Promise<boolean> {
    return this.notifications.get(this.prefix(leagueId, periodKey) + key)?.sent === true;
  }

  async getNotificationSentAt(leagueId: number, periodKey: string, key: string): Promise<string | undefined> {
    const record = this.notifications.get(this.prefix(leagueId, periodKey) + key);
    return record?.sent ? record.sentAt : undefined;
  }

  async resetDeadlineNotifications(
    leagueId: number,
    periodKey: string,
    options?: { includeAllReady?: boolean },
  ): Promise<void> {
    const keys = ["deadline-warning-12h", "deadline-warning-6h", "deadline-overdue"];
    if (options?.includeAllReady) {
      keys.push("all-ready");
    }
    for (const key of keys) {
      this.notifications.delete(this.prefix(leagueId, periodKey) + key);
    }
  }
}

export class SupabaseDynastyAdvanceStore implements DynastyAdvanceStore {
  constructor(private readonly client: SupabaseClient) {}

  async listDeclarations(leagueId: number, periodKey: string): Promise<ReadyDeclaration[]> {
    const { data, error } = await this.client.from("dynasty_ready_declarations")
      .select("member_user_id,discord_user_id").eq("league_id", leagueId).eq("period_key", periodKey);
    if (error) throw new Error(`Failed to load readiness declarations: ${error.message}`);
    return data.map((row) => ({ memberUserId: toMemberUserId(row.member_user_id), discordUserId: row.discord_user_id }));
  }

  async setDeclaration(leagueId: number, periodKey: string, memberUserId: number, discordUserId: string, ready: boolean): Promise<void> {
    const query = this.client.from("dynasty_ready_declarations");
    const result = ready
      ? await query.upsert({ league_id: leagueId, period_key: periodKey, member_user_id: memberUserId, discord_user_id: discordUserId })
      : await query.delete().eq("league_id", leagueId).eq("period_key", periodKey).eq("member_user_id", memberUserId).eq("discord_user_id", discordUserId);
    if (result.error) throw new Error(`Failed to save readiness declaration: ${result.error.message}`);
  }

  async getDeadline(leagueId: number, periodKey: string): Promise<string | undefined> {
    const { data, error } = await this.client.from("dynasty_early_advances")
      .select("deadline").eq("league_id", leagueId).eq("period_key", periodKey).maybeSingle<{ deadline: string }>();
    if (error) throw new Error(`Failed to load early advance deadline: ${error.message}`);
    return data?.deadline;
  }

  async ensureDeadline(leagueId: number, periodKey: string, deadline: string): Promise<string> {
    const { error } = await this.client.from("dynasty_early_advances")
      .upsert({ league_id: leagueId, period_key: periodKey, deadline }, { onConflict: "league_id,period_key", ignoreDuplicates: true });
    if (error) throw new Error(`Failed to save early advance deadline: ${error.message}`);
    const saved = await this.getDeadline(leagueId, periodKey);
    if (!saved) throw new Error("Early advance deadline was not saved.");
    return saved;
  }

  async claimNotification(leagueId: number, periodKey: string, key: string): Promise<boolean> {
    const { data, error } = await this.client.rpc("claim_dynasty_advance_notification", {
      p_league_id: leagueId, p_period_key: periodKey, p_notification_key: key,
    });
    if (error) throw new Error(`Failed to claim advance notification: ${error.message}`);
    if (typeof data !== "boolean") throw new Error("Invalid advance notification claim response.");
    return data;
  }

  async completeNotification(leagueId: number, periodKey: string, key: string): Promise<void> {
    const { data, error } = await this.client.from("dynasty_advance_notifications")
      .update({ sent_at: new Date().toISOString(), lease_until: null })
      .eq("league_id", leagueId).eq("period_key", periodKey).eq("notification_key", key).select("notification_key");
    if (error) throw new Error(`Failed to record advance notification: ${error.message}`);
    if (data.length !== 1) throw new Error("Advance notification claim was not found.");
  }

  async releaseNotification(leagueId: number, periodKey: string, key: string): Promise<void> {
    const { error } = await this.client.from("dynasty_advance_notifications")
      .update({ lease_until: null }).eq("league_id", leagueId).eq("period_key", periodKey)
      .eq("notification_key", key).is("sent_at", null);
    if (error) throw new Error(`Failed to release advance notification: ${error.message}`);
  }

  async notificationSent(leagueId: number, periodKey: string, key: string): Promise<boolean> {
    return Boolean(await this.getNotificationSentAt(leagueId, periodKey, key));
  }

  async getNotificationSentAt(leagueId: number, periodKey: string, key: string): Promise<string | undefined> {
    const { data, error } = await this.client.from("dynasty_advance_notifications")
      .select("sent_at").eq("league_id", leagueId).eq("period_key", periodKey)
      .eq("notification_key", key).maybeSingle<{ sent_at: string | null }>();
    if (error) throw new Error(`Failed to load advance notification: ${error.message}`);
    return data?.sent_at ?? undefined;
  }

  async resetDeadlineNotifications(
    leagueId: number,
    periodKey: string,
    options?: { includeAllReady?: boolean },
  ): Promise<void> {
    const keys = ["deadline-warning-12h", "deadline-warning-6h", "deadline-overdue"];
    if (options?.includeAllReady) {
      keys.push("all-ready");
    }
    const { error } = await this.client
      .from("dynasty_advance_notifications")
      .delete()
      .eq("league_id", leagueId)
      .eq("period_key", periodKey)
      .in("notification_key", keys);
    if (error) throw new Error(`Failed to reset advance notifications: ${error.message}`);
  }
}

const globalForAdvance = globalThis as typeof globalThis & { dynastyAdvanceStore?: DynastyAdvanceStore };

export function getDynastyAdvanceStore(): DynastyAdvanceStore {
  if (!globalForAdvance.dynastyAdvanceStore) {
    globalForAdvance.dynastyAdvanceStore = hasSupabaseServiceCredentials()
      ? new SupabaseDynastyAdvanceStore(getSupabaseServiceClient())
      : new InMemoryDynastyAdvanceStore();
  }
  return globalForAdvance.dynastyAdvanceStore;
}
