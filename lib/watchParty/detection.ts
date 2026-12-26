/**
 * Automatic live detection.
 * Twitch: Helix Get Streams, needs TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET.
 * YouTube: disabled by default (Data API search burns 100 quota units per call).
 * Opt in explicitly with WATCH_YOUTUBE_DETECTION=on alongside YOUTUBE_API_KEY.
 * Kick: public channel endpoint, no credentials needed.
 * Without credentials, coaches use the manual Go Live button instead.
 */

export interface DetectionAvailability {
  twitch: boolean;
  youtube: boolean;
  kick: boolean;
}

export function isYoutubeDetectionEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const flag = env.WATCH_YOUTUBE_DETECTION?.trim().toLowerCase();
  return flag === "on" || flag === "true" || flag === "1";
}

export function detectionAvailability(env: NodeJS.ProcessEnv = process.env): DetectionAvailability {
  return {
    twitch: Boolean(env.TWITCH_CLIENT_ID?.trim() && env.TWITCH_CLIENT_SECRET?.trim()),
    youtube: Boolean(env.YOUTUBE_API_KEY?.trim()) && isYoutubeDetectionEnabled(env),
    kick: env.WATCH_KICK_DETECTION?.trim().toLowerCase() !== "off",
  };
}

export interface DetectedStream {
  live: boolean;
  title?: string;
}

type FetchLike = typeof fetch;

const globalForTwitch = globalThis as typeof globalThis & {
  twitchAppToken?: { token: string; expiresAtMs: number };
};

async function getTwitchAppToken(env: NodeJS.ProcessEnv, fetchImpl: FetchLike): Promise<string | null> {
  const cached = globalForTwitch.twitchAppToken;
  if (cached && cached.expiresAtMs > Date.now() + 60_000) return cached.token;
  const id = env.TWITCH_CLIENT_ID?.trim();
  const secret = env.TWITCH_CLIENT_SECRET?.trim();
  if (!id || !secret) return null;
  const body = new URLSearchParams({ client_id: id, client_secret: secret, grant_type: "client_credentials" });
  const res = await fetchImpl("https://id.twitch.tv/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!res.ok) return null;
  const json = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!json.access_token) return null;
  globalForTwitch.twitchAppToken = {
    token: json.access_token,
    expiresAtMs: Date.now() + Math.max(60, json.expires_in ?? 3600) * 1000,
  };
  return json.access_token;
}

/** Returns a map of lowercase login to live status, or null when detection is unavailable. */
export async function detectTwitchLive(
  logins: readonly string[],
  options: { env?: NodeJS.ProcessEnv; fetchImpl?: FetchLike } = {},
): Promise<Map<string, DetectedStream> | null> {
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? fetch;
  if (logins.length === 0) return new Map();
  if (!detectionAvailability(env).twitch) return null;
  try {
    const token = await getTwitchAppToken(env, fetchImpl);
    if (!token) return null;
    const params = new URLSearchParams();
    for (const login of logins.slice(0, 100)) params.append("user_login", login.toLowerCase());
    const res = await fetchImpl("https://api.twitch.tv/helix/streams?" + params.toString(), {
      headers: { Authorization: "Bearer " + token, "Client-Id": env.TWITCH_CLIENT_ID!.trim() },
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { data?: Array<{ user_login?: string; type?: string; title?: string }> };
    const out = new Map<string, DetectedStream>();
    for (const login of logins) out.set(login.toLowerCase(), { live: false });
    for (const stream of json.data ?? []) {
      if (stream.user_login && (stream.type ?? "live") === "live") {
        out.set(stream.user_login.toLowerCase(), { live: true, title: stream.title });
      }
    }
    return out;
  } catch {
    return null;
  }
}

export async function detectYoutubeLive(
  channelId: string,
  options: { env?: NodeJS.ProcessEnv; fetchImpl?: FetchLike } = {},
): Promise<DetectedStream | null> {
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? fetch;
  if (!detectionAvailability(env).youtube) return null;
  try {
    const params = new URLSearchParams({
      part: "snippet",
      channelId,
      eventType: "live",
      type: "video",
      maxResults: "1",
      key: env.YOUTUBE_API_KEY!.trim(),
    });
    const res = await fetchImpl("https://www.googleapis.com/youtube/v3/search?" + params.toString());
    if (!res.ok) return null;
    const json = (await res.json()) as { items?: Array<{ snippet?: { title?: string; liveBroadcastContent?: string } }> };
    const item = json.items?.[0];
    return item ? { live: true, title: item.snippet?.title } : { live: false };
  } catch {
    return null;
  }
}

export async function detectKickLive(
  slug: string,
  options: { env?: NodeJS.ProcessEnv; fetchImpl?: FetchLike } = {},
): Promise<DetectedStream | null> {
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? fetch;
  if (!detectionAvailability(env).kick) return null;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6_000);
    const res = await fetchImpl("https://kick.com/api/v2/channels/" + encodeURIComponent(slug.toLowerCase()), {
      headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0 (Chaos Dynasty Watch Party)" },
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));
    if (!res.ok) return null;
    const json = (await res.json()) as { livestream?: { is_live?: boolean; session_title?: string } | null };
    if (json.livestream && typeof json.livestream === "object") {
      return { live: json.livestream.is_live !== false, title: json.livestream.session_title };
    }
    return { live: false };
  } catch {
    return null;
  }
}

/** Best effort: find a YouTube channel id (UC...) from a public channel or handle page. */
export async function resolveYoutubeChannelId(
  channelUrl: string,
  fetchImpl: FetchLike = fetch,
): Promise<string | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6_000);
    const res = await fetchImpl(channelUrl, {
      headers: { "User-Agent": "Mozilla/5.0", "Accept-Language": "en-US" },
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));
    if (!res.ok) return null;
    const html = await res.text();
    const match =
      html.match(/"externalId":"(UC[\w-]{22})"/) ??
      html.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/channel\/(UC[\w-]{22})"/) ??
      html.match(/channel\/(UC[\w-]{22})/);
    return match?.[1] ?? null;
  } catch {
    return null;
  }
}
