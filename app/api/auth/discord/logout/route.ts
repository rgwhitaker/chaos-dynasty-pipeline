import { NextResponse } from "next/server";
import {
  buildSessionCookieAttributes,
  DISCORD_SESSION_COOKIE_NAME,
  verifySameOrigin,
} from "@/lib/auth/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json(
      { error: "Invalid request origin." },
      { status: 403, headers: { "Cache-Control": "no-store, private" } },
    );
  }

  const response = new NextResponse(null, {
    status: 204,
    headers: { "Cache-Control": "no-store, private" },
  });
  response.cookies.set(
    DISCORD_SESSION_COOKIE_NAME,
    "",
    buildSessionCookieAttributes(0),
  );
  return response;
}
