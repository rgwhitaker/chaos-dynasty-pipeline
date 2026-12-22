import { createHash } from "node:crypto";
import type {
  ActionRowBuilder,
  ButtonBuilder,
  EmbedBuilder,
  InteractionReplyOptions,
} from "discord.js";
import type { ReadySummary } from "@/lib/types";
import { gameAssignmentLabel } from "@/bot/gameSchedule";

/** Custom ids for the ready-status buttons (namespaced by feature). */
export const READY_BUTTON_IDS = {
  markReady: "ready:mark",
  markNotReady: "ready:unmark",
  refresh: "ready:refresh",
} as const;

/**
 * Custom ids for the buttons shown on the persistent status dashboard message.
 * They are distinct from {@link READY_BUTTON_IDS} so the shared button handler
 * can tell which message it is editing (the ephemeral `/status` reply vs. the
 * single shared dashboard message) and re-render it with the matching layout.
 */
export const DASHBOARD_BUTTON_IDS = {
  markReady: "status-dashboard:mark",
  markNotReady: "status-dashboard:unmark",
  refresh: "status-dashboard:refresh",
} as const;

/**
 * Custom ids for the commissioner-only Advance flow on the persistent status
 * dashboard message. `advance` opens an ephemeral confirmation; `confirm` and
 * `cancel` back the two buttons on that confirmation prompt. They share the
 * dashboard id namespace so the interaction router can recognise and dispatch
 * them from the global `InteractionCreate` listener, which keeps them working
 * across bot restarts with no per-message collectors to re-register.
 */
export const DASHBOARD_ADVANCE_BUTTON_IDS = {
  advance: "status-dashboard:advance",
  confirm: "status-dashboard:advance-confirm",
  cancel: "status-dashboard:advance-cancel",
} as const;

/** Opens the private commissioner readiness panel from the dashboard. */
export const COMMISSIONER_READY_BUTTON_ID = "status-dashboard:manage-ready";
export const COMMISSIONER_GAMES_BUTTON_ID = "wg:open";

export const REMINDER_READY_BUTTON_PREFIX = "reminder-ready:";

export function readyCycleId(summary: Pick<ReadySummary, "weekNumber" | "deadline" | "originalDeadline">): string {
  return createHash("sha256").update(`${summary.weekNumber}:${summary.originalDeadline ?? summary.deadline ?? ""}`).digest("hex").slice(0, 20);
}

export async function buildReminderReadyButtonRow(
  summary: Pick<ReadySummary, "weekNumber" | "deadline" | "originalDeadline">,
): Promise<ActionRowBuilder<ButtonBuilder>> {
  const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = await import(
    /* webpackIgnore: true */ "discord.js"
  );
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`${REMINDER_READY_BUTTON_PREFIX}${readyCycleId(summary)}`)
      .setLabel("Mark Ready")
      .setEmoji("✅")
      .setStyle(ButtonStyle.Success),
  );
}

/** The shape of a set of ready-button custom ids (mark / unmark / refresh). */
export type ReadyButtonIds = {
  markReady: string;
  markNotReady: string;
  refresh: string;
};

const READY_EMOJI = "✅";
const NOT_READY_EMOJI = "⛔";

/** Emoji used on the commissioner Advance button + confirmation prompt. */
export const ADVANCE_EMOJI = "⏭️";

/**
 * Format an ISO deadline as a Discord timestamp so every viewer sees it in their
 * own timezone, with a relative "in N hours" hint. Returns `undefined` when
 * there is no deadline to show.
 */
export function formatDeadline(deadline?: string): string | undefined {
  if (!deadline) {
    return undefined;
  }
  const parsed = Date.parse(deadline);
  if (Number.isNaN(parsed)) {
    return undefined;
  }
  const unix = Math.floor(parsed / 1000);
  return `<t:${unix}:F> (<t:${unix}:R>)`;
}

/**
 * Build the human-readable body describing every team's readiness for the
 * current week. Kept separate from the embed so it can be reused in plain-text
 * contexts (logs, tests) if needed.
 */
export function formatReadyLines(summary: ReadySummary): string {
  if (summary.entries.length === 0) {
    return "_No teams are configured yet._";
  }

  return summary.entries
    .map((entry) => {
      const emoji = entry.status === "READY" ? READY_EMOJI : NOT_READY_EMOJI;
      const teamEmoji = entry.team.emoji ? `${entry.team.emoji} ` : "";
      const owner = entry.team.userId ? ` — <@${entry.team.userId}>` : " — _unlinked_";
      const game = summary.isGameWeek ? ` — ${gameAssignmentLabel(entry, summary.entries)}` : "";
      return `${emoji} ${teamEmoji}**${entry.team.name}**${owner}${game}`;
    })
    .join("\n");
}

