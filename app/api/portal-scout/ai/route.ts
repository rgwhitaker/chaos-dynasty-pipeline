import { NextResponse } from "next/server";
import { AiDailyCapError } from "@/lib/ai/usageLedger";
import {
  requirePortalScoutCoach,
  runScoutForMe,
  type PortalScoutFilters,
} from "@/lib/portalScout";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE_HEADERS = { "Cache-Control": "no-store, private" };

export async function POST(request: Request) {
  const auth = await requirePortalScoutCoach(request, { mutation: true });
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status, headers: NO_STORE_HEADERS });
  }

  let body: Record<string, unknown>;
  try {
    const parsed = await request.json();
    body = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400, headers: NO_STORE_HEADERS });
  }

  const rawUpside = Number(body.upsideWeight ?? 50);
  const upsideWeight = Number.isFinite(rawUpside)
    ? Math.max(0, Math.min(100, Math.round(rawUpside)))
    : 50;
  const sourceMode = typeof body.sourceMode === "string" ? body.sourceMode : null;
  const forceRefresh = body.forceRefresh === true;
  const filters =
    body.filters && typeof body.filters === "object"
      ? (body.filters as PortalScoutFilters)
      : undefined;

  try {
    const result = await runScoutForMe({
      coach: {
        discordUserId: auth.discordUserId,
        teamKey: auth.teamKey,
        displayName: auth.displayName,
        teamName: auth.teamName,
        teamSlug: auth.teamSlug,
        logoSlug: auth.logoSlug,
      },
      sourceMode,
      upsideWeight,
      filters,
      forceRefresh,
    });
    return NextResponse.json(result, { status: 200, headers: NO_STORE_HEADERS });
  } catch (error) {
    if (error instanceof AiDailyCapError) {
      return NextResponse.json(
        {
          error: error.message,
          limit: error.limit,
          used: error.used,
          resetAt: error.resetAt,
        },
        { status: error.status, headers: NO_STORE_HEADERS },
      );
    }
    console.error("Failed to run Portal AI Scout", error);
    return NextResponse.json(
      { error: "Could not generate AI scouting picks right now." },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
