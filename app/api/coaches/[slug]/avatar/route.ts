import { NextResponse } from "next/server";
import { hasCommissionerRoleStrict, lookupGuildMember } from "@/lib/auth/guildMember";
import {
  DISCORD_SESSION_COOKIE_NAME,
  extractCookieValue,
  verifySameOrigin,
  verifySessionCookie,
} from "@/lib/auth/session";
import {
  generateCoachAvatarOptions,
  revertCoachAvatarToInitials,
} from "@/lib/coaches/avatarService";
import { AVATAR_MAX_BYTES, canEditCoachAvatar } from "@/lib/coaches/avatarValidation";
import { getCoachStore } from "@/lib/coaches/store";
import type { CoachWithTenures } from "@/lib/coaches/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store, private" };

async function authorizeAvatarMutation(
  request: Request,
  slug: string,
): Promise<
  | { ok: true; coach: CoachWithTenures; actorDiscordId: string }
  | { ok: false; status: number; error: string }
> {
  if (!verifySameOrigin(request)) {
    return { ok: false, status: 403, error: "Invalid request origin." };
  }

  const rawCookie = extractCookieValue(
    request.headers.get("cookie"),
    DISCORD_SESSION_COOKIE_NAME,
  );
  const session = verifySessionCookie(rawCookie, process.env.DISCORD_SESSION_SECRET);
  if (!session) {
    return { ok: false, status: 401, error: "Sign in with Discord to edit your coach avatar." };
  }

  const coach = await getCoachStore().findCoachBySlug(slug);
  if (!coach) {
    return { ok: false, status: 404, error: "Coach profile not found." };
  }

  let isCommissioner = false;
  if (session.uid !== coach.discordUserId) {
    const lookup = await lookupGuildMember(session.uid, { live: true });
    isCommissioner = hasCommissionerRoleStrict(lookup);
  }

  const allowed = canEditCoachAvatar({
    viewerSignedIn: true,
    viewerDiscordId: session.uid,
    viewerIsCommissioner: isCommissioner,
    targetDiscordId: coach.discordUserId,
  });

  if (!allowed) {
    return {
      ok: false,
      status: 403,
      error: "Only this coach or the Commissioner can update this avatar.",
    };
  }

  return { ok: true, coach, actorDiscordId: session.uid };
}

export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const auth = await authorizeAvatarMutation(request, slug);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status, headers: NO_STORE });
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { error: "Expected a multipart form upload with a photo field." },
      { status: 400, headers: NO_STORE },
    );
  }

  const photo = formData.get("photo");
  if (!(photo instanceof File)) {
    return NextResponse.json(
      { error: "Missing photo file in upload." },
      { status: 400, headers: NO_STORE },
    );
  }

  if (photo.size > AVATAR_MAX_BYTES) {
    return NextResponse.json(
      { error: "Photo exceeds the 5 MB limit. Please upload a smaller image." },
      { status: 413, headers: NO_STORE },
    );
  }

  const bytes = new Uint8Array(await photo.arrayBuffer());

  try {
    const result = await generateCoachAvatarOptions({
      coach: auth.coach,
      requestedByDiscordId: auth.actorDiscordId,
      fileBytes: bytes,
      declaredMime: photo.type || null,
    });
    return NextResponse.json(
      {
        generation: result.generation,
        rateLimit: result.rateLimit,
      },
      { status: 200, headers: NO_STORE },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to generate avatar options.";
    const status = message.toLowerCase().includes("limit reached") ? 429 : 400;
    return NextResponse.json({ error: message }, { status, headers: NO_STORE });
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const auth = await authorizeAvatarMutation(request, slug);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status, headers: NO_STORE });
  }

  try {
    await revertCoachAvatarToInitials(auth.coach);
    return NextResponse.json({ ok: true, avatarUrl: null }, { status: 200, headers: NO_STORE });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to revert avatar.";
    return NextResponse.json({ error: message }, { status: 500, headers: NO_STORE });
  }
}
