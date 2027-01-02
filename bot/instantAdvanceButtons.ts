import { DEADLINES_BUTTON_ID } from "@/bot/deadlineButtons";
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  type ButtonInteraction,
} from "discord.js";
import { isInstantAdvanceEnabled } from "@/bot/config";
import { logError } from "@/bot/logger";
import { triggerInstantAdvanceCheck } from "@/bot/instantAdvance";

export const INSTANT_ADVANCE_BUTTON_PREFIX = "instant-advance:";

export function isInstantAdvanceButtonId(customId: string): boolean {
  return (
    customId === "instant-advance:status" ||
    customId.startsWith("instant-advance:card:")
  );
}

/**
 * Build Row 2 with the Week Advanced button for #lobby advance cards and #week-advances status card.
 */
export function buildWeekAdvancedActionRow(
  periodKey?: string,
): ActionRowBuilder<ButtonBuilder> {
  const customId = periodKey
    ? `instant-advance:card:${periodKey}`
    : "instant-advance:status";
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(customId)
      .setLabel("Week Advanced")
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(DEADLINES_BUTTON_ID)
      .setLabel("Deadlines")
      .setStyle(ButtonStyle.Secondary),
  );
}

export async function handleInstantAdvanceButton(
  interaction: ButtonInteraction,
): Promise<boolean> {
  if (!isInstantAdvanceButtonId(interaction.customId)) {
    return false;
  }
  if (!isInstantAdvanceEnabled()) {
    await interaction.reply({
      content: "Instant advance checks are currently disabled. The scheduled poll will pick up the new week automatically.",
      ephemeral: true,
      allowedMentions: { parse: [] },
    });
    return true;
  }

  await interaction.reply({
    content: "Checking the Dynasty API for the new week now...",
    ephemeral: true,
    allowedMentions: { parse: [] },
  });

  try {
    const result = await triggerInstantAdvanceCheck({
      client: interaction.client,
      source: "button",
      actorDiscordId: interaction.user.id,
    });
    await interaction.editReply({
      content: result.reply,
      allowedMentions: { parse: [] },
    });
  } catch (error) {
    logError("Instant advance button handler failed", error);
    await interaction.editReply({
      content: "I couldn't reach the Dynasty API just now. Try again in a minute.",
      allowedMentions: { parse: [] },
    });
  }
  return true;
}
