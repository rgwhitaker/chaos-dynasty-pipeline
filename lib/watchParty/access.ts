import { isDiscordLoginConfigured } from "@/lib/auth/discordOAuth";
import {
  DISCORD_SESSION_COOKIE_NAME,
  extractCookieValue,
  verifySameOrigin,
  verifySessionCookie,
} from "@/lib/auth/session";
import { resolveViewerCoach, type ViewerCoach } from "@/lib/auth/webSession";
import type { WatchActor } from "./rules";

export type WatchActorResult =
  | { ok: true; actor: WatchActor; viewer: ViewerCoach }
  | { ok: false; status: 401 | 403 | 503; error: string };

export function actorFromViewer(viewer: ViewerCoach): WatchActor {
  return {
    signedIn: viewer.signedIn,
    discordUserId: viewer.discordUserId,
    isLeagueCoach: viewer.signedIn && viewer.teamKey !== null,
    isCommissioner: viewer.signedIn && viewer.isCommissioner,
  };
}

export const SIGNED_OUT_ACTOR: WatchActor = {
  signedIn: false,
  discordUserId: null,
  isLeagueCoach: false,
  isCommissioner: false,
};

/** Resolve the caller for a Watch Party API request. Mutations require a same origin request. */
export async function requireWatchActor(
  request: Request,
  options: { mutation: boolean; env?: NodeJS.ProcessEnv; nowSec?: number },
): Promise<WatchActorResult> {
  const env = options.env ?? process.env;
  if (!isDiscordLoginConfigured(env)) {
    return { ok: false, status: 503, error: "Discord login is not configured." };
  }
  const rawCookie = extractCookieValue(request.headers.get("cookie"), DISCORD_SESSION_COOKIE_NAME);
  const session = verifySessionCookie(rawCookie, env.DISCORD_SESSION_SECRET, options.nowSec);
  if (!session) {
    return { ok: false, status: 401, error: "Sign in with Discord is required." };
  }
  if (options.mutation && !verifySameOrigin(request)) {
    return { ok: false, status: 403, error: "Invalid request origin." };
  }
  const viewer = await resolveViewerCoach(session.uid, { env });
  if (!viewer.signedIn) {
    return { ok: false, status: 401, error: "Sign in with Discord is required." };
  }
  return { ok: true, actor: actorFromViewer(viewer), viewer };
}
