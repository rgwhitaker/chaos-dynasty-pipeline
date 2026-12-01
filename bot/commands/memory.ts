import { ActionRowBuilder, ButtonBuilder, ButtonStyle, SlashCommandBuilder } from "discord.js";
import type { ButtonInteraction, ChatInputCommandInteraction } from "discord.js";
import type { BotCommand } from "@/bot/commands/types";
import { getLeagueConfig } from "@/bot/config";
import { logError } from "@/bot/logger";
import { withMemoryLock } from "@/bot/memory";
import { isCommissioner } from "@/bot/permissions";
import { getRoastStore } from "@/bot/store/roastStore";
import { clearInMemoryScoreState } from "@/bot/store/pvpScoreStore";
import { clearInMemoryCoachHistory } from "@/bot/store/coachHistoryStore";

const PREFIX = "memory-delete";

async function confirm(interaction: ChatInputCommandInteraction, scope: "own" | "all"): Promise<void> {
  const all = scope === "all";
  if (all && !isCommissioner(interaction, getLeagueConfig())) {
    await interaction.reply({ content: "Only commissioners can reset bot memory.", ephemeral: true });
    return;
  }
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`${PREFIX}:${scope}:${interaction.user.id}`)
      .setLabel(all ? "Reset all memory" : "Delete my memory")
      .setStyle(ButtonStyle.Danger),
  );
  await interaction.reply({
    content: all
      ? "This permanently clears all bot conversations, roast history, logged chat, reminder counts, reported PvP scores, and coach history. Confirm?"
      : "This permanently deletes your bot conversations, roasts directed at you, logged messages, and pending score and coach history reports. Confirmed scores and coach history remain.",
    components: [row],
    ephemeral: true,
  });
}

export const forgetMeCommand: BotCommand = {
  data: new SlashCommandBuilder().setName("forget-me")
    .setDescription("Delete your bot conversations, roasts, and logged messages."),
  execute: (interaction) => confirm(interaction, "own"),
};

export const resetMemoryCommand: BotCommand = {
  data: new SlashCommandBuilder().setName("reset-memory")
    .setDescription("Clear bot memory and reminder history for a new game (commissioners only)."),
  execute: (interaction) => confirm(interaction, "all"),
};

export async function handleMemoryButton(interaction: ButtonInteraction): Promise<boolean> {
  if (!interaction.customId.startsWith(`${PREFIX}:`)) return false;
  const match = interaction.customId.match(/^memory-delete:(own|all):(\d+)$/);
  if (!match || match[2] !== interaction.user.id) {
    await interaction.reply({ content: "This confirmation belongs to another user or is invalid.", ephemeral: true });
    return true;
  }
  if (match[1] === "all" && !isCommissioner(interaction, getLeagueConfig())) {
    await interaction.reply({ content: "Only commissioners can reset bot memory.", ephemeral: true });
    return true;
  }
  await interaction.deferUpdate();
  try {
    await withMemoryLock(async () => {
      if (match[1] === "all") {
        await getRoastStore().resetMemory();
        clearInMemoryScoreState();
        clearInMemoryCoachHistory();
      } else {
        await getRoastStore().forgetMember(interaction.user.id);
        clearInMemoryScoreState(interaction.user.id);
        clearInMemoryCoachHistory(interaction.user.id);
      }
    });
    await interaction.editReply({
      content: match[1] === "all" ? "Bot memory and reminder history were cleared." : "Your stored bot memory and logged messages were deleted.",
      components: [],
    });
  } catch (error) {
    logError("Failed to delete bot memory", error);
    await interaction.editReply({ content: "Memory could not be deleted. Please try again; the error was logged.", components: [] });
  }
  return true;
}
