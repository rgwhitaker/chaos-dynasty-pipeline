import { SlashCommandBuilder } from "discord.js";
import type { ChatInputCommandInteraction } from "discord.js";
import type { BotCommand } from "@/bot/commands/types";
import { getLeagueConfig } from "@/bot/config";
import { logError } from "@/bot/logger";
import { generateAndPostMatchups } from "@/bot/matchups";
import { isCommissioner } from "@/bot/permissions";

export const matchupsCommand: BotCommand = {
  data: new SlashCommandBuilder()
    .setName("matchups")
    .setDescription("Post this week's user-vs-user matchup previews.")
    .addIntegerOption((option) =>
      option
        .setName("week")
        .setDescription("Displayed week number (0-based). Defaults to the current period.")
        .setMinValue(0)
        .setRequired(false),
    )
    .addBooleanOption((option) =>
      option
        .setName("force")
        .setDescription("Repost matchups even if they were already posted this week.")
        .setRequired(false),
    ),

  async execute(interaction: ChatInputCommandInteraction) {
    const force = interaction.options.getBoolean("force") ?? false;
    if (force && !isCommissioner(interaction, getLeagueConfig())) {
      await interaction.reply({
        content: "Only commissioners can force repost matchup previews.",
        ephemeral: true,
      });
      return;
    }

    await interaction.deferReply({ ephemeral: true });
    const week = interaction.options.getInteger("week") ?? undefined;
    try {
      const result = await generateAndPostMatchups(interaction.client, { week, force });
      await interaction.editReply({
        content:
          `🏈 Posted **${result.posted}** matchup preview(s)` +
          `${result.skipped > 0 ? `; skipped **${result.skipped}** already-posted or in-progress matchup(s)` : ""}.` +
          `${result.failed > 0 ? ` **${result.failed}** preview(s) failed. Check bot logs for image generation or delivery errors; retry after fixing the configuration.` : ""}`,
      });
    } catch (error) {
      logError("Failed to run /matchups", error);
      await interaction.editReply({
        content: "Sorry, I couldn't post matchup previews right now. Check MATCHUP_CHANNEL_ID (or ANNOUNCE_CHANNEL_ID), Dynasty API, and xAI configuration.",
      });
    }
  },
};
