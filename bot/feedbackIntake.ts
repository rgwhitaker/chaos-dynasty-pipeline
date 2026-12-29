import crypto from "node:crypto";
import type { GuildMember, Message } from "discord.js";
import { getLeagueConfig } from "@/bot/config";
import { getDynastyStatusSnapshot } from "@/bot/dynastyStatus";
import {
  buildNaturalFeedbackIntent,
  detectFeedbackIntent,
  isFeedbackOptOut,
  MAX_FEEDBACK_CONTENT_LENGTH,
  parseFeedbackIntake,
  type FeedbackParse,
  type IntakeIntent,
} from "@/bot/feedbackIntent";
import { logBot, logError, logWarn } from "@/bot/logger";
import { hasCommissionerRole } from "@/bot/permissions";
import { loadReplyParent, type ReplyParentContext } from "@/bot/replyContext";
import type { DynastyMemberLink } from "@/bot/store/dynastyMemberLinks";
import { getDynastyMemberLinkStore } from "@/bot/store/dynastyMemberLinks";
import type {
  FeedbackIntakeStore,
  FeedbackKind,
  IntakeSource,
  ReferencedMessageStatus,
  TriageTier,
  WebhookResultUpdate,
} from "@/bot/store/feedbackIntakeStore";
import { getFeedbackIntakeStore } from "@/bot/store/feedbackIntakeStore";
import { resolveCoachDisplayName } from "@/lib/dynasty/coachName";
import { hasSupabaseServiceCredentials } from "@/lib/supabase/service";
import { sanitizeNoDashes } from "@/lib/text/noDashes";
import type { LeagueConfig } from "@/lib/types";

export {
  detectFeedbackIntent,
  MAX_FEEDBACK_CONTENT_LENGTH,
  parseFeedbackIntake,
  type FeedbackKind,
  type FeedbackParse,
  type IntakeIntent,
  type TriageTier,
};

export interface FeedbackWebhookPayload {
  version: 1;
  id: string;
  kind: FeedbackKind;
  content: string;
  truncated: boolean;
  author: { discord_id: string; display_name: string };
  is_commissioner: boolean;
  triage_tier: TriageTier;
  intake_source: IntakeSource;
  commissioner_approved: boolean;
  approved_by_discord_id: string | null;
  referenced_message: null | {
    id: string;
    jump_url: string;
    author: { discord_id: string | null; display_name: string | null };
    content: string | null;
    status: ReferencedMessageStatus;
  };
  requester: {
    discord_user_id: string | null;
    display_name: string | null;
    channel_id: string | null;
    message_id: string | null;
    jump_url: string | null;
  };
  guild_id: string;
  channel: { id: string; name: string | null };
  message: { id: string; jump_url: string };
  attachment_urls: string[];
  submitted_at: string;
}

export interface FeedbackCooldown {
  check(userId: string): { allowed: true } | { allowed: false; remainingSec: number };
  arm(userId: string): void;
}

export interface DeliverFeedbackWebhookDeps {
  fetch?: typeof fetch;
  now?: () => number;
  webhookUrl?: string | null;
  webhookSecret?: string | null;
  timeoutMs?: number;
}

export interface FeedbackIntakeDeps {
  store?: FeedbackIntakeStore;
  cooldown?: FeedbackCooldown;
  getLeagueConfig?: () => Pick<LeagueConfig, "commissionerRoleId">;
  getDynastyStatusSnapshot?: typeof getDynastyStatusSnapshot;
  listLinksForLeague?: (leagueId: number) => Promise<DynastyMemberLink[]>;
  webhookDeps?: DeliverFeedbackWebhookDeps;
  hasSupabaseCredentials?: () => boolean;
  loadReplyParent?: typeof loadReplyParent;
  fallbackKind?: FeedbackKind;
}

export const MAX_FEEDBACK_ATTACHMENTS = 5;
export const DEFAULT_FEEDBACK_COOLDOWN_MS = 30_000;
export const FEEDBACK_WEBHOOK_TIMEOUT_MS = 5_000;
const MAX_ERROR_SNIPPET_LENGTH = 200;

export const EMPTY_FEEDBACK_REPLY =
  "Drop a quick note after `bug:` or `suggestion:` and I'll send it to the bot team!";
