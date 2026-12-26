import { isDiscordLoginConfigured } from "@/lib/auth/discordOAuth";
import {
  DISCORD_SESSION_COOKIE_NAME,
  extractCookieValue,
  verifySameOrigin,
  verifySessionCookie,
} from "@/lib/auth/session";
import { resolveViewerCoach, type ViewerCoach } from "@/lib/auth/webSession";
import { hasSupabaseServiceCredentials } from "@/lib/supabase/service";
import { isSyncAccount } from "@/lib/website/dashboardHelpers";

export type RequirePickemMemberResult =
  | {
      ok: true;
      discordUserId: string;
      displayName: string;
      teamKey: number;
      teamName: string;
      isCommissioner: boolean;
    }
  | {
      ok: false;
      status: 400 | 401 | 403 | 503;
      error: string;
    };

export interface RequirePickemMemberOptions {
  mutation: boolean;
  env?: NodeJS.ProcessEnv;
  nowSec?: number;
  hasSupabaseCredentials?: () => boolean;
  resolveCoach?: (discordUserId: string) => Promise<ViewerCoach>;
}

export async function requirePickemMember(
  request: Request,
  options: RequirePickemMemberOptions,
): Promise<RequirePickemMemberResult> {
  const env = options.env ?? process.env;

  if (!isDiscordLoginConfigured(env)) {
    return { ok: false, status: 503, error: "Discord sign in is not configured." };
  }

  const checkSupabase = options.hasSupabaseCredentials ?? hasSupabaseServiceCredentials;
  if (!checkSupabase()) {
    return { ok: false, status: 503, error: "Pick'em storage is not configured." };
  }

  const rawCookie = extractCookieValue(
    request.headers.get("cookie"),
    DISCORD_SESSION_COOKIE_NAME,
  );
  const session = verifySessionCookie(rawCookie, env.DISCORD_SESSION_SECRET, options.nowSec);
  if (!session) {
    return { ok: false, status: 401, error: "Sign in with Discord to submit picks." };
  }

  if (options.mutation && !verifySameOrigin(request)) {
    return { ok: false, status: 403, error: "Cross origin request blocked." };
  }

  const resolve = options.resolveCoach ?? ((uid) => resolveViewerCoach(uid, { env }));
  const viewer = await resolve(session.uid);

  if (!viewer.signedIn || !viewer.discordUserId || !viewer.teamKey || !viewer.teamName) {
    return {
      ok: false,
      status: 403,
      error: "Only linked Chaos Dynasty league members can submit picks.",
    };
  }

  if (isSyncAccount(viewer.displayName ?? undefined)) {
    return {
      ok: false,
      status: 403,
      error: "Sync accounts cannot participate in Pick'em or Survivor.",
    };
  }

  return {
    ok: true,
    discordUserId: viewer.discordUserId,
    displayName: viewer.displayName ?? viewer.teamName,
    teamKey: viewer.teamKey,
    teamName: viewer.teamName,
    isCommissioner: viewer.isCommissioner,
  };
}
