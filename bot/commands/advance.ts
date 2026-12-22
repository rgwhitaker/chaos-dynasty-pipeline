import { SlashCommandBuilder } from "discord.js";
import type {
  ChatInputCommandInteraction,
  Client,
  InteractionReplyOptions,
  MessageCreateOptions,
} from "discord.js";
import { buildAdvanceConfirmRow } from "@/bot/commands/advanceButton";
import type { BotCommand } from "@/bot/commands/types";
import { fetchSendableTextChannel } from "@/bot/channels";
import { getAnnounceChannelId, getLeagueConfig } from "@/bot/config";
import { logError } from "@/bot/logger";
import { updateStatusDashboard } from "@/bot/statusDashboard";
import { getReadyStore } from "@/bot/store/readyStore";
import type { AdvanceOptions } from "@/bot/store/readyStore";
import { MS_PER_HOUR } from "@/bot/time";
import { formatDeadline } from "@/bot/ui/weekDeadline";
import type { AdvanceResult } from "@/lib/types";

/**
 * A minimal channel that can receive the public advance announcement. Both a
 * fetched announce channel and the interaction channel satisfy this.
 */
type SendableChannel = { send: (options: MessageCreateOptions) => Promise<unknown> };

/** Narrow an unknown channel to something we can `.send()` an announcement to. */
function asSendableChannel(channel: unknown): SendableChannel | undefined {
  if (
    channel &&
    typeof channel === "object" &&
    "send" in channel &&
    typeof (channel as SendableChannel).send === "function"
  ) {
    return channel as SendableChannel;
  }
  return undefined;
}

/** Bounds for the optional deadline override (in hours). */
const MIN_DEADLINE_HOURS = 1;
const MAX_DEADLINE_HOURS = 720; // 30 days

/** A ready-to-send message payload describing the outcome of an advance attempt. */
export type AdvanceReplyPayload = Pick<
  InteractionReplyOptions,
  "content"
>;

export async function buildAdvanceReplyPayload(
  result: AdvanceResult,
): Promise<AdvanceReplyPayload> {
  if (!result.advanced) {
    return {
      content: "The dynasty is already at the end of the season and cannot advance further.",
    };
  }

  const deadline = formatDeadline(result.deadline);
  const deadlineLine = deadline ? `\n🗓️ Deadline: ${deadline}` : "";
  const nextAdvanceLine = formatNextAdvanceLine(result.deadline);

  return {
    content:
      `📢 The dynasty has advanced from **${result.previousWeekName}** to ` +
      `**${result.currentWeekName}**!${deadlineLine}${nextAdvanceLine}`,
  };
}

export async function executeAdvance(
  client: Client,
  options: AdvanceOptions,
): Promise<{ result: AdvanceResult; payload: AdvanceReplyPayload }> {
  const store = getReadyStore();
  const result = await store.advanceWeek(options);
  const payload = await buildAdvanceReplyPayload(result);

  if (result.advanced) {
    await updateStatusDashboard(client);
  }

  return { result, payload };
}

/**
 * Build the mass-tag mention (and matching `allowedMentions`) used to ping the
 * whole league in the public advance announcement. Uses the configured league
 * role when set, otherwise falls back to `@everyone`.
 */
function buildMassTag(): { mention: string; allowedMentions: Record<string, unknown> } {
  const { leagueRoleId } = getLeagueConfig();
  if (leagueRoleId) {
    return {
      mention: `<@&${leagueRoleId}>`,
      allowedMentions: { roles: [leagueRoleId] },
    };
  }
  return { mention: "@everyone", allowedMentions: { parse: ["everyone"] } };
}

/**
 * Post the public "week advanced" announcement, mass-tagging the whole league.
 *
 * The announcement is posted to the configured announce channel (falling back to
 * `fallbackChannel` — usually the channel the advance was triggered from — when
 * `ANNOUNCE_CHANNEL_ID` is unset). It never falls back to the status channel.
 * Best-effort: it logs and swallows errors so a failed announcement never breaks
 * the advance flow.
 */
export async function postAdvanceAnnouncements(
  client: Client,
  result: AdvanceResult,
  fallbackChannel?: unknown,
): Promise<void> {
  if (!result.advanced) {
    return;
  }

  try {
    const channelId = getAnnounceChannelId();

    // Prefer the configured announce channel; otherwise post wherever the
    // advance was triggered from.
    let channel: SendableChannel | undefined;
    if (channelId) {
      channel = asSendableChannel(await fetchSendableTextChannel(client, channelId));
    }
    if (!channel) {
      channel = asSendableChannel(fallbackChannel);
    }
    if (!channel) {
      logError("Advance announcement skipped: no sendable announce channel could be resolved.");
      return;
    }

    // Public announcement, mass-tagging the whole league.
    const payload = await buildAdvanceReplyPayload(result);
    const { mention, allowedMentions } = buildMassTag();
    const announcement = payload.content ? `${mention}\n${payload.content}` : mention;
    await channel.send({
      content: announcement,
      allowedMentions,
    } as MessageCreateOptions);
  } catch (error) {
    logError("Failed to post the advance announcement", error);
  }
}

/**
 * `/advance` — advance the in-bot calendar to the next week after confirmation.
 *
 * An optional `deadline_hours` overrides the automatically-calculated deadline
 * window for the new week (e.g. force 24h even on a 48h game week).
 *
 * Advancing rolls the week forward and announces the new week. Generating the
 * Weekly Newspaper is fully manual via `/newspaper`.
 */
export const advanceCommand: BotCommand = {
  data: new SlashCommandBuilder()
    .setName("advance")
    .setDescription("Advance the league to the next week after confirmation.")
    .addIntegerOption((option) =>
      option
        .setName("deadline_hours")
        .setDescription(
          "Override the new week's deadline window, in hours (default: 48 game weeks / 24 otherwise).",
        )
        .setMinValue(MIN_DEADLINE_HOURS)
        .setMaxValue(MAX_DEADLINE_HOURS),
    ),

  async execute(interaction: ChatInputCommandInteraction) {
    const deadlineOverrideHours =
      interaction.options.getInteger("deadline_hours") ?? undefined;

    // Advancing no longer requires teams to be ready, but we still guard against
    // an accidental advance with a confirmation prompt. The shared Advance button
    // handler runs the actual advance once Confirm is pressed; any deadline
    // override is carried on the Confirm button's custom id.
    const row = await buildAdvanceConfirmRow(deadlineOverrideHours);
    await interaction.reply({
      content:
        "⚠️ **Advance the dynasty to the next week?**\n" +
        "This moves the in-bot season calendar forward and posts a public announcement. " +
        "It does not advance the game in Dynasty. Use `/set-week` to move back.",
      components: [row],
      ephemeral: true,
    });
  },
};

/**
 * Build the "We will advance again in ~N hours" line from the new deadline, so
 * the announcement clearly states when the next advance window closes. Returns
 * an empty string when there is no deadline (or it is already in the past).
 */
function formatNextAdvanceLine(deadline?: string): string {
  if (!deadline) {
    return "";
  }

  const parsed = Date.parse(deadline);
  if (Number.isNaN(parsed)) {
    return "";
  }

  const hours = Math.round((parsed - Date.now()) / MS_PER_HOUR);
  if (hours <= 0) {
    return "";
  }

  const unit = hours === 1 ? "hour" : "hours";
  return `\n⏭️ Next calendar advance window: ~${hours} ${unit}.`;
}