export const INSERT_ERROR_REPLY =
  "I couldn't log that right now. Please try again in a minute.";
export const DUPLICATE_PARENT_REPLY =
  "This one is already logged for the bot team.";

export const TIER_REPLIES: Record<TriageTier, string> = {
  auto_implement_commissioner:
    "On it. Logged and sent straight to the bot team to get started.",
  auto_implement_bug:
    "Got it. Logged your bug report and sent it to the bot team to investigate and fix.",
  queue_for_rob_approval:
    "Got it. Logged your suggestion and forwarded it to Rob for review.",
};

let warnedWebhookNotConfigured = false;

export function formatCooldownReply(remainingSec: number): string {
  return `Give me a few seconds before logging another item. Try again in about ${remainingSec} seconds.`;
}

export function getFeedbackTierReply(tier: TriageTier): string {
  return TIER_REPLIES[tier];
}

export function classifyFeedbackTriageTier(
  kind: FeedbackKind,
  isCommissioner: boolean,
): TriageTier {
  if (isCommissioner) {
    return "auto_implement_commissioner";
  }
  return kind === "bug" ? "auto_implement_bug" : "queue_for_rob_approval";
}

export function signFeedbackPayload(
  rawBody: string,
  secret: string,
  t = Math.floor(Date.now() / 1000),
): string {
  const v1 = crypto
    .createHmac("sha256", secret)
    .update(`${t}.${rawBody}`, "utf8")
    .digest("hex");
  return `t=${t},v1=${v1}`;
}

export function createFeedbackCooldown(opts?: {
  cooldownMs?: number;
  now?: () => number;
}): FeedbackCooldown {
  const cooldownMs = opts?.cooldownMs ?? DEFAULT_FEEDBACK_COOLDOWN_MS;
  const now = opts?.now ?? (() => Date.now());
  const lastAccepted = new Map<string, number>();

  function prune(currentMs: number): void {
    for (const [userId, timestamp] of lastAccepted) {
      if (currentMs - timestamp >= cooldownMs) {
        lastAccepted.delete(userId);
      }
    }
  }

  return {
    check(userId: string) {
      const currentMs = now();
      prune(currentMs);
      const previous = lastAccepted.get(userId);
      if (previous === undefined) {
        return { allowed: true };
      }
      const elapsed = currentMs - previous;
      if (elapsed >= cooldownMs) {
        lastAccepted.delete(userId);
        return { allowed: true };
      }
      const remainingSec = Math.max(1, Math.ceil((cooldownMs - elapsed) / 1000));
      return { allowed: false, remainingSec };
    },
    arm(userId: string) {
      const currentMs = now();
      if (lastAccepted.size > 500) {
        prune(currentMs);
      }
      lastAccepted.set(userId, currentMs);
    },
  };
}

const defaultCooldown = createFeedbackCooldown();

function truncateText(text: string, maxLength: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxLength) {
    return trimmed;
  }
  return trimmed.slice(0, maxLength);
}

function capCodePoints(text: string, maxLength: number): { text: string; truncated: boolean } {
  const codePoints = Array.from(text);
  if (codePoints.length <= maxLength) {
    return { text, truncated: false };
  }
  return {
    text: `${codePoints.slice(0, maxLength - 1).join("")}\u2026`,
    truncated: true,
  };
}

