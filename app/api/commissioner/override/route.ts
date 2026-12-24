import { NextResponse } from "next/server";
import { requireCommissioner } from "@/lib/auth/commissioner";
import {
  applyWebTimerOverride,
  type TimerOverrideKind,
} from "@/lib/commissioner/timerOverride";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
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

  const candidate = (body ?? {}) as Record<string, unknown>;
  const result = await applyWebTimerOverride({
    kind: candidate.kind as TimerOverrideKind,
    actorDiscordId: auth.discordUserId,
    deadlineIso: typeof candidate.deadlineIso === "string" ? candidate.deadlineIso : undefined,
    extendHours: typeof candidate.extendHours === "number" ? candidate.extendHours : undefined,
    resetHours: typeof candidate.resetHours === "number" ? candidate.resetHours : undefined,
    auditId: typeof candidate.auditId === "number" ? candidate.auditId : undefined,
    reason: typeof candidate.reason === "string" ? candidate.reason : undefined,
    expectedUpdatedAt:
      candidate.expectedUpdatedAt === null || typeof candidate.expectedUpdatedAt === "string"
        ? candidate.expectedUpdatedAt
        : undefined,
  });

  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status, headers: { "Cache-Control": "no-store, private" } },
    );
  }

  return NextResponse.json(
    {
      weekState: result.weekState,
      effectiveDeadline: result.effectiveDeadline,
      deadlineEt: result.deadlineEt,
      auditId: result.auditId,
    },
    { status: 200, headers: { "Cache-Control": "no-store, private" } },
  );
}