export function formatReadyProgress(summary: ReadySummary): string {
  const progress = `${summary.readyCount}/${summary.requiredCount} ready` +
    (summary.requiredCount !== summary.totalCount ? ` (of ${summary.totalCount} teams)` : "");
  return summary.isGameWeek && summary.entries.some((entry) => entry.gameAssignment === "BYE")
    ? `${progress} (byes excluded)`
    : progress;
}

export function formatStatusSource(summary: ReadySummary): string | undefined {
  if (summary.statusSource === "dynasty_api") {
    const period = summary.statusPeriod ? ` · ${summary.statusPeriod}` : "";
    const capturedAtMs = summary.statusCapturedAt
      ? Date.parse(summary.statusCapturedAt)
      : Number.NaN;
    const capturedAt = Number.isFinite(capturedAtMs)
      ? ` · updated <t:${Math.floor(capturedAtMs / 1000)}:R>`
      : "";
    return `Dynasty API${period}${capturedAt}`;
  }

  if (summary.statusSource === "discord") {
    return summary.statusSourceNote
      ? `Discord fallback · ${summary.statusSourceNote}`
      : "Discord readiness";
  }

  return undefined;
}

/**
 * Build the shared Mark Ready / Mark Not Ready / Refresh button row. The custom
 * ids are passed in so the same layout can back both the `/status` reply and the
 * persistent status dashboard while remaining individually addressable by the
 * button handler. discord.js runtime classes are imported dynamically to match
 * the rest of the UI modules.
 */
export async function buildReadyButtonRow(
  ids: ReadyButtonIds,
  allowManualReadiness = true,
): Promise<ActionRowBuilder<ButtonBuilder>> {
  const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = await import(
    /* webpackIgnore: true */ "discord.js"
  );

  const row = new ActionRowBuilder<ButtonBuilder>();
  if (allowManualReadiness) {
    row.addComponents(
      new ButtonBuilder()
      .setCustomId(ids.markReady)
      .setLabel("Mark Ready")
      .setEmoji(READY_EMOJI)
      .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
      .setCustomId(ids.markNotReady)
      .setLabel("Mark Not Ready")
      .setStyle(ButtonStyle.Secondary),
    );
  }
  row.addComponents(
    new ButtonBuilder()
      .setCustomId(ids.refresh)
      .setLabel("Refresh")
      .setStyle(ButtonStyle.Primary),
  );
  return row;
}

/**
 * Build the rich status embed shown by `/status`, `/ready`, and button updates.
 * discord.js runtime classes are imported dynamically so this module can be
 * loaded without eagerly pulling in the (server-external) discord.js package.
 */
export async function buildReadyStatusMessage(
  summary: ReadySummary,
): Promise<Pick<InteractionReplyOptions, "embeds" | "components">> {
  const { EmbedBuilder } = await import(/* webpackIgnore: true */ "discord.js");

  const progress = formatReadyProgress(summary);

  const embed: EmbedBuilder = new EmbedBuilder()
    .setTitle(`${summary.weekName} — Ready Check`)
    .setDescription(formatReadyLines(summary))
    .addFields({ name: "Progress", value: progress, inline: true })
    .setColor(summary.canAdvance ? 0x2ecc71 : 0xe67e22)
    .setFooter({
      text: summary.canAdvance
        ? "All required teams are ready."
        : summary.isGameWeek && !summary.gameScheduleComplete
          ? "Early advance requires a game assignment for every team."
          : "Waiting on more teams to mark ready.",
    })
    .setTimestamp(new Date());

  const statusSource = formatStatusSource(summary);
  if (statusSource) {
    embed.addFields({ name: "Status source", value: statusSource, inline: true });
  }

  // Surface the current week's deadline when one is set.
  const deadline = formatDeadline(summary.deadline);
  if (deadline) {
    embed.addFields({ name: "Deadline", value: deadline, inline: true });
  }

  const row: ActionRowBuilder<ButtonBuilder> = await buildReadyButtonRow(
    READY_BUTTON_IDS,
    summary.statusSource !== "dynasty_api",
  );

  return { embeds: [embed], components: [row] };
}
