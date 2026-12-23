import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const target = new URL("/api/podcast/feed.xml", request.url);
  const token = request.nextUrl.searchParams.get("token");
  if (token) {
    target.searchParams.set("token", token);
  }
  return NextResponse.redirect(target, 307);
}
