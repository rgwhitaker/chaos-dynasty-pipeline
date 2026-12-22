import type {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonInteraction,
} from "discord.js";
import { executeAdvance, postAdvanceAnnouncements } from "@/bot/commands/advance";

const ADVANCE_CONFIRM_ID = "week-advance:confirm";
const ADVANCE_CANCEL_ID = "week-advance:cancel";
const ADVANCE_EMOJI = "⏭️";

/**
 * Encode an optional deadline override (in hours) onto the Confirm button's
 * custom id. Because interactions are dispatched by custom id from the client's
 * global listener (not per-message collectors), any state the confirm step needs
 * — here, the `/advance` command's `deadline_hours` option — has to travel on the
 * id itself so it survives a bot restart. Format: `<confirm-id>` or
 * `<confirm-id>:<hours>`.
 */
function buildConfirmCustomId(deadlineOverrideHours?: number): string {
  const base = ADVANCE_CONFIRM_ID;
  return deadlineOverrideHours !== undefined
    ? `${base}:${deadlineOverrideHours}`
    : base;
}

/** Whether a custom id is a Confirm-Advance click (with or without a deadline). */
function isConfirmCustomId(customId: string): boolean {
  const base = ADVANCE_CONFIRM_ID;
  return customId === base || customId.startsWith(`${base}:`);
}

/** Parse the optional deadline override encoded on a Confirm button custom id. */
function parseConfirmDeadline(customId: string): number | undefined {
  const base = ADVANCE_CONFIRM_ID;
  if (!customId.startsWith(`${base}:`)) {
    return undefined;
  }
  const parsed = Number.parseInt(customId.slice(base.length + 1), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

/**
 * Build the ephemeral confirmation prompt for `/advance`. The optional deadline
 * override is encoded on the Confirm button so it survives bot restarts.
 */
export async function buildAdvanceConfirmRow(
  deadlineOverrideHours?: number,
): Promise<ActionRowBuilder<ButtonBuilder>> {
  const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = await import(
    /* webpackIgnore: true */ "discord.js"
  );

  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(buildConfirmCustomId(deadlineOverrideHours))
      .setLabel("Confirm Advance")
      .setEmoji(ADVANCE_EMOJI)
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(ADVANCE_CANCEL_ID)
      .setLabel("Cancel")
      .setStyle(ButtonStyle.Secondary),
  );
}

/**
 * The `/advance` command opens an ephemeral Confirm / Cancel prompt. Confirming
 * rolls the in-bot week, recalculates its deadline, refreshes the dashboard, and
 * posts the public announcement.
 *
 * Because dispatch happens from the client's global `InteractionCreate` listener
 * keyed on custom id (not per-message collectors), these buttons keep working
 * after a bot restart with no re-registration. Returns `true` when the
 * interaction was one of the advance buttons so the caller can stop dispatching.
 */
export async function handleAdvanceButton(
  interaction: ButtonInteraction,
): Promise<boolean> {
  const { customId } = interaction;
  const isConfirm = isConfirmCustomId(customId);

  if (customId !== ADVANCE_CANCEL_ID && !isConfirm) {
    return false;
  }

  if (customId === ADVANCE_CANCEL_ID) {
    await interaction.update({
      content: "Advance cancelled — nothing was changed.",
      components: [],
    });
    return true;
  }

  // Confirmed: run the shared advance logic and announce the result.
  await interaction.update({ content: "⏳ Advancing the week…", components: [] });

  try {
    const deadlineOverrideHours = parseConfirmDeadline(customId);
    const { result, payload } = await executeAdvance(interaction.client, {
      force: true,
      deadlineOverrideHours,
    });

    if (result.advanced) {
      await postAdvanceAnnouncements(interaction.client, result, interaction.channel);
      await interaction.editReply({
        content: `✅ Advanced to **${result.currentWeekName}**. The announcement has been posted.`,
        components: [],
      });
      return true;
    }

    // Not advanced (end of season): surface the reason to the clicker privately
    // without spamming the channel.
    await interaction.editReply(payload);
  } catch (error) {
    console.error("[advance-button] Failed to advance the week", error);
    await interaction.editReply({
      content: "Sorry, I couldn't advance the week right now. Please try again shortly.",
      components: [],
    });
  }

  return true;
}
