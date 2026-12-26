/**
 * Stream channel parsing and embed URL building for PvP streams and Watch Parties.
 * Pure functions, safe to use on the server and in tests.
 */

export type StreamPlatform = "twitch" | "youtube" | "kick";

export const STREAM_PLATFORMS: readonly StreamPlatform[] = ["twitch", "youtube", "kick"];

export const PLATFORM_LABELS: Record<StreamPlatform, string> = {
  twitch: "Twitch",
  youtube: "YouTube",
  kick: "Kick",
};

export const DEFAULT_EMBED_PARENTS: readonly string[] = [
  "chaos-dynasty-pipeline-production.up.railway.app",
  "localhost",
];

export interface ParsedChannel {
  platform: StreamPlatform;
  /** Channel login or handle, without a leading @. */
  handle: string;
  url: string;
  /** YouTube channel id (UC...) when the link includes one. */
  youtubeChannelId?: string;
}

export interface ParsedVod {
  platform: StreamPlatform;
  url: string;
  /** Twitch video id, YouTube video id, or Kick video id when present. */
  videoId?: string;
  /** Kick channel slug, needed for Kick video embeds. */
  kickChannel?: string;
}

const TWITCH_RESERVED = new Set([
  "videos",
  "directory",
  "settings",
  "subscriptions",
  "inventory",
  "wallet",
  "drops",
  "p",
  "downloads",
  "jobs",
  "turbo",
  "store",
]);

function stripInput(raw: string): string {
  return raw.trim().replace(/^<|>$/g, "");
}

