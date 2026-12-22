import type { Client, Message } from "discord.js";
import { fetchSendableTextChannel } from "@/bot/channels";
import { getStatusChannelId } from "@/bot/config";
import { getDynastyStatusSnapshot } from "@/bot/dynastyStatus";
import type { DynastyStatusSnapshot } from "@/bot/dynastyStatus";
import { logBot, logError, logWarn } from "@/bot/logger";
import { getBotStateStore } from "@/bot/store/botStateStore";
import { buildDynastyMembersMessage, getDynastyStatusPageFromCustomId } from "@/bot/ui/dynastyMembers";

function getCurrentPage(message: Message): number {
  for (const row of message.components) {
    if (!("components" in row)) {
      continue;
    }
    for (const component of row.components) {
      if ("customId" in component && component.customId) {
        const page = getDynastyStatusPageFromCustomId(component.customId);
        if (page !== undefined) {
          return page;
        }
      }
    }
  }
  return 0;
}

/**
 * Create or update the persistent API-backed member dashboard. The page the
 * dashboard was showing is retained during scheduled refreshes.
 */
export async function updateStatusDashboard(
  client: Client,
  currentSnapshot?: DynastyStatusSnapshot,
): Promise<void> {
  const channelId = getStatusChannelId();
  if (!channelId) {
    return;
  }

  try {
    const stateStore = getBotStateStore();
    const channel = await fetchSendableTextChannel(client, channelId);
    if (!channel) {
      logWarn(`STATUS_CHANNEL_ID (${channelId}) is not a text channel the bot can post to.`);
      return;
    }

    const existingRef = await stateStore.getStatusMessageRef();
    let existing: Message | undefined;
    if (existingRef && existingRef.channelId === channelId) {
      try {
        existing = await channel.messages.fetch(existingRef.messageId);
      } catch (error) {
        logWarn(
          `Persistent status message ${existingRef.messageId} could not be fetched; reposting.`,
        );
        logError("Status dashboard fetch failed", error);
        await stateStore.clearStatusMessageRef();
      }
    }

    let snapshot: DynastyStatusSnapshot;
    try {
      snapshot = currentSnapshot ?? await getDynastyStatusSnapshot();
    } catch (error) {
      logError("Failed to load Dynasty member status data for the dashboard", error);
      const unavailable = {
        content: "Dynasty member status data is unavailable. No cached or self-reported status is being shown.",
        embeds: [],
        components: [],
        attachments: [],
        allowedMentions: { parse: [] },
      };
      if (existing) {
        await existing.edit(unavailable);
      } else {
        const sent = await channel.send(unavailable);
        await stateStore.setStatusMessageRef({ channelId, messageId: sent.id });
      }
      return;
    }

    const page = existing ? getCurrentPage(existing) : 0;
    const guild = "guild" in channel ? channel.guild : undefined;
    const message = await buildDynastyMembersMessage(snapshot, page, guild);

    if (existing) {
      await existing.edit({ ...message, attachments: [] });
      return;
    }

    const sent = await channel.send(message);
    await stateStore.setStatusMessageRef({ channelId, messageId: sent.id });
    logBot(`Posted persistent status dashboard message ${sent.id} to channel ${channelId}.`);
  } catch (error) {
    logError(`Failed to update the status dashboard in channel ${channelId}`, error);
  }
}
