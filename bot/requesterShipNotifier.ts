import type { Client } from "discord.js";
import { logBot, logWarn } from "@/bot/logger";
import {
  getFeedbackIntakeStore,
  type FeedbackIntakeRecord,
  type FeedbackIntakeStore,
} from "@/bot/store/feedbackIntakeStore";
import { hasSupabaseServiceCredentials } from "@/lib/supabase/service";
import { sanitizeNoDashes } from "@/lib/text/noDashes";

const MAX_RETRIES_PER_ITEM = 3;
const retryCounts = new Map<string, number>();

export interface RequesterShipNotifierDeps {
  store?: FeedbackIntakeStore;
  hasSupabaseCredentials?: () => boolean;
  limit?: number;
}

interface SendableChannelLike {
  send(options: {
    content: string;
    reply?: { messageReference: string; failIfNotExists?: boolean };
    allowedMentions: { users: string[]; repliedUser: boolean };
  }): Promise<{ id: string }>;
}

function summarizeShippedItem(record: FeedbackIntakeRecord): string {
  const source = (record.referencedContent ?? record.content ?? "").trim();
  const singleLine = source
    .replace(/\s+/g, " ")
    .replace(/^Commissioner backlog request from [^.]*\.\s*/i, "")
    .replace(/^Replying to [^:]*:\s*"?/i, "")
    .replace(/"\s*Original message:.*$/i, "")
    .trim();
  const cleaned = sanitizeNoDashes(singleLine);
  if (!cleaned) {
    return record.kind === "bug" ? "the bug you reported" : "your requested feature";
  }
  const chars = Array.from(cleaned);
  if (chars.length <= 120) return cleaned;
  return `${chars.slice(0, 119).join("")}\u2026`;
}

export function formatRequesterShipMessage(record: FeedbackIntakeRecord): string {
  const summary = summarizeShippedItem(record);
  const lead = record.requesterDiscordUserId
    ? `<@${record.requesterDiscordUserId}>`
    : (record.requesterDisplayName ?? "Coach");

  const body =
    record.kind === "bug"
      ? `${lead} your reported fix is live: ${summary}. Thanks for flagging it!`
      : `${lead} your suggestion is live: ${summary}. Thanks for the idea!`;

  return sanitizeNoDashes(body);
}

function isAmbiguousTimeoutError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const name = String((error as { name?: unknown }).name ?? "");
  const message = String((error as { message?: unknown }).message ?? "");
  return (
    name === "AbortError" ||
    name === "TimeoutError" ||
    /timed?\s*out|abort/i.test(message)
  );
}

function isDeletedMessageError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: unknown }).code;
  const message = String((error as { message?: unknown }).message ?? "");
  return (
    code === 10008 ||
    code === 50035 ||
    /unknown message|message_reference|cannot reply|deleted/i.test(message)
  );
}

export async function processRequesterShipNotifications(
  client: Pick<Client, "channels">,
  deps?: RequesterShipNotifierDeps,
): Promise<{ notified: number; skipped: number; failed: number }> {
  const hasCreds = deps?.hasSupabaseCredentials ?? hasSupabaseServiceCredentials;
  if (!deps?.store && !hasCreds()) {
    return { notified: 0, skipped: 0, failed: 0 };
  }

  const store = deps?.store ?? getFeedbackIntakeStore();
  if (
    typeof store.listPendingRequesterNotifications !== "function" ||
    typeof store.claimRequesterNotification !== "function" ||
    typeof store.recordRequesterNotificationMessage !== "function" ||
    typeof store.releaseRequesterNotificationClaim !== "function"
  ) {
    return { notified: 0, skipped: 0, failed: 0 };
  }

  const pending = await store.listPendingRequesterNotifications(deps?.limit ?? 20);
  let notified = 0;
  let skipped = 0;
  let failed = 0;

  for (const row of pending) {
    if (
      row.status !== "done" ||
      !row.requesterDiscordUserId ||
      !row.requesterChannelId
    ) {
      skipped += 1;
      continue;
    }

    const attempts = retryCounts.get(row.id) ?? 0;
    if (attempts >= MAX_RETRIES_PER_ITEM) {
      skipped += 1;
      continue;
    }

    const claimed = await store.claimRequesterNotification(row.id);
    if (!claimed) {
      skipped += 1;
      continue;
    }

    const content = formatRequesterShipMessage(row);
    const allowedMentions = {
      users: [row.requesterDiscordUserId],
      repliedUser: true,
    };

    try {
      const channel = (await client.channels.fetch(row.requesterChannelId)) as
        | SendableChannelLike
        | null;
      if (!channel || typeof channel.send !== "function") {
        throw new Error("Requester notification channel is unavailable.");
      }

      let sent: { id: string };
      if (row.requesterMessageId) {
        try {
          sent = await channel.send({
            content,
            reply: {
              messageReference: row.requesterMessageId,
              failIfNotExists: true,
            },
            allowedMentions,
          });
        } catch (replyError) {
          if (isAmbiguousTimeoutError(replyError)) {
            throw replyError;
          }
          if (!isDeletedMessageError(replyError)) {
            /* Fall back to a plain channel message if replying failed for a reference reason. */
            logWarn(
              `Requester ship reply fallback for intake ${row.id}: ${
                replyError instanceof Error ? replyError.message : String(replyError)
              }`,
            );
          }
          sent = await channel.send({
            content,
            allowedMentions,
          });
        }
      } else {
        sent = await channel.send({
          content,
          allowedMentions,
        });
      }

      await store.recordRequesterNotificationMessage(row.id, sent.id);
      retryCounts.delete(row.id);
      notified += 1;
      logBot(`Sent requester ship notification for intake ${row.id} (message=${sent.id}).`);
    } catch (error) {
      failed += 1;
      const errMsg = error instanceof Error ? error.message : String(error);
      if (isAmbiguousTimeoutError(error)) {
        logWarn(
          `Requester ship notification timed out for intake ${row.id}; keeping claim to avoid double ping (${errMsg}).`,
        );
      } else {
        retryCounts.set(row.id, attempts + 1);
        await store.releaseRequesterNotificationClaim(row.id).catch((releaseErr) => {
          logWarn(
            `Failed to release requester notification claim for intake ${row.id}: ${
              releaseErr instanceof Error ? releaseErr.message : String(releaseErr)
            }`,
          );
        });
        logWarn(`Requester ship notification failed for intake ${row.id}: ${errMsg}`);
      }
    }
  }

  return { notified, skipped, failed };
}

export function resetRequesterShipNotifierRetries(): void {
  retryCounts.clear();
}