function withProtocol(raw: string): string {
  if (/^https?:\/\//i.test(raw)) return raw;
  return "https://" + raw;
}

function safeUrl(raw: string): URL | null {
  try {
    return new URL(withProtocol(raw));
  } catch {
    return null;
  }
}

function hostOf(url: URL): string {
  return url.hostname.toLowerCase().replace(/^(www|m)\./, "");
}

export function isStreamPlatform(value: unknown): value is StreamPlatform {
  return value === "twitch" || value === "youtube" || value === "kick";
}

function validTwitchLogin(handle: string): boolean {
  return /^[a-z0-9_]{3,25}$/.test(handle) && !TWITCH_RESERVED.has(handle);
}

function validKickSlug(handle: string): boolean {
  return /^[a-z0-9_-]{2,40}$/.test(handle);
}

function validYoutubeHandle(handle: string): boolean {
  return /^[\p{L}\p{N}._-]{2,60}$/u.test(handle);
}

/**
 * Parse a channel link or bare handle. When the input is a bare handle, the
 * platform hint decides which service it belongs to.
 */
export function parseChannelInput(
  raw: unknown,
  platformHint?: unknown,
): ParsedChannel | { error: string } {
  if (typeof raw !== "string" || !stripInput(raw)) {
    return { error: "Enter a channel link or name." };
  }
  const input = stripInput(raw);
  const looksLikeUrl = /^(https?:\/\/)?([a-z0-9-]+\.)+(tv|com|be)\//i.test(input) || /^(https?:\/\/)?(www\.)?(twitch\.tv|youtube\.com|kick\.com)\b/i.test(input);

  if (looksLikeUrl) {
    const url = safeUrl(input);
    if (!url) return { error: "That link could not be read." };
    const host = hostOf(url);
    const parts = url.pathname.split("/").filter(Boolean);

    if (host === "twitch.tv") {
      const handle = (parts[0] ?? "").toLowerCase();
      if (!validTwitchLogin(handle)) return { error: "That Twitch link does not point to a channel." };
      return { platform: "twitch", handle, url: "https://www.twitch.tv/" + handle };
    }

    if (host === "youtube.com" || host === "youtu.be") {
      if (parts[0]?.startsWith("@")) {
        const handle = parts[0].slice(1);
        if (!validYoutubeHandle(handle)) return { error: "That YouTube link does not point to a channel." };
        return { platform: "youtube", handle, url: "https://www.youtube.com/@" + handle };
      }
      if (parts[0] === "channel" && parts[1] && /^UC[\w-]{20,24}$/.test(parts[1])) {
        return {
          platform: "youtube",
          handle: parts[1],
          url: "https://www.youtube.com/channel/" + parts[1],
          youtubeChannelId: parts[1],
        };
      }
      if ((parts[0] === "c" || parts[0] === "user") && parts[1] && validYoutubeHandle(parts[1])) {
        return { platform: "youtube", handle: parts[1], url: "https://www.youtube.com/" + parts[0] + "/" + parts[1] };
      }
      return { error: "Use your YouTube channel link, like youtube.com/@yourname." };
    }

    if (host === "kick.com") {
      const handle = (parts[0] ?? "").toLowerCase();
      if (!validKickSlug(handle)) return { error: "That Kick link does not point to a channel." };
      return { platform: "kick", handle, url: "https://kick.com/" + handle };
    }

    return { error: "Only Twitch, YouTube and Kick channels are supported." };
  }

  if (!isStreamPlatform(platformHint)) {
    return { error: "Pick Twitch, YouTube or Kick for a channel name." };
  }
  const bare = input.replace(/^@/, "");
  if (platformHint === "twitch") {
    const handle = bare.toLowerCase();
    if (!validTwitchLogin(handle)) return { error: "That Twitch channel name is not valid." };
    return { platform: "twitch", handle, url: "https://www.twitch.tv/" + handle };
  }
  if (platformHint === "kick") {
    const handle = bare.toLowerCase();
    if (!validKickSlug(handle)) return { error: "That Kick channel name is not valid." };
    return { platform: "kick", handle, url: "https://kick.com/" + handle };
  }
  if (/^UC[\w-]{20,24}$/.test(bare)) {
    return {
      platform: "youtube",
      handle: bare,
      url: "https://www.youtube.com/channel/" + bare,
      youtubeChannelId: bare,
    };
  }
  if (!validYoutubeHandle(bare)) return { error: "That YouTube channel name is not valid." };
  return { platform: "youtube", handle: bare, url: "https://www.youtube.com/@" + bare };
}

/** Parse a recorded game (VOD) link. */
export function parseVodInput(raw: unknown): ParsedVod | { error: string } {
  if (typeof raw !== "string" || !stripInput(raw)) return { error: "Paste a video link." };
  const url = safeUrl(stripInput(raw));
  if (!url) return { error: "That link could not be read." };
  const host = hostOf(url);
  const parts = url.pathname.split("/").filter(Boolean);

  if (host === "twitch.tv") {
    const idx = parts[0] === "videos" ? 1 : parts[1] === "v" ? 2 : -1;
    const id = idx > 0 ? parts[idx] : undefined;
    if (!id || !/^\d{5,15}$/.test(id)) return { error: "Use a Twitch video link, like twitch.tv/videos/123456." };
    return { platform: "twitch", url: "https://www.twitch.tv/videos/" + id, videoId: id };
  }

  if (host === "youtu.be") {
    const id = parts[0];
    if (!id || !/^[\w-]{11}$/.test(id)) return { error: "That YouTube video link is not valid." };
    return { platform: "youtube", url: "https://www.youtube.com/watch?v=" + id, videoId: id };
  }

  if (host === "youtube.com") {
    let id: string | undefined;
    if (parts[0] === "watch") id = url.searchParams.get("v") ?? undefined;
    else if (parts[0] === "live" || parts[0] === "shorts" || parts[0] === "embed") id = parts[1];
    if (!id || !/^[\w-]{11}$/.test(id)) return { error: "Use a YouTube video link, like youtube.com/watch?v=..." };
    return { platform: "youtube", url: "https://www.youtube.com/watch?v=" + id, videoId: id };
  }

  if (host === "kick.com") {
    const channel = (parts[0] ?? "").toLowerCase();
    if (!validKickSlug(channel)) return { error: "That Kick link is not valid." };
    const videoId = parts[1] === "videos" ? parts[2] : undefined;
    return {
      platform: "kick",
      url: videoId ? "https://kick.com/" + channel + "/videos/" + videoId : "https://kick.com/" + channel,
      videoId,
      kickChannel: channel,
    };
  }

  return { error: "Only Twitch, YouTube and Kick videos are supported." };
}

/** Normalize a host for the Twitch parent parameter: no protocol, no port, no path. */
export function normalizeEmbedParent(host: string | null | undefined): string | null {
  if (!host) return null;
  let value = host.trim().toLowerCase();
  value = value.replace(/^https?:\/\//, "");
  value = value.split("/")[0] ?? "";
  value = value.split(":")[0] ?? "";
  if (!/^[a-z0-9.-]+$/.test(value)) return null;
  return value;
}

export function embedParents(requestHost?: string | null, extra: readonly string[] = []): string[] {
  const out: string[] = [];
  for (const candidate of [requestHost, ...extra, ...DEFAULT_EMBED_PARENTS]) {
    const normalized = normalizeEmbedParent(candidate);
    if (normalized && !out.includes(normalized)) out.push(normalized);
  }
  return out;
}

function twitchParentQuery(parents: readonly string[]): string {
  const list = parents.length > 0 ? parents : DEFAULT_EMBED_PARENTS;
  return list.map((p) => "parent=" + encodeURIComponent(p)).join("&");
}

export interface EmbedTarget {
  platform: StreamPlatform;
  handle: string;
  youtubeChannelId?: string | null;
}

/**
 * Build the embeddable player URL for a live channel.
 * Returns null when the platform cannot embed this channel (YouTube without a channel id).
 */
export function buildLiveEmbedUrl(target: EmbedTarget, parents: readonly string[]): string | null {
  if (target.platform === "twitch") {
    return (
      "https://player.twitch.tv/?channel=" +
      encodeURIComponent(target.handle.toLowerCase()) +
      "&" +
      twitchParentQuery(parents) +
      "&autoplay=false"
    );
  }
  if (target.platform === "kick") {
    return "https://player.kick.com/" + encodeURIComponent(target.handle.toLowerCase()) + "?autoplay=false";
  }
  const channelId = target.youtubeChannelId ?? (/^UC[\w-]{20,24}$/.test(target.handle) ? target.handle : null);
  if (!channelId) return null;
  return "https://www.youtube.com/embed/live_stream?channel=" + encodeURIComponent(channelId) + "&autoplay=0";
}

export function buildVodEmbedUrl(
  vod: { platform: StreamPlatform; videoId?: string | null; kickChannel?: string | null },
  parents: readonly string[],
): string | null {
  if (!vod.videoId) return null;
  if (vod.platform === "twitch") {
    return "https://player.twitch.tv/?video=" + encodeURIComponent(vod.videoId) + "&" + twitchParentQuery(parents) + "&autoplay=false";
  }
  if (vod.platform === "youtube") {
    return "https://www.youtube.com/embed/" + encodeURIComponent(vod.videoId);
  }
  return null;
}

export function channelPageUrl(platform: StreamPlatform, handle: string): string {
  if (platform === "twitch") return "https://www.twitch.tv/" + handle;
  if (platform === "kick") return "https://kick.com/" + handle;
  if (/^UC[\w-]{20,24}$/.test(handle)) return "https://www.youtube.com/channel/" + handle;
  return "https://www.youtube.com/@" + handle;
}
