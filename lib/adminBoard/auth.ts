import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { hasSupabaseServiceCredentials } from "@/lib/supabase/service";

export const ADMIN_BOARD_COOKIE_NAME = "chaos_admin_board";
export const ADMIN_BOARD_SESSION_MAX_AGE_SECONDS = 604800;
export const LOGIN_MAX_FAILED_ATTEMPTS = 5;
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const FAILED_LOGIN_DELAY_MS = 300;

export const STEALTH_HEADERS: Readonly<Record<string, string>> = {
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  "Cache-Control": "no-store, private",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
};

export interface BoardEnvConfig {
  password: string;
  sessionSecret: string;
  apiToken: string | null;
  webhookUrl: string | null;
  webhookSecret: string | null;
}

export function getBoardEnvConfig(
  env: NodeJS.ProcessEnv = process.env,
  hasSupabase: () => boolean = hasSupabaseServiceCredentials,
): BoardEnvConfig | null {
  const password = env.ADMIN_BOARD_PASSWORD?.trim() ?? "";
  const sessionSecret = env.ADMIN_BOARD_SESSION_SECRET?.trim() ?? "";
  if (!password || !sessionSecret || !hasSupabase()) {
    return null;
  }

  const apiToken = env.ADMIN_BOARD_API_TOKEN?.trim() || null;
  const webhookUrl = env.ENGINEERING_BOARD_WEBHOOK_URL?.trim() || null;
  const webhookSecret = env.ENGINEERING_BOARD_WEBHOOK_SECRET?.trim() || null;

  return {
    password,
    sessionSecret,
    apiToken,
    webhookUrl,
    webhookSecret,
  };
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

export function verifyBoardPassword(submitted: string, expected: string): boolean {
  if (!submitted || !expected) return false;
  return timingSafeStringEqual(submitted, expected);
}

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

export function signSessionToken(
  sessionSecret: string,
  expSeconds: number,
): string {
  const payload = `v1.${Math.floor(expSeconds)}`;
  const sig = createHmac("sha256", sessionSecret)
    .update(payload, "utf8")
    .digest("base64url");
  return `${payload}.${sig}`;
}

export function verifySessionToken(
  token: string | null | undefined,
  sessionSecret: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): boolean {
  if (!token || !sessionSecret) return false;
  const parts = token.split(".");
  if (parts.length !== 3) return false;

  const [version, expStr, providedSig] = parts;
  if (version !== "v1") return false;
  if (!/^\d+$/.test(expStr)) return false;

  const exp = Number.parseInt(expStr, 10);
  if (!Number.isSafeInteger(exp) || exp <= nowSeconds) return false;
  if (!providedSig) return false;

  const expectedSig = createHmac("sha256", sessionSecret)
    .update(`v1.${expStr}`, "utf8")
    .digest("base64url");

  const bufA = Buffer.from(providedSig, "utf8");
  const bufB = Buffer.from(expectedSig, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function buildSessionCookieHeader(
  token: string,
  isProduction: boolean = process.env.NODE_ENV === "production",
): string {
  const parts = [
    `${ADMIN_BOARD_COOKIE_NAME}=${token}`,
    "HttpOnly",
    "SameSite=Lax",
    "Path=/",
    `Max-Age=${ADMIN_BOARD_SESSION_MAX_AGE_SECONDS}`,
  ];
  if (isProduction) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

export function buildLogoutCookieHeader(
  isProduction: boolean = process.env.NODE_ENV === "production",
): string {
  const parts = [
    `${ADMIN_BOARD_COOKIE_NAME}=`,
    "HttpOnly",
    "SameSite=Lax",
    "Path=/",
    "Max-Age=0",
  ];
  if (isProduction) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

export function parseCookieValue(
  cookieHeader: string | null | undefined,
  cookieName: string = ADMIN_BOARD_COOKIE_NAME,
): string | null {
  if (!cookieHeader) return null;
  const pairs = cookieHeader.split(";");
  for (const pair of pairs) {
    const idx = pair.indexOf("=");
    if (idx === -1) continue;
    const name = pair.slice(0, idx).trim();
    if (name === cookieName) {
      return pair.slice(idx + 1).trim();
    }
  }
  return null;
}

export interface RateLimitCheck {
  limited: boolean;
  retryAfterSeconds: number;
  remaining: number;
}

export interface LoginRateLimiter {
  check(ip: string): RateLimitCheck;
  recordFailure(ip: string): RateLimitCheck;
  clear(ip: string): void;
}

export function createLoginRateLimiter(options?: {
  maxAttempts?: number;
  windowMs?: number;
  now?: () => number;
}): LoginRateLimiter {
  const maxAttempts = options?.maxAttempts ?? LOGIN_MAX_FAILED_ATTEMPTS;
  const windowMs = options?.windowMs ?? LOGIN_WINDOW_MS;
  const now = options?.now ?? (() => Date.now());
  const attemptsByIp = new Map<string, number[]>();

  function prune(ip: string, currentMs: number): number[] {
    const existing = attemptsByIp.get(ip);
    if (!existing || existing.length === 0) return [];
    const cutoff = currentMs - windowMs;
    const recent = existing.filter((ts) => ts > cutoff);
    if (recent.length === 0) {
      attemptsByIp.delete(ip);
    } else if (recent.length !== existing.length) {
      attemptsByIp.set(ip, recent);
    }
    return recent;
  }

  function buildResult(recent: number[], currentMs: number): RateLimitCheck {
    if (recent.length >= maxAttempts) {
      const oldest = recent[0];
      const retryAfterMs = Math.max(1000, oldest + windowMs - currentMs);
      return {
        limited: true,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
        remaining: 0,
      };
    }
    return {
      limited: false,
      retryAfterSeconds: 0,
      remaining: Math.max(0, maxAttempts - recent.length),
    };
  }

  return {
    check(ip: string): RateLimitCheck {
      const currentMs = now();
      const recent = prune(ip, currentMs);
      return buildResult(recent, currentMs);
    },
    recordFailure(ip: string): RateLimitCheck {
      const currentMs = now();
      const recent = prune(ip, currentMs);
      recent.push(currentMs);
      attemptsByIp.set(ip, recent);
      return buildResult(recent, currentMs);
    },
    clear(ip: string): void {
      attemptsByIp.delete(ip);
    },
  };
}

const globalForRateLimiter = globalThis as typeof globalThis & {
  adminBoardLoginLimiter?: LoginRateLimiter;
};

export function getSharedLoginRateLimiter(): LoginRateLimiter {
  if (!globalForRateLimiter.adminBoardLoginLimiter) {
    globalForRateLimiter.adminBoardLoginLimiter = createLoginRateLimiter();
  }
  return globalForRateLimiter.adminBoardLoginLimiter;
}

export function extractClientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  return "unknown";
}

export function isSameOriginRequest(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;

  let originHost: string;
  try {
    originHost = new URL(origin).host.toLowerCase();
  } catch {
    return false;
  }

  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const hostHeader = forwardedHost || request.headers.get("host")?.trim();
  if (hostHeader) {
    return originHost === hostHeader.toLowerCase();
  }

  try {
    const requestHost = new URL(request.url).host.toLowerCase();
    return originHost === requestHost;
  } catch {
    return false;
  }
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
  | { ok: true; kind: "cookie" | "bearer"; config: BoardEnvConfig }
  | { ok: false; response: NextResponse };

export interface RequireBoardAuthOptions {
  allowBearer?: boolean;
  mutating?: boolean;
  env?: NodeJS.ProcessEnv;
  hasSupabase?: () => boolean;
  nowSeconds?: number;
}

export function requireBoardAuth(
  request: Request,
  options: RequireBoardAuthOptions = {},
): BoardAuthResult {
  const config = getBoardEnvConfig(options.env, options.hasSupabase);
  if (!config) {
    return { ok: false, response: unavailableResponse() };
  }

  const allowBearer = options.allowBearer ?? true;
  const authHeader = request.headers.get("authorization");
  if (allowBearer && authHeader && verifyBearerToken(authHeader, config.apiToken)) {
    return { ok: true, kind: "bearer", config };
  }

  const cookieToken = parseCookieValue(request.headers.get("cookie"));
  if (verifySessionToken(cookieToken, config.sessionSecret, options.nowSeconds)) {
    if (options.mutating && !isSameOriginRequest(request)) {
      return {
        ok: false,
        response: adminJson({ error: "Cross-origin request rejected" }, { status: 403 }),
      };
    }
    return { ok: true, kind: "cookie", config };
  }

  return {
    ok: false,
    response: adminJson({ error: "Unauthorized" }, { status: 401 }),
  };
}
