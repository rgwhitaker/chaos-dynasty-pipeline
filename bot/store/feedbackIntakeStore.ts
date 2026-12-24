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

export type IntakeSource = "prefix" | "commissioner_backlog" | "member_backlog" | "commissioner_directive";

export type ReferencedMessageStatus =
  | "ok"
  | "content_unavailable"
  | "deleted_or_unfetchable"
  | "forward";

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
  intakeSource?: IntakeSource;
  referencedMessageId?: string | null;
  referencedAuthorDiscordId?: string | null;
  referencedAuthorDisplayName?: string | null;
  referencedContent?: string | null;
  referencedStatus?: ReferencedMessageStatus | null;
  commissionerApproved?: boolean;
  approvedByDiscordId?: string | null;
  requesterDiscordUserId?: string | null;
  requesterDisplayName?: string | null;
  requesterChannelId?: string | null;
  requesterMessageId?: string | null;
}

export interface FeedbackIntakeRecord {
  id: string;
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
  intakeSource: IntakeSource;
  referencedMessageId: string | null;
  referencedAuthorDiscordId: string | null;
  referencedAuthorDisplayName: string | null;
  referencedContent: string | null;
  referencedStatus: ReferencedMessageStatus | null;
  commissionerApproved: boolean;
  approvedByDiscordId: string | null;
  requesterDiscordUserId: string | null;
  requesterDisplayName: string | null;
  requesterChannelId: string | null;
  requesterMessageId: string | null;
  requesterNotifiedAt: string | null;
  requesterNotificationMessageId: string | null;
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
  hasActiveReferencedMessage?(referencedMessageId: string): Promise<boolean>;
  listPendingRequesterNotifications?(limit?: number): Promise<FeedbackIntakeRecord[]>;
  claimRequesterNotification?(id: string): Promise<boolean>;
  recordRequesterNotificationMessage?(id: string, messageId: string): Promise<void>;
  releaseRequesterNotificationClaim?(id: string): Promise<void>;
}

const TABLE = "dynasty_feedback_intake";

const FEEDBACK_COLUMNS =
  "id, guild_id, channel_id, channel_name, discord_message_id, jump_url, author_discord_id, author_display_name, kind, content, attachment_urls, is_commissioner, triage_tier, intake_source, referenced_message_id, referenced_author_discord_id, referenced_author_display_name, referenced_content, referenced_status, commissioner_approved, approved_by_discord_id, requester_discord_user_id, requester_display_name, requester_channel_id, requester_message_id, requester_notified_at, requester_notification_message_id, status, webhook_delivered_at, webhook_error, created_at";

interface FeedbackDbRow {
  id: string;
  guild_id: string;
  channel_id: string;
  channel_name: string | null;
  discord_message_id: string;
  jump_url: string;
  author_discord_id: string;
  author_display_name: string;
  kind: FeedbackKind;
  content: string;
  attachment_urls: string[] | null;
  is_commissioner: boolean;
  triage_tier: TriageTier;
  intake_source: IntakeSource | null;
  referenced_message_id: string | null;
  referenced_author_discord_id: string | null;
  referenced_author_display_name: string | null;
  referenced_content: string | null;
  referenced_status: ReferencedMessageStatus | null;
  commissioner_approved: boolean | null;
  approved_by_discord_id: string | null;
  requester_discord_user_id: string | null;
  requester_display_name: string | null;
  requester_channel_id: string | null;
  requester_message_id: string | null;
  requester_notified_at: string | null;
  requester_notification_message_id: string | null;
  status: FeedbackStatus;
  webhook_delivered_at: string | null;
  webhook_error: string | null;
  created_at: string;
}

