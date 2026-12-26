import { NextResponse } from "next/server";
import { getLeagueConfig } from "@/bot/config";
import {
  getPortalScoutStore,
  requirePortalScoutCoach,
  type PortalDataSourceMode,
} from "@/lib/portalScout";
import { sanitizeNoDashes } from "@/lib/text/noDashes";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE_HEADERS = { "Cache-Control": "no-store, private" };
const VALID_SOURCES = new Set<PortalDataSourceMode>(["portal", "hs_fallback", "demo"]);

function parseSourceMode(raw: unknown): PortalDataSourceMode {
  if (typeof raw === "string" && VALID_SOURCES.has(raw as PortalDataSourceMode)) {
    return raw as PortalDataSourceMode;
  }
  return "portal";
}

export async function GET(request: Request) {
  const auth = await requirePortalScoutCoach(request, { mutation: false });
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status, headers: NO_STORE_HEADERS });
  }
  const store = getPortalScoutStore();
  if (!store) {
    return NextResponse.json(
      { error: "Shortlist storage is not configured." },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }

  const url = new URL(request.url);
  const seasonYear = Number(url.searchParams.get("seasonYear") ?? 2026);
  const sourceMode = parseSourceMode(url.searchParams.get("sourceMode"));

  try {
    const items = await store.listShortlist({
      dynastyId: getLeagueConfig().dynastyId,
      seasonYear: Number.isFinite(seasonYear) ? seasonYear : 2026,
      discordUserId: auth.discordUserId,
      sourceMode,
    });
    return NextResponse.json({ items }, { status: 200, headers: NO_STORE_HEADERS });
  } catch (error) {
    console.error("Failed to list portal shortlist", error);
    return NextResponse.json(
      { error: "Could not load shortlist." },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}

export async function POST(request: Request) {
  const auth = await requirePortalScoutCoach(request, { mutation: true });
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status, headers: NO_STORE_HEADERS });
  }
  const store = getPortalScoutStore();
  if (!store) {
    return NextResponse.json(
      { error: "Shortlist storage is not configured." },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }

  let body: Record<string, unknown>;
  try {
    const parsed = await request.json();
    body = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400, headers: NO_STORE_HEADERS });
  }

  const prospectKey = Number(body.prospectKey);
  const prospectName = typeof body.prospectName === "string" ? body.prospectName.trim() : "";
  if (!Number.isFinite(prospectKey) || prospectKey <= 0 || !prospectName) {
    return NextResponse.json(
      { error: "Valid prospectKey and prospectName are required." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const seasonYear = Number(body.seasonYear ?? 2026);
  const stars = Math.max(0, Math.min(5, Math.round(Number(body.stars ?? 0))));
  const desiredNil = Math.max(0, Math.round(Number(body.desiredNil ?? 0)));
  const plannedNilRaw = body.plannedNil;
  const plannedNil =
    plannedNilRaw === null || plannedNilRaw === undefined || plannedNilRaw === ""
      ? null
      : Math.max(0, Math.round(Number(plannedNilRaw)));
  const rawNote = typeof body.note === "string" ? sanitizeNoDashes(body.note.trim()).slice(0, 200) : null;

  try {
    const item = await store.upsertShortlistItem({
      dynastyId: getLeagueConfig().dynastyId,
      seasonYear: Number.isFinite(seasonYear) ? seasonYear : 2026,
      discordUserId: auth.discordUserId,
      teamKey: auth.teamKey,
      prospectKey,
      prospectName: sanitizeNoDashes(prospectName).slice(0, 120),
      position: typeof body.position === "string" ? body.position.trim().toUpperCase().slice(0, 12) : "",
      archetype: typeof body.archetype === "string" ? body.archetype.trim().slice(0, 48) : "",
      stars,
      transferFrom:
        typeof body.transferFrom === "string" && body.transferFrom.trim()
          ? body.transferFrom.trim().slice(0, 80)
          : null,
      desiredNil,
      plannedNil: Number.isFinite(plannedNil ?? NaN) ? plannedNil : null,
      sourceMode: parseSourceMode(body.sourceMode),
      note: rawNote,
    });

    return NextResponse.json({ item }, { status: 200, headers: NO_STORE_HEADERS });
  } catch (error) {
    console.error("Failed to save portal shortlist item", error);
    return NextResponse.json(
      { error: "Could not save shortlist item." },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}

export async function DELETE(request: Request) {
  const auth = await requirePortalScoutCoach(request, { mutation: true });
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status, headers: NO_STORE_HEADERS });
  }
  const store = getPortalScoutStore();
  if (!store) {
    return NextResponse.json(
      { error: "Shortlist storage is not configured." },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }

  let body: Record<string, unknown>;
  try {
    const parsed = await request.json();
    body = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400, headers: NO_STORE_HEADERS });
  }

  const prospectKey = Number(body.prospectKey);
  if (!Number.isFinite(prospectKey) || prospectKey <= 0) {
    return NextResponse.json(
      { error: "Valid prospectKey is required." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const seasonYear = Number(body.seasonYear ?? 2026);
  try {
    await store.removeShortlistItem({
      dynastyId: getLeagueConfig().dynastyId,
      seasonYear: Number.isFinite(seasonYear) ? seasonYear : 2026,
      discordUserId: auth.discordUserId,
      prospectKey,
      sourceMode: parseSourceMode(body.sourceMode),
    });
    return NextResponse.json({ ok: true }, { status: 200, headers: NO_STORE_HEADERS });
  } catch (error) {
    console.error("Failed to remove portal shortlist item", error);
    return NextResponse.json(
      { error: "Could not remove shortlist item." },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
