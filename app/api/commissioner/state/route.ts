import { NextResponse } from "next/server";
import { requireCommissioner } from "@/lib/auth/commissioner";
import { loadCommissionerConsoleState } from "@/lib/commissioner/console";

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
    const state = await loadCommissionerConsoleState();
    return NextResponse.json(state, {
      status: 200,
      headers: { "Cache-Control": "no-store, private" },
    });
  } catch (error) {
    console.error("Failed to load commissioner console state", error);
    return NextResponse.json(
      { error: "Could not load commissioner state." },
      { status: 500, headers: { "Cache-Control": "no-store, private" } },
    );
  }
}