export async function deliverFeedbackWebhook(
  payload: FeedbackWebhookPayload,
  deps?: DeliverFeedbackWebhookDeps,
): Promise<WebhookResultUpdate> {
  try {
    const webhookUrl = (
      deps?.webhookUrl !== undefined ? deps.webhookUrl : process.env.FEEDBACK_WEBHOOK_URL
    )?.trim();
    const webhookSecret = (
      deps?.webhookSecret !== undefined ? deps.webhookSecret : process.env.FEEDBACK_WEBHOOK_SECRET
    )?.trim();

    if (!webhookUrl || !webhookSecret) {
      if (!warnedWebhookNotConfigured) {
        warnedWebhookNotConfigured = true;
        logWarn(
          "Feedback intake webhook is not configured (FEEDBACK_WEBHOOK_URL / FEEDBACK_WEBHOOK_SECRET); rows will be stored without webhook delivery.",
        );
      }
      return { deliveredAt: null, error: "webhook_not_configured" };
    }

    const now = deps?.now ?? (() => Date.now());
    const fetchImpl = deps?.fetch ?? fetch;
    const timeoutMs = deps?.timeoutMs ?? FEEDBACK_WEBHOOK_TIMEOUT_MS;

    const rawBody = JSON.stringify(payload);
    const signature = signFeedbackPayload(rawBody, webhookSecret, Math.floor(now() / 1000));

    const response = await fetchImpl(webhookUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Chaos-Signature": signature,
      },
      body: rawBody,
      signal: AbortSignal.timeout(timeoutMs),
      redirect: "error",
    });

    if (response.ok) {
      return { deliveredAt: new Date(now()).toISOString(), error: null };
    }

    const bodyText = await response.text().catch(() => "");
    const snippet = truncateText(bodyText, MAX_ERROR_SNIPPET_LENGTH);
    return {
      deliveredAt: null,
      error: `http_${response.status}: ${snippet}`,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      deliveredAt: null,
      error: truncateText(message || "webhook_request_failed", MAX_ERROR_SNIPPET_LENGTH),
    };
  }
}

async function replySilently(message: Message, content: string): Promise<void> {
  await message.reply({
    content: sanitizeNoDashes(content),
    allowedMentions: { parse: [], repliedUser: false },
  });
}

function extractAttachmentUrls(message: Message): string[] {
  const attachments = message.attachments;
  if (!attachments || typeof attachments.values !== "function") {
    return [];
  }
  const urls: string[] = [];
  for (const attachment of attachments.values()) {
    if (typeof attachment?.url === "string" && attachment.url.length > 0) {
      urls.push(attachment.url);
      if (urls.length >= MAX_FEEDBACK_ATTACHMENTS) {
        break;
      }
    }
  }
  return urls;
}

async function resolveGuildMember(message: Message<true>): Promise<GuildMember | null> {
  const existing = message.member;
  if (existing && !(existing as { partial?: boolean }).partial) {
    return existing;
  }
  try {
    return await message.guild.members.fetch(message.author.id);
  } catch {
    return null;
  }
}

async function loadDynastyMemberLinks(deps?: FeedbackIntakeDeps): Promise<DynastyMemberLink[]> {
  try {
    const getSnapshot = deps?.getDynastyStatusSnapshot ?? getDynastyStatusSnapshot;
    const snapshot = await getSnapshot({ cacheMaxAgeMs: 60_000 });
    if (snapshot?.links && snapshot.links.length > 0) {
      return snapshot.links;
    }
    const leagueId = snapshot?.response?.league_id;
    if (typeof leagueId === "number") {
      const listForLeague =
        deps?.listLinksForLeague ??
        ((id: number) => getDynastyMemberLinkStore().listForLeague(id));
      return await listForLeague(leagueId);
    }
    return [];
  } catch {
    return [];
  }
}

interface RequesterAttribution {
  discordUserId: string | null;
  displayName: string | null;
  channelId: string | null;
  messageId: string | null;
  jumpUrl: string | null;
}

