import { createHash } from "node:crypto";
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } from "discord.js";
import type { ButtonInteraction, InteractionReplyOptions } from "discord.js";
import { notifyCommissionersIfEveryoneReady } from "@/bot/allReadyNotifier";
import { buildCommissionerReadyPanel } from "@/bot/commands/commissionerReady";
import { getLeagueConfig } from "@/bot/config";
import { gameAssignmentLabel, gameScheduleSnapshot } from "@/bot/gameSchedule";
import { logError } from "@/bot/logger";
import { isCommissioner } from "@/bot/permissions";
import { updateStatusDashboard } from "@/bot/statusDashboard";
import { getReadyStore } from "@/bot/store/readyStore";
import { COMMISSIONER_GAMES_BUTTON_ID } from "@/bot/ui/readyMessage";
import type { ReadySummary, ReadySummaryEntry } from "@/lib/types";

const TEAM_PAGE_SIZE = 20;
const OPPONENT_PAGE_SIZE = 15;

function fingerprint(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 20);
}

function cycleId(summary: ReadySummary): string {
  return fingerprint(JSON.stringify([summary.dynastyId, summary.weekNumber, summary.startedAt]));
}

function scheduleId(summary: ReadySummary): string {
  const entries = summary.entries.map((entry) => [entry.team.id, entry.gameAssignment ?? null]);
  entries.sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  return fingerprint(JSON.stringify(entries));
}

function pageNumber(requested: number, count: number, size: number): number {
  return Math.max(0, Math.min(Number.isSafeInteger(requested) ? requested : 0, Math.max(0, Math.ceil(count / size) - 1)));
}

function teamButton(entry: ReadySummaryEntry, customId: string): ButtonBuilder {
  return new ButtonBuilder()
    .setCustomId(customId)
    .setLabel((entry.team.abbreviation || entry.team.name).slice(0, 80))
    .setStyle(entry.gameAssignment ? ButtonStyle.Success : ButtonStyle.Secondary);
}

function teamLine(entry: ReadySummaryEntry, summary: ReadySummary): string {
  const name = entry.team.abbreviation ? `${entry.team.abbreviation} — ${entry.team.name}` : entry.team.name;
  return `**${name.slice(0, 80)}** — ${gameAssignmentLabel(entry, summary.entries).slice(0, 70)}`;
}

type Panel = Pick<InteractionReplyOptions, "content" | "embeds" | "components" | "allowedMentions">;

export function buildCommissionerGamesPanel(summary: ReadySummary, requestedPage = 0, notice?: string): Panel {
  const page = pageNumber(requestedPage, summary.entries.length, TEAM_PAGE_SIZE);
  const pages = Math.max(1, Math.ceil(summary.entries.length / TEAM_PAGE_SIZE));
  const entries = summary.entries.slice(page * TEAM_PAGE_SIZE, (page + 1) * TEAM_PAGE_SIZE);
  const cycle = cycleId(summary);
  const rows: ActionRowBuilder<ButtonBuilder>[] = [];
  const enabled = summary.isGameWeek && Boolean(summary.startedAt);
  for (let i = 0; i < entries.length; i += 5) {
    rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(...entries.slice(i, i + 5).map((entry) =>
      teamButton(entry, `wg:t:${cycle}:${fingerprint(entry.team.id)}:${page}:0`).setDisabled(!enabled))));
  }
  const controls = new ActionRowBuilder<ButtonBuilder>();
  if (pages > 1) {
    controls.addComponents(
      new ButtonBuilder().setCustomId(`wg:l:${cycle}:${page - 1}`).setLabel("Previous").setStyle(ButtonStyle.Secondary).setDisabled(page === 0),
      new ButtonBuilder().setCustomId(`wg:l:${cycle}:${page + 1}`).setLabel("Next").setStyle(ButtonStyle.Secondary).setDisabled(page === pages - 1),
    );
  }
  controls.addComponents(new ButtonBuilder().setCustomId("wg:ready").setLabel("Back to Readiness").setStyle(ButtonStyle.Secondary));
  rows.push(controls);
  const description = entries.map((entry) => teamLine(entry, summary)).join("\n");
  return {
    content: notice ?? (!summary.isGameWeek
      ? "Game assignments can only be set during a game week."
      : !summary.startedAt
        ? "This week has no recorded start time. Use `/set-week` to start a new cycle before setting games."
        : "Choose a team to set its game. Each selection is saved immediately."),
    embeds: [new EmbedBuilder().setTitle(`Manage games — ${summary.weekName}`)
      .setDescription(description || "No teams are configured yet.")
      .setFooter({ text: `Page ${page + 1} of ${pages} · Green = assigned` })],
    components: rows,
    allowedMentions: { parse: [] },
  };
}

