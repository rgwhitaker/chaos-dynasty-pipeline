import {
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from "discord.js";
import { getLeagueConfig } from "@/bot/config";
import { logError } from "@/bot/logger";
import { publishNewsletterEdition } from "@/bot/newsletter";
import { isCommissioner } from "@/bot/permissions";
import type { BotCommand } from "@/bot/commands/types";

export const newspaperCommand: BotCommand = {
  data: new SlashCommandBuilder()
    .setName("newspaper")
    .setDescription("Publish or regenerate The Daily Drive newsletter (commissioners only).")
    .addIntegerOption((option) =>
      option
        .setName("week")
        .setDescription("Deprecated: The Daily Drive publishes for the current period.")
        .setMinValue(1)
        .setRequired(false),
    ),

  async execute(interaction: ChatInputCommandInteraction) {
    const config = getLeagueConfig();

    if (!isCommissioner(interaction, config)) {
      await interaction.reply({
        content: "Only commissioners can generate The Daily Drive newsletter.",
        ephemeral: true,
      });
      return;
    }

    const requestedWeek = interaction.options.getInteger("week");
    if (requestedWeek !== null) {
      await interaction.reply({
        content:
          "The Daily Drive publishes for the current period; older editions are available with the Previous Edition button.",
        ephemeral: true,
      });
      return;
    }

    await interaction.deferReply({ ephemeral: true });

    try {
      const result = await publishNewsletterEdition(interaction.client, {
        trigger: "admin",
        force: true,
      });

      if (result.outcome === "published" || result.outcome === "updated") {
        const edition = result.edition;
        const kindLabel =
          edition?.editionKind === "season_preview" ? "Season Preview" : "Weekly Edition";
        const verb = result.outcome === "updated" ? "updated" : "posted";
        const channelMention = edition?.channelId ? `<#${edition.channelId}>` : "the configured channel";
        const omittedSummary =
          result.omitted && result.omitted.length > 0
            ? ` (omitted: ${result.omitted.map((o) => `${o.section}: ${o.reason}`).join("; ")})`
            : "";
        await interaction.editReply({
          content: `📰 The Daily Drive (${kindLabel}) ${verb} in ${channelMention}.${omittedSummary}`,
        });
        return;
      }

      if (result.outcome === "not_eligible") {
        await interaction.editReply({
          content:
            "📰 Could not publish The Daily Drive: set `NEWSPAPER_CHANNEL_ID` or `ANNOUNCE_CHANNEL_ID` to enable posting.",
        });
        return;
      }

      if (result.outcome === "skipped") {
        await interaction.editReply({
          content: "📰 An edition is currently generating. Please wait a moment and try again.",
        });
        return;
      }

      await interaction.editReply({
        content:
          "Sorry, I couldn't publish The Daily Drive right now. The issue has been logged.",
      });
    } catch (error) {
      logError("Failed to generate The Daily Drive via /newspaper", error);
      await interaction.editReply({
        content:
          "Sorry, I couldn't publish The Daily Drive right now. Please try again shortly.",
      });
    }
  },
};
