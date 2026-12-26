import { NextResponse } from "next/server";
import { requirePickemMember, submitMemberPickemPicks } from "@/lib/pickem";
import type { PickemPickMode, PickemPickSide } from "@/lib/pickem";

const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(request: Request) {
  const auth = await requirePickemMember(request, { mutation: true });
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status, headers: NO_STORE });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400, headers: NO_STORE });
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Invalid request payload." }, { status: 400, headers: NO_STORE });
  }

  const obj = body as Record<string, unknown>;
  if ("discordUserId" in obj || "discord_user_id" in obj) {
    return NextResponse.json({ error: "discordUserId cannot be supplied by the client." }, { status: 400, headers: NO_STORE });
  }

  const weekIndex = Number(obj.weekIndex);
  if (!Number.isInteger(weekIndex) || weekIndex < 0) {
    return NextResponse.json({ error: "Valid weekIndex is required." }, { status: 400, headers: NO_STORE });
  }

  const rawPicks = Array.isArray(obj.picks) ? obj.picks : [];
  const picks: Array<{ gameKey: number; pickedSide: PickemPickSide; pickMode: PickemPickMode }> = [];
  for (const item of rawPicks) {
    if (!item || typeof item !== "object") continue;
    const p = item as Record<string, unknown>;
    const gameKey = Number(p.gameKey);
    const pickedSide = p.pickedSide === "home" || p.pickedSide === "away" ? p.pickedSide : null;
    const pickMode: PickemPickMode = p.pickMode === "ats" ? "ats" : "straight";
    if (Number.isInteger(gameKey) && pickedSide) {
      picks.push({ gameKey, pickedSide, pickMode });
    }
  }

  if (picks.length === 0) {
    return NextResponse.json({ error: "Submit at least one game pick." }, { status: 400, headers: NO_STORE });
  }

  const tiebreakerTotal =
    obj.tiebreakerTotal !== null && obj.tiebreakerTotal !== undefined && obj.tiebreakerTotal !== ""
      ? Number(obj.tiebreakerTotal)
      : null;

  try {
    const result = await submitMemberPickemPicks(auth, {
      weekIndex,
      picks,
      tiebreakerTotal: tiebreakerTotal !== null && Number.isInteger(tiebreakerTotal) ? tiebreakerTotal : null,
    });
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status, headers: NO_STORE });
    }
    return NextResponse.json({ ok: true, savedCount: result.savedCount }, { headers: NO_STORE });
  } catch (error) {
    console.error("Failed to submit Pick'em picks", error);
    return NextResponse.json({ error: "Could not save picks." }, { status: 500, headers: NO_STORE });
  }
}
