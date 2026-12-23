import crypto from "node:crypto";
import {
  getSupabaseServiceClient,
  hasSupabaseServiceCredentials,
} from "@/lib/supabase/service";

export type FeedbackKind = "suggestion" | "bug";

export type TriageTier =
  | "auto_implement_commissioner"
  | "auto_implement_bug"
  | "queue_for_rob_approval";

export type FeedbackStatus = "new" | "triaged" | "planned" | "done" | "dismissed";

export interface FeedbackIntakeInsert {
  guildId: string;
  channelId: string;
  channelName: string | null;
  discordMessageId: string;
  jumpUrl: string;
  authorDiscordId: string;
  authorDisplayName: string;
  kind: FeedbackKind;
  content: string;
  attachmentUrls: string[];
  isCommissioner: boolean;
  triageTier: TriageTier;
}

export interface FeedbackIntakeRecord extends FeedbackIntakeInsert {
  id: string;
  status: FeedbackStatus;
  webhookDeliveredAt: string | null;
  webhookError: string | null;
  createdAt: string;
}

export type FeedbackInsertResult =
  | { id: string; duplicate?: false }
  | { duplicate: true };

export interface WebhookResultUpdate {
  deliveredAt?: string | null;
  error?: string | null;
}

export interface FeedbackIntakeStore {
  insertFeedback(row: FeedbackIntakeInsert): Promise<FeedbackInsertResult>;
  markWebhookResult(id: string, result: WebhookResultUpdate): Promise<void>;
}

const TABLE = "dynasty_feedback_intake";

function isUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: unknown }).code;
  return code === "23505";
}

export class InMemoryFeedbackIntakeStore implements FeedbackIntakeStore {
  private readonly rows = new Map<string, FeedbackIntakeRecord>();
  private readonly byMessageId = new Set<string>();

  async insertFeedback(row: FeedbackIntakeInsert): Promise<FeedbackInsertResult> {
    if (this.byMessageId.has(row.discordMessageId)) {
      return { duplicate: true };
    }
    const id = crypto.randomUUID();
    this.byMessageId.add(row.discordMessageId);
    this.rows.set(id, {
      ...row,
      attachmentUrls: [...row.attachmentUrls],
      id,
      status: "new",
      webhookDeliveredAt: null,
      webhookError: null,
      createdAt: new Date().toISOString(),
    });
    return { id };
  }

  async markWebhookResult(id: string, result: WebhookResultUpdate): Promise<void> {
    const existing = this.rows.get(id);
    if (!existing) return;
    if (result.deliveredAt !== undefined) {
      existing.webhookDeliveredAt = result.deliveredAt;
    }
    if (result.error !== undefined) {
      existing.webhookError = result.error;
    }
  }

  getById(id: string): FeedbackIntakeRecord | undefined {
    const row = this.rows.get(id);
    return row ? { ...row, attachmentUrls: [...row.attachmentUrls] } : undefined;
  }

  listAll(): FeedbackIntakeRecord[] {
    return Array.from(this.rows.values()).map((row) => ({
      ...row,
      attachmentUrls: [...row.attachmentUrls],
    }));
  }
}

export class SupabaseFeedbackIntakeStore implements FeedbackIntakeStore {
  async insertFeedback(row: FeedbackIntakeInsert): Promise<FeedbackInsertResult> {
    const client = getSupabaseServiceClient();
    const { data, error } = await client
      .from(TABLE)
      .insert({
        guild_id: row.guildId,
        channel_id: row.channelId,
        channel_name: row.channelName,
        discord_message_id: row.discordMessageId,
        jump_url: row.jumpUrl,
        author_discord_id: row.authorDiscordId,
        author_display_name: row.authorDisplayName,
        kind: row.kind,
        content: row.content,
        attachment_urls: row.attachmentUrls,
        is_commissioner: row.isCommissioner,
        triage_tier: row.triageTier,
        status: "new",
      })
      .select("id")
      .single();

    if (error) {
      if (isUniqueViolation(error)) {
        return { duplicate: true };
      }
      throw new Error(`Failed to insert feedback intake row: ${error.message}`);
    }

    const id = (data as { id?: string } | null)?.id;
    if (!id) {
      throw new Error("Failed to insert feedback intake row: missing id in response");
    }

    return { id };
  }

  async markWebhookResult(id: string, result: WebhookResultUpdate): Promise<void> {
    const client = getSupabaseServiceClient();
    const patch: Record<string, string | null> = {};
    if (result.deliveredAt !== undefined) {
      patch.webhook_delivered_at = result.deliveredAt;
    }
    if (result.error !== undefined) {
      patch.webhook_error = result.error;
    }
    if (Object.keys(patch).length === 0) return;

    const { error } = await client.from(TABLE).update(patch).eq("id", id);
    if (error) {
      throw new Error(`Failed to update feedback webhook result: ${error.message}`);
    }
  }
}

let inMemoryStore: InMemoryFeedbackIntakeStore | undefined;
let supabaseStore: SupabaseFeedbackIntakeStore | undefined;

export function getFeedbackIntakeStore(): FeedbackIntakeStore {
  if (hasSupabaseServiceCredentials()) {
    supabaseStore ??= new SupabaseFeedbackIntakeStore();
    return supabaseStore;
  }
  inMemoryStore ??= new InMemoryFeedbackIntakeStore();
  return inMemoryStore;
}
