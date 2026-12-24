import * as crypto from "node:crypto";

export const DISCORD_SESSION_COOKIE_NAME = "chaos_discord_session";
export const DISCORD_SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;

const SESSION_VERSION = "v1";
const DISCORD_SNOWFLAKE_RE = /^\d{5,25}$/;

export interface DiscordSessionPayload {
  uid: string;
  iat: number;
  exp: number;
}

export interface CookieOptions {
  httpOnly: boolean;
  secure: boolean;
  sameSite: "lax";
  path: string;
  maxAge: number;
}

function signMessage(secret: string, message: string): string {
  return crypto.createHmac("sha256", secret).update(message, "utf8").digest("base64url");
}

function safeEqualStrings(expected: string, actual: string): boolean {
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(actual, "utf8");
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(a, b);
}

export function isValidDiscordUserId(value: unknown): value is string {
  return typeof value === "string" && DISCORD_SNOWFLAKE_RE.test(value);
}

export function signSessionCookie(
  uid: string,
  secret: string,
  nowSec: number = Math.floor(Date.now() / 1000),
): string {
  if (!isValidDiscordUserId(uid)) {
    throw new Error("Invalid Discord user id.");
  }
  if (!secret || secret.trim().length === 0) {
    throw new Error("Missing session secret.");
  }
  const payload: DiscordSessionPayload = {
    uid,
    iat: Math.floor(nowSec),
    exp: Math.floor(nowSec) + DISCORD_SESSION_TTL_SECONDS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const body = `${SESSION_VERSION}.${encoded}`;
  const sig = signMessage(secret, body);
  return `${body}.${sig}`;
}

export function verifySessionCookie(
  cookieValue: string | undefined | null,
  secret: string | undefined | null,
  nowSec: number = Math.floor(Date.now() / 1000),
): DiscordSessionPayload | null {
  if (!cookieValue || !secret || secret.trim().length === 0) return null;
  const parts = cookieValue.split(".");
  if (parts.length !== 3) return null;
  const [version, encoded, sig] = parts;
  if (version !== SESSION_VERSION || !encoded || !sig) return null;

  const expectedSig = signMessage(secret, `${version}.${encoded}`);
  if (!safeEqualStrings(expectedSig, sig)) return null;

  let parsed: unknown;
  try {
    const json = Buffer.from(encoded, "base64url").toString("utf8");
    parsed = JSON.parse(json);
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== "object") return null;
  const candidate = parsed as Record<string, unknown>;
  const uid = candidate.uid;
  const iat = candidate.iat;
  const exp = candidate.exp;

  if (!isValidDiscordUserId(uid)) return null;
  if (typeof iat !== "number" || !Number.isFinite(iat)) return null;
  if (typeof exp !== "number" || !Number.isFinite(exp)) return null;
  if (exp <= nowSec) return null;

  return { uid, iat, exp };
}

export function buildSessionCookieAttributes(
  maxAge: number = DISCORD_SESSION_TTL_SECONDS,
  isProduction: boolean = process.env.NODE_ENV === "production",
): CookieOptions {
  return {
    httpOnly: true,
    secure: isProduction,
    sameSite: "lax",
    path: "/",
    maxAge,
  };
}

export function extractCookieValue(cookieHeader: string | null | undefined, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  const segments = cookieHeader.split(";");
  for (const segment of segments) {
    const eq = segment.indexOf("=");
    if (eq === -1) continue;
    const key = segment.slice(0, eq).trim();
    if (key === name) {
      return segment.slice(eq + 1).trim();
    }
  }
  return undefined;
}

export function verifySameOrigin(request: Request): boolean {
  const secFetchSite = request.headers.get("sec-fetch-site");
  if (secFetchSite && secFetchSite.toLowerCase() !== "same-origin") {
    return false;
  }

  const origin = request.headers.get("origin");
  if (!origin) return false;

  const forwardedHost = request.headers.get("x-forwarded-host");
  const rawHost = (forwardedHost ? forwardedHost.split(",")[0] : request.headers.get("host"))?.trim();
  if (!rawHost) return false;

  let originHost: string;
  try {
    originHost = new URL(origin).host.toLowerCase();
  } catch {
    return false;
  }

  return originHost === rawHost.toLowerCase();
}