function mapFeedbackRow(row: FeedbackDbRow): FeedbackIntakeRecord {
  return {
    id: row.id,
    guildId: row.guild_id,
    channelId: row.channel_id,
    channelName: row.channel_name ?? null,
    discordMessageId: row.discord_message_id,
    jumpUrl: row.jump_url,
    authorDiscordId: row.author_discord_id,
    authorDisplayName: row.author_display_name,
    kind: row.kind,
    content: row.content,
    attachmentUrls: Array.isArray(row.attachment_urls) ? [...row.attachment_urls] : [],
    isCommissioner: Boolean(row.is_commissioner),
    triageTier: row.triage_tier,
    intakeSource: row.intake_source ?? "prefix",
    referencedMessageId: row.referenced_message_id ?? null,
    referencedAuthorDiscordId: row.referenced_author_discord_id ?? null,
    referencedAuthorDisplayName: row.referenced_author_display_name ?? null,
    referencedContent: row.referenced_content ?? null,
    referencedStatus: row.referenced_status ?? null,
    commissionerApproved: Boolean(row.commissioner_approved),
    approvedByDiscordId: row.approved_by_discord_id ?? null,
    requesterDiscordUserId: row.requester_discord_user_id ?? null,
    requesterDisplayName: row.requester_display_name ?? null,
    requesterChannelId: row.requester_channel_id ?? null,
    requesterMessageId: row.requester_message_id ?? null,
    requesterNotifiedAt: row.requester_notified_at ?? null,
    requesterNotificationMessageId: row.requester_notification_message_id ?? null,
    status: row.status,
    webhookDeliveredAt: row.webhook_delivered_at ?? null,
    webhookError: row.webhook_error ?? null,
    createdAt: row.created_at,
  };
}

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
      id,
      guildId: row.guildId,
      channelId: row.channelId,
      channelName: row.channelName,
      discordMessageId: row.discordMessageId,
      jumpUrl: row.jumpUrl,
      authorDiscordId: row.authorDiscordId,
      authorDisplayName: row.authorDisplayName,
      kind: row.kind,
      content: row.content,
      attachmentUrls: [...row.attachmentUrls],
      isCommissioner: row.isCommissioner,
      triageTier: row.triageTier,
      intakeSource: row.intakeSource ?? "prefix",
      referencedMessageId: row.referencedMessageId ?? null,
      referencedAuthorDiscordId: row.referencedAuthorDiscordId ?? null,
      referencedAuthorDisplayName: row.referencedAuthorDisplayName ?? null,
      referencedContent: row.referencedContent ?? null,
      referencedStatus: row.referencedStatus ?? null,
      commissionerApproved: Boolean(row.commissionerApproved),
      approvedByDiscordId: row.approvedByDiscordId ?? null,
      requesterDiscordUserId:
        row.requesterDiscordUserId !== undefined
          ? row.requesterDiscordUserId
          : row.authorDiscordId,
      requesterDisplayName:
        row.requesterDisplayName !== undefined
          ? row.requesterDisplayName
          : row.authorDisplayName,
      requesterChannelId:
        row.requesterChannelId !== undefined ? row.requesterChannelId : row.channelId,
      requesterMessageId:
        row.requesterMessageId !== undefined
          ? row.requesterMessageId
          : row.discordMessageId,
      requesterNotifiedAt: null,
      requesterNotificationMessageId: null,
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

  async hasActiveReferencedMessage(referencedMessageId: string): Promise<boolean> {
    for (const row of this.rows.values()) {
      if (row.referencedMessageId === referencedMessageId && row.status !== "dismissed") {
        return true;
      }
    }
    return false;
  }

  async listPendingRequesterNotifications(limit = 20): Promise<FeedbackIntakeRecord[]> {
    return Array.from(this.rows.values())
      .filter(
        (row) =>
          row.status === "done" &&
          row.requesterNotifiedAt === null &&
          row.requesterDiscordUserId !== null,
      )
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .slice(0, limit)
      .map((row) => ({ ...row, attachmentUrls: [...row.attachmentUrls] }));
  }

  async claimRequesterNotification(id: string): Promise<boolean> {
    const existing = this.rows.get(id);
    if (!existing || existing.requesterNotifiedAt !== null) {
      return false;
    }
    existing.requesterNotifiedAt = new Date().toISOString();
    return true;
  }

  async recordRequesterNotificationMessage(id: string, messageId: string): Promise<void> {
    const existing = this.rows.get(id);
    if (!existing) return;
    existing.requesterNotificationMessageId = messageId;
  }

  async releaseRequesterNotificationClaim(id: string): Promise<void> {
    const existing = this.rows.get(id);
    if (!existing || existing.requesterNotificationMessageId !== null) return;
    existing.requesterNotifiedAt = null;
  }

  setStatus(id: string, status: FeedbackStatus): void {
    const existing = this.rows.get(id);
    if (existing) {
      existing.status = status;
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
        intake_source: row.intakeSource ?? "prefix",
        referenced_message_id: row.referencedMessageId ?? null,
        referenced_author_discord_id: row.referencedAuthorDiscordId ?? null,
        referenced_author_display_name: row.referencedAuthorDisplayName ?? null,
        referenced_content: row.referencedContent ?? null,
        referenced_status: row.referencedStatus ?? null,
        commissioner_approved: Boolean(row.commissionerApproved),
        approved_by_discord_id: row.approvedByDiscordId ?? null,
        requester_discord_user_id:
          row.requesterDiscordUserId !== undefined
            ? row.requesterDiscordUserId
            : row.authorDiscordId,
        requester_display_name:
          row.requesterDisplayName !== undefined
            ? row.requesterDisplayName
            : row.authorDisplayName,
        requester_channel_id:
          row.requesterChannelId !== undefined ? row.requesterChannelId : row.channelId,
        requester_message_id:
          row.requesterMessageId !== undefined
            ? row.requesterMessageId
            : row.discordMessageId,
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

  async hasActiveReferencedMessage(referencedMessageId: string): Promise<boolean> {
    const client = getSupabaseServiceClient();
    const { data, error } = await client
      .from(TABLE)
      .select("id")
      .eq("referenced_message_id", referencedMessageId)
      .neq("status", "dismissed")
      .limit(1);

    if (error) {
      throw new Error(`Failed to check duplicate referenced feedback: ${error.message}`);
    }
    return Array.isArray(data) && data.length > 0;
  }

  async listPendingRequesterNotifications(limit = 20): Promise<FeedbackIntakeRecord[]> {
    const client = getSupabaseServiceClient();
    const { data, error } = await client
      .from(TABLE)
      .select(FEEDBACK_COLUMNS)
      .eq("status", "done")
      .is("requester_notified_at", null)
      .not("requester_discord_user_id", "is", null)
      .order("created_at", { ascending: true })
      .limit(limit);

    if (error) {
      throw new Error(`Failed to list pending requester notifications: ${error.message}`);
    }
    return (data ?? []).map((row) => mapFeedbackRow(row as FeedbackDbRow));
  }

  async claimRequesterNotification(id: string): Promise<boolean> {
    const client = getSupabaseServiceClient();
    const { data, error } = await client
      .from(TABLE)
      .update({ requester_notified_at: new Date().toISOString() })
      .eq("id", id)
      .is("requester_notified_at", null)
      .select("id")
      .maybeSingle();

    if (error) {
      throw new Error(`Failed to claim requester notification: ${error.message}`);
    }
    return Boolean(data);
  }

  async recordRequesterNotificationMessage(id: string, messageId: string): Promise<void> {
    const client = getSupabaseServiceClient();
    const { error } = await client
      .from(TABLE)
      .update({ requester_notification_message_id: messageId })
      .eq("id", id);

    if (error) {
      throw new Error(`Failed to record requester notification message id: ${error.message}`);
    }
  }

  async releaseRequesterNotificationClaim(id: string): Promise<void> {
    const client = getSupabaseServiceClient();
    const { error } = await client
      .from(TABLE)
      .update({ requester_notified_at: null })
      .eq("id", id)
      .is("requester_notification_message_id", null);

    if (error) {
      throw new Error(`Failed to release requester notification claim: ${error.message}`);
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
