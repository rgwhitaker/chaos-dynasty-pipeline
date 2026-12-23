import { access } from "node:fs/promises";
import { join } from "node:path";
import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  type Client,
  type MessageCreateOptions,
} from "discord.js";
import { fetchSendableTextChannel } from "@/bot/channels";
import { getAnnounceChannelId } from "@/bot/config";
import { logWarn } from "@/bot/logger";
import {
  buildEpisodeEmbedDescription,
  formatRuntimeLabel,
} from "@/lib/blitzRoom/showNotes";
import type { BlitzEpisodePacket, BlitzScript } from "@/lib/blitzRoom/types";

export const BLITZ_EMBED_COLOR = 0xf59e0b;

export function getBlitzAppUrl(): string | null {
  const raw = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (!raw) return null;
  return raw.replace(/\/+$/, "");
}

export function buildBlitzEpisodeButtons(episodeId: string, appUrl?: string | null): ActionRowBuilder<ButtonBuilder> {
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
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
  );

  const resolvedUrl = appUrl !== undefined ? appUrl : getBlitzAppUrl();
  if (resolvedUrl) {
    row.addComponents(
      new ButtonBuilder()
        .setLabel("Podcast Archive")
        .setEmoji("🌐")
        .setStyle(ButtonStyle.Link)
        .setURL(resolvedUrl + "/blitz-room"),
    );
  } else {
    logWarn("NEXT_PUBLIC_APP_URL is unset; omitting Podcast Archive link button on Blitz Room post.");
  }

  return row;
}

async function resolveOptionalLogoAttachment(publicDir?: string): Promise<AttachmentBuilder | null> {
  const dir = publicDir ?? join(process.cwd(), "public");
  const logoPath = join(dir, "chaos-blitz-room-logo.jpg");
  try {
    await access(logoPath);
    return new AttachmentBuilder(logoPath, { name: "chaos-blitz-room-logo.jpg" });
  } catch {
    return null;
  }
}

export interface BuildEpisodePayloadOptions {
  episodeId: string;
  script: BlitzScript;
  packet: BlitzEpisodePacket;
  mp3Buffer?: Buffer | null;
  durationSec?: number | null;
  appUrl?: string | null;
  publicDir?: string;
  isTextFallback?: boolean;
}

export async function buildBlitzEpisodeMessagePayload(
  options: BuildEpisodePayloadOptions,
): Promise<MessageCreateOptions> {
  const appUrl = options.appUrl !== undefined ? options.appUrl : getBlitzAppUrl();
  const logoAttachment = await resolveOptionalLogoAttachment(options.publicDir);

  const runtimePart = options.durationSec
    ? "  ·  ⏱️ " + formatRuntimeLabel(options.durationSec)
    : options.isTextFallback
      ? "  ·  Show Notes"
      : "";

  const content = "🎙️ **" + options.script.title + "**" + runtimePart;

  const footerText = appUrl
    ? "Chaos Blitz Room  ·  Permanent archive: " + appUrl + "/blitz-room"
    : "Chaos Blitz Room";

  const embed = new EmbedBuilder()
    .setTitle(options.script.title)
    .setDescription(
      buildEpisodeEmbedDescription(options.script, options.packet, {
        isTextFallback: options.isTextFallback,
      }),
    )
    .setColor(BLITZ_EMBED_COLOR)
    .setFooter({ text: footerText });

  if (logoAttachment) {
    embed.setThumbnail("attachment://chaos-blitz-room-logo.jpg");
  }

  const files: AttachmentBuilder[] = [];
  if (logoAttachment) files.push(logoAttachment);
  if (options.mp3Buffer && options.mp3Buffer.length > 0) {
    const slug =
      options.packet.mode === "preseason_pilot"
        ? "chaos-blitz-room-" + options.packet.seasonYear + "-pilot.mp3"
        : "chaos-blitz-room-" + options.packet.seasonYear + "-w" + options.packet.weekIndex + ".mp3";
    files.push(new AttachmentBuilder(options.mp3Buffer, { name: slug }));
  }

  return {
    content,
    embeds: [embed],
    files,
    components: [buildBlitzEpisodeButtons(options.episodeId, appUrl)],
    allowedMentions: { parse: [] },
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
