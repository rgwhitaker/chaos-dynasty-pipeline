import { NextResponse } from "next/server";
import {
  buildOAuthStateCookieAttributes,
  DISCORD_OAUTH_STATE_COOKIE_NAME,
  exchangeDiscordCode,
  fetchDiscordUser,
  isDiscordLoginConfigured,
  validateReturnTo,
  verifyOAuthStateCookie,
  verifyStateEquality,
} from "@/lib/auth/discordOAuth";
import { lookupGuildMember } from "@/lib/auth/guildMember";
import {
  buildSessionCookieAttributes,
  DISCORD_SESSION_COOKIE_NAME,
  extractCookieValue,
  isValidDiscordUserId,
  signSessionCookie,
} from "@/lib/auth/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function resolvePublicOrigin(request: Request): string {
  const configuredRedirect = process.env.DISCORD_OAUTH_REDIRECT_URI?.trim();
  if (configuredRedirect) {
    try {
      return new URL(configuredRedirect).origin;
    } catch {
      // fall through
    }
  }
  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || "https";
  if (forwardedHost) {
    return `${forwardedProto}://${forwardedHost}`;
  }
  return new URL(request.url).origin;
}

function redirectFailed(origin: string): NextResponse {
  const response = NextResponse.redirect(new URL("/?signin=failed", origin), 302);
  response.headers.set("Cache-Control", "no-store, private");
  response.cookies.set(
    DISCORD_OAUTH_STATE_COOKIE_NAME,
    "",
    buildOAuthStateCookieAttributes(0),
  );
  return response;
}

export async function GET(request: Request) {
  if (!isDiscordLoginConfigured()) {
    return NextResponse.json(
      { error: "Sign in is not available." },
      { status: 503, headers: { "Cache-Control": "no-store, private" } },
    );
  }

  const origin = resolvePublicOrigin(request);
  const url = new URL(request.url);
  const errorParam = url.searchParams.get("error");
  const code = url.searchParams.get("code");
  const stateParam = url.searchParams.get("state");

  if (errorParam || !code || !stateParam) {
    return redirectFailed(origin);
  }

  const sessionSecret = process.env.DISCORD_SESSION_SECRET!.trim();
  const rawStateCookie = extractCookieValue(
    request.headers.get("cookie"),
    DISCORD_OAUTH_STATE_COOKIE_NAME,
  );
  const statePayload = verifyOAuthStateCookie(rawStateCookie, sessionSecret);
  if (!statePayload || !verifyStateEquality(statePayload.s, stateParam)) {
    return redirectFailed(origin);
  }

  const exchanged = await exchangeDiscordCode({
    code,
    clientId: process.env.DISCORD_CLIENT_ID!.trim(),
    clientSecret: process.env.DISCORD_CLIENT_SECRET!.trim(),
    redirectUri: process.env.DISCORD_OAUTH_REDIRECT_URI!.trim(),
  });
  if (!exchanged) {
    return redirectFailed(origin);
  }

  const user = await fetchDiscordUser({ accessToken: exchanged.accessToken });
  if (!user || !isValidDiscordUserId(user.id)) {
    return redirectFailed(origin);
  }

  // Prime guild membership cache once on sign-in; non-members may still sign in.
  await lookupGuildMember(user.id, { live: true }).catch(() => {});

  const sessionValue = signSessionCookie(user.id, sessionSecret);
  const destination = validateReturnTo(statePayload.r);

  const response = NextResponse.redirect(new URL(destination, origin), 302);
  response.headers.set("Cache-Control", "no-store, private");
  response.cookies.set(
    DISCORD_OAUTH_STATE_COOKIE_NAME,
    "",
    buildOAuthStateCookieAttributes(0),
  );
  response.cookies.set(
    DISCORD_SESSION_COOKIE_NAME,
    sessionValue,
    buildSessionCookieAttributes(),
  );
  return response;
}
