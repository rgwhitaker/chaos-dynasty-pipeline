import { NextResponse } from "next/server";
import { getWebSession } from "@/lib/auth/webSession";
import { loadPickemPageData } from "@/lib/pickem";

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const weekParam = url.searchParams.get("week");
    const requestedWeek = weekParam !== null && /^\d+$/.test(weekParam) ? Number(weekParam) : undefined;
    const viewer = await getWebSession();
    const data = await loadPickemPageData(viewer.discordUserId, requestedWeek);
    return NextResponse.json(data, { headers: NO_STORE });
  } catch (error) {
    console.error("Failed to load Pick'em data", error);
    return NextResponse.json({ error: "Could not load Pick'em data." }, { status: 500, headers: NO_STORE });
  }
}
