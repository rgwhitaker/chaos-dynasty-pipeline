import { NextResponse } from "next/server";
import { requireCommissioner } from "@/lib/auth/commissioner";
import { toggleCoachReady } from "@/lib/commissioner/readyOverride";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function PATCH(request: Request) {
  const auth = await requireCommissioner(request);
  if (!auth.ok) {
    return NextResponse.json(
      { error: auth.error },
      { status: auth.status, headers: { "Cache-Control": "no-store, private" } },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON body." },
      { status: 400, headers: { "Cache-Control": "no-store, private" } },
    );
  }

  const candidate = (body ?? {}) as { memberUserId?: unknown; ready?: unknown };
  const result = await toggleCoachReady({
    memberUserId: Number(candidate.memberUserId),
    ready: candidate.ready as boolean,
    actorDiscordId: auth.discordUserId,
  });

  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status, headers: { "Cache-Control": "no-store, private" } },
    );
  }

  return NextResponse.json(
    { coach: result.coach, note: result.note },
    { status: 200, headers: { "Cache-Control": "no-store, private" } },
  );
}
