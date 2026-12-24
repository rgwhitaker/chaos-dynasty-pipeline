import { NextResponse } from "next/server";
import { requireCommissioner } from "@/lib/auth/commissioner";
import { updateCoachDisplayName } from "@/lib/commissioner/displayNames";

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

  const candidate = (body ?? {}) as { memberUserId?: unknown; displayName?: unknown };
  if (candidate.displayName !== null && candidate.displayName !== undefined && typeof candidate.displayName !== "string") {
    return NextResponse.json(
      { error: "Display name must be text or null." },
      { status: 400, headers: { "Cache-Control": "no-store, private" } },
    );
  }

  const result = await updateCoachDisplayName({
    memberUserId: Number(candidate.memberUserId),
    displayName: (candidate.displayName ?? null) as string | null,
  });

  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status, headers: { "Cache-Control": "no-store, private" } },
    );
  }

  return NextResponse.json(
    {
      memberUserId: result.memberUserId,
      displayName: result.displayName,
    },
    { status: 200, headers: { "Cache-Control": "no-store, private" } },
  );
}
