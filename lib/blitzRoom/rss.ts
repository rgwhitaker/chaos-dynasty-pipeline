import { blitzAudioDisplayUrl } from "./audioUrl";
import { createHash, timingSafeEqual } from "node:crypto";
import { AI_DISCLOSURE_TEXT, EA_DISCLAIMER_TEXT } from "./disclosure";
import type { BlitzEpisodeRow } from "./types";

export function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function formatItunesDuration(durationSec: number | null | undefined): string {
  const total = Math.max(0, Math.round(durationSec ?? 0));
  const hours = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  return hours + ":" + String(mins).padStart(2, "0") + ":" + String(secs).padStart(2, "0");
}

export interface RssAccessConfig {
  token?: string | null;
  isPublic?: boolean;
}

export function isFeedUnlisted(config: RssAccessConfig): boolean {
  if (config.isPublic) return false;
  return Boolean(config.token && config.token.trim().length > 0);
}

/**
 * Constant-length, timing-safe token check over SHA-256 digests.
 */
export function isRssTokenValid(
  providedToken: string | null | undefined,
  config: RssAccessConfig,
): boolean {
  if (!isFeedUnlisted(config)) return true;
  if (!providedToken || !config.token) return false;
  const a = createHash("sha256").update(providedToken).digest();
  const b = createHash("sha256").update(config.token.trim()).digest();
  return timingSafeEqual(a, b);
}

/**
 * Show cover artwork hosted in Supabase Storage (chaos-blitz-room-episodes/assets/cbr-cover.png).
 * The old app relative path /chaos-blitz-room-cover.jpg was never shipped, so it returned 404.
 */
export const DEFAULT_BLITZ_COVER_URL =
  "https://lgggkmoxyivodsbztcvm.supabase.co/storage/v1/object/public/chaos-blitz-room-episodes/assets/cbr-cover.png";

/** Cover artwork URL for the podcast feed, Discord embeds, and archive page. PODCAST_COVER_URL overrides the default. */
export function getBlitzCoverUrl(): string {
  const override = typeof process !== "undefined" ? process.env.PODCAST_COVER_URL?.trim() : undefined;
  return override || DEFAULT_BLITZ_COVER_URL;
}

export interface BuildPodcastRssOptions {
  appUrl: string;
  episodes: readonly BlitzEpisodeRow[];
  author?: string;
  ownerEmail?: string | null;
  unlisted: boolean;
  /** Canonical season numbers keyed by season year from dynasty_seasons.season_number. */
  seasonNumbersByYear?: ReadonlyMap<number, number> | Readonly<Record<number, number>>;
}

