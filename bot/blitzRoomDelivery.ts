import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  type Client,
  type MessageCreateOptions,
} from "discord.js";
import { fetchSendableTextChannel } from "@/bot/channels";
import { getAnnounceChannelId, getLeagueConfig } from "@/bot/config";
import { logWarn } from "@/bot/logger";
import { formatRuntimeLabel } from "@/lib/blitzRoom/showNotes";
import type { BlitzEpisodePacket, BlitzScript } from "@/lib/blitzRoom/types";
import { siteUrl } from "@/lib/website/siteLinks";

export const BLITZ_EMBED_COLOR = 0xf59e0b;

export function getBlitzAppUrl(): string | null {
  const raw = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (!raw) return null;
  return raw.replace(/\/+$/, "");
}

export function resolveBlitzRoomPageUrl(appUrl?: string | null): string {
  if (appUrl !== undefined) {
    if (appUrl && appUrl.trim()) {
      return appUrl.trim().replace(/\/+$/, "") + "/blitz-room";
    }
    return siteUrl("/blitz-room");
  }
  const envUrl = getBlitzAppUrl();
  return envUrl ? envUrl + "/blitz-room" : siteUrl("/blitz-room");
}

export function buildBlitzEpisodeButtons(
  episodeId: string,
  appUrl?: string | null,
): ActionRowBuilder<ButtonBuilder> {
  const listenUrl = resolveBlitzRoomPageUrl(appUrl);
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId("blitz:transcript:" + episodeId)
      .setLabel("Read Transcript")
      .setEmoji("📜")
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId("blitz:past:" + episodeId)
      .setLabel("Past Episodes")
      .setEmoji("📻")
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setLabel("Listen on Website")
      .setEmoji("🌐")
      .setStyle(ButtonStyle.Link)
      .setURL(listenUrl),
  );
}

/**
 * Resolve the Active Member role used to ping league coaches on episode posts.
 * Reuses DISCORD_LEAGUE_ROLE_ID, the same role the week advance announcements
 * ping in the lobby. Returns null when unset so the post goes out silently.
 */
export function getBlitzActiveMemberRoleId(): string | null {
  const roleId = getLeagueConfig().leagueRoleId?.trim();
  return roleId ? roleId : null;
}

export interface BuildEpisodePayloadOptions {
  episodeId: string;
  script: BlitzScript;
  packet: BlitzEpisodePacket;
  /** Retained for caller compatibility; MP3 audio is hosted on Supabase Storage and never attached to Discord. */
  mp3Buffer?: Buffer | null;
  durationSec?: number | null;
  appUrl?: string | null;
  publicDir?: string;
  isTextFallback?: boolean;
  /** Active Member role id override (mainly for tests). Defaults to the configured league role. */
  activeMemberRoleId?: string | null;
}

/**
 * Build a short, lightweight, natural #lobby teaser linking to /blitz-room.
 * Never attaches the MP3 file to Discord; audio streams from Supabase Storage on the website and RSS feed.
 */
export async function buildBlitzEpisodeMessagePayload(
  options: BuildEpisodePayloadOptions,
): Promise<MessageCreateOptions> {
  const listenUrl = resolveBlitzRoomPageUrl(options.appUrl);

  const activeMemberRoleId =
    options.activeMemberRoleId !== undefined
      ? options.activeMemberRoleId?.trim() || null
      : getBlitzActiveMemberRoleId();
  if (!activeMemberRoleId) {
    logWarn("DISCORD_LEAGUE_ROLE_ID is not configured; posting Chaos Blitz Room teaser silently without an Active Member mention.");
  }

  const runtimePart = options.durationSec
    ? " (" + formatRuntimeLabel(options.durationSec) + ")"
    : options.isTextFallback
      ? " (Show Notes)"
      : "";

  const teaserLine =
    "🎙️ Hey, we've got a new episode of The Chaos Blitz Room: **" +
    options.script.title +
    "**" +
    runtimePart +
    "\nListen now: " +
    listenUrl;

  const content = activeMemberRoleId
    ? "<@&" + activeMemberRoleId + "> " + teaserLine
    : teaserLine;

  const allowedMentions: NonNullable<MessageCreateOptions["allowedMentions"]> = activeMemberRoleId
    ? { parse: [], roles: [activeMemberRoleId] }
    : { parse: [] };

  return {
    content,
    embeds: [],
    files: [],
    components: [buildBlitzEpisodeButtons(options.episodeId, options.appUrl)],
    allowedMentions,
  };
}

export async function postBlitzEpisodeToLobby(
  client: Client,
  options: BuildEpisodePayloadOptions,
): Promise<{ channelId: string; messageId: string }> {
  const channelId = getAnnounceChannelId();
  if (!channelId) {
    throw new Error("ANNOUNCE_CHANNEL_ID is not configured for Chaos Blitz Room.");
  }
  const channel = await fetchSendableTextChannel(client, channelId);
  if (!channel) {
    throw new Error("Announcement channel " + channelId + " is unavailable.");
  }
  const payload = await buildBlitzEpisodeMessagePayload(options);
  const sent = await channel.send(payload);
  return { channelId, messageId: sent.id };
}
