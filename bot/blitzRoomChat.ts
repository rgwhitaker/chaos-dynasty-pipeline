import { blitzAudioDisplayUrl } from "@/lib/blitzRoom/audioUrl";
import { resolveActiveSeasonYear } from "@/bot/seasonContext";
import { randomUUID } from "node:crypto";
import type { Message } from "discord.js";
import { getLeagueConfig } from "@/bot/config";
import { hasCommissionerRole } from "@/bot/permissions";
import { getBlitzRoomStore, type BlitzRoomStore } from "@/bot/store/blitzRoomStore";
import { isBlitzRoomEnabled } from "@/bot/blitzRoom";
import { buildPilotConfirmButtons } from "@/bot/blitzRoomButtons";
import { getBlitzAppUrl } from "@/bot/blitzRoomDelivery";
import { formatRuntimeLabel } from "@/lib/blitzRoom/showNotes";
import { getBlitzTtsProvider } from "@/lib/blitzRoom/tts";

const PILOT_INTENT_RE = /\b(?:run\s+blitz\s+pilot|blitz\s+pilot(?:\s+dry\s+run)?)\b/i;
const ARCHIVE_INTENT_RE = /\b(?:blitz\s+room\s+(?:archive|episodes)|past\s+blitz\s+episodes|play\s+last\s+week'?s\s+blitz\s+room)\b/i;

export function isBlitzPilotIntent(prompt: string): boolean {
  return PILOT_INTENT_RE.test(prompt);
}

export function isBlitzArchiveIntent(prompt: string): boolean {
  return ARCHIVE_INTENT_RE.test(prompt);
}

export async function handleBlitzRoomMessage(
  message: Message<true>,
  prompt: string,
  store: BlitzRoomStore = getBlitzRoomStore(),
): Promise<boolean> {
  if (isBlitzPilotIntent(prompt)) {
    const isComm = hasCommissionerRole(message.member, getLeagueConfig());
    if (!isComm) {
      await message.reply({
        content: "Only the commissioner can run the Blitz Room pilot.",
        allowedMentions: { parse: [], repliedUser: false },
      });
      return true;
    }

    if (!isBlitzRoomEnabled()) {
      await message.reply({
        content: "Chaos Blitz Room is currently disabled (set BLITZ_ROOM_ENABLED=true to enable pilot generation).",
        allowedMentions: { parse: [], repliedUser: false },
      });
      return true;
    }

    const tts = getBlitzTtsProvider();
    if (!tts.isConfigured()) {
      await message.reply({
        content: "TTS provider (" + tts.id + ") is not configured yet, so the pilot cannot render audio.",
        allowedMentions: { parse: [], repliedUser: false },
      });
      return true;
    }

    const dynastyId = getLeagueConfig().dynastyId;
    const seasonYear = await resolveActiveSeasonYear(dynastyId);
    const existingPilots = await store.listRecentDeliveredPilots(dynastyId, seasonYear);
    const warningLine =
      existingPilots.length > 0
        ? "A pilot was already posted for " + seasonYear + ". Post again?\n"
        : "";

    const tokenId = randomUUID().slice(0, 8);
    await message.reply({
      content:
        "🎙️ **Chaos Blitz Room Preseason Pilot**\n" +
        warningLine +
        "Choose **Dry Run Preview** to render privately without posting to #lobby, or **Post Pilot to #lobby** to publish for the league.",
      components: [buildPilotConfirmButtons(tokenId)],
      allowedMentions: { parse: [], repliedUser: false },
    });
    return true;
  }

  if (isBlitzArchiveIntent(prompt)) {
    const episodes = await store.listDeliveredEpisodeSummaries({ limit: 8 });
    const appUrl = getBlitzAppUrl();

    if (episodes.length === 0) {
      await message.reply({
        content:
          "No delivered Chaos Blitz Room episodes are archived yet." +
          (appUrl ? " Archive page: " + appUrl + "/blitz-room" : ""),
        allowedMentions: { parse: [], repliedUser: false },
      });
      return true;
    }

    const wantsLatest = /play\s+last\s+week'?s\s+blitz\s+room/i.test(prompt);
    const list = wantsLatest ? [episodes[0]] : episodes;
    const lines = [
      wantsLatest ? "🎙️ **Latest Chaos Blitz Room Episode**" : "📻 **Chaos Blitz Room Archive**",
      ...list.map((ep, idx) => {
        const runtime = formatRuntimeLabel(ep.durationSec);
        const link = ep.audioUrl ? " · " + blitzAudioDisplayUrl(ep, { absolute: true }) : "";
        return (idx + 1) + ". **" + (ep.title ?? ep.weekLabel) + "** (" + runtime + ")" + link;
      }),
    ];
    if (appUrl) {
      lines.push("", "Web archive: " + appUrl + "/blitz-room");
    }

    await message.reply({
      content: lines.join("\n").slice(0, 1950),
      allowedMentions: { parse: [], repliedUser: false },
    });
    return true;
  }

  return false;
}
