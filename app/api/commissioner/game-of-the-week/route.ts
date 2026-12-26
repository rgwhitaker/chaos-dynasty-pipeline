import { NextResponse } from "next/server";
import { requireCommissioner } from "@/lib/auth/commissioner";
import { applyCommissionerOverride, loadGameOfTheWeekPageData } from "@/lib/gameOfTheWeek/service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store, private" };

export async function GET(request: Request) {
  const auth = await requireCommissioner(request, { requireSameOrigin: false });
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status, headers: NO_STORE });
  }
  const data = await loadGameOfTheWeekPageData();
  return NextResponse.json(
    {
      weekIndex: data.currentWeekIndex,
      weekLabel: data.currentWeekLabel,
      featured: data.featured
        ? {
            gameKey: data.featured.gameKey,
            matchup: data.featured.matchup,
            reason: data.featured.reason,
            commissionerOverride: data.featured.commissionerOverride,
          }
        : null,
      candidates: data.candidates,
    },
    { status: 200, headers: NO_STORE },
  );
}

export async function POST(request: Request) {
  const auth = await requireCommissioner(request);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status, headers: NO_STORE });
  }
  let body: { weekIndex?: unknown; gameKey?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400, headers: NO_STORE });
  }
  const weekIndex = typeof body.weekIndex === "number" && Number.isSafeInteger(body.weekIndex) ? body.weekIndex : null;
  if (weekIndex === null) {
    return NextResponse.json({ error: "Provide a week index." }, { status: 400, headers: NO_STORE });
  }
  const gameKey =
    body.gameKey === null || body.gameKey === undefined
      ? null
      : typeof body.gameKey === "number"
        ? body.gameKey
        : Number.NaN;
  if (gameKey !== null && !Number.isSafeInteger(gameKey)) {
    return NextResponse.json({ error: "Provide a valid game key, or null to restore the automatic pick." }, { status: 400, headers: NO_STORE });
  }
  const result = await applyCommissionerOverride({
    weekIndex,
    gameKey,
    commissionerDiscordId: auth.discordUserId,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status, headers: NO_STORE });
  }
  return NextResponse.json({ ok: true, row: result.row }, { status: 200, headers: NO_STORE });
}
