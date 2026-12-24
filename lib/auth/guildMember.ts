import { isCommissionerChecksConfigured } from "./discordOAuth";

export type GuildMemberLookupResult =
  | {
      status: "member";
      roles: string[];
      nick?: string | null;
      user?: {
        id: string;
        username: string;
        global_name?: string | null;
      };
    }
  | { status: "not_member" }
  | { status: "unknown" };

interface CacheEntry {
  result: GuildMemberLookupResult;
  expiresAtMs: number;
}

const DISPLAY_CACHE_TTL_MS = 5 * 60 * 1000;
const memberCache = new Map<string, CacheEntry>();

export function clearGuildMemberCache(): void {
  memberCache.clear();
}

export async function lookupGuildMember(
  userId: string,
  options: {
    live?: boolean;
    env?: NodeJS.ProcessEnv;
    fetchImpl?: typeof fetch;
    nowMs?: number;
  } = {},
): Promise<GuildMemberLookupResult> {
  const env = options.env ?? process.env;
  const botToken = env.DISCORD_BOT_TOKEN?.trim();
  const guildId = env.DISCORD_GUILD_ID?.trim();
  if (!botToken || !guildId) {
    return { status: "unknown" };
  }

  const nowMs = options.nowMs ?? Date.now();
  const cacheKey = `${guildId}:${userId}`;

  if (!options.live) {
    const cached = memberCache.get(cacheKey);
    if (cached && cached.expiresAtMs > nowMs) {
      return cached.result;
    }
  }

  const fetchFn = options.fetchImpl ?? fetch;
  try {
    const response = await fetchFn(
      `https://discord.com/api/v10/guilds/${encodeURIComponent(guildId)}/members/${encodeURIComponent(userId)}`,
      {
        method: "GET",
        headers: {
          Authorization: `Bot ${botToken}`,
        },
        signal: AbortSignal.timeout(5000),
        cache: "no-store",
      },
    );

    if (response.status === 404) {
      const result: GuildMemberLookupResult = { status: "not_member" };
      memberCache.set(cacheKey, { result, expiresAtMs: nowMs + DISPLAY_CACHE_TTL_MS });
      return result;
    }

    if (!response.ok) {
      return { status: "unknown" };
    }

    const data = (await response.json()) as {
      roles?: unknown;
      nick?: unknown;
      user?: { id?: unknown; username?: unknown; global_name?: unknown };
    };
    const roles = Array.isArray(data?.roles)
      ? data.roles.filter((r): r is string => typeof r === "string")
      : [];
    const user =
      data?.user && typeof data.user.id === "string" && typeof data.user.username === "string"
        ? {
            id: data.user.id,
            username: data.user.username,
            global_name:
              typeof data.user.global_name === "string" ? data.user.global_name : null,
          }
        : undefined;

    const result: GuildMemberLookupResult = {
      status: "member",
      roles,
      nick: typeof data?.nick === "string" ? data.nick : null,
      user,
    };
    memberCache.set(cacheKey, { result, expiresAtMs: nowMs + DISPLAY_CACHE_TTL_MS });
    return result;
  } catch {
    return { status: "unknown" };
  }
}

/**
 * Strict role-only commissioner check for the website.
 * Explicitly forbids ManageGuild, Administrator, or guild owner fallbacks.
 */
export function hasCommissionerRoleStrict(
  lookup: GuildMemberLookupResult,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (!isCommissionerChecksConfigured(env)) return false;
  if (lookup.status !== "member") return false;
  const roleId = env.DISCORD_COMMISSIONER_ROLE_ID?.trim();
  if (!roleId) return false;
  return lookup.roles.includes(roleId);
}
