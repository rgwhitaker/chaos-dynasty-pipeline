import type { ButtonInteraction } from "discord.js";
import { notifyCommissionersIfEveryoneReady } from "@/bot/allReadyNotifier";
import { logError } from "@/bot/logger";
import { updateStatusDashboard } from "@/bot/statusDashboard";
import { getReadyStore } from "@/bot/store/readyStore";
import { readyCycleId, REMINDER_READY_BUTTON_PREFIX } from "@/bot/ui/readyMessage";

/** Mark only the clicking user's linked team ready without changing the reminder. */
export async function handleReminderReadyButton(interaction: ButtonInteraction): Promise<boolean> {
  if (!interaction.customId.startsWith(REMINDER_READY_BUTTON_PREFIX)) return false;
  await interaction.deferReply({ ephemeral: true });

  try {
    const store = getReadyStore();
    const summary = await store.getReadySummary();
    const cycle = interaction.customId.slice(REMINDER_READY_BUTTON_PREFIX.length);
    if (cycle !== readyCycleId(summary)) {
      await interaction.editReply("This reminder is for an earlier cycle. Use the latest reminder or `/status`.");
      return true;
    }

    const team = await store.getTeamByDiscordUserId(interaction.user.id);
    if (!team) {
      await interaction.editReply("You are not linked to a team. Ask a commissioner to link your Discord account.");
      return true;
    }

    await store.setReadyStatus(team.id, "READY", interaction.user.id, summary.weekNumber);
    const updated = await store.getReadySummary();
    if (readyCycleId(updated) !== cycle) {
      await interaction.editReply("The cycle changed while you were marking ready. Please check `/status`.");
      return true;
    }
    await updateStatusDashboard(interaction.client);
    await notifyCommissionersIfEveryoneReady(interaction.client);
    await interaction.editReply({
      content: `**${team.name}** is marked ready for ${summary.weekName}.`,
      allowedMentions: { parse: [] },
    });
  } catch (error) {
    logError("Failed to mark ready from a reminder", error);
    await interaction.editReply("I couldn't mark you ready. The week may have changed; please check `/status` and try again.");
  }
  return true;
}
