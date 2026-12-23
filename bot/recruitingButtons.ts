import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  type ButtonInteraction,
  type MessageActionRowComponentBuilder,
  type StringSelectMenuInteraction,
} from "discord.js";
import { logError } from "@/bot/logger";
import { getRecruitingViewData } from "@/bot/recruiting";
import { siteUrl } from "@/lib/website/siteLinks";
import {
  renderRecruitingClassPoster,
  renderRecruitingCommitPoster,
  renderTeamRecruitingBoardPoster,
} from "@/bot/ui/recruitingPoster";
import {
  formatRecruitingEvents,
  formatRecruitingSummary,
  formatTeamRecruitingBoard,
  type WeeklyRecruitingHighlights,
} from "@/lib/recruiting/news";

export const RECRUITING_CUSTOM_ID_PREFIX = "recruiting:";
export const RECRUITING_COMMITS_PAGE_SIZE = 8;
export const RECRUITING_REFRESH_COOLDOWN_MS = 30_000;
const NO_DATA_MESSAGE =
  "Recruiting data isn't available yet. It shows up after the Dynasty's next sync.";

const globalForRecruitingButtons = globalThis as typeof globalThis & {
  recruitingRefreshTimestamps?: Map<string, number>;
};

function refreshTimestamps(): Map<string, number> {
  if (!globalForRecruitingButtons.recruitingRefreshTimestamps) {
    globalForRecruitingButtons.recruitingRefreshTimestamps = new Map();
  }
  return globalForRecruitingButtons.recruitingRefreshTimestamps;
}

export function resetRecruitingRefreshCooldownsForTests(): void {
  globalForRecruitingButtons.recruitingRefreshTimestamps?.clear();
}

export function buildTeamSwitcherRow(
  h: WeeklyRecruitingHighlights,
  selectedTeamKey?: number,
): ActionRowBuilder<MessageActionRowComponentBuilder> | undefined {
  const teams = h.leagueStandings;
  if (teams.length === 0) return undefined;

  if (teams.length <= 5) {
    const row = new ActionRowBuilder<MessageActionRowComponentBuilder>();
    for (const team of teams) {
      const label = team.teamName.slice(0, 80);
      row.addComponents(
        new ButtonBuilder()
          .setCustomId(`recruiting:team:${team.teamKey}:0`)
          .setLabel(label)
          .setStyle(
            selectedTeamKey === team.teamKey
              ? ButtonStyle.Primary
              : ButtonStyle.Secondary,
          ),
      );
    }
    return row;
  }

  const select = new StringSelectMenuBuilder()
    .setCustomId("recruiting:team-select")
    .setPlaceholder("Select a league team board...")
    .addOptions(
      teams.slice(0, 25).map((team) => ({
        label: team.teamName.slice(0, 100),
        value: String(team.teamKey),
        description: team.ownerName
          ? `${team.ownerName} · ${team.rank > 0 ? `#${team.rank}` : "NR"}`.slice(0, 100)
          : (team.rank > 0 ? `#${team.rank} National` : "Unranked"),
        default: selectedTeamKey === team.teamKey,
      })),
    );
  return new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(select);
}

