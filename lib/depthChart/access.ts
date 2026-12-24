import { isDiscordLoginConfigured } from "@/lib/auth/discordOAuth";
import {
  hasCommissionerRoleStrict,
  lookupGuildMember,
  type GuildMemberLookupResult,
} from "@/lib/auth/guildMember";
import {
  DISCORD_SESSION_COOKIE_NAME,
  extractCookieValue,
  verifySameOrigin,
  verifySessionCookie,
} from "@/lib/auth/session";
import { resolveViewerCoach, type ViewerCoach } from "@/lib/auth/webSession";
import { hasSupabaseServiceCredentials } from "@/lib/supabase/service";

export type RequireDepthChartCoachResult =
  | {
      ok: true;
      discordUserId: string;
      teamKey: number;
      displayName: string;
      teamName: string;
      readOnly: boolean;
      isCommissionerPreview: boolean;
    }
  | {
      ok: false;
      status: 400 | 401 | 403 | 503;
      error: string;
    };

export interface RequireDepthChartCoachOptions {
  mutation: boolean;
  env?: NodeJS.ProcessEnv;
  nowSec?: number;
  hasSupabaseCredentials?: () => boolean;
  resolveCoach?: (discordUserId: string) => Promise<ViewerCoach>;
  lookupCommissionerMember?: (discordUserId: string) => Promise<GuildMemberLookupResult>;
}

export function rejectClientOwnershipFields(body: unknown): string | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return null;
  }
  const obj = body as Record<string, unknown>;
  if ("teamKey" in obj || "team_key" in obj) {
    return "teamKey cannot be supplied by the client.";
  }
  if ("discordUserId" in obj || "discord_user_id" in obj) {
    return "discordUserId cannot be supplied by the client.";
  }
  return null;
}

export async function requireDepthChartCoach(
  request: Request,
  options: RequireDepthChartCoachOptions,
): Promise<RequireDepthChartCoachResult> {
  const env = options.env ?? process.env;

  if (!isDiscordLoginConfigured(env)) {
    return { ok: false, status: 503, error: "Discord login is not configured." };
  }

  const checkSupabase = options.hasSupabaseCredentials ?? hasSupabaseServiceCredentials;
  if (!checkSupabase()) {
    return { ok: false, status: 503, error: "Depth chart storage is not configured." };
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

  const url = new URL(request.url);
  const teamParamRaw = url.searchParams.get("team");
  const hasTeamParam = teamParamRaw !== null && teamParamRaw.trim() !== "";

  if (options.mutation && hasTeamParam) {
    return {
      ok: false,
      status: 403,
      error: "Cannot mutate another team's depth chart.",
    };
  }

  const resolveCoachFn = options.resolveCoach ?? ((uid) => resolveViewerCoach(uid, { env }));
  const viewer = await resolveCoachFn(session.uid);

  if (hasTeamParam) {
    const parsedTeam = Number.parseInt(teamParamRaw!.trim(), 10);
    if (!Number.isFinite(parsedTeam) || parsedTeam <= 0) {
      return { ok: false, status: 400, error: "Invalid team parameter." };
    }

    if (viewer.teamKey !== null && parsedTeam === viewer.teamKey) {
      return {
        ok: true,
        discordUserId: session.uid,
        teamKey: viewer.teamKey,
        displayName: viewer.displayName ?? "Coach",
        teamName: viewer.teamName ?? `Team ${viewer.teamKey}`,
        readOnly: false,
        isCommissionerPreview: false,
      };
    }

    const lookupMember =
      options.lookupCommissionerMember ??
      ((uid) => lookupGuildMember(uid, { live: true, env }));
    const liveLookup = await lookupMember(session.uid);
    if (liveLookup.status === "unknown") {
      return { ok: false, status: 503, error: "Could not verify Commissioner role, try again." };
    }
    if (!hasCommissionerRoleStrict(liveLookup, env)) {
      return { ok: false, status: 403, error: "Commissioner role is required to view another team." };
    }

    return {
      ok: true,
      discordUserId: session.uid,
      teamKey: parsedTeam,
      displayName: viewer.displayName ?? "Commissioner",
      teamName: `Team ${parsedTeam}`,
      readOnly: true,
      isCommissionerPreview: true,
    };
  }

  if (viewer.teamKey === null) {
    return {
      ok: false,
      status: 403,
      error: "Your Discord account is not linked to a coach in this dynasty.",
    };
  }

  return {
    ok: true,
    discordUserId: session.uid,
    teamKey: viewer.teamKey,
    displayName: viewer.displayName ?? "Coach",
    teamName: viewer.teamName ?? `Team ${viewer.teamKey}`,
    readOnly: false,
    isCommissionerPreview: false,
  };
}
