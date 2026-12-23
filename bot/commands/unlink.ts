import { SlashCommandBuilder } from "discord.js";
import type { ChatInputCommandInteraction } from "discord.js";
import type { BotCommand } from "@/bot/commands/types";
import { getLeagueConfig } from "@/bot/config";
import { refreshEloCoaches } from "@/bot/elo";
import { isCommissioner } from "@/bot/permissions";
import { logError } from "@/bot/logger";
import { updateStatusDashboard } from "@/bot/statusDashboard";
import { getDynastyMemberLinkStore } from "@/bot/store/dynastyMemberLinks";
import { getReadyStore } from "@/bot/store/readyStore";

export const unlinkCommand: BotCommand = {
  data: new SlashCommandBuilder()
    .setName("unlink")
    .setDescription("Remove a user's Dynasty member link (commissioners only).")
    .addUserOption((option) =>
      option
        .setName("user")
        .setDescription("The Discord user to unlink.")
        .setRequired(true),
    ),

  async execute(interaction: ChatInputCommandInteraction) {
    if (!isCommissioner(interaction, getLeagueConfig())) {
      await interaction.reply({
        content: "Only commissioners can unlink Dynasty members.",
        ephemeral: true,
      });
      return;
    }

    const targetUser = interaction.options.getUser("user", true);
    await interaction.deferReply({ ephemeral: true });

    try {
      const [memberLink, team] = await Promise.all([
        getDynastyMemberLinkStore().unlinkDiscordUser(targetUser.id),
        getReadyStore().unlinkDiscordUser(targetUser.id),
      ]);

      if (memberLink) {
        await updateStatusDashboard(interaction.client);
        await refreshEloCoaches(memberLink.leagueId).catch((error) =>
          logError("Failed to update Elo coaches after unlinking a member", error));
      }

      if (!memberLink && !team) {
        await interaction.editReply({
          content: `${targetUser} isn't linked to a Dynasty member.`,
        });
        return;
      }

      const member = memberLink
        ? `Dynasty member ${memberLink.memberUserId} (team key ${memberLink.teamKey})`
        : "";
      const legacyTeam = team ? `legacy team **${team.name}**` : "";
      const removed = [member, legacyTeam].filter(Boolean).join(" and ");
      await interaction.editReply({
        content: `Unlinked ${targetUser} from ${removed}.`,
        allowedMentions: { parse: [] },
      });
    } catch (error) {
      logError("Failed to unlink Discord user", error);
      await interaction.editReply({
        content: "Sorry, I couldn't unlink that user right now. Please try again shortly.",
      });
    }
  },
};