export function resolveRequesterAttribution(input: {
  guildId: string;
  submitterDiscordId: string;
  submitterDisplayName: string;
  submitterChannelId: string;
  submitterMessageId: string;
  replyParent: ReplyParentContext | null;
}): RequesterAttribution {
  const makeJump = (chId: string | null, msgId: string | null) =>
    chId && msgId ? `https://discord.com/channels/${input.guildId}/${chId}/${msgId}` : null;

  const parent = input.replyParent;
  /* Rule 1: Direct submission, no reply */
  if (!parent) {
    return {
      discordUserId: input.submitterDiscordId,
      displayName: input.submitterDisplayName,
      channelId: input.submitterChannelId,
      messageId: input.submitterMessageId,
      jumpUrl: makeJump(input.submitterChannelId, input.submitterMessageId),
    };
  }

  /* Rule 5: Parent is a forward or authored by a bot -> fall back to submitter */
  if (parent.status === "forward" || parent.authorIsBot) {
    return {
      discordUserId: input.submitterDiscordId,
      displayName: input.submitterDisplayName,
      channelId: input.submitterChannelId,
      messageId: input.submitterMessageId,
      jumpUrl: makeJump(input.submitterChannelId, input.submitterMessageId),
    };
  }

  /* Rule 4: Parent deleted or unfetchable, author unknown */
  if (parent.status === "deleted_or_unfetchable" || !parent.authorDiscordId) {
    const chId = parent.channelId || input.submitterChannelId;
    const msgId = parent.messageId;
    return {
      discordUserId: null,
      displayName: null,
      channelId: chId,
      messageId: msgId,
      jumpUrl: makeJump(chId, msgId),
    };
  }

  /* Rule 3: Reply to submitter's own earlier message */
  if (parent.authorDiscordId === input.submitterDiscordId) {
    return {
      discordUserId: input.submitterDiscordId,
      displayName: input.submitterDisplayName,
      channelId: parent.channelId,
      messageId: parent.messageId,
      jumpUrl: makeJump(parent.channelId, parent.messageId),
    };
  }

  /* Rule 2: Reply to another member's message, parent fetched */
  return {
    discordUserId: parent.authorDiscordId,
    displayName: parent.authorDisplayName,
    channelId: parent.channelId,
    messageId: parent.messageId,
    jumpUrl: makeJump(parent.channelId, parent.messageId),
  };
}

function buildStoredContent(input: {
  intent: Exclude<IntakeIntent, { matched: false }>;
  authorDisplayName: string;
  replyParent: ReplyParentContext | null;
}): { content: string; truncated: boolean } {
  const { intent, authorDisplayName, replyParent } = input;
  const hasUsableParent = replyParent !== null && replyParent.status !== "forward";

  if (!hasUsableParent) {
    if (intent.source === "prefix") {
      return { content: intent.content, truncated: intent.truncated };
    }
    const capped = capCodePoints(intent.content, MAX_FEEDBACK_CONTENT_LENGTH);
    return { content: capped.text, truncated: capped.truncated };
  }

  const lines: string[] = [];
  if ((intent.source === "commissioner_backlog" || intent.source === "commissioner_directive")) {
    lines.push(
      intent.approved
        ? `Commissioner backlog request from ${authorDisplayName} (approved by Commissioner).`
        : `Commissioner backlog request from ${authorDisplayName}.`,
    );
  }

  const parentAuthor = replyParent.authorDisplayName ?? "a member";
  if (replyParent.status === "ok" && replyParent.content) {
    lines.push(`Replying to ${parentAuthor}: "${replyParent.content}"`);
  } else {
    lines.push(`Replying to ${parentAuthor}: (original message text unavailable to the bot)`);
  }

  lines.push(`${authorDisplayName} wrote: "${intent.content}"`);
  lines.push(`Original message: ${replyParent.jumpUrl}`);

  const combined = lines.join("\n");
  const capped = capCodePoints(combined, MAX_FEEDBACK_CONTENT_LENGTH);
  return {
    content: capped.text,
    truncated: capped.truncated || (intent.source === "prefix" && intent.truncated),
  };
}

function buildTruthfulReply(input: {
  intent: Exclude<IntakeIntent, { matched: false }>;
  triageTier: TriageTier;
  authorDisplayName: string;
  replyParent: ReplyParentContext | null;
  webhookDelivered: boolean;
}): string {
  const { intent, triageTier, authorDisplayName, replyParent, webhookDelivered } = input;

  if (!webhookDelivered) {
    return `Logged, ${authorDisplayName}. I saved it for the bot team, but the automatic handoff didn't go through, so it may be picked up on the next review.`;
  }

  if ((intent.source === "commissioner_backlog" || intent.source === "commissioner_directive")) {
    if (
      replyParent &&
      replyParent.status !== "forward" &&
      (replyParent.status === "content_unavailable" ||
        replyParent.status === "deleted_or_unfetchable")
    ) {
      return `Logged and approved, ${authorDisplayName}. I saved your note and a link to the original message, but I couldn't read the original text, so the bot team will open it from the link.`;
    }
    if (
      replyParent &&
      replyParent.status === "ok" &&
      replyParent.authorDisplayName &&
      replyParent.content
    ) {
      return `Logged and approved, ${authorDisplayName}. I sent ${replyParent.authorDisplayName}'s request to the bot team for the backlog.`;
    }
    return `Logged and approved, ${authorDisplayName}. I sent this to the bot team for the backlog.`;
  }

  return getFeedbackTierReply(triageTier);
}

