import { createHash } from "node:crypto";
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
} from "discord.js";
import type { ButtonInteraction, InteractionReplyOptions } from "discord.js";
import { notifyCommissionersIfEveryoneReady } from "@/bot/allReadyNotifier";
import { getLeagueConfig } from "@/bot/config";
import { logError } from "@/bot/logger";
import { isCommissioner } from "@/bot/permissions";
import { updateStatusDashboard } from "@/bot/statusDashboard";
import { getReadyStore } from "@/bot/store/readyStore";
import { COMMISSIONER_GAMES_BUTTON_ID, COMMISSIONER_READY_BUTTON_ID, readyCycleId } from "@/bot/ui/readyMessage";
import type { ReadySummary } from "@/lib/types";

const PANEL_PREFIX = "commissioner-ready";
const PAGE_SIZE = 20;

function fingerprint(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 20);
}

/** Render a private, paginated set of team readiness toggles. */
export function buildCommissionerReadyPanel(
  summary: ReadySummary,
  requestedPage = 0,
  notice?: string,
): Pick<InteractionReplyOptions, "content" | "embeds" | "components" | "allowedMentions"> {
  const pages = Math.max(1, Math.ceil(summary.entries.length / PAGE_SIZE));
  const page = Math.max(0, Math.min(requestedPage, pages - 1));
  const entries = summary.entries.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const cycle = readyCycleId(summary);
  const rows: ActionRowBuilder<ButtonBuilder>[] = [];

  for (let i = 0; i < entries.length; i += 5) {
    const buttons = entries.slice(i, i + 5).map((entry) => {
      const ready = entry.status === "READY";
      const button = new ButtonBuilder()
        .setCustomId(`${PANEL_PREFIX}:toggle:${cycle}:${page}:${ready ? "1" : "0"}:${fingerprint(entry.team.id)}`)
        .setStyle(ready ? ButtonStyle.Success : ButtonStyle.Danger);
      const customEmoji = entry.team.emoji?.match(/^<(a?):(\w{2,32}):(\d{17,20})>$/);
      if (customEmoji) {
        button.setEmoji({
          animated: customEmoji[1] === "a",
          name: customEmoji[2],
          id: customEmoji[3],
        });
      } else {
        button.setLabel((entry.team.emoji || entry.team.abbreviation || entry.team.name).slice(0, 80));
      }
      return button;
    });
    rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(...buttons));
  }

  const controls = new ActionRowBuilder<ButtonBuilder>();
  if (pages > 1) {
    controls.addComponents(
      new ButtonBuilder()
        .setCustomId(`${PANEL_PREFIX}:page:${cycle}:${page - 1}`)
        .setLabel("Previous")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(page === 0),
      new ButtonBuilder()
        .setCustomId(`${PANEL_PREFIX}:page:${cycle}:${page + 1}`)
        .setLabel("Next")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(page === pages - 1),
    );
  }
  controls.addComponents(new ButtonBuilder()
    .setCustomId(COMMISSIONER_GAMES_BUTTON_ID)
    .setLabel("Manage Games")
    .setStyle(ButtonStyle.Primary));
  rows.push(controls);

  const description = entries.length
    ? entries.map(({ team, status }) => {
        const label = team.emoji ?? team.abbreviation;
        return `${status === "READY" ? "🟢" : "🔴"} ${label ? `${label} — ` : ""}${team.name}`;
      }).join("\n")
    : "No teams are configured yet.";
  const embed = new EmbedBuilder()
    .setTitle(`Manage readiness — ${summary.weekName}`)
    .setDescription(description)
    .setFooter({ text: `Page ${page + 1} of ${pages} · Red = not ready, green = ready` });

  return {
    content: notice ?? "Select a team to toggle readiness, or choose Manage Games to set matchups.",
    embeds: [embed],
    components: rows,
    allowedMentions: { parse: [] },
  };
}

/** Open or update the commissioner-only readiness panel. */
export async function handleCommissionerReadyButton(
  interaction: ButtonInteraction,
): Promise<boolean> {
  const { customId } = interaction;
  const isOpen = customId === COMMISSIONER_READY_BUTTON_ID;
  if (!isOpen && !customId.startsWith(`${PANEL_PREFIX}:`)) {
    return false;
  }

  if (!isCommissioner(interaction, getLeagueConfig())) {
    await interaction.reply({
      content: "Only commissioners can manage other teams' readiness.",
      ephemeral: true,
    });
    return true;
  }

  if (isOpen) {
    await interaction.deferReply({ ephemeral: true });
  } else {
    await interaction.deferUpdate();
  }

  try {
    const store = getReadyStore();
    const summary = await store.getReadySummary();

    if (isOpen) {
      await interaction.editReply(buildCommissionerReadyPanel(summary));
      return true;
    }

    const pageMatch = customId.match(/^commissioner-ready:page:([a-f0-9]{20}):(-?\d+)$/);
    const toggleMatch = customId.match(
      /^commissioner-ready:toggle:([a-f0-9]{20}):(\d+):([01]):([a-f0-9]{20})$/,
    );
    if (!pageMatch && !toggleMatch) {
      await interaction.editReply(buildCommissionerReadyPanel(summary, 0, "Invalid control; the panel was refreshed."));
      return true;
    }

    const match = pageMatch ?? toggleMatch!;
    const page = Number(match[2]);
    if (match[1] !== readyCycleId(summary)) {
      await interaction.editReply(buildCommissionerReadyPanel(summary, 0, "The cycle changed; the panel was refreshed."));
      return true;
    }
    if (pageMatch) {
      await interaction.editReply(buildCommissionerReadyPanel(summary, page));
      return true;
    }

    const entry = summary.entries.find((candidate) => fingerprint(candidate.team.id) === toggleMatch![4]);
    if (!entry || (entry.status === "READY") !== (toggleMatch![3] === "1")) {
      await interaction.editReply(buildCommissionerReadyPanel(summary, page, "Readiness changed; the panel was refreshed."));
      return true;
    }

    await store.setReadyStatus(
      entry.team.id,
      entry.status === "READY" ? "NOT_READY" : "READY",
      interaction.user.id,
    );
    await updateStatusDashboard(interaction.client);
    await notifyCommissionersIfEveryoneReady(interaction.client);
    const updated = await store.getReadySummary();
    await interaction.editReply(buildCommissionerReadyPanel(updated, page));
  } catch (error) {
    logError("Failed to manage team readiness", error);
    await interaction.editReply({
      content: "Sorry, I couldn't update the readiness panel. Please try again.",
      embeds: [],
      components: [],
    });
  }
  return true;
}
