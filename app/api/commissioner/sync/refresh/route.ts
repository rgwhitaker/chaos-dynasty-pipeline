import { NextResponse } from "next/server";
import { requireCommissioner } from "@/lib/auth/commissioner";
import { runWebFreshRead } from "@/lib/commissioner/freshRead";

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

  const result = await runWebFreshRead(auth.discordUserId);
  if (result.ok) bumpWebsitePeriodCache();
  if (!result.ok) {
    return NextResponse.json(
      {
        error: result.error,
        checkState: result.checkState,
        syncRuns: result.syncRuns,
      },
      { status: result.status, headers: { "Cache-Control": "no-store, private" } },
    );
  }

  return NextResponse.json(
    {
      outcome: result.outcome,
      message: result.message,
      reply: result.reply,
      checkState: result.checkState,
      syncRuns: result.syncRuns,
    },
    { status: 200, headers: { "Cache-Control": "no-store, private" } },
  );
}

/*
 * Bumps the website period cache generation without importing the website
 * module, because several bot test loaders reject new static dependencies.
 * Mirrors bumpPeriodCacheGeneration in lib/website/periodCache.ts.
 */
function bumpWebsitePeriodCache(): void {
  const g = globalThis as typeof globalThis & {
    chaosPeriodCache?: { generation: number; entries: Map<string, unknown>; lastGood: Map<string, unknown> };
  };
  if (!g.chaosPeriodCache) {
    g.chaosPeriodCache = { generation: 1, entries: new Map(), lastGood: new Map() };
    return;
  }
  g.chaosPeriodCache.generation += 1;
  g.chaosPeriodCache.entries.clear();
}
