import { NextResponse } from "next/server";
import { getWebSession } from "@/lib/auth/webSession";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const viewer = await getWebSession();
  return NextResponse.json(
    {
      configured: viewer.configured,
      signedIn: viewer.signedIn,
      displayName: viewer.displayName,
      teamKey: viewer.teamKey,
      teamName: viewer.teamName,
      logoSlug: viewer.logoSlug,
      teamSlug: viewer.teamSlug,
      isCommissioner: viewer.isCommissioner,
    },
    {
      status: 200,
      headers: { "Cache-Control": "no-store, private" },
    },
  );
}
