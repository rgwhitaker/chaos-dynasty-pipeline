import { getNewsletterEditionStore } from "@/bot/store/newsletterEditionStore";
import { logBot, logError } from "@/bot/logger";
import {
  applyDailyDriveOutline,
  buildDailyDriveOutline,
  type BlitzPacketWithDailyDrive,
} from "@/lib/blitzRoom/dailyDriveOutline";
import {
  dailyDriveRunKey,
  waitForDailyDriveEdition,
} from "@/lib/blitzRoom/dailyDriveWait";
import type { BlitzEpisodePacket, BlitzEpisodeRow } from "@/lib/blitzRoom/types";

export function parseEpisodePeriodKey(
  periodKey: string | null | undefined,
): { leagueId: number; season: number; periodId: number } | undefined {
  const match = (periodKey ?? "").match(/^(\d+):(\d+):(\d+)$/);
  if (!match) return undefined;
  return { leagueId: Number(match[1]), season: Number(match[2]), periodId: Number(match[3]) };
}

/**
 * Wait for this episode's Daily Drive edition and fold it in as the outline.
 * On any miss the packet is returned unchanged, so the episode always ships.
 */
export async function applyDailyDriveOutlineForEpisode(
  episode: Pick<BlitzEpisodeRow, "periodKey" | "episodeKey" | "isDryRun" | "episodeType">,
  packet: BlitzEpisodePacket,
): Promise<BlitzEpisodePacket> {
  if (episode.isDryRun || episode.episodeType === "preseason_pilot") return packet;
  const key = parseEpisodePeriodKey(episode.periodKey);
  if (!key) return packet;
  try {
    const store = getNewsletterEditionStore();
    const result = await waitForDailyDriveEdition({
      key: dailyDriveRunKey(key.leagueId, key.season, key.periodId),
      loadEdition: () => store.get(key),
    });
    if (result.outcome !== "published" || !result.edition?.packet) {
      logBot(
        "Blitz Room " + episode.episodeKey + ": Daily Drive edition not available (" + result.outcome +
          "), using the standard packet.",
      );
      return packet;
    }
    const outline = buildDailyDriveOutline(result.edition);
    const merged = applyDailyDriveOutline(packet, outline);
    const used = (merged as BlitzPacketWithDailyDrive).dailyDriveOutline;
    logBot(
      "Blitz Room " + episode.episodeKey + ": using the Daily Drive edition as the outline (" +
        (used?.sections.length ?? 0) + " sections, waited " + Math.round(result.waitedMs / 1000) + "s).",
    );
    return merged;
  } catch (error) {
    logError("Blitz Room Daily Drive outline failed; using the standard packet", error);
    return packet;
  }
}
