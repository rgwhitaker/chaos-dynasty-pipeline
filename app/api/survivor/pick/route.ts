import { NextResponse } from "next/server";
import { requirePickemMember, submitMemberSurvivorPick } from "@/lib/pickem";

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
  const gameKey = Number(obj.gameKey);
  const pickedTeamKey = Number(obj.pickedTeamKey);

  if (!Number.isInteger(weekIndex) || weekIndex < 0 || !Number.isInteger(gameKey) || !Number.isInteger(pickedTeamKey)) {
    return NextResponse.json({ error: "Valid weekIndex, gameKey, and pickedTeamKey are required." }, { status: 400, headers: NO_STORE });
  }

  try {
    const result = await submitMemberSurvivorPick(auth, {
      weekIndex,
      gameKey,
      pickedTeamKey,
    });
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status, headers: NO_STORE });
    }
    return NextResponse.json({ ok: true, pickedTeamName: result.pickedTeamName }, { headers: NO_STORE });
  } catch (error) {
    console.error("Failed to submit Survivor pick", error);
    return NextResponse.json({ error: "Could not save Survivor pick." }, { status: 500, headers: NO_STORE });
  }
}
