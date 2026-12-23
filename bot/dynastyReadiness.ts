import type { MembersResponse } from "cfb27-dynasty";
import { listActiveHumanCoaches, resolveCoachDisplayName } from "@/bot/dynastyMembers";
import type { ReadyDeclaration } from "@/bot/store/dynastyAdvanceStore";
import type { DynastyMemberLink } from "@/bot/store/dynastyMemberLinks";

export interface CoachReadiness {
  memberUserId: number;
  userName: string;
  displayName?: string;
  teamName: string;
  discordUserId?: string;
  readyInGame: boolean;
  declaredInDiscord: boolean;
  ready: boolean;
}

export function computeCoachReadiness(
  members: MembersResponse["data"],
  links: readonly DynastyMemberLink[],
  declarations: readonly ReadyDeclaration[],
): CoachReadiness[] {
  const activeCoaches = listActiveHumanCoaches(members);
  return activeCoaches.map((member) => {
    const link = links.find((candidate) => candidate.memberUserId === member.user_id);
    const declaredInDiscord = declarations.some(
      (declaration) =>
        declaration.memberUserId === member.user_id &&
        links.some(
          (candidate) =>
            candidate.memberUserId === declaration.memberUserId &&
            candidate.discordUserId === declaration.discordUserId,
        ),
    );
    const readyInGame = Boolean(member.ready_to_advance);
    return {
      memberUserId: member.user_id,
      userName: member.user_name,
      displayName: resolveCoachDisplayName({
        displayName: link?.displayName,
        userName: member.user_name,
      }),
      teamName: member.team_name,
      discordUserId: link?.discordUserId,
      readyInGame,
      declaredInDiscord,
      ready: readyInGame || declaredInDiscord,
    };
  });
}
