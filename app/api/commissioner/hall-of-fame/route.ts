import { NextResponse } from "next/server";
import { requireCommissioner } from "@/lib/auth/commissioner";
import { getCoachStore } from "@/lib/coaches/store";
import { getHallOfFameStore } from "@/lib/hof/store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store, private" };

export async function GET(request: Request) {
  const auth = await requireCommissioner(request, { requireSameOrigin: false });
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status, headers: NO_STORE });
  }

  const [inductees, coaches] = await Promise.all([
    getHallOfFameStore().listInductees(),
    getCoachStore().listCoachesWithTenures(),
  ]);

  return NextResponse.json(
    {
      pending: inductees.filter((i) => i.status === "pending"),
      approved: inductees.filter((i) => i.status === "approved"),
      rejected: inductees.filter((i) => i.status === "rejected"),
      coaches: coaches.map((c) => ({
        id: c.id,
        slug: c.slug,
        displayName: c.displayName,
        avatarUrl: c.avatarUrl,
        schoolName: c.activeTenure?.schoolName ?? "Unassigned",
        schoolSlug: c.activeTenure?.schoolSlug ?? null,
        gameVersion: c.activeTenure?.gameVersion ?? "CFB 27",
      })),
    },
    { status: 200, headers: NO_STORE },
  );
}

export async function PATCH(request: Request) {
  const auth = await requireCommissioner(request);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status, headers: NO_STORE });
  }

  let body: { id?: unknown; decision?: unknown; citation?: unknown; reviewNote?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400, headers: NO_STORE });
  }

  const id = typeof body.id === "string" ? body.id.trim() : "";
  const decision = body.decision === "approved" || body.decision === "rejected" ? body.decision : null;
  if (!id || !decision) {
    return NextResponse.json(
      { error: "Provide an inductee id and decision ('approved' or 'rejected')." },
      { status: 400, headers: NO_STORE },
    );
  }

  try {
    const updated = await getHallOfFameStore().reviewProposal({
      id,
      decision,
      reviewerDiscordId: auth.discordUserId,
      citation: typeof body.citation === "string" ? body.citation : undefined,
      reviewNote: typeof body.reviewNote === "string" ? body.reviewNote : undefined,
    });
    return NextResponse.json({ ok: true, inductee: updated }, { status: 200, headers: NO_STORE });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to review proposal.";
    return NextResponse.json({ error: message }, { status: 400, headers: NO_STORE });
  }
}

export async function POST(request: Request) {
  const auth = await requireCommissioner(request);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status, headers: NO_STORE });
  }

  let body: {
    coachId?: unknown;
    gameVersion?: unknown;
    seasonYear?: unknown;
    yearsLabel?: unknown;
    headline?: unknown;
    achievements?: unknown;
    citation?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400, headers: NO_STORE });
  }

  const coachId = typeof body.coachId === "string" ? body.coachId.trim() : "";
  const coaches = await getCoachStore().listCoachesWithTenures();
  const coach = coaches.find((c) => c.id === coachId);
  if (!coach) {
    return NextResponse.json({ error: "Selected coach not found." }, { status: 404, headers: NO_STORE });
  }

  const gameVersion = typeof body.gameVersion === "string" && body.gameVersion.trim()
    ? body.gameVersion.trim()
    : coach.activeTenure?.gameVersion ?? "CFB 27";
  const seasonYear =
    typeof body.seasonYear === "number" && Number.isInteger(body.seasonYear)
      ? body.seasonYear
      : null;
  const yearsLabel =
    typeof body.yearsLabel === "string" && body.yearsLabel.trim()
      ? body.yearsLabel.trim()
      : seasonYear
        ? String(seasonYear)
        : "2026";
  const headline = typeof body.headline === "string" ? body.headline.trim() : "";
  const citation = typeof body.citation === "string" ? body.citation.trim() : "";
  const achievements = Array.isArray(body.achievements)
    ? body.achievements.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
    : [];

  const schools = coach.tenures.length > 0
    ? Array.from(
        new Map(
          coach.tenures.map((t) => [t.schoolName, { name: t.schoolName, slug: t.schoolSlug }]),
        ).values(),
      )
    : [];

  try {
    const inductee = await getHallOfFameStore().createManualInduction({
      coachId: coach.id,
      gameVersion,
      dynastyId: coach.activeTenure?.dynastyId ?? "default",
      seasonYear,
      yearsLabel,
      schools,
      headline,
      achievements,
      citation,
      snapshotAvatarUrl: coach.avatarUrl,
      snapshotDisplayName: coach.displayName,
      commissionerDiscordId: auth.discordUserId,
    });
    return NextResponse.json({ ok: true, inductee }, { status: 201, headers: NO_STORE });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to create manual induction.";
    return NextResponse.json({ error: message }, { status: 400, headers: NO_STORE });
  }
}
