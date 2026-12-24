import { isCommissionerChecksConfigured } from "./discordOAuth";
import {
  hasCommissionerRoleStrict,
  lookupGuildMember,
  type GuildMemberLookupResult,
} from "./guildMember";
import {
  DISCORD_SESSION_COOKIE_NAME,
  extractCookieValue,
  verifySameOrigin,
  verifySessionCookie,
} from "./session";

export type RequireCommissionerResult =
  | { ok: true; discordUserId: string }
  | { ok: false; status: 401 | 403 | 503; error: string };

export interface RequireCommissionerOptions {
  requireSameOrigin?: boolean;
  env?: NodeJS.ProcessEnv;
  lookupMember?: (userId: string) => Promise<GuildMemberLookupResult>;
  nowSec?: number;
}

const MUTATING_METHODS = new Set(["POST", "PATCH", "PUT", "DELETE"]);

export async function requireCommissioner(
  request: Request,
  options: RequireCommissionerOptions = {},
): Promise<RequireCommissionerResult> {
  const env = options.env ?? process.env;

  if (!isCommissionerChecksConfigured(env)) {
    return { ok: false, status: 503, error: "Commissioner controls are not available." };
  }

  const rawCookie = extractCookieValue(
    request.headers.get("cookie"),
    DISCORD_SESSION_COOKIE_NAME,
  );
  const session = verifySessionCookie(rawCookie, env.DISCORD_SESSION_SECRET, options.nowSec);
  if (!session) {
    return { ok: false, status: 401, error: "Sign in with Discord is required." };
  }

  const needsSameOrigin =
    options.requireSameOrigin ?? MUTATING_METHODS.has(request.method.toUpperCase());
  if (needsSameOrigin && !verifySameOrigin(request)) {
    return { ok: false, status: 403, error: "Invalid request origin." };
  }

  const lookupFn =
    options.lookupMember ?? ((uid) => lookupGuildMember(uid, { live: true, env }));
  const lookup = await lookupFn(session.uid);
  if (lookup.status === "unknown") {
    return { ok: false, status: 503, error: "Could not verify Discord role, try again." };
  }

  if (!hasCommissionerRoleStrict(lookup, env)) {
    return { ok: false, status: 403, error: "Commissioner role is required." };
  }

  return { ok: true, discordUserId: session.uid };
}
