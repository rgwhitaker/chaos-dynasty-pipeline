import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { isCommissionerChecksConfigured } from "@/lib/auth/discordOAuth";
import {
  hasCommissionerRoleStrict,
  lookupGuildMember,
  type GuildMemberLookupResult,
} from "@/lib/auth/guildMember";
import {
  DISCORD_SESSION_COOKIE_NAME,
  extractCookieValue,
  verifySameOrigin,
  verifySessionCookie,
} from "@/lib/auth/session";
import { hasSupabaseServiceCredentials } from "@/lib/supabase/service";

export const STEALTH_HEADERS: Readonly<Record<string, string>> = {
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  "Cache-Control": "no-store, private",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
};

export interface BoardEnvConfig {
  apiToken: string | null;
  webhookUrl: string | null;
  webhookSecret: string | null;
}

/**
 * The board is available only when Discord login, commissioner role checks,
 * and Supabase service credentials are all configured. There is no password.
 */
export function getBoardEnvConfig(
  env: NodeJS.ProcessEnv = process.env,
  hasSupabase: () => boolean = hasSupabaseServiceCredentials,
): BoardEnvConfig | null {
  if (!isCommissionerChecksConfigured(env) || !hasSupabase()) {
    return null;
  }

  const apiToken = env.ADMIN_BOARD_API_TOKEN?.trim() || null;
  const webhookUrl = env.ENGINEERING_BOARD_WEBHOOK_URL?.trim() || null;
  const webhookSecret = env.ENGINEERING_BOARD_WEBHOOK_SECRET?.trim() || null;

  return { apiToken, webhookUrl, webhookSecret };
}

export function isBoardConfigured(
  env: NodeJS.ProcessEnv = process.env,
  hasSupabase: () => boolean = hasSupabaseServiceCredentials,
): boolean {
  return getBoardEnvConfig(env, hasSupabase) !== null;
}

export function timingSafeStringEqual(a: string, b: string): boolean {
  const hashA = createHash("sha256").update(a, "utf8").digest();
  const hashB = createHash("sha256").update(b, "utf8").digest();
  return timingSafeEqual(hashA, hashB);
}

/**
 * Optional machine credential for the engineering board sync script.
 * This is not a login and is never accepted from the browser UI.
 */
export function verifyBearerToken(
  authorizationHeader: string | null | undefined,
  expectedToken: string | null | undefined,
): boolean {
  if (!authorizationHeader || !expectedToken) return false;
  const match = authorizationHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return false;
  const candidate = match[1].trim();
  if (!candidate) return false;
  return timingSafeStringEqual(candidate, expectedToken);
}

export function adminJson(
  body: unknown,
  init: { status?: number; headers?: Record<string, string> } = {},
): NextResponse {
  return NextResponse.json(body, {
    status: init.status ?? 200,
    headers: {
      ...STEALTH_HEADERS,
      ...(init.headers ?? {}),
    },
  });
}

export function unavailableResponse(): NextResponse {
  return adminJson({ error: "Board unavailable" }, { status: 503 });
}

export type BoardAuthResult =
  | { ok: true; kind: "discord" | "bearer"; discordUserId: string | null; config: BoardEnvConfig }
  | { ok: false; response: NextResponse };

export interface RequireBoardAuthOptions {
  allowBearer?: boolean;
  mutating?: boolean;
  env?: NodeJS.ProcessEnv;
  hasSupabase?: () => boolean;
  lookupMember?: (userId: string) => Promise<GuildMemberLookupResult>;
  nowSeconds?: number;
}

const MUTATING_METHODS = new Set(["POST", "PATCH", "PUT", "DELETE"]);

/**
 * Strict Discord Commissioner gate for /api/admin/board/*.
 * Mirrors requireCommissioner: 503 when unconfigured or Discord cannot be
 * reached, 401 when signed out, 403 on cross-origin mutation or when the
 * signed in user lacks the strict Commissioner role. No ManageGuild,
 * Administrator, or password fallback.
 */
export async function requireBoardAuth(
  request: Request,
  options: RequireBoardAuthOptions = {},
): Promise<BoardAuthResult> {
  const env = options.env ?? process.env;
  const config = getBoardEnvConfig(env, options.hasSupabase);
  if (!config) {
    return { ok: false, response: unavailableResponse() };
  }

  const allowBearer = options.allowBearer ?? true;
  const authHeader = request.headers.get("authorization");
  if (allowBearer && authHeader && verifyBearerToken(authHeader, config.apiToken)) {
    return { ok: true, kind: "bearer", discordUserId: null, config };
  }

  const rawCookie = extractCookieValue(
    request.headers.get("cookie"),
    DISCORD_SESSION_COOKIE_NAME,
  );
  const session = verifySessionCookie(rawCookie, env.DISCORD_SESSION_SECRET, options.nowSeconds);
  if (!session) {
    return {
      ok: false,
      response: adminJson({ error: "Sign in with Discord is required" }, { status: 401 }),
    };
  }

  const mutating = options.mutating ?? MUTATING_METHODS.has(request.method.toUpperCase());
  if (mutating && !verifySameOrigin(request)) {
    return {
      ok: false,
      response: adminJson({ error: "Invalid request origin" }, { status: 403 }),
    };
  }

  const lookupFn =
    options.lookupMember ?? ((uid: string) => lookupGuildMember(uid, { live: true, env }));
  const lookup = await lookupFn(session.uid).catch(
    (): GuildMemberLookupResult => ({ status: "unknown" }),
  );
  if (lookup.status === "unknown") {
    return {
      ok: false,
      response: adminJson(
        { error: "Could not verify Discord role, try again" },
        { status: 503 },
      ),
    };
  }

  if (!hasCommissionerRoleStrict(lookup, env)) {
    return {
      ok: false,
      response: adminJson({ error: "Commissioner role is required" }, { status: 403 }),
    };
  }

  return { ok: true, kind: "discord", discordUserId: session.uid, config };
}

export type BoardPageAccess =
  | { kind: "unavailable" }
  | { kind: "signed_out" }
  | { kind: "unknown" }
  | { kind: "forbidden" }
  | { kind: "allowed"; discordUserId: string };

export interface ResolveBoardPageAccessOptions {
  env?: NodeJS.ProcessEnv;
  hasSupabase?: () => boolean;
  lookupMember?: (userId: string) => Promise<GuildMemberLookupResult>;
  nowSeconds?: number;
}

/**
 * Page level gate for /admin/board, using the same Discord session cookie and
 * live strict Commissioner role check as /commissioner.
 */
export async function resolveBoardPageAccess(
  sessionCookieValue: string | null | undefined,
  options: ResolveBoardPageAccessOptions = {},
): Promise<BoardPageAccess> {
  const env = options.env ?? process.env;
  if (!getBoardEnvConfig(env, options.hasSupabase)) {
    return { kind: "unavailable" };
  }

  const session = verifySessionCookie(
    sessionCookieValue,
    env.DISCORD_SESSION_SECRET,
    options.nowSeconds,
  );
  if (!session) {
    return { kind: "signed_out" };
  }

  const lookupFn =
    options.lookupMember ?? ((uid: string) => lookupGuildMember(uid, { live: true, env }));
  const lookup = await lookupFn(session.uid).catch(
    (): GuildMemberLookupResult => ({ status: "unknown" }),
  );
  if (lookup.status === "unknown") {
    return { kind: "unknown" };
  }
  if (!hasCommissionerRoleStrict(lookup, env)) {
    return { kind: "forbidden" };
  }
  return { kind: "allowed", discordUserId: session.uid };
}
