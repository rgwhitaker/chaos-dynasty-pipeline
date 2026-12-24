import { NextResponse } from "next/server";
import {
  buildDiscordAuthorizeUrl,
  buildOAuthStateCookieAttributes,
  DISCORD_OAUTH_STATE_COOKIE_NAME,
  generateOAuthState,
  isDiscordLoginConfigured,
  signOAuthStateCookie,
  validateReturnTo,
} from "@/lib/auth/discordOAuth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  if (!isDiscordLoginConfigured()) {
    return NextResponse.json(
      { error: "Sign in is not available." },
      { status: 503, headers: { "Cache-Control": "no-store, private" } },
    );
  }

  const url = new URL(request.url);
  const returnTo = validateReturnTo(url.searchParams.get("returnTo"));
  const state = generateOAuthState();

  const clientId = process.env.DISCORD_CLIENT_ID!.trim();
  const redirectUri = process.env.DISCORD_OAUTH_REDIRECT_URI!.trim();
  const sessionSecret = process.env.DISCORD_SESSION_SECRET!.trim();

  const stateCookie = signOAuthStateCookie({ state, returnTo }, sessionSecret);
  const authorizeUrl = buildDiscordAuthorizeUrl({ clientId, redirectUri, state });

  const response = NextResponse.redirect(authorizeUrl, 302);
  response.headers.set("Cache-Control", "no-store, private");
  response.cookies.set(
    DISCORD_OAUTH_STATE_COOKIE_NAME,
    stateCookie,
    buildOAuthStateCookieAttributes(),
  );
  return response;
}
