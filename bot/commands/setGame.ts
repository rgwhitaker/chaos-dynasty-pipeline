import { createHash } from "node:crypto";
import { SlashCommandBuilder } from "discord.js";
import type { AutocompleteInteraction, ChatInputCommandInteraction } from "discord.js";
import { notifyCommissionersIfEveryoneReady } from "@/bot/allReadyNotifier";
import type { BotCommand } from "@/bot/commands/types";
import { getLeagueConfig } from "@/bot/config";
import { logError } from "@/bot/logger";
import { isCommissioner } from "@/bot/permissions";
import { updateStatusDashboard } from "@/bot/statusDashboard";
import { getReadyStore } from "@/bot/store/readyStore";

const SPECIAL = [
  { name: "Bye", value: "game:bye" },
  { name: "CPU", value: "game:cpu" },
  { name: "Clear assignment", value: "game:clear" },
];

function teamChoiceId(id: string): string {
  return `team:${createHash("sha256").update(id).digest("hex").slice(0, 20)}`;
}

export const setGameCommand: BotCommand = {
  data: new SlashCommandBuilder()
    .setName("set-game")
    .setDescription("Set a team's current game week matchup (commissioners only).")
    .addStringOption((option) => option.setName("team").setDescription("Team to schedule.")
      .setRequired(true).setAutocomplete(true))
    .addStringOption((option) => option.setName("opponent").setDescription("Bye, CPU, another team, or clear.")
      .setRequired(true).setAutocomplete(true)),

  async autocomplete(interaction: AutocompleteInteraction) {
    const focused = interaction.options.getFocused(true);
    if (focused.name !== "team" && focused.name !== "opponent") {
      await interaction.respond([]);
      return;
    }
    try {
      const query = String(focused.value).trim().toLowerCase();
      const special = focused.name === "opponent"
        ? SPECIAL.filter((choice) => choice.name.toLowerCase().includes(query))
        : [];
      const teams = await getReadyStore().searchTeams(query, 25 - special.length);
      await interaction.respond([
        ...special,
        ...teams.map((team) => ({
          name: (team.abbreviation ? `${team.name} (${team.abbreviation})` : team.name).slice(0, 100),
          value: teamChoiceId(team.id),
        })),
      ]);
    } catch (error) {
      logError("Failed to load game opponent choices", error);
      await interaction.respond([]);
    }
  },

  async execute(interaction: ChatInputCommandInteraction) {
    if (!isCommissioner(interaction, getLeagueConfig())) {
      await interaction.reply({ content: "Only commissioners can set game assignments.", ephemeral: true });
      return;
    }
    const teamChoice = interaction.options.getString("team", true);
    const choice = interaction.options.getString("opponent", true);
    const assignment = choice === "game:bye" ? "BYE"
      : choice === "game:cpu" ? "CPU"
        : choice === "game:clear" ? null
          : choice.startsWith("team:") ? choice : undefined;
    if (assignment === undefined || !teamChoice.startsWith("team:")) {
      await interaction.reply({ content: "Select an opponent from the autocomplete list.", ephemeral: true });
      return;
    }
    await interaction.deferReply({ ephemeral: true });
    try {
      const store = getReadyStore();
      const summary = await store.getReadySummary();
      if (!summary.isGameWeek) {
        await interaction.editReply("Game assignments can only be set during a game week.");
        return;
      }
      if (!summary.startedAt) {
        await interaction.editReply("This week has no recorded start time. Use `/set-week` to start a new cycle before setting games.");
        return;
      }
      const resolveTeam = (value: string) => {
        const matches = summary.entries.filter((entry) => teamChoiceId(entry.team.id) === value);
        if (matches.length !== 1) throw new Error("That team is no longer available; choose it again.");
        return matches[0].team.id;
      };
      const teamId = resolveTeam(teamChoice);
      const resolved = assignment?.startsWith("team:") ? resolveTeam(assignment) : assignment;
      await store.setGameAssignment(teamId, resolved, summary.weekNumber, summary.startedAt);
      await notifyCommissionersIfEveryoneReady(interaction.client);
      await updateStatusDashboard(interaction.client);
      await interaction.editReply("Game assignment saved. Changed teams' readiness was reset; member matchups are assigned on both sides.");
    } catch (error) {
      logError("Failed to set game assignment", error);
      const detail = error instanceof Error ? error.message : "Please try again.";
      await interaction.editReply(`Couldn't set the game assignment: ${detail}`);
    }
  },
};
