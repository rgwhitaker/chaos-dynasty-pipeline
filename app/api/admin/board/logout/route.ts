import { NextResponse } from "next/server";
import { STEALTH_HEADERS } from "@/lib/adminBoard/auth";
import {
  buildSessionCookieAttributes,
  DISCORD_SESSION_COOKIE_NAME,
  verifySameOrigin,
} from "@/lib/auth/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Delegates to the shared Discord logout flow by clearing the Discord
 * session cookie, with the same same-origin CSRF check.
 */
export async function POST(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json(
      { error: "Invalid request origin." },
      { status: 403, headers: STEALTH_HEADERS },
    );
  }

  const response = new NextResponse(null, {
    status: 204,
    headers: STEALTH_HEADERS,
  });
  response.cookies.set(
    DISCORD_SESSION_COOKIE_NAME,
    "",
    buildSessionCookieAttributes(0),
  );
  return response;
}
