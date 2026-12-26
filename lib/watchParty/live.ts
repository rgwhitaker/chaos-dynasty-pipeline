import type { StreamPlatform } from "./channels";
import { detectKickLive, detectTwitchLive, detectYoutubeLive, detectionAvailability } from "./detection";
import { isLiveNow, MANUAL_LIVE_TTL_MS, pickGameForLiveCoach, type LiveCoachGame } from "./rules";
import type { LiveStatusRow, StreamChannelRow, WatchPartyStore } from "./store";

export interface ActiveLive {
  discordUserId: string;
  platform: StreamPlatform;
  source: LiveStatusRow["source"];
  title: string | null;
  gameKey: number | null;
  startedAt: string | null;
}

export function activeLiveRows(rows: readonly LiveStatusRow[], nowMs = Date.now()): ActiveLive[] {
  return rows
    .filter((row) => isLiveNow(row, nowMs))
    .map((row) => ({
      discordUserId: row.discordUserId,
      platform: row.platform,
      source: row.source,
      title: row.title,
      gameKey: row.gameKey,
      startedAt: row.startedAt,
    }));
}

const globalForDetect = globalThis as typeof globalThis & { watchDetectLastMs?: number; watchDetectRunning?: boolean };
export const DETECTION_INTERVAL_MS = 90_000;

/**
 * Refresh detected live status for linked channels. Manual Go Live flags are never overwritten
 * while they are still active.
 */
export async function refreshDetectedLive(
  store: WatchPartyStore,
  options: { force?: boolean; games?: readonly LiveCoachGame[]; currentWeekIndex?: number | null } = {},
): Promise<void> {
  const now = Date.now();
  if (!options.force && globalForDetect.watchDetectLastMs && now - globalForDetect.watchDetectLastMs < DETECTION_INTERVAL_MS) {
    return;
  }
  if (globalForDetect.watchDetectRunning) return;
  globalForDetect.watchDetectRunning = true;
  globalForDetect.watchDetectLastMs = now;
  try {
    const availability = detectionAvailability();
    const [channels, liveRows] = await Promise.all([store.listChannels(), store.listLive()]);
    const liveByKey = new Map(liveRows.map((r) => [r.discordUserId + ":" + r.platform, r]));

    const applyDetected = async (
      channel: StreamChannelRow,
      detected: { live: boolean; title?: string } | null,
      source: "twitch" | "youtube" | "kick",
    ) => {
      if (!detected) return;
      const existing = liveByKey.get(channel.discordUserId + ":" + channel.platform);
      if (existing && existing.source === "manual" && isLiveNow(existing, now)) return;
      const wasLive = existing ? isLiveNow(existing, now) : false;
      const gameKey =
        detected.live && options.games
          ? (existing?.gameKey ??
            pickGameForLiveCoach(channel.discordUserId, options.games, options.currentWeekIndex ?? null))
          : (existing?.gameKey ?? null);
      if (!detected.live && !existing) return;
      await store.setLive({
        discordUserId: channel.discordUserId,
        platform: channel.platform,
        isLive: detected.live,
        source,
        title: detected.title ?? null,
        gameKey,
        startedAt: detected.live ? (wasLive ? (existing?.startedAt ?? new Date(now).toISOString()) : new Date(now).toISOString()) : null,
        expiresAt: null,
      });
    };

    const twitch = channels.filter((c) => c.platform === "twitch");
    if (availability.twitch && twitch.length > 0) {
      const result = await detectTwitchLive(twitch.map((c) => c.handle));
      if (result) {
        for (const channel of twitch) {
          await applyDetected(channel, result.get(channel.handle.toLowerCase()) ?? { live: false }, "twitch");
        }
      }
    }

    if (availability.youtube) {
      for (const channel of channels.filter((c) => c.platform === "youtube" && c.youtubeChannelId)) {
        const detected = await detectYoutubeLive(channel.youtubeChannelId!);
        await applyDetected(channel, detected, "youtube");
      }
    }

    if (availability.kick) {
      for (const channel of channels.filter((c) => c.platform === "kick")) {
        const detected = await detectKickLive(channel.handle);
        await applyDetected(channel, detected, "kick");
      }
    }
  } finally {
    globalForDetect.watchDetectRunning = false;
  }
}

export function manualLiveExpiry(nowMs = Date.now()): string {
  return new Date(nowMs + MANUAL_LIVE_TTL_MS).toISOString();
}