export function buildRecruitingComponents(
  h: WeeklyRecruitingHighlights,
  options?: {
    activeView?: "standings" | "commits" | "team";
    page?: number;
    totalPages?: number;
    selectedTeamKey?: number;
    includeTeamSwitcher?: boolean;
    includeRefresh?: boolean;
  },
): ActionRowBuilder<MessageActionRowComponentBuilder>[] {
  const rows: ActionRowBuilder<MessageActionRowComponentBuilder>[] = [];
  const includeTeamSwitcher = options?.includeTeamSwitcher ?? true;
  if (includeTeamSwitcher) {
    const teamRow = buildTeamSwitcherRow(h, options?.selectedTeamKey);
    if (teamRow) rows.push(teamRow);
  }

  const navRow = new ActionRowBuilder<MessageActionRowComponentBuilder>();
  navRow.addComponents(
    new ButtonBuilder()
      .setCustomId("recruiting:standings")
      .setLabel("Class Standings")
      .setStyle(
        options?.activeView === "standings" ? ButtonStyle.Primary : ButtonStyle.Secondary,
      ),
    new ButtonBuilder()
      .setCustomId("recruiting:commits:0")
      .setLabel("Recent Commits")
      .setStyle(
        options?.activeView === "commits" ? ButtonStyle.Primary : ButtonStyle.Secondary,
      ),
  );

  if (options?.activeView === "commits" && (options.totalPages ?? 1) > 1) {
    const page = Math.max(0, options.page ?? 0);
    const totalPages = Math.max(1, options.totalPages ?? 1);
    navRow.addComponents(
      new ButtonBuilder()
        .setCustomId(`recruiting:commits:${Math.max(0, page - 1)}`)
        .setLabel("◀")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(page <= 0),
      new ButtonBuilder()
        .setCustomId(`recruiting:commits:${Math.min(totalPages - 1, page + 1)}`)
        .setLabel("▶")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(page >= totalPages - 1),
    );
  }

  if (options?.includeRefresh ?? true) {
    navRow.addComponents(
      new ButtonBuilder()
        .setCustomId("recruiting:refresh")
        .setLabel("Refresh")
        .setStyle(ButtonStyle.Secondary),
    );
  }

  if (navRow.components.length < 5) {
    navRow.addComponents(
      new ButtonBuilder()
        .setLabel("Web Board")
        .setStyle(ButtonStyle.Link)
        .setURL(siteUrl("/recruiting")),
    );
  }

  rows.push(navRow);
  return rows;
}

