import { SlashCommandBuilder } from "discord.js";
import type { ChatInputCommandInteraction } from "discord.js";
import type { BotCommand } from "@/bot/commands/types";
import { getLeagueConfig } from "@/bot/config";
import { isCommissioner } from "@/bot/permissions";
import { sendNotReadyReminder } from "@/bot/reminders";
import { REMINDER_INTERVAL_MS } from "@/bot/scheduler";
import { updateStatusDashboard } from "@/bot/statusDashboard";
import { getBotStateStore } from "@/bot/store/botStateStore";
import { MS_PER_HOUR } from "@/bot/time";

/**
 * `/remind` — send the not-ready reminder right now instead of waiting for the
 * 12h scheduler window. Roasts are only included in the final 12h before the
 * cycle deadline. Restricted to commissioners.
 *
 * When a reminder is actually posted, `last_reminder_at` is moved forward (the
 * same bookkeeping the scheduler does) so the next automatic reminder fires a
 * full interval later instead of double-pinging the league.
 */
export const remindCommand: BotCommand = {
  data: new SlashCommandBuilder()
    .setName("remind")
    .setDescription(
      "Ping the not-ready teams now instead of waiting for the next reminder (commissioners only).",
    ),

  async execute(interaction: ChatInputCommandInteraction) {
    const config = getLeagueConfig();

    // Permission check: commissioners only (same rule as `/set-week`).
    if (!isCommissioner(interaction, config)) {
      await interaction.reply({
        content: "Only commissioners can send a reminder.",
        ephemeral: true,
      });
      return;
    }

    // Roast generation can take up to ~30s, so defer. Ephemeral keeps the
    // receipt out of the channel — the reminder itself is posted publicly.
    await interaction.deferReply({ ephemeral: true });

    try {
      const reminded = await sendNotReadyReminder(interaction.client);

      if (reminded === 0) {
        await interaction.editReply({
          content:
            "No reminder was sent: either every linked team is already ready, " +
            "or no reminder channel is configured (check the bot logs for details).",
        });
        return;
      }

      // Match the scheduler's bookkeeping so the next automatic reminder is a
      // full interval from now instead of double-pinging everyone.
      await getBotStateStore().setLastReminderAt(new Date().toISOString());
      await updateStatusDashboard(interaction.client);

      const intervalHours = REMINDER_INTERVAL_MS / MS_PER_HOUR;
      await interaction.editReply({
        content:
          `⏰ Reminder sent — pinged ${reminded} not-ready team(s). ` +
          `The next automatic reminder is rescheduled for ~${intervalHours}h from now.`,
      });
    } catch (error) {
      console.error("[remind] Failed to send the reminder", error);
      await interaction.editReply({
        content: "Sorry, I couldn't send the reminder right now. Please try again shortly.",
      });
    }
  },
};
