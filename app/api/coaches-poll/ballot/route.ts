import { NextResponse } from "next/server";
import { requirePickemMember } from "@/lib/pickem/access";
import { submitMemberBallot } from "@/lib/coachesPoll/service";

export const dynamic = "force-dynamic";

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

  try {
    const result = await submitMemberBallot(auth, { weekIndex, teamKeys: obj.teamKeys });
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status ?? 400, headers: NO_STORE });
    }
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (error) {
    console.error("Failed to save Coaches Poll ballot", error);
    return NextResponse.json({ error: "Could not save your ballot." }, { status: 500, headers: NO_STORE });
  }
}
