import { NextResponse } from "next/server";
import { STEALTH_HEADERS, buildLogoutCookieHeader } from "@/lib/adminBoard/auth";

export const dynamic = "force-dynamic";

export async function POST() {
  return new NextResponse(null, {
    status: 204,
    headers: {
      ...STEALTH_HEADERS,
      "Set-Cookie": buildLogoutCookieHeader(),
    },
  });
}