function buildAssignmentPanel(summary: ReadySummary, team: ReadySummaryEntry, teamPage: number, notice?: string): Panel {
  const cycle = cycleId(summary);
  const snapshot = scheduleId(summary);
  const teamId = fingerprint(team.team.id);
  const actions = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`wg:p:${cycle}:${teamId}:${teamPage}:0`).setLabel("PvP / Member").setStyle(ButtonStyle.Primary)
      .setDisabled(summary.entries.length < 2),
    new ButtonBuilder().setCustomId(`wg:s:${cycle}:${snapshot}:${teamId}:bye:${teamPage}`).setLabel("Bye").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`wg:s:${cycle}:${snapshot}:${teamId}:cpu:${teamPage}`).setLabel("CPU").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`wg:s:${cycle}:${snapshot}:${teamId}:clear:${teamPage}`).setLabel("Clear").setStyle(ButtonStyle.Danger),
  );
  const back = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`wg:l:${cycle}:${teamPage}`).setLabel("Back to Teams").setStyle(ButtonStyle.Secondary),
  );
  return {
    content: notice ?? `Choose a game for ${team.team.name.slice(0, 100)}. Select PvP / Member to choose another team.`,
    embeds: [new EmbedBuilder().setTitle("Choose a game")
      .setDescription(teamLine(team, summary))],
    components: [actions, back],
    allowedMentions: { parse: [] },
  };
}

function buildOpponentPanel(summary: ReadySummary, team: ReadySummaryEntry, teamPage: number, requestedPage: number, notice?: string): Panel {
  const cycle = cycleId(summary);
  const snapshot = scheduleId(summary);
  const teamId = fingerprint(team.team.id);
  const opponents = summary.entries.filter((entry) => entry.team.id !== team.team.id);
  const page = pageNumber(requestedPage, opponents.length, OPPONENT_PAGE_SIZE);
  const pages = Math.max(1, Math.ceil(opponents.length / OPPONENT_PAGE_SIZE));
  const entries = opponents.slice(page * OPPONENT_PAGE_SIZE, (page + 1) * OPPONENT_PAGE_SIZE);
  const rows: ActionRowBuilder<ButtonBuilder>[] = [];
  for (let i = 0; i < entries.length; i += 5) {
    rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(...entries.slice(i, i + 5).map((entry) =>
      teamButton(entry, `wg:s:${cycle}:${snapshot}:${teamId}:${fingerprint(entry.team.id)}:${teamPage}`))));
  }
  const controls = new ActionRowBuilder<ButtonBuilder>();
  if (pages > 1) {
    controls.addComponents(
      new ButtonBuilder().setCustomId(`wg:p:${cycle}:${teamId}:${teamPage}:${page - 1}`).setLabel("Previous").setStyle(ButtonStyle.Secondary).setDisabled(page === 0),
      new ButtonBuilder().setCustomId(`wg:p:${cycle}:${teamId}:${teamPage}:${page + 1}`).setLabel("Next").setStyle(ButtonStyle.Secondary).setDisabled(page === pages - 1),
    );
  }
  controls.addComponents(new ButtonBuilder().setCustomId(`wg:t:${cycle}:${teamId}:${teamPage}:0`).setLabel("Back to Game").setStyle(ButtonStyle.Secondary));
  rows.push(controls);
  const description = entries.map((entry) => teamLine(entry, summary)).join("\n");
  return {
    content: notice ?? `Choose a member opponent for ${team.team.name.slice(0, 100)}. The matchup is set for both teams.`,
    embeds: [new EmbedBuilder().setTitle("Choose a PvP opponent")
      .setDescription(description || "No other teams are configured.")
      .setFooter({ text: `Page ${page + 1} of ${pages} · Green = already assigned` })],
    components: rows,
    allowedMentions: { parse: [] },
  };
}

function findTeam(summary: ReadySummary, id: string): ReadySummaryEntry | undefined {
  const matches = summary.entries.filter((entry) => fingerprint(entry.team.id) === id);
  return matches.length === 1 ? matches[0] : undefined;
}

