import * as crypto from "node:crypto";

export const DISCORD_OAUTH_STATE_COOKIE_NAME = "chaos_discord_oauth";
export const DISCORD_OAUTH_STATE_TTL_SECONDS = 60 * 10;

const STATE_VERSION = "v1";
const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F]/;

export interface DiscordOAuthStatePayload {
  s: string;
  r: string;
  exp: number;
}

export interface DiscordUserIdentity {
  id: string;
  username: string;
  global_name?: string | null;
  avatar?: string | null;
}

function nonEmpty(value: string | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function isDiscordLoginConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(
    nonEmpty(env.DISCORD_CLIENT_ID) &&
      nonEmpty(env.DISCORD_CLIENT_SECRET) &&
      nonEmpty(env.DISCORD_OAUTH_REDIRECT_URI) &&
      nonEmpty(env.DISCORD_SESSION_SECRET),
  );
}

export function isCommissionerChecksConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(
    isDiscordLoginConfigured(env) &&
      nonEmpty(env.DISCORD_BOT_TOKEN) &&
      nonEmpty(env.DISCORD_GUILD_ID) &&
      nonEmpty(env.DISCORD_COMMISSIONER_ROLE_ID),
  );
}

export function validateReturnTo(raw: string | null | undefined): string {
  if (typeof raw !== "string") return "/";
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 512) return "/";
  if (!trimmed.startsWith("/")) return "/";
  if (trimmed.startsWith("//") || trimmed.startsWith("/\\")) return "/";
  if (trimmed.includes("\\")) return "/";
  if (CONTROL_CHAR_RE.test(trimmed)) return "/";

  let parsed: URL;
  try {
    parsed = new URL(trimmed, "https://chaos.invalid");
  } catch {
    return "/";
  }

  if (parsed.origin !== "https://chaos.invalid") return "/";
  if (parsed.pathname === "/api" || parsed.pathname.startsWith("/api/")) return "/";

  const normalized = `${parsed.pathname}${parsed.search}${parsed.hash}`;
  // Reject paths that normalize to a protocol relative URL such as /..//evil.com
  if (normalized.startsWith("//")) return "/";

  return normalized;
}

export function generateOAuthState(): string {
  return crypto.randomBytes(32).toString("base64url");
}

function signStateBody(secret: string, body: string): string {
  return crypto.createHmac("sha256", secret).update(body, "utf8").digest("base64url");
}

export function verifyStateEquality(expected: string, actual: string): boolean {
  if (!expected || !actual) return false;
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(actual, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function signOAuthStateCookie(
  input: { state: string; returnTo: string },
  secret: string,
  nowSec: number = Math.floor(Date.now() / 1000),
): string {
  const payload: DiscordOAuthStatePayload = {
    s: input.state,
    r: validateReturnTo(input.returnTo),
    exp: Math.floor(nowSec) + DISCORD_OAUTH_STATE_TTL_SECONDS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const body = `${STATE_VERSION}.${encoded}`;
  const sig = signStateBody(secret, body);
  return `${body}.${sig}`;
}

export function verifyOAuthStateCookie(
  cookieValue: string | undefined | null,
  secret: string | undefined | null,
  nowSec: number = Math.floor(Date.now() / 1000),
): DiscordOAuthStatePayload | null {
  if (!cookieValue || !secret || secret.trim().length === 0) return null;
  const parts = cookieValue.split(".");
  if (parts.length !== 3) return null;
  const [version, encoded, sig] = parts;
  if (version !== STATE_VERSION || !encoded || !sig) return null;

  const expectedSig = signStateBody(secret, `${version}.${encoded}`);
  if (!verifyStateEquality(expectedSig, sig)) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== "object") return null;
  const candidate = parsed as Record<string, unknown>;
  if (typeof candidate.s !== "string" || candidate.s.length < 16) return null;
  if (typeof candidate.r !== "string") return null;
  if (typeof candidate.exp !== "number" || !Number.isFinite(candidate.exp)) return null;
  if (candidate.exp <= nowSec) return null;

  return {
    s: candidate.s,
    r: validateReturnTo(candidate.r),
    exp: candidate.exp,
  };
}

export function buildOAuthStateCookieAttributes(
  maxAge: number = DISCORD_OAUTH_STATE_TTL_SECONDS,
  isProduction: boolean = process.env.NODE_ENV === "production",
) {
  return {
    httpOnly: true,
    secure: isProduction,
    sameSite: "lax" as const,
    path: "/api/auth/discord",
    maxAge,
  };
}

export function buildDiscordAuthorizeUrl(input: {
  clientId: string;
  redirectUri: string;
  state: string;
}): string {
  const url = new URL("https://discord.com/oauth2/authorize");
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("scope", "identify");
  url.searchParams.set("state", input.state);
  return url.toString();
}

export async function exchangeDiscordCode(input: {
  code: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  fetchImpl?: typeof fetch;
}): Promise<{ accessToken: string } | null> {
  const fetchFn = input.fetchImpl ?? fetch;
  const body = new URLSearchParams({
    client_id: input.clientId,
    client_secret: input.clientSecret,
    grant_type: "authorization_code",
    code: input.code,
    redirect_uri: input.redirectUri,
  });

  try {
    const response = await fetchFn("https://discord.com/api/oauth2/token", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: body.toString(),
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    if (!response.ok) return null;
    const data = (await response.json()) as { access_token?: unknown };
    if (typeof data?.access_token !== "string" || data.access_token.length === 0) {
      return null;
    }
    return { accessToken: data.access_token };
  } catch {
    return null;
  }
}

export async function fetchDiscordUser(input: {
  accessToken: string;
  fetchImpl?: typeof fetch;
}): Promise<DiscordUserIdentity | null> {
  const fetchFn = input.fetchImpl ?? fetch;
  try {
    const response = await fetchFn("https://discord.com/api/users/@me", {
      method: "GET",
      headers: {
        Authorization: `Bearer ${input.accessToken}`,
      },
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    if (!response.ok) return null;
    const data = (await response.json()) as Record<string, unknown>;
    if (typeof data?.id !== "string" || typeof data?.username !== "string") {
      return null;
    }
    return {
      id: data.id,
      username: data.username,
      global_name: typeof data.global_name === "string" ? data.global_name : null,
      avatar: typeof data.avatar === "string" ? data.avatar : null,
    };
  } catch {
    return null;
  }
}