export async function handleRecruitingButton(
  interaction: ButtonInteraction,
): Promise<boolean> {
  const customId = interaction.customId;
  if (!customId.startsWith(RECRUITING_CUSTOM_ID_PREFIX)) {
    return false;
  }

  const parts = customId.split(":");
  const action = parts[1];

  if (action === "refresh") {
    const messageId = interaction.message?.id ?? interaction.id;
    const now = Date.now();
    const lastRefresh = refreshTimestamps().get(messageId) ?? 0;
    if (now - lastRefresh < RECRUITING_REFRESH_COOLDOWN_MS) {
      const remainingSec = Math.ceil(
        (RECRUITING_REFRESH_COOLDOWN_MS - (now - lastRefresh)) / 1000,
      );
      await interaction.reply({
        content: `Recruiting data was just refreshed. Try again in ${remainingSec}s.`,
        ephemeral: true,
      });
      return true;
    }
    refreshTimestamps().set(messageId, now);

    await interaction.deferUpdate();
    try {
      const view = await getRecruitingViewData({ cacheMaxAgeMs: 0 });
      if (!view) {
        await interaction.followUp({ content: NO_DATA_MESSAGE, ephemeral: true });
        return true;
      }
      const poster = await renderRecruitingClassPoster(view.highlights);
      await interaction.editReply({
        content: formatRecruitingSummary(view.highlights),
        // Clear the previous poster so Discord replaces it instead of stacking images.
        attachments: [],
        files: [{ attachment: poster.attachment, name: poster.name }],
        components: buildRecruitingComponents(view.highlights, {
          activeView: "standings",
        }),
        allowedMentions: { parse: [] },
      });
    } catch (error) {
      logError("Failed to refresh recruiting message", error);
      await interaction.followUp({
        content:
          "I couldn't refresh recruiting data from the Dynasty API. Please try again; the error was logged.",
        ephemeral: true,
      });
    }
    return true;
  }

  // All non-refresh views are ephemeral so the channel doesn't fill up.
  await interaction.deferReply({ ephemeral: true });

  try {
    const view = await getRecruitingViewData();
    if (!view) {
      await interaction.editReply({ content: NO_DATA_MESSAGE });
      return true;
    }

    if (action === "standings") {
      const poster = await renderRecruitingClassPoster(view.highlights);
      await interaction.editReply({
        content: formatRecruitingSummary(view.highlights),
        files: [{ attachment: poster.attachment, name: poster.name }],
        components: buildRecruitingComponents(view.highlights, {
          activeView: "standings",
          includeRefresh: false,
        }),
        allowedMentions: { parse: [] },
      });
      return true;
    }

    if (action === "commits") {
      const rawPage = Number.parseInt(parts[2] ?? "0", 10);
      const events = view.allLeagueEvents;
      const totalPages = Math.max(1, Math.ceil(events.length / RECRUITING_COMMITS_PAGE_SIZE));
      const page = Number.isFinite(rawPage)
        ? Math.max(0, Math.min(rawPage, totalPages - 1))
        : 0;
      const pageEvents = events.slice(
        page * RECRUITING_COMMITS_PAGE_SIZE,
        (page + 1) * RECRUITING_COMMITS_PAGE_SIZE,
      );
      const poster = await renderRecruitingCommitPoster(view.highlights, pageEvents);
      const title = `League Recruiting Wire (Page ${page + 1}/${totalPages})`;
      await interaction.editReply({
        content: formatRecruitingEvents(pageEvents, {
          title,
          maxItems: RECRUITING_COMMITS_PAGE_SIZE,
        }),
        files: [{ attachment: poster.attachment, name: poster.name }],
        components: buildRecruitingComponents(view.highlights, {
          activeView: "commits",
          page,
          totalPages,
          includeRefresh: false,
        }),
        allowedMentions: { parse: [] },
      });
      return true;
    }

    if (action === "team") {
      const teamKey = Number.parseInt(parts[2] ?? "", 10);
      if (!Number.isFinite(teamKey) || !view.highlights.teamBoards[teamKey]) {
        await interaction.editReply({
          content: "Couldn't find a recruiting board for that team.",
        });
        return true;
      }
      const poster = await renderTeamRecruitingBoardPoster(view.highlights, teamKey);
      await interaction.editReply({
        content: formatTeamRecruitingBoard(view.highlights, teamKey),
        files: [{ attachment: poster.attachment, name: poster.name }],
        components: buildRecruitingComponents(view.highlights, {
          activeView: "team",
          selectedTeamKey: teamKey,
          includeRefresh: false,
        }),
        allowedMentions: { parse: [] },
      });
      return true;
    }

    await interaction.editReply({ content: "Unknown recruiting action." });
    return true;
  } catch (error) {
    logError("Failed to handle recruiting button interaction", error);
    await interaction.editReply({
      content:
        "I couldn't load recruiting data from the Dynasty API. Please try again; the error was logged.",
    });
    return true;
  }
}

export async function handleRecruitingSelectMenu(
  interaction: StringSelectMenuInteraction,
): Promise<boolean> {
  if (interaction.customId !== "recruiting:team-select") {
    return false;
  }

  await interaction.deferReply({ ephemeral: true });
  try {
    const view = await getRecruitingViewData();
    if (!view) {
      await interaction.editReply({ content: NO_DATA_MESSAGE });
      return true;
    }
    const teamKey = Number.parseInt(interaction.values[0] ?? "", 10);
    if (!Number.isFinite(teamKey) || !view.highlights.teamBoards[teamKey]) {
      await interaction.editReply({
        content: "Couldn't find a recruiting board for that team.",
      });
      return true;
    }
    const poster = await renderTeamRecruitingBoardPoster(view.highlights, teamKey);
    await interaction.editReply({
      content: formatTeamRecruitingBoard(view.highlights, teamKey),
      files: [{ attachment: poster.attachment, name: poster.name }],
      components: buildRecruitingComponents(view.highlights, {
        activeView: "team",
        selectedTeamKey: teamKey,
        includeRefresh: false,
      }),
      allowedMentions: { parse: [] },
    });
    return true;
  } catch (error) {
    logError("Failed to handle recruiting team select interaction", error);
    await interaction.editReply({
      content:
        "I couldn't load recruiting data from the Dynasty API. Please try again; the error was logged.",
    });
    return true;
  }
}
