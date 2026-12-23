import type { Client } from "discord.js";
import { isDynastySyncAccount, resolveCoachDisplayName } from "@/bot/dynastyMembers";
import type { CoachReadiness } from "@/bot/dynastyReadiness";
import type { DynastyStatusSnapshot } from "@/bot/dynastyStatus";
import { getApiPeriodKey } from "@/bot/dynastyWeekSync";
import { logError } from "@/bot/logger";
import { getDynastyAdvanceStore } from "@/bot/store/dynastyAdvanceStore";

export type ApplyReadyDeclarationResult =
  | { status: "ok"; coach: CoachReadiness }
  | { status: "unlinked" };

export async function applyReadyDeclaration(
  snapshot: DynastyStatusSnapshot,
  discordUserId: string,
  ready: boolean,
): Promise<ApplyReadyDeclarationResult> {
  const { response, links } = snapshot;
  const link = links.find((candidate) => candidate.discordUserId === discordUserId);
  const member = link && response.data.find((candidate) => candidate.user_id === link.memberUserId);
  if (!member || isDynastySyncAccount(member)) {
    return { status: "unlinked" };
  }

  const periodKey = getApiPeriodKey(response);
  await getDynastyAdvanceStore().setDeclaration(
    response.league_id,
    periodKey,
    member.user_id,
    discordUserId,
    ready,
  );

  const readyInGame = Boolean(member.ready_to_advance);
  return {
    status: "ok",
    coach: {
      memberUserId: member.user_id,
      userName: member.user_name,
      displayName: resolveCoachDisplayName({
        displayName: link.displayName,
        userName: member.user_name,
      }),
      teamName: member.team_name,
      discordUserId,
      readyInGame,
      declaredInDiscord: ready,
      ready: readyInGame || ready,
    },
  };
}

export async function refreshAfterDeclaration(
  client: Client,
  snapshot: DynastyStatusSnapshot,
): Promise<void> {
  const { updateStatusDashboard } = await import("@/bot/statusDashboard");
  await updateStatusDashboard(client, snapshot);
  void import("@/bot/dynastyAdvanceNotifications")
    .then((module) => module.checkAllReadyAfterDeclaration(client))
    .catch((error) => logError("Failed to run post-declaration all-ready check", error));
}
