import { NextResponse } from "next/server";
import { requireCommissioner } from "@/lib/auth/commissioner";
import { loadCommissionerSyncSnapshot } from "@/lib/commissioner/freshRead";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const auth = await requireCommissioner(request);
  if (!auth.ok) {
    return NextResponse.json(
      { error: auth.error },
      { status: auth.status, headers: { "Cache-Control": "no-store, private" } },
    );
  }

  try {
    const snapshot = await loadCommissionerSyncSnapshot();
    return NextResponse.json(snapshot, {
      status: 200,
      headers: { "Cache-Control": "no-store, private" },
    });
  } catch (error) {
    console.error("Failed to load commissioner sync snapshot", error);
    return NextResponse.json(
      { error: "Could not load sync status." },
      { status: 500, headers: { "Cache-Control": "no-store, private" } },
    );
  }
}
