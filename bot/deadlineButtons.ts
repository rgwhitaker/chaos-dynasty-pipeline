import { deriveHolidayName } from "@/lib/holidays";
import type { ButtonInteraction } from "discord.js";
import { getReadyStore } from "@/bot/store/readyStore";
import { formatProjectedDeadlines, projectDeadlines } from "@/lib/deadlineProjection";
import { logError } from "@/bot/logger";

export const DEADLINES_BUTTON_ID = "deadlines:upcoming";

/** Ephemeral upcoming deadline list for the Deadlines button on the #lobby week post. */
export async function handleDeadlinesButton(interaction: ButtonInteraction): Promise<boolean> {
  if (interaction.customId !== DEADLINES_BUTTON_ID) return false;
  try {
    const week = await getReadyStore().getWeekState();
    const rows = projectDeadlines({
      fromWeekIndex: week.weekNumber,
      currentStartIso: week.advancedAt,
      currentDeadlineIso: week.deadline,
      currentHolidays: deriveHolidayName(week)?.split(", ") ?? [],
    });
    await interaction.reply({
      content: formatProjectedDeadlines(rows),
      ephemeral: true,
      allowedMentions: { parse: [] },
    });
  } catch (error) {
    logError("Failed to build the upcoming deadlines reply", error);
    if (!interaction.replied && !interaction.deferred) {
      await interaction.reply({
        content: "Upcoming deadlines are unavailable right now.",
        ephemeral: true,
        allowedMentions: { parse: [] },
      });
    }
  }
  return true;
}
