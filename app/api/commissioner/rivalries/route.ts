import { NextResponse } from "next/server";
import { requireCommissioner } from "@/lib/auth/commissioner";
import { loadRivalriesPageData } from "@/lib/rivalries/service";
import { saveRivalryRename } from "@/lib/rivalries/store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store, private" };

function cleanName(value: unknown): string | null | undefined {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") return undefined;
  const trimmed = value.replace(/[\u2013\u2014]/g, ",").replace(/-{2,}/g, ",").trim().slice(0, 80);
  return trimmed.length > 0 ? trimmed : null;
}

export async function GET(request: Request) {
  const auth = await requireCommissioner(request, { requireSameOrigin: false });
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status, headers: NO_STORE });
  }
  const data = await loadRivalriesPageData();
  return NextResponse.json(
    {
      rivalries: data.rivalries.map((r) => ({
        key: r.key,
        label: r.coaches[0].displayName + " vs " + r.coaches[1].displayName,
        rivalryName: r.rivalryName,
        trophyName: r.trophyName,
        defaultRivalryName: r.defaultRivalryName,
        defaultTrophyName: r.defaultTrophyName,
        renamed: r.renamed,
      })),
    },
    { status: 200, headers: NO_STORE },
  );
}

export async function POST(request: Request) {
  const auth = await requireCommissioner(request);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status, headers: NO_STORE });
  }
  let body: { key?: unknown; rivalryName?: unknown; trophyName?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400, headers: NO_STORE });
  }
  const data = await loadRivalriesPageData();
  const key = typeof body.key === "string" ? body.key : "";
  if (!data.rivalries.some((r) => r.key === key)) {
    return NextResponse.json({ error: "Pick a rivalry." }, { status: 400, headers: NO_STORE });
  }
  const rivalryName = cleanName(body.rivalryName);
  const trophyName = cleanName(body.trophyName);
  if (rivalryName === undefined || trophyName === undefined) {
    return NextResponse.json({ error: "Names must be text." }, { status: 400, headers: NO_STORE });
  }
  const result = await saveRivalryRename({ rivalryKey: key, rivalryName, trophyName, updatedBy: auth.discordUserId });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 500, headers: NO_STORE });
  }
  return NextResponse.json({ ok: true }, { status: 200, headers: NO_STORE });
}