export async function handleCommissionerGamesButton(interaction: ButtonInteraction): Promise<boolean> {
  const { customId } = interaction;
  if (!customId.startsWith("wg:")) return false;
  if (!isCommissioner(interaction, getLeagueConfig())) {
    await interaction.reply({ content: "Only commissioners can manage game assignments.", ephemeral: true });
    return true;
  }
  await interaction.deferUpdate();
  try {
    const store = getReadyStore();
    const summary = await store.getReadySummary();
    if (customId === "wg:ready") {
      await interaction.editReply(buildCommissionerReadyPanel(summary));
      return true;
    }
    if (customId === COMMISSIONER_GAMES_BUTTON_ID) {
      await interaction.editReply(buildCommissionerGamesPanel(summary));
      return true;
    }
    const list = customId.match(/^wg:l:([a-f0-9]{20}):(-?\d+)$/);
    const team = customId.match(/^wg:t:([a-f0-9]{20}):([a-f0-9]{20}):(\d+):(-?\d+)$/);
    const pvp = customId.match(/^wg:p:([a-f0-9]{20}):([a-f0-9]{20}):(\d+):(-?\d+)$/);
    const save = customId.match(/^wg:s:([a-f0-9]{20}):([a-f0-9]{20}):([a-f0-9]{20}):([a-f0-9]{20}|bye|cpu|clear):(\d+)$/);
    const match = list ?? team ?? pvp ?? save;
    if (!match || match[1] !== cycleId(summary)) {
      await interaction.editReply(buildCommissionerGamesPanel(summary, 0, "The cycle changed or the control is invalid; the panel was refreshed."));
      return true;
    }
    if (list) {
      await interaction.editReply(buildCommissionerGamesPanel(summary, Number(list[2])));
      return true;
    }
    if (!summary.isGameWeek || !summary.startedAt) {
      await interaction.editReply(buildCommissionerGamesPanel(summary));
      return true;
    }
    if (team) {
      const selected = findTeam(summary, team[2]);
      if (!selected) {
        await interaction.editReply(buildCommissionerGamesPanel(summary, 0, "That team is no longer available; the panel was refreshed."));
      } else {
        await interaction.editReply(buildAssignmentPanel(summary, selected, Number(team[3])));
      }
      return true;
    }
    if (pvp) {
      const selected = findTeam(summary, pvp[2]);
      if (!selected) {
        await interaction.editReply(buildCommissionerGamesPanel(summary, 0, "That team is no longer available; the panel was refreshed."));
      } else {
        await interaction.editReply(buildOpponentPanel(summary, selected, Number(pvp[3]), Number(pvp[4])));
      }
      return true;
    }
    if (!save) return true;
    const page = Number(save[5]);
    if (save[2] !== scheduleId(summary)) {
      await interaction.editReply(buildCommissionerGamesPanel(summary, page, "The game schedule changed; the panel was refreshed."));
      return true;
    }
    const selected = findTeam(summary, save[3]);
    const opponent = save[4] === "bye" ? "BYE" : save[4] === "cpu" ? "CPU"
      : save[4] === "clear" ? null : findTeam(summary, save[4])?.team.id;
    if (!selected || opponent === undefined) {
      await interaction.editReply(buildCommissionerGamesPanel(summary, page, "A selected team is no longer available; the panel was refreshed."));
      return true;
    }
    try {
      await store.setGameAssignment(selected.team.id, opponent, summary.weekNumber, summary.startedAt, gameScheduleSnapshot(summary.entries));
    } catch (error) {
      logError("Failed to save game assignment", error);
      const current = await store.getReadySummary();
      const currentTeam = findTeam(current, save[3]);
      const detail = error instanceof Error ? error.message : "Please try again.";
      if (currentTeam && current.isGameWeek && current.startedAt && cycleId(current) === cycleId(summary)) {
        const isMember = /^[a-f0-9]{20}$/.test(save[4]);
        const refreshed = isMember
          ? buildOpponentPanel(current, currentTeam, page, 0, `Couldn't save: ${detail}`)
          : buildAssignmentPanel(current, currentTeam, page, `Couldn't save: ${detail}`);
        await interaction.editReply(refreshed);
      } else {
        await interaction.editReply(buildCommissionerGamesPanel(current, 0, `Couldn't save: ${detail}`));
      }
      return true;
    }
    await notifyCommissionersIfEveryoneReady(interaction.client);
    await updateStatusDashboard(interaction.client);
    await interaction.editReply(buildCommissionerGamesPanel(await store.getReadySummary(), page,
      "Game saved. Changed teams' readiness was reset; member matchups are assigned on both sides."));
  } catch (error) {
    logError("Failed to manage game assignments", error);
    const detail = error instanceof Error ? error.message : "Please try again.";
    await interaction.editReply({
      content: `Couldn't complete the update: ${detail} An assignment may already have been saved; reopen Manage Games to check.`,
      embeds: [],
      components: [],
    });
  }
  return true;
}
