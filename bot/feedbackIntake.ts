import crypto from "node:crypto";
import type { GuildMember, Message } from "discord.js";
import { getLeagueConfig } from "@/bot/config";
import { getDynastyStatusSnapshot } from "@/bot/dynastyStatus";
import { logBot, logError, logWarn } from "@/bot/logger";
import { hasCommissionerRole } from "@/bot/permissions";
import type { DynastyMemberLink } from "@/bot/store/dynastyMemberLinks";
import { getDynastyMemberLinkStore } from "@/bot/store/dynastyMemberLinks";
import type {
  FeedbackIntakeStore,
  FeedbackKind,
  TriageTier,
  WebhookResultUpdate,
} from "@/bot/store/feedbackIntakeStore";
import { getFeedbackIntakeStore } from "@/bot/store/feedbackIntakeStore";
import { resolveCoachDisplayName } from "@/lib/dynasty/coachName";
import type { LeagueConfig } from "@/lib/types";

export type { FeedbackKind, TriageTier };

export type FeedbackParse =
  | { matched: false }
  | { matched: true; kind: FeedbackKind; content: string; truncated: boolean; empty: boolean };

export interface FeedbackWebhookPayload {
  version: 1;
  id: string;
  kind: FeedbackKind;
  content: string;
  truncated: boolean;
  author: { discord_id: string; display_name: string };
  is_commissioner: boolean;
  triage_tier: TriageTier;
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
}

export const MAX_FEEDBACK_CONTENT_LENGTH = 2_000;
export const MAX_FEEDBACK_ATTACHMENTS = 5;
export const DEFAULT_FEEDBACK_COOLDOWN_MS = 30_000;
export const FEEDBACK_WEBHOOK_TIMEOUT_MS = 5_000;
const MIN_NON_WHITESPACE_CHARS = 3;
const MAX_ERROR_SNIPPET_LENGTH = 200;

export const EMPTY_FEEDBACK_REPLY =
  "Drop a quick note after `bug:` or `suggestion:` and I'll send it to the bot team!";
export const INSERT_ERROR_REPLY =
  "I couldn't log that right now. Please try again in a minute.";

export const TIER_REPLIES: Record<TriageTier, string> = {
  auto_implement_commissioner:
    "On it — logged and sent straight to the bot team to get started.",
  auto_implement_bug:
    "Got it — logged your bug report and sent it to the bot team to investigate and fix.",
  queue_for_rob_approval:
    "Got it — logged your suggestion and forwarded it to Rob for review.",
};

const INTAKE_PREFIX_REGEX =
  /^(feature\s+request|bug\s+report|suggestion|feature|feedback|bug)\s*:\s*/i;

let warnedWebhookNotConfigured = false;

export function formatCooldownReply(remainingSec: number): string {
  return `Give me a few seconds before logging another item — try again in ~${remainingSec}s.`;
}

export function getFeedbackTierReply(tier: TriageTier): string {
  return TIER_REPLIES[tier];
}

/**
 * Parse a mention-stripped, trimmed prompt for an explicit feedback/bug intake prefix.
 * Longer alternatives are matched first (`feature request` before `feature`,
 * `bug report` before `bug`). Non-matching prompts return `{ matched: false }`.
 */
export function parseFeedbackIntake(prompt: string, attachmentCount = 0): FeedbackParse {
  const match = INTAKE_PREFIX_REGEX.exec(prompt);
  if (!match) {
    return { matched: false };
  }

  const normalizedPrefix = match[1].toLowerCase().replace(/\s+/g, " ");
  const kind: FeedbackKind =
    normalizedPrefix === "bug" || normalizedPrefix === "bug report"
      ? "bug"
      : "suggestion";

  const rawBody = prompt.slice(match[0].length);
  const cleaned = rawBody
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  const nonWhitespaceLength = Array.from(cleaned.replace(/\s+/g, "")).length;

  if (cleaned.length === 0) {
    if (attachmentCount > 0) {
      return {
        matched: true,
        kind,
        content: "(attachment only)",
        truncated: false,
        empty: false,
      };
    }
    return {
      matched: true,
      kind,
      content: "",
      truncated: false,
      empty: true,
    };
  }

  if (nonWhitespaceLength < MIN_NON_WHITESPACE_CHARS) {
    if (attachmentCount > 0) {
      return {
        matched: true,
        kind,
        content: cleaned,
        truncated: false,
        empty: false,
      };
    }
    return {
      matched: true,
      kind,
      content: cleaned,
      truncated: false,
      empty: true,
    };
  }

  const codePoints = Array.from(cleaned);
  if (codePoints.length > MAX_FEEDBACK_CONTENT_LENGTH) {
    const truncatedContent = `${codePoints.slice(0, MAX_FEEDBACK_CONTENT_LENGTH - 1).join("")}…`;
    return {
      matched: true,
      kind,
      content: truncatedContent,
      truncated: true,
      empty: false,
    };
  }

  return {
    matched: true,
    kind,
    content: cleaned,
    truncated: false,
    empty: false,
  };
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

/**
 * POST a signed feedback payload to Discord Bot Manager's webhook routine.
 * Never throws; returns the delivery status to be recorded on the stored row.
 */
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
    content,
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

/**
 * Handle an explicit `@bot bug:` / `@bot suggestion:` (and alias) intake message.
 * Returns `true` if the message matched an intake prefix (handled), `false` otherwise.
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
  const parsed = parseFeedbackIntake(prompt, attachmentUrls.length);
  if (!parsed.matched) {
    return false;
  }

  if (parsed.empty) {
    await replySilently(message, EMPTY_FEEDBACK_REPLY);
    return true;
  }

  const cooldown = deps?.cooldown ?? defaultCooldown;
  const cooldownCheck = cooldown.check(message.author.id);
  if (!cooldownCheck.allowed) {
    await replySilently(message, formatCooldownReply(cooldownCheck.remainingSec));
    return true;
  }

  const [member, links] = await Promise.all([
    resolveGuildMember(message),
    loadDynastyMemberLinks(deps),
  ]);

  const leagueConfig = (deps?.getLeagueConfig ?? getLeagueConfig)();
  const isCommissioner = hasCommissionerRole(member, leagueConfig);
  const triageTier = classifyFeedbackTriageTier(parsed.kind, isCommissioner);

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

  const store = deps?.store ?? getFeedbackIntakeStore();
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
      kind: parsed.kind,
      content: parsed.content,
      attachmentUrls,
      isCommissioner,
      triageTier,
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
    kind: parsed.kind,
    content: parsed.content,
    truncated: parsed.truncated,
    author: {
      discord_id: message.author.id,
      display_name: authorDisplayName,
    },
    is_commissioner: isCommissioner,
    triage_tier: triageTier,
    guild_id: message.guildId,
    channel: {
      id: message.channelId,
      name: channelName,
    },
    message: {
      id: message.id,
      jump_url: message.url,
    },
    attachment_urls: attachmentUrls,
    submitted_at: message.createdAt.toISOString(),
  };

  const webhookResult = await deliverFeedbackWebhook(payload, deps?.webhookDeps);
  try {
    await store.markWebhookResult(insertResult.id, webhookResult);
  } catch (error) {
    logError("Failed to record feedback intake webhook delivery result", error);
  }

  logBot(
    `Feedback intake logged (id=${insertResult.id}, kind=${parsed.kind}, tier=${triageTier}, truncated=${parsed.truncated}, delivered=${webhookResult.deliveredAt !== null})`,
  );

  await replySilently(message, getFeedbackTierReply(triageTier));
  return true;
}
