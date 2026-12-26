import { NextResponse } from "next/server";
import { hasCommissionerRoleStrict, lookupGuildMember } from "@/lib/auth/guildMember";
import {
  DISCORD_SESSION_COOKIE_NAME,
  extractCookieValue,
  verifySameOrigin,
  verifySessionCookie,
} from "@/lib/auth/session";
import { selectCoachAvatarOption } from "@/lib/coaches/avatarService";
import { canEditCoachAvatar } from "@/lib/coaches/avatarValidation";
import { getCoachStore } from "@/lib/coaches/store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store, private" };

export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403, headers: NO_STORE });
  }

  const rawCookie = extractCookieValue(
    request.headers.get("cookie"),
    DISCORD_SESSION_COOKIE_NAME,
  );
  const session = verifySessionCookie(rawCookie, process.env.DISCORD_SESSION_SECRET);
  if (!session) {
    return NextResponse.json(
      { error: "Sign in with Discord to select your coach avatar." },
      { status: 401, headers: NO_STORE },
    );
  }

  const { slug } = await context.params;
  const coach = await getCoachStore().findCoachBySlug(slug);
  if (!coach) {
    return NextResponse.json({ error: "Coach profile not found." }, { status: 404, headers: NO_STORE });
  }

  let isCommissioner = false;
  if (session.uid !== coach.discordUserId) {
    const lookup = await lookupGuildMember(session.uid, { live: true });
    isCommissioner = hasCommissionerRoleStrict(lookup);
  }

  if (
    !canEditCoachAvatar({
      viewerSignedIn: true,
      viewerDiscordId: session.uid,
      viewerIsCommissioner: isCommissioner,
      targetDiscordId: coach.discordUserId,
    })
  ) {
    return NextResponse.json(
      { error: "Only this coach or the Commissioner can select this avatar." },
      { status: 403, headers: NO_STORE },
    );
  }

  let body: { generationId?: unknown; optionIndex?: unknown };
  try {
    body = (await request.json()) as { generationId?: unknown; optionIndex?: unknown };
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400, headers: NO_STORE });
  }

  const generationId = typeof body.generationId === "string" ? body.generationId.trim() : "";
  const optionIndex = typeof body.optionIndex === "number" ? body.optionIndex : Number(body.optionIndex);

  if (!generationId || !Number.isInteger(optionIndex) || optionIndex < 0) {
    return NextResponse.json(
      { error: "Provide a valid generationId and optionIndex." },
      { status: 400, headers: NO_STORE },
    );
  }

  try {
    const result = await selectCoachAvatarOption({
      coach,
      generationId,
      optionIndex,
    });
    return NextResponse.json(
      { ok: true, avatarUrl: result.avatarUrl },
      { status: 200, headers: NO_STORE },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to save chosen avatar.";
    return NextResponse.json({ error: message }, { status: 400, headers: NO_STORE });
  }
}