export function buildPodcastRssXml(options: BuildPodcastRssOptions): string {
  const baseUrl = options.appUrl.replace(/\/+$/, "");
  const author = options.author?.trim() || "Chaos Dynasty";
  const ownerEmail = options.ownerEmail?.trim() || "";
  const coverUrl = getBlitzCoverUrl();
  const archiveUrl = baseUrl + "/blitz-room";

  const eligible = options.episodes
    .filter((e) => e.status === "delivered" && !e.isDryRun && Boolean(e.audioUrl))
    .slice(0, 300);

  const seasonsAsc = Array.from(new Set(eligible.map((e) => e.seasonYear))).sort((a, b) => a - b);
  const seasonNumMap = new Map<number, number>(seasonsAsc.map((yr, idx) => [yr, idx + 1]));
  if (options.seasonNumbersByYear) {
    if (options.seasonNumbersByYear instanceof Map) {
      for (const [yr, num] of options.seasonNumbersByYear.entries()) {
        seasonNumMap.set(yr, num);
      }
    } else {
      for (const [yr, num] of Object.entries(options.seasonNumbersByYear)) {
        const parsedYr = Number(yr);
        if (Number.isInteger(parsedYr) && typeof num === "number") {
          seasonNumMap.set(parsedYr, num);
        }
      }
    }
  }

  const deliveredAsc = [...eligible].sort((a, b) =>
    (a.deliveredAt ?? a.createdAt).localeCompare(b.deliveredAt ?? b.createdAt),
  );
  const episodeNumById = new Map<string, number>();
  const seasonCounters = new Map<number, number>();
  for (const ep of deliveredAsc) {
    if (ep.episodeType === "preseason_pilot") continue;
    const nextNum = (seasonCounters.get(ep.seasonYear) ?? 0) + 1;
    seasonCounters.set(ep.seasonYear, nextNum);
    episodeNumById.set(ep.id, nextNum);
  }

  const channelDescription =
    "Weekly college football online dynasty audio show featuring Big Moe, Ice, Vinny Castellano, and Dev. " +
    AI_DISCLOSURE_TEXT +
    " " +
    EA_DISCLAIMER_TEXT;

  const itemsXml = eligible
    .map((ep) => {
      const title = ep.title?.trim() || "The Chaos Blitz Room: " + ep.weekLabel;
      const descParts = [ep.summary?.trim() || "", ep.showNotes?.trim() || "", AI_DISCLOSURE_TEXT].filter(Boolean);
      const description = descParts.join("\n\n");
      const pubDate = new Date(ep.deliveredAt ?? ep.createdAt).toUTCString();
      const itunesEpType = ep.episodeType === "preseason_pilot" ? "trailer" : "full";
      const seasonNum = seasonNumMap.get(ep.seasonYear) ?? 1;
      const epNum = episodeNumById.get(ep.id);

      const lines = [
        "    <item>",
        "      <title>" + escapeXml(title) + "</title>",
        "      <description>" + escapeXml(description) + "</description>",
        "      <pubDate>" + escapeXml(pubDate) + "</pubDate>",
        '      <guid isPermaLink="false">' + escapeXml("chaos-blitz-room:" + ep.id) + "</guid>",
        '      <enclosure url="' +
          escapeXml(blitzAudioDisplayUrl(ep, { absolute: true, appUrl: baseUrl })!) +
          '" length="' +
          String(Math.max(0, ep.audioBytes ?? 0)) +
          '" type="audio/mpeg" />',
        "      <itunes:duration>" + formatItunesDuration(ep.durationSec) + "</itunes:duration>",
        "      <itunes:episodeType>" + itunesEpType + "</itunes:episodeType>",
        "      <itunes:season>" + seasonNum + "</itunes:season>",
      ];
      if (epNum !== undefined) {
        lines.push("      <itunes:episode>" + epNum + "</itunes:episode>");
      }
      lines.push('      <itunes:image href="' + escapeXml(coverUrl) + '" />');
      lines.push("    </item>");
      return lines.join("\n");
    })
    .join("\n");

  const ownerXml = ownerEmail
    ? [
        "    <itunes:owner>",
        "      <itunes:name>" + escapeXml(author) + "</itunes:name>",
        "      <itunes:email>" + escapeXml(ownerEmail) + "</itunes:email>",
        "    </itunes:owner>",
      ].join("\n")
    : "";

  const headerLines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">',
    "  <channel>",
    "    <title>The Chaos Blitz Room</title>",
    "    <link>" + escapeXml(archiveUrl) + "</link>",
    "    <description>" + escapeXml(channelDescription) + "</description>",
    "    <language>en-us</language>",
    "    <itunes:author>" + escapeXml(author) + "</itunes:author>",
  ];
  if (ownerXml) headerLines.push(ownerXml);
  headerLines.push(
    '    <itunes:image href="' + escapeXml(coverUrl) + '" />',
    '    <itunes:category text="Sports">',
    '      <itunes:category text="Football" />',
    "    </itunes:category>",
    "    <itunes:explicit>false</itunes:explicit>",
    "    <itunes:type>episodic</itunes:type>",
  );
  if (options.unlisted) {
    headerLines.push("    <itunes:block>yes</itunes:block>");
  }
  if (itemsXml) headerLines.push(itemsXml);
  headerLines.push("  </channel>", "</rss>");

  return headerLines.join("\n");
}
