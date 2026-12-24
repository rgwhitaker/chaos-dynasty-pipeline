import { cache } from "react";
import { cookies } from "next/headers";
import type { MembersResponse } from "cfb27-dynasty";
import { isDynastySyncAccount, resolveCoachDisplayName } from "@/bot/dynastyMembers";
import { getDynastyApiClient } from "@/bot/dynastyStatus";
import {
  getDynastyMemberLinkStore,
  type DynastyMemberLink,
} from "@/bot/store/dynastyMemberLinks";
import { teamLogoSlug } from "@/bot/ui/teamLogos";
import { toTeamPageSlug } from "@/lib/website/dashboardHelpers";
import { isDiscordLoginConfigured } from "./discordOAuth";
import {
  hasCommissionerRoleStrict,
  lookupGuildMember,
  type GuildMemberLookupResult,
} from "./guildMember";
import { DISCORD_SESSION_COOKIE_NAME, verifySessionCookie } from "./session";

export interface ViewerCoach {
  configured: boolean;
  signedIn: boolean;
  discordUserId: string | null;
  displayName: string | null;
  teamKey: number | null;
  teamName: string | null;
  teamSlug: string | null;
  logoSlug: string | null;
  isCommissioner: boolean;
}

export function signedOutViewer(configured: boolean): ViewerCoach {
  return {
    configured,
    signedIn: false,
    discordUserId: null,
    displayName: null,
    teamKey: null,
    teamName: null,
    teamSlug: null,
    logoSlug: null,
    isCommissioner: false,
  };
}

export interface ResolveViewerCoachDeps {
  env?: NodeJS.ProcessEnv;
  lookupMember?: (userId: string) => Promise<GuildMemberLookupResult>;
  loadMembers?: () => Promise<MembersResponse | null>;
  loadLinks?: (leagueId: number) => Promise<DynastyMemberLink[]>;
}

export async function resolveViewerCoach(
  discordUserId: string,
  deps: ResolveViewerCoachDeps = {},
): Promise<ViewerCoach> {
  const env = deps.env ?? process.env;
  const configured = isDiscordLoginConfigured(env);
  if (!configured) {
    return signedOutViewer(false);
  }

  const lookupMember = deps.lookupMember ?? ((uid) => lookupGuildMember(uid, { env }));
  const loadMembers =
    deps.loadMembers ??
    (async () => {
      try {
        return await getDynastyApiClient().listMembers();
      } catch {
        return null;
      }
    });
  const loadLinks =
    deps.loadLinks ??
    (async (leagueId: number) => {
      try {
        return await getDynastyMemberLinkStore().listForLeague(leagueId);
      } catch {
        return [];
      }
    });

  const [guildLookup, membersResponse] = await Promise.all([
    lookupMember(discordUserId).catch((): GuildMemberLookupResult => ({ status: "unknown" })),
    loadMembers().catch(() => null),
  ]);

  const isCommissioner = hasCommissionerRoleStrict(guildLookup, env);
  const discordFallbackName =
    guildLookup.status === "member"
      ? guildLookup.nick?.trim() ||
        guildLookup.user?.global_name?.trim() ||
        guildLookup.user?.username?.trim() ||
        "Discord User"
      : "Discord User";

  if (membersResponse) {
    const links = await loadLinks(membersResponse.league_id).catch(() => []);
    const link = links.find((candidate) => candidate.discordUserId === discordUserId);
    if (link) {
      const member = membersResponse.data.find(
        (candidate) => candidate.user_id === link.memberUserId,
      );
      if (member && !isDynastySyncAccount(member)) {
        const displayName = resolveCoachDisplayName({
          displayName: link.displayName,
          userName: member.user_name,
        });
        return {
          configured: true,
          signedIn: true,
          discordUserId,
          displayName,
          teamKey: member.team_key,
          teamName: member.team_name,
          teamSlug: toTeamPageSlug(member.team_name),
          logoSlug: teamLogoSlug(member.team_name) ?? null,
          isCommissioner,
        };
      }
    }
  }

  return {
    configured: true,
    signedIn: true,
    discordUserId,
    displayName: discordFallbackName,
    teamKey: null,
    teamName: null,
    teamSlug: null,
    logoSlug: null,
    isCommissioner,
  };
}

export const getWebSession = cache(async (): Promise<ViewerCoach> => {
  const configured = isDiscordLoginConfigured();
  if (!configured) {
    return signedOutViewer(false);
  }

  try {
    const cookieStore = await cookies();
    const raw = cookieStore.get(DISCORD_SESSION_COOKIE_NAME)?.value;
    const session = verifySessionCookie(raw, process.env.DISCORD_SESSION_SECRET);
    if (!session) {
      return signedOutViewer(true);
    }
    return await resolveViewerCoach(session.uid);
  } catch {
    return signedOutViewer(configured);
  }
});
