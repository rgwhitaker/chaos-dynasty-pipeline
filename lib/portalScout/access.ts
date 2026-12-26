import { isDiscordLoginConfigured } from "@/lib/auth/discordOAuth";
import {
  DISCORD_SESSION_COOKIE_NAME,
  extractCookieValue,
  verifySameOrigin,
  verifySessionCookie,
} from "@/lib/auth/session";
import { resolveViewerCoach, type ViewerCoach } from "@/lib/auth/webSession";
import { hasSupabaseServiceCredentials } from "@/lib/supabase/service";

const SYNC_ACCOUNT_NAME = "pc-sync-01";

export type RequirePortalCoachResult =
  | {
      ok: true;
      discordUserId: string;
      teamKey: number;
      displayName: string;
      teamName: string;
      teamSlug: string | null;
      logoSlug: string | null;
    }
  | {
      ok: false;
      status: 401 | 403 | 503;
      error: string;
    };

export interface RequirePortalCoachOptions {
  mutation: boolean;
  env?: NodeJS.ProcessEnv;
  nowSec?: number;
  hasSupabaseCredentials?: () => boolean;
  resolveCoach?: (discordUserId: string) => Promise<ViewerCoach>;
}

export function isEligibleMemberCoach(viewer: ViewerCoach): boolean {
  if (!viewer.signedIn || !viewer.discordUserId) return false;
  if (viewer.teamKey === null || !Number.isFinite(viewer.teamKey) || viewer.teamKey <= 0) {
    return false;
  }
  const nameLower = String(viewer.displayName ?? "").trim().toLowerCase();
  if (nameLower === SYNC_ACCOUNT_NAME) return false;
  return true;
}

export async function requirePortalScoutCoach(
  request: Request,
  options: RequirePortalCoachOptions,
): Promise<RequirePortalCoachResult> {
  const env = options.env ?? process.env;

  if (!isDiscordLoginConfigured(env)) {
    return { ok: false, status: 503, error: "Discord login is not configured." };
  }

  const checkSupabase = options.hasSupabaseCredentials ?? hasSupabaseServiceCredentials;
  if (!checkSupabase()) {
    return { ok: false, status: 503, error: "Portal Scout storage is not configured." };
  }

  const rawCookie = extractCookieValue(
    request.headers.get("cookie"),
    DISCORD_SESSION_COOKIE_NAME,
  );
  const session = verifySessionCookie(rawCookie, env.DISCORD_SESSION_SECRET, options.nowSec);
  if (!session) {
    return { ok: false, status: 401, error: "Sign in with Discord is required." };
  }

  if (options.mutation && !verifySameOrigin(request)) {
    return { ok: false, status: 403, error: "Invalid request origin." };
  }

  const resolveCoachFn = options.resolveCoach ?? ((uid) => resolveViewerCoach(uid, { env }));
  const viewer = await resolveCoachFn(session.uid);

  if (!isEligibleMemberCoach(viewer)) {
    return {
      ok: false,
      status: 403,
      error: "Only linked Chaos Dynasty member coaches can use personal scouting features.",
    };
  }

  return {
    ok: true,
    discordUserId: session.uid,
    teamKey: viewer.teamKey!,
    displayName: viewer.displayName ?? "Coach",
    teamName: viewer.teamName ?? `Team ${viewer.teamKey}`,
    teamSlug: viewer.teamSlug,
    logoSlug: viewer.logoSlug,
  };
}

export async function resolveOptionalPortalCoach(
  request: Request,
  options?: {
    env?: NodeJS.ProcessEnv;
    nowSec?: number;
    resolveCoach?: (discordUserId: string) => Promise<ViewerCoach>;
  },
): Promise<{
  signedIn: boolean;
  isMemberCoach: boolean;
  coach: {
    discordUserId: string;
    teamKey: number;
    displayName: string;
    teamName: string;
    teamSlug: string | null;
    logoSlug: string | null;
  } | null;
}> {
  const env = options?.env ?? process.env;
  if (!isDiscordLoginConfigured(env)) {
    return { signedIn: false, isMemberCoach: false, coach: null };
  }

  const rawCookie = extractCookieValue(
    request.headers.get("cookie"),
    DISCORD_SESSION_COOKIE_NAME,
  );
  const session = verifySessionCookie(rawCookie, env.DISCORD_SESSION_SECRET, options?.nowSec);
  if (!session) {
    return { signedIn: false, isMemberCoach: false, coach: null };
  }

  const resolveCoachFn = options?.resolveCoach ?? ((uid) => resolveViewerCoach(uid, { env }));
  const viewer = await resolveCoachFn(session.uid);
  if (!isEligibleMemberCoach(viewer)) {
    return { signedIn: true, isMemberCoach: false, coach: null };
  }

  return {
    signedIn: true,
    isMemberCoach: true,
    coach: {
      discordUserId: session.uid,
      teamKey: viewer.teamKey!,
      displayName: viewer.displayName ?? "Coach",
      teamName: viewer.teamName ?? `Team ${viewer.teamKey}`,
      teamSlug: viewer.teamSlug,
      logoSlug: viewer.logoSlug,
    },
  };
}
