import { SlashCommandBuilder } from "discord.js";
import type { ChatInputCommandInteraction } from "discord.js";
import type { BotCommand } from "@/bot/commands/types";
import { getDynastyStatusSnapshot } from "@/bot/dynastyStatus";
import { logError } from "@/bot/logger";
import { buildDynastyMembersMessage } from "@/bot/ui/dynastyMembers";

export const statusCommand: BotCommand = {
  data: new SlashCommandBuilder()
    .setName("status")
    .setDescription("Show the latest Dynasty API data for every league member."),

  async execute(interaction: ChatInputCommandInteraction) {
    await interaction.deferReply({ ephemeral: true });

    try {
      const snapshot = await getDynastyStatusSnapshot();
      await interaction.editReply(
        buildDynastyMembersMessage(snapshot, 0, interaction.guild?.emojis.cache.values()),
      );
    } catch (error) {
      logError("Failed to load Dynasty member status", error);
      await interaction.editReply({
        content: "Sorry, I couldn't load the Dynasty member status. Please try again shortly.",
      });
    }
  },
};
