import type { GuildMember, Message } from "discord.js";
import type { DynastyMemberLink } from "@/bot/store/dynastyMemberLinks";
import type { ReferencedMessageStatus } from "@/bot/store/feedbackIntakeStore";
import { resolveCoachDisplayName } from "@/lib/dynasty/coachName";

export const MAX_REPLY_PARENT_LENGTH = 1_500;
const MAX_REPLY_PARENT_ATTACHMENTS = 5;
const MESSAGE_REFERENCE_FORWARD_TYPE = 1;

export interface ReplyParentContext {
  messageId: string;
  channelId: string;
  jumpUrl: string;
  authorDiscordId: string | null;
  authorDisplayName: string | null;
  authorIsBot: boolean;
  content: string | null;
  attachmentUrls: string[];
  status: ReferencedMessageStatus;
}

export interface LoadReplyParentDeps {
  links?: DynastyMemberLink[];
  fetchMember?: (guildId: string, userId: string) => Promise<GuildMember | null>;
}

function buildJumpUrl(guildId: string, channelId: string, messageId: string): string {
  return `https://discord.com/channels/${guildId}/${channelId}/${messageId}`;
}

function extractAttachments(msg: { attachments?: Map<string, { url?: string }> | { values?: () => Iterable<{ url?: string }> } }): string[] {
  const attachments = msg.attachments;
  if (!attachments || typeof attachments.values !== "function") {
    return [];
  }
  const urls: string[] = [];
  for (const item of attachments.values()) {
    if (typeof item?.url === "string" && item.url.length > 0) {
      urls.push(item.url);
      if (urls.length >= MAX_REPLY_PARENT_ATTACHMENTS) break;
    }
  }
  return urls;
}

function capCodePoints(text: string, max: number): string {
  const chars = Array.from(text);
  if (chars.length <= max) return text;
  return `${chars.slice(0, max - 1).join("")}\u2026`;
}

export async function loadReplyParent(
  message: Message<true>,
  deps?: LoadReplyParentDeps,
): Promise<ReplyParentContext | null> {
  try {
    const ref = message.reference;
    if (!ref || !ref.messageId) {
      return null;
    }

    const messageId = ref.messageId;
    const channelId = ref.channelId || message.channelId;
    const guildId = ref.guildId || message.guildId;
    const jumpUrl = buildJumpUrl(guildId, channelId, messageId);

    if ((ref as { type?: number }).type === MESSAGE_REFERENCE_FORWARD_TYPE) {
      return {
        messageId,
        channelId,
        jumpUrl,
        authorDiscordId: null,
        authorDisplayName: null,
        authorIsBot: false,
        content: null,
        attachmentUrls: [],
        status: "forward",
      };
    }

    let parent: Message | null = null;
    const directRef = (message as unknown as { referencedMessage?: Message | null }).referencedMessage;
    if (directRef) {
      parent = directRef;
    } else if (typeof message.fetchReference === "function") {
      try {
        parent = await message.fetchReference();
      } catch {
        return {
          messageId,
          channelId,
          jumpUrl,
          authorDiscordId: null,
          authorDisplayName: null,
          authorIsBot: false,
          content: null,
          attachmentUrls: [],
          status: "deleted_or_unfetchable",
        };
      }
    }

    if (!parent) {
      return {
        messageId,
        channelId,
        jumpUrl,
        authorDiscordId: null,
        authorDisplayName: null,
        authorIsBot: false,
        content: null,
        attachmentUrls: [],
        status: "deleted_or_unfetchable",
      };
    }

    const parentAuthorId = parent.author?.id ?? null;
    const authorIsBot = Boolean(parent.author?.bot);
    let parentMember: GuildMember | null =
      parent.member && !(parent.member as { partial?: boolean }).partial ? parent.member : null;

    if (!parentMember && parentAuthorId) {
      if (deps?.fetchMember) {
        parentMember = await deps.fetchMember(guildId, parentAuthorId).catch(() => null);
      } else if (message.guild?.members?.fetch) {
        parentMember = await message.guild.members.fetch(parentAuthorId).catch(() => null);
      }
    }

    const link = parentAuthorId
      ? deps?.links?.find((item) => item.discordUserId === parentAuthorId)
      : undefined;

    const authorDisplayName = parentAuthorId
      ? resolveCoachDisplayName({
          displayName: link?.displayName,
          discordDisplayName:
            parentMember?.displayName ||
            parent.author?.globalName ||
            parent.author?.username,
          fallback: parent.author?.username ?? "Member",
        })
      : null;

    const rawContent = typeof parent.content === "string" ? parent.content.trim() : "";
    const attachmentUrls = extractAttachments(parent);
    const parentJumpUrl =
      typeof parent.url === "string" && parent.url.length > 0 ? parent.url : jumpUrl;

    if (!rawContent && attachmentUrls.length === 0) {
      return {
        messageId: parent.id || messageId,
        channelId: parent.channelId || channelId,
        jumpUrl: parentJumpUrl,
        authorDiscordId: parentAuthorId,
        authorDisplayName,
        authorIsBot,
        content: null,
        attachmentUrls: [],
        status: "content_unavailable",
      };
    }

    return {
      messageId: parent.id || messageId,
      channelId: parent.channelId || channelId,
      jumpUrl: parentJumpUrl,
      authorDiscordId: parentAuthorId,
      authorDisplayName,
      authorIsBot,
      content: rawContent ? capCodePoints(rawContent, MAX_REPLY_PARENT_LENGTH) : null,
      attachmentUrls,
      status: "ok",
    };
  } catch {
    const ref = message.reference;
    if (!ref?.messageId) return null;
    const channelId = ref.channelId || message.channelId;
    const guildId = ref.guildId || message.guildId;
    return {
      messageId: ref.messageId,
      channelId,
      jumpUrl: buildJumpUrl(guildId, channelId, ref.messageId),
      authorDiscordId: null,
      authorDisplayName: null,
      authorIsBot: false,
      content: null,
      attachmentUrls: [],
      status: "deleted_or_unfetchable",
    };
  }
}
