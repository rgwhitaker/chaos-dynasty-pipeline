import { DynastyClient } from "cfb27-dynasty";
import type { MembersResponse } from "cfb27-dynasty";
import type { ButtonInteraction } from "discord.js";
import { getDynastyApiKey } from "@/bot/config";
import { isDynastySyncAccount } from "@/bot/dynastyMembers";
import { logError } from "@/bot/logger";
import { getDynastyAdvanceStore } from "@/bot/store/dynastyAdvanceStore";
import type { DynastyMemberLink } from "@/bot/store/dynastyMemberLinks";
import { getDynastyMemberLinkStore } from "@/bot/store/dynastyMemberLinks";
import {
  getApiPeriodDisplayName,
  syncDynastyWeekFromSnapshot,
} from "@/bot/dynastyWeekSync";
import {
  buildDynastyMembersMessage,
  getDynastyStatusPageFromCustomId,
} from "@/bot/ui/dynastyMembers";

export interface DynastyStatusSnapshot {
  response: MembersResponse;
  links: DynastyMemberLink[];
  pulledAt: string;
  periodDisplayName: string;
}

let apiClient: DynastyClient | undefined;
let apiClientKey: string | undefined;
let latestMembersResponse: MembersResponse | undefined;
let latestMembersFetchedAt = 0;
let latestMembersApiKey: string | undefined;

export function getDynastyApiClient(): DynastyClient {
  const apiKey = getDynastyApiKey();
  if (!apiKey) {
    throw new Error("DYNASTY_API_KEY is required to read Dynasty member data.");
  }
  if (!apiClient || apiClientKey !== apiKey) {
    // Sync-run timestamps must refresh even when the game data version is unchanged.
    apiClient = new DynastyClient({ apiKey, timeoutMs: 10_000, maxRetries: 1, etagCache: false });
    apiClientKey = apiKey;
  }
  return apiClient;
}

export async function getDynastyMembersResponse(options?: {
  cacheMaxAgeMs?: number;
  timeoutMs?: number;
}): Promise<MembersResponse> {
  const apiKey = getDynastyApiKey();
  if (!apiKey) {
    throw new Error("DYNASTY_API_KEY is required to read Dynasty member data.");
  }
  if (
    options?.cacheMaxAgeMs &&
    latestMembersResponse &&
    latestMembersApiKey === apiKey &&
    Date.now() - latestMembersFetchedAt <= options.cacheMaxAgeMs
  ) {
    return latestMembersResponse;
  }

  const response = await getDynastyApiClient().listMembers(
    undefined,
    options?.timeoutMs ? { timeoutMs: options.timeoutMs } : undefined,
  );
  latestMembersResponse = response;
  latestMembersFetchedAt = Date.now();
  latestMembersApiKey = apiKey;
  return response;
}

export async function getDynastyStatusSnapshot(options?: {
  cacheMaxAgeMs?: number;
  timeoutMs?: number;
}): Promise<DynastyStatusSnapshot> {
  const response = await getDynastyMembersResponse(options);
  const pulledAt = new Date().toISOString();
  const links = await getDynastyMemberLinkStore().listForLeague(response.league_id);
  return {
    response,
    links,
    pulledAt,
    periodDisplayName: getApiPeriodDisplayName(response.period),
  };
}

export async function handleDynastyStatusButton(
  interaction: ButtonInteraction,
): Promise<boolean> {
  const declaration = interaction.customId.match(/^dynasty-ready:(ready|undo):(\d+):(\d+):(\d+)$/);
  if (declaration) {
    await interaction.deferReply({ ephemeral: true });
    try {
      const snapshot = await getDynastyStatusSnapshot();
      const { response, links } = snapshot;
      if (`${response.league_id}:${response.period.season}:${response.period.id}` !== declaration.slice(2).join(":")) {
        await interaction.editReply("The week changed. Refresh the dashboard and try again.");
        return true;
      }
      const link = links.find((candidate) => candidate.discordUserId === interaction.user.id);
      const member = link && response.data.find((candidate) => candidate.user_id === link.memberUserId);
      if (!member || isDynastySyncAccount(member)) {
        await interaction.editReply("You must be registered to a current Dynasty member before declaring ready.");
        return true;
      }
      const periodKey = `${response.league_id}:${response.period.season}:${response.period.id}`;
      const ready = declaration[1] === "ready";
      await getDynastyAdvanceStore().setDeclaration(response.league_id, periodKey, member.user_id, interaction.user.id, ready);
      await interaction.editReply(ready
        ? "You declared ready in Discord. This does not change your in-game status."
        : "Your Discord ready declaration was removed.");
      const { updateStatusDashboard } = await import("@/bot/statusDashboard");
      await updateStatusDashboard(interaction.client, snapshot);
      void import("@/bot/dynastyAdvanceNotifications")
        .then((module) => module.checkAllReadyAfterDeclaration(interaction.client))
        .catch((error) => logError("Failed to run post-declaration all-ready check", error));
    } catch (error) {
      logError("Failed to update Discord readiness declaration", error);
      await interaction.editReply("Could not update your readiness declaration. Please try again.");
    }
    return true;
  }
  const page = getDynastyStatusPageFromCustomId(interaction.customId);
  if (page === undefined) {
    return false;
  }

  await interaction.deferUpdate();
  try {
    const snapshot = await getDynastyStatusSnapshot();
    try {
      await syncDynastyWeekFromSnapshot(interaction.client, snapshot);
    } catch (error) {
      logError("Failed to synchronize the calendar from Dynasty API status", error);
    }
    const message = await buildDynastyMembersMessage(snapshot, page);
    await interaction.editReply({ ...message, attachments: [] });
  } catch (error) {
    logError("Failed to refresh Dynasty member status data", error);
    await interaction.editReply({
      content: "Dynasty member status data is unavailable. No cached or self-reported status is being shown.",
      embeds: [],
      components: [],
      attachments: [],
      allowedMentions: { parse: [] },
    });
  }
  return true;
}