/**
 * Handle an explicit prefix or natural language backlog / approval mention.
 * Returns true if the message matched an intake intent (handled), false otherwise.
 */
export async function handleFeedbackIntake(
  message: Message<true>,
  prompt: string,
  deps?: FeedbackIntakeDeps,
): Promise<boolean> {
  if (!message.inGuild()) {
    return false;
  }

  const attachmentUrls = extractAttachmentUrls(message);
  const [member, links] = await Promise.all([
    resolveGuildMember(message),
    loadDynastyMemberLinks(deps),
  ]);

  const loadParent = deps?.loadReplyParent ?? loadReplyParent;
  const replyParent = await loadParent(message, { links });

  const leagueConfig = (deps?.getLeagueConfig ?? getLeagueConfig)();
  const isCommissioner = hasCommissionerRole(member, leagueConfig);

  const hasUsableParent = replyParent !== null && replyParent.status !== "forward";
  const replyParentIsOtherUser =
    hasUsableParent &&
    !replyParent.authorIsBot &&
    (replyParent.authorDiscordId === null || replyParent.authorDiscordId !== message.author.id);

  const intent = detectFeedbackIntent({
    prompt,
    attachmentCount: attachmentUrls.length,
    isCommissioner,
    hasReplyParent: hasUsableParent,
    replyParentIsOtherUser,
    replyParentText: hasUsableParent ? replyParent.content : null,
  });

  const resolvedIntent: IntakeIntent =
    !intent.matched && deps?.fallbackKind && prompt.trim() && !isFeedbackOptOut(prompt)
      ? buildNaturalFeedbackIntent(prompt, deps.fallbackKind, isCommissioner)
      : intent;

  if (!resolvedIntent.matched) {
    return false;
  }

  if (resolvedIntent.source === "prefix" && resolvedIntent.empty) {
    await replySilently(message, EMPTY_FEEDBACK_REPLY);
    return true;
  }

  const cooldown = deps?.cooldown ?? defaultCooldown;
  const cooldownCheck = cooldown.check(message.author.id);
  if (!cooldownCheck.allowed) {
    await replySilently(message, formatCooldownReply(cooldownCheck.remainingSec));
    return true;
  }

  /* Truthful persistence guard: if no custom store is injected and Supabase creds are missing, fail truthfully. */
  const hasCreds = deps?.hasSupabaseCredentials ?? hasSupabaseServiceCredentials;
  if (!deps?.store && !hasCreds()) {
    logError("Feedback intake aborted: Supabase service credentials are not configured.");
    await replySilently(message, INSERT_ERROR_REPLY);
    return true;
  }

  const store = deps?.store ?? getFeedbackIntakeStore();

  /* Duplicate parent guard before insert or webhook. */
  if (
    hasUsableParent &&
    replyParent.messageId &&
    typeof store.hasActiveReferencedMessage === "function"
  ) {
    try {
      const alreadyLogged = await store.hasActiveReferencedMessage(replyParent.messageId);
      if (alreadyLogged) {
        await replySilently(message, DUPLICATE_PARENT_REPLY);
        return true;
      }
    } catch (error) {
      logError("Failed to check duplicate referenced feedback message", error);
    }
  }

  const triageTier = classifyFeedbackTriageTier(resolvedIntent.kind, isCommissioner);
  const link = links.find((item) => item.discordUserId === message.author.id);
  const authorDisplayName = resolveCoachDisplayName({
    displayName: link?.displayName,
    discordDisplayName:
      member?.displayName || message.author.globalName || message.author.username,
    fallback: message.author.username,
  });

  const channelName =
    "name" in message.channel && typeof message.channel.name === "string"
      ? message.channel.name
      : null;

  const requester = resolveRequesterAttribution({
    guildId: message.guildId,
    submitterDiscordId: message.author.id,
    submitterDisplayName: authorDisplayName,
    submitterChannelId: message.channelId,
    submitterMessageId: message.id,
    replyParent,
  });

  const { content: storedContent, truncated } = buildStoredContent({
    intent: resolvedIntent,
    authorDisplayName,
    replyParent,
  });

  const commissionerApproved =
    (resolvedIntent.source === "commissioner_backlog" || resolvedIntent.source === "commissioner_directive") ? resolvedIntent.approved : false;
  const approvedByDiscordId = commissionerApproved ? message.author.id : null;

  const combinedAttachments = [
    ...attachmentUrls,
    ...(hasUsableParent ? replyParent.attachmentUrls : []),
  ].slice(0, MAX_FEEDBACK_ATTACHMENTS);

  cooldown.arm(message.author.id);

  let insertResult;
  try {
    insertResult = await store.insertFeedback({
      guildId: message.guildId,
      channelId: message.channelId,
      channelName,
      discordMessageId: message.id,
      jumpUrl: message.url,
      authorDiscordId: message.author.id,
      authorDisplayName,
      kind: resolvedIntent.kind,
      content: storedContent,
      attachmentUrls: combinedAttachments,
      isCommissioner,
      triageTier,
      intakeSource: resolvedIntent.source,
      referencedMessageId: replyParent?.messageId ?? null,
      referencedAuthorDiscordId: replyParent?.authorDiscordId ?? null,
      referencedAuthorDisplayName: replyParent?.authorDisplayName ?? null,
      referencedContent: replyParent?.content ?? null,
      referencedStatus: replyParent?.status ?? null,
      commissionerApproved,
      approvedByDiscordId,
      requesterDiscordUserId: requester.discordUserId,
      requesterDisplayName: requester.displayName,
      requesterChannelId: requester.channelId,
      requesterMessageId: requester.messageId,
    });
  } catch (error) {
    logError("Failed to persist Discord feedback intake item", error);
    await replySilently(message, INSERT_ERROR_REPLY);
    return true;
  }

  if ("duplicate" in insertResult && insertResult.duplicate) {
    return true;
  }

  const payload: FeedbackWebhookPayload = {
    version: 1,
    id: insertResult.id,
    kind: resolvedIntent.kind,
    content: storedContent,
    truncated,
    author: {
      discord_id: message.author.id,
      display_name: authorDisplayName,
    },
    is_commissioner: isCommissioner,
    triage_tier: triageTier,
    intake_source: resolvedIntent.source,
    commissioner_approved: commissionerApproved,
    approved_by_discord_id: approvedByDiscordId,
    referenced_message: replyParent
      ? {
          id: replyParent.messageId,
          jump_url: replyParent.jumpUrl,
          author: {
            discord_id: replyParent.authorDiscordId,
            display_name: replyParent.authorDisplayName,
          },
          content: replyParent.content,
          status: replyParent.status,
        }
      : null,
    requester: {
      discord_user_id: requester.discordUserId,
      display_name: requester.displayName,
      channel_id: requester.channelId,
      message_id: requester.messageId,
      jump_url: requester.jumpUrl,
    },
    guild_id: message.guildId,
    channel: {
      id: message.channelId,
      name: channelName,
    },
    message: {
      id: message.id,
      jump_url: message.url,
    },
    attachment_urls: combinedAttachments,
    submitted_at: message.createdAt.toISOString(),
  };

  const webhookResult = await deliverFeedbackWebhook(payload, deps?.webhookDeps);
  if (webhookResult.deliveredAt === null) {
    logWarn(
      `Feedback intake webhook delivery failed (id=${insertResult.id}, error=${webhookResult.error ?? "unknown"})`,
    );
  }

  try {
    await store.markWebhookResult(insertResult.id, webhookResult);
  } catch (error) {
    logError("Failed to record feedback intake webhook delivery result", error);
  }

  logBot(
    `Feedback intake logged (id=${insertResult.id}, source=${resolvedIntent.source}, kind=${resolvedIntent.kind}, tier=${triageTier}, truncated=${truncated}, delivered=${webhookResult.deliveredAt !== null})`,
  );

  const replyText = buildTruthfulReply({
    intent: resolvedIntent,
    triageTier,
    authorDisplayName,
    replyParent,
    webhookDelivered: webhookResult.deliveredAt !== null,
  });

  await replySilently(message, replyText);
  return true;
}
