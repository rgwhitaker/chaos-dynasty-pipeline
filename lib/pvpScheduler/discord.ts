import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  type Client,
} from "discord.js";
import { fetchSendableTextChannel } from "@/bot/channels";
import { getAnnounceChannelId, getGuildId, getLeagueConfig } from "@/bot/config";
import { logWarn } from "@/bot/logger";
import { sanitizeDiscordPayloadDashes, sanitizeNoDashes } from "@/lib/text/noDashes";
import { siteUrl } from "@/lib/website/siteLinks";
import type { PvpMessage } from "./messages";

export interface PvpDiscord {
  sendDm(userId: string, message: PvpMessage): Promise<void>;
  postLobby(content: string): Promise<string>;
  editLobby(messageId: string, content: string): Promise<void>;
  listCommissioners(): Promise<string[]>;
}

const LOBBY_FALLBACK = "1262440959493537906";

export function discordErrorCode(error: unknown): number | null {
  if (error && typeof error === "object") {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "number") return code;
    if (typeof code === "string" && /^\d+$/.test(code)) return Number(code);
  }
  return null;
}

export function isPermanentDmError(error: unknown): boolean {
  const code = discordErrorCode(error);
  return code === 50007 || code === 10013;
}

export function createPvpDiscord(clientOverride?: Client): PvpDiscord {
  async function client(): Promise<Client> {
    const c = clientOverride ?? (await (await import("@/bot/client")).getDiscordClient());
    if (!c || !c.isReady()) throw new Error("Discord client is not ready.");
    return c;
  }

  async function lobby() {
    const c = await client();
    const channel = await fetchSendableTextChannel(c, getAnnounceChannelId() || LOBBY_FALLBACK);
    if (!channel) throw new Error("Lobby channel is not available.");
    return channel;
  }

  return {
    async sendDm(userId, message) {
      const c = await client();
      const user = await c.users.fetch(userId);
      const payload: {
        content: string;
        allowedMentions: { parse: [] };
        components?: ActionRowBuilder<ButtonBuilder>[];
      } = {
        content: sanitizeNoDashes(message.content),
        allowedMentions: { parse: [] },
      };
      if (message.button) {
        payload.components = [
          new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
              .setStyle(ButtonStyle.Link)
              .setLabel(sanitizeNoDashes(message.button.label))
              .setURL(siteUrl(message.button.path)),
          ),
        ];
      }
      await user.send(payload);
    },
    async postLobby(content) {
      const channel = await lobby();
      const payload = sanitizeDiscordPayloadDashes({
        content,
        flags: 4096 as const,
        allowedMentions: { parse: [] as [] },
      });
      const sent = await channel.send(payload);
      return sent.id;
    },
    async editLobby(messageId, content) {
      const channel = await lobby();
      await channel.messages.edit(
        messageId,
        sanitizeDiscordPayloadDashes({
          content,
          /* Editing an existing message does not send a notification. */
          allowedMentions: { parse: [] as [] },
        }),
      );
    },
    async listCommissioners() {
      const guildId = getGuildId();
      const roleId = getLeagueConfig().commissionerRoleId;
      if (!guildId || !roleId) {
        logWarn("PvP scheduler: Commissioner notification skipped because guild or role is not configured.");
        return [];
      }
      const c = await client();
      const guild = await c.guilds.fetch(guildId);
      await guild.members.fetch();
      const role = await guild.roles.fetch(roleId);
      if (!role) {
        logWarn("PvP scheduler: Commissioner role was not found.");
        return [];
      }
      return [...role.members.values()].filter((m) => !m.user.bot).map((m) => m.id);
    },
  };
}
