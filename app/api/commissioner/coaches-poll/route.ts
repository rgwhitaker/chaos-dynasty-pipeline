import { NextResponse } from "next/server";
import { requireCommissioner } from "@/lib/auth/commissioner";
import { commissionerSetPollWeek, loadCommissionerPollState } from "@/lib/coachesPoll/service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store, private" };

export async function GET(request: Request) {
  const auth = await requireCommissioner(request, { requireSameOrigin: false });
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status, headers: NO_STORE });
  }
  try {
    const state = await loadCommissionerPollState();
    return NextResponse.json(state, { status: 200, headers: NO_STORE });
  } catch (error) {
    console.error("Failed to load Coaches Poll commissioner state", error);
    return NextResponse.json({ error: "Could not load the Coaches Poll." }, { status: 500, headers: NO_STORE });
  }
}

export async function POST(request: Request) {
  const auth = await requireCommissioner(request);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status, headers: NO_STORE });
  }
  let body: { weekIndex?: unknown; action?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400, headers: NO_STORE });
  }
  const weekIndex = typeof body.weekIndex === "number" && Number.isSafeInteger(body.weekIndex) && body.weekIndex >= 0 ? body.weekIndex : null;
  const action = body.action === "lock" || body.action === "reopen" || body.action === "auto" ? body.action : null;
  if (weekIndex === null || action === null) {
    return NextResponse.json({ error: "Provide a week index and an action of lock, reopen, or auto." }, { status: 400, headers: NO_STORE });
  }
  try {
    await commissionerSetPollWeek(weekIndex, action, auth.discordUserId);
    const state = await loadCommissionerPollState();
    return NextResponse.json({ ok: true, ...state }, { status: 200, headers: NO_STORE });
  } catch (error) {
    console.error("Failed to update Coaches Poll week", error);
    return NextResponse.json({ error: "Could not update the Coaches Poll week." }, { status: 500, headers: NO_STORE });
  }
}
