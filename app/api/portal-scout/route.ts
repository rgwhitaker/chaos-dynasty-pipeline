import { NextResponse } from "next/server";
import { loadPortalScoutBoard, resolveOptionalPortalCoach } from "@/lib/portalScout";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE_HEADERS = { "Cache-Control": "no-store, private" };

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const source = url.searchParams.get("source");
    const rawUpside = url.searchParams.get("upside");
    const parsedUpside =
      rawUpside !== null && rawUpside.trim() !== "" ? Number(rawUpside) : 50;
    const upsideWeight = Number.isFinite(parsedUpside)
      ? Math.max(0, Math.min(100, Math.round(parsedUpside)))
      : 50;

    const viewer = await resolveOptionalPortalCoach(request);
    const payload = await loadPortalScoutBoard({
      requestedSource: source,
      upsideWeight,
      viewer,
    });

    return NextResponse.json(payload, { status: 200, headers: NO_STORE_HEADERS });
  } catch (error) {
    console.error("Failed to load Portal Scout board", error);
    return NextResponse.json(
      { error: "Could not load Portal Scout board." },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
