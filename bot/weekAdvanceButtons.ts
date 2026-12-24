import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  type ButtonInteraction,
} from "discord.js";
import type { Game, Standing } from "cfb27-dynasty";
import {
  buildCoachDisplayNameByTeamKey,
  buildCoachDisplayNameMap,
  coachDisplayNameForMember,
  isDynastySyncAccount,
  listActiveHumanCoaches,
} from "@/bot/dynastyMembers";
import { computeCoachReadiness } from "@/bot/dynastyReadiness";
import {
  applyReadyDeclaration,
  refreshAfterDeclaration,
} from "@/bot/dynastyReadinessActions";
import {
  getDynastyApiClient,
  getDynastyStatusSnapshot,
} from "@/bot/dynastyStatus";
import {
  getApiPeriodKey,
  getWeekIndexFromApiPeriod,
} from "@/bot/dynastyWeekSync";
import { logError } from "@/bot/logger";
import {
  calculateMatchupProjection,
  loadMatchupHeadToHead,
} from "@/bot/matchups";
import {
  getRecruitingViewData,
  isRecruitingNoDataError,
} from "@/bot/recruiting";
import { buildRecruitingComponents } from "@/bot/recruitingButtons";
import { getDynastyAdvanceStore } from "@/bot/store/dynastyAdvanceStore";
import { getNewsletterEditionStore } from "@/bot/store/newsletterEditionStore";
import { renderRecruitingClassPoster } from "@/bot/ui/recruitingPoster";
import { normalizeScheduleWeekIndex } from "@/bot/weekAdvanceCardData";
import { formatRecruitingSummary } from "@/lib/recruiting/news";
import { getWeekByIndex, getWeekName } from "@/lib/weekSchedule";
import { siteUrl } from "@/lib/website/siteLinks";

/* Display only: schedule index 0 shows the granular label "Preseason Setup". */
function displayWeekName(index: number): string {
  return index === 0 ? "Preseason Setup" : getWeekName(index);
}

export const WEEK_ADVANCE_BUTTON_PREFIX = "week-advance:";

export type WeekAdvanceButtonAction = "ready" | "matchups" | "recruiting" | "newsletter";

export interface ParsedWeekAdvanceCustomId {
  action: WeekAdvanceButtonAction;
  leagueId: number;
  season: number;
  periodId: number;
}

const CUSTOM_ID_REGEX = /^week-advance:(ready|matchups|recruiting|newsletter):(\d+):(\d+):(\d+)$/;

export function parseWeekAdvanceCustomId(
  customId: string,
): ParsedWeekAdvanceCustomId | undefined {
  const match = customId.match(CUSTOM_ID_REGEX);
  if (!match) return undefined;
  const leagueId = Number(match[2]);
  const season = Number(match[3]);
  const periodId = Number(match[4]);
  if (
    !Number.isSafeInteger(leagueId) ||
    !Number.isSafeInteger(season) ||
    !Number.isSafeInteger(periodId)
  ) {
    return undefined;
  }
  return {
    action: match[1] as WeekAdvanceButtonAction,
    leagueId,
    season,
    periodId,
  };
}

export function buildWeekAdvanceButtons(
  periodKey: string,
): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`week-advance:ready:${periodKey}`)
      .setLabel("Declare Ready")
      .setStyle(ButtonStyle.Success)
      .setEmoji("✅"),
    new ButtonBuilder()
      .setCustomId(`week-advance:matchups:${periodKey}`)
      .setLabel("Matchup Previews")
      .setStyle(ButtonStyle.Primary)
      .setEmoji("🏈"),
    new ButtonBuilder()
      .setCustomId(`week-advance:recruiting:${periodKey}`)
      .setLabel("Recruiting News")
      .setStyle(ButtonStyle.Secondary)
      .setEmoji("🎯"),
    new ButtonBuilder()
      .setCustomId(`week-advance:newsletter:${periodKey}`)
      .setLabel("Daily Drive")
      .setStyle(ButtonStyle.Secondary)
      .setEmoji("📰"),
    new ButtonBuilder()
      .setLabel("View Dashboard")
      .setStyle(ButtonStyle.Link)
      .setURL(siteUrl("/")),
  );
}

function getSafeCurrentWeekLabel(
  period: Parameters<typeof getWeekIndexFromApiPeriod>[0],
): { weekIndex?: number; label: string } {
  const weekIndex = getWeekIndexFromApiPeriod(period);
  return {
    weekIndex,
    label: weekIndex !== undefined ? displayWeekName(weekIndex) : "the current week",
  };
}

function extractPostWeekName(messageContent?: string): string | undefined {
  if (!messageContent) return undefined;
  const match = messageContent.match(/\*\*[^*]+→\s*([^*]+?)\*\*/);
  const candidate = match?.[1]?.trim();
  return candidate || undefined;
}

function formatStandingSummary(standing?: Standing): string {
  if (!standing) return "Record n/a";
  const record = standing.record?.trim() || `${standing.wins}-${standing.losses}`;
  const rank = standing.rank > 0 ? `#${standing.rank} · ` : "";
  return `${rank}${record} (OVR ${standing.overall} / OFF ${standing.offense} / DEF ${standing.defense})`;
}

function trimToDiscordLimit(text: string, maxChars = 2000): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars - 1).trimEnd()}…`;
}

async function handleDeclareReadyClick(
  interaction: ButtonInteraction,
  parsed: ParsedWeekAdvanceCustomId,
): Promise<void> {
  await interaction.deferReply({ ephemeral: true });
  try {
    const snapshot = await getDynastyStatusSnapshot();
    const { response, links } = snapshot;
    const liveTriple = getApiPeriodKey(response);
    const buttonTriple = `${parsed.leagueId}:${parsed.season}:${parsed.periodId}`;
    const { label: currentWeekLabel } = getSafeCurrentWeekLabel(response.period);

    if (liveTriple !== buttonTriple) {
      await interaction.editReply({
        content:
          `That week has already advanced. We're now in **${currentWeekLabel}**. ` +
          "Use the latest week-advance post or the status dashboard in #week-advances to declare ready.",
        allowedMentions: { parse: [] },
      });
      return;
    }

    const link = links.find((candidate) => candidate.discordUserId === interaction.user.id);
    const member = link && response.data.find((candidate) => candidate.user_id === link.memberUserId);
    if (!member || isDynastySyncAccount(member)) {
      await interaction.editReply({
        content:
          "Your Discord account isn't linked to a coach in this league yet, so I can't mark you ready. " +
          "Ask a commissioner to link you, or mention @Chaos Dynasty Bot and tell it your in-game coach name.",
        allowedMentions: { parse: [] },
      });
      return;
    }

    const declarations = await getDynastyAdvanceStore().listDeclarations(
      response.league_id,
      liveTriple,
    );
    const readiness = computeCoachReadiness(response.data, links, declarations);
    const coach = readiness.find((entry) => entry.memberUserId === member.user_id);

    if (coach?.readyInGame) {
      await interaction.editReply({
        content:
          `You're already marked ready in-game for **${currentWeekLabel}**. ` +
          "Discord can't change your in-game ready status, so there's nothing to toggle here.",
        allowedMentions: { parse: [] },
      });
      return;
    }

    const nextReady = !(coach?.declaredInDiscord ?? false);
    const mutation = await applyReadyDeclaration(snapshot, interaction.user.id, nextReady);
    if (mutation.status === "unlinked") {
      await interaction.editReply({
        content:
          "Your Discord account isn't linked to a coach in this league yet, so I can't mark you ready. " +
          "Ask a commissioner to link you, or mention @Chaos Dynasty Bot and tell it your in-game coach name.",
        allowedMentions: { parse: [] },
      });
      return;
    }

    await interaction.editReply({
      content: nextReady
        ? `✅ You're marked ready for **${currentWeekLabel}**. Tap **Declare Ready** again to undo.`
        : `↩️ Your ready declaration for **${currentWeekLabel}** was removed. Tap **Declare Ready** again if you're set.`,
      allowedMentions: { parse: [] },
    });
    await refreshAfterDeclaration(interaction.client, snapshot);
  } catch (error) {
    logError("Failed to toggle readiness from week-advance button", error);
    await interaction.editReply({
      content: "Could not update your readiness. Please try again.",
      allowedMentions: { parse: [] },
    });
  }
}

async function handleMatchupPreviewsClick(
  interaction: ButtonInteraction,
  parsed: ParsedWeekAdvanceCustomId,
): Promise<void> {
  await interaction.deferReply({ ephemeral: true });
  try {
    const snapshot = await getDynastyStatusSnapshot();
    const { response } = snapshot;
    const liveTriple = getApiPeriodKey(response);
    const buttonTriple = `${parsed.leagueId}:${parsed.season}:${parsed.periodId}`;
    const { weekIndex, label: currentWeekLabel } = getSafeCurrentWeekLabel(response.period);

    const postWeek = extractPostWeekName(interaction.message?.content);
    const stalePrefix = liveTriple !== buttonTriple
      ? postWeek
        ? `_This post was for **${postWeek}**; showing **${currentWeekLabel}**._\n\n`
        : `_This post was for an earlier week; showing **${currentWeekLabel}**._\n\n`
      : "";

    if (weekIndex !== undefined && !getWeekByIndex(weekIndex)?.isGameWeek) {
      await interaction.editReply({
        content: `${stalePrefix}No games are scheduled in **${currentWeekLabel}**. Matchup previews return when games open.`,
        allowedMentions: { parse: [] },
      });
      return;
    }

    const api = getDynastyApiClient();
    const [scheduleRes, standingsRes] = await Promise.allSettled([
      api.listSchedule({ season: response.period.season, user_games: true }),
      api.listStandings({ period: "current" }),
    ]);

    if (scheduleRes.status === "rejected") {
      logError("Failed to load schedule for matchup previews button", scheduleRes.reason);
      await interaction.editReply({
        content: "Matchup previews aren't available right now. Please try again in a few minutes.",
        allowedMentions: { parse: [] },
      });
      return;
    }

    const schedule = scheduleRes.value.data;
    const standings = standingsRes.status === "fulfilled" ? standingsRes.value.data : [];
    const standingsByTeamKey = new Map(standings.map((s) => [s.team_key, s]));

    const displayNameByMember = buildCoachDisplayNameMap(snapshot.links);
    const displayNameByTeam = buildCoachDisplayNameByTeamKey(snapshot.links);
    const activeCoaches = listActiveHumanCoaches(response.data);
    const syncUserIds = new Set(
      response.data.filter((m) => isDynastySyncAccount(m)).map((m) => m.user_id),
    );

    const currentGames = schedule.filter((game) => {
      if (weekIndex !== undefined) {
        return normalizeScheduleWeekIndex(game.displayed_week, response.period.season) === weekIndex;
      }
      return game.displayed_week.trim().toLowerCase() === currentWeekLabel.trim().toLowerCase();
    });

    const lines: string[] = [`🏈 **${currentWeekLabel} Matchups**`];
    for (const coach of activeCoaches) {
      const game = currentGames.find(
        (g) => g.home.team_key === coach.team_key || g.away.team_key === coach.team_key,
      );
      const coachDisplayName = coachDisplayNameForMember(
        coach,
        displayNameByMember,
        displayNameByTeam,
      );
      if (!game) {
        lines.push(`• **${coach.team_name}** (${coachDisplayName}): Bye`);
        continue;
      }
      const isHome = game.home.team_key === coach.team_key;
      const opp = isHome ? game.away : game.home;
      const oppStanding = standingsByTeamKey.get(opp.team_key);
      const rank = oppStanding?.rank && oppStanding.rank > 0 ? oppStanding.rank : opp.rank_at_game;
      const rankPrefix = rank && rank > 0 ? `#${rank} ` : "";
      const siteLabel = isHome ? "Home" : "Away";
      const sep = isHome ? "vs" : "@";
      lines.push(`• **${coach.team_name}** (${coachDisplayName}) ${sep} ${rankPrefix}${opp.team} (${siteLabel})`);
    }

    const pvpGames: Game[] = [];
    const seenGameKeys = new Set<number>();
    for (const game of currentGames) {
      if (seenGameKeys.has(game.key)) continue;
      const homeIsHuman =
        game.home.user_id > 0 &&
        !syncUserIds.has(game.home.user_id) &&
        !(game.home.user_name && isDynastySyncAccount({ user_name: game.home.user_name }));
      const awayIsHuman =
        game.away.user_id > 0 &&
        !syncUserIds.has(game.away.user_id) &&
        !(game.away.user_name && isDynastySyncAccount({ user_name: game.away.user_name }));
      if (homeIsHuman && awayIsHuman) {
        seenGameKeys.add(game.key);
        pvpGames.push(game);
      }
    }

    if (pvpGames.length > 0) {
      lines.push("", "**User vs user**");
      const h2hResults = await Promise.all(
        pvpGames.map((game) =>
          loadMatchupHeadToHead(
            api,
            response.period.season,
            game.home.team_key,
            game.away.team_key,
          ).catch(() => undefined),
        ),
      );

      pvpGames.forEach((game, index) => {
        const homeStanding = standingsByTeamKey.get(game.home.team_key);
        const awayStanding = standingsByTeamKey.get(game.away.team_key);
        const projection = calculateMatchupProjection(
          { standing: homeStanding },
          { standing: awayStanding },
        );
        const h2h = h2hResults[index];
        const h2hText = h2h
          ? ` · H2H: ${game.home.team} ${h2h.wins}-${h2h.losses}${h2h.ties ? `-${h2h.ties}` : ""}`
          : "";
        lines.push(
          `**${game.away.team}** @ **${game.home.team}**`,
          `  ${game.away.team}: ${formatStandingSummary(awayStanding)}`,
          `  ${game.home.team}: ${formatStandingSummary(homeStanding)}`,
          `  Projected: ${game.away.team} ${projection.projectedAwayScore}-${projection.projectedHomeScore} ${game.home.team} (${game.home.team} ${(projection.homeWinProbability * 100).toFixed(0)}%)${h2hText}`,
        );
      });
    }

    await interaction.editReply({
      content: trimToDiscordLimit(`${stalePrefix}${lines.join("\n")}`),
      allowedMentions: { parse: [] },
    });
  } catch (error) {
    logError("Failed to render matchup previews from week-advance button", error);
    await interaction.editReply({
      content: "Matchup previews aren't available right now. Please try again in a few minutes.",
      allowedMentions: { parse: [] },
    });
  }
}

async function handleRecruitingNewsClick(interaction: ButtonInteraction): Promise<void> {
  await interaction.deferReply({ ephemeral: true });
  try {
    const view = await getRecruitingViewData();
    if (!view) {
      await interaction.editReply({
        content: "Recruiting data isn't available yet. It shows up after the Dynasty's next sync.",
        allowedMentions: { parse: [] },
      });
      return;
    }

    const poster = await renderRecruitingClassPoster(view.highlights);
    await interaction.editReply({
      content: formatRecruitingSummary(view.highlights),
      files: [{ attachment: poster.attachment, name: poster.name }],
      components: buildRecruitingComponents(view.highlights, {
        activeView: "standings",
      }),
      allowedMentions: { parse: [] },
    });
  } catch (error) {
    if (isRecruitingNoDataError(error)) {
      await interaction.editReply({
        content: "Recruiting data isn't available yet. It shows up after the Dynasty's next sync.",
        allowedMentions: { parse: [] },
      });
      return;
    }
    logError("Failed to load recruiting news from week-advance button", error);
    await interaction.editReply({
      content: "I couldn't load recruiting news right now. Please try again.",
      allowedMentions: { parse: [] },
    });
  }
}

async function handleDailyDriveClick(
  interaction: ButtonInteraction,
  parsed: ParsedWeekAdvanceCustomId,
): Promise<void> {
  await interaction.deferReply({ ephemeral: true });
  try {
    const edition = await getNewsletterEditionStore().getLatestPublished(parsed.leagueId);
    if (!edition) {
      await interaction.editReply({
        content:
          "📰 **The Daily Drive** hasn't published its first edition yet. The first issue drops after the first week advance.",
        allowedMentions: { parse: [] },
      });
      return;
    }

    const headline = edition.headline?.trim() || edition.editorial?.headline?.trim() || edition.periodText;
    const subhead = edition.editorial?.subhead?.trim();
    const summary =
      edition.editorial?.sections?.results?.trim() ||
      edition.editorial?.sections?.slate?.trim() ||
      edition.sections?.results?.trim() ||
      edition.sections?.slate?.trim();
    const lines: string[] = [`📰 **The Daily Drive**: **${headline}**`];
    if (subhead) {
      lines.push(`*${subhead}*`);
    }
    if (summary) {
      lines.push("", summary.length > 900 ? `${summary.slice(0, 897).trimEnd()}...` : summary);
    }
    if (edition.channelId && edition.messageId && interaction.guildId) {
      lines.push(
        "",
        `🔗 [Read the full edition](https://discord.com/channels/${interaction.guildId}/${edition.channelId}/${edition.messageId})`,
      );
    } else if (edition.channelId) {
      lines.push("", `Posted in <#${edition.channelId}>.`);
    }

    await interaction.editReply({
      content: lines.join("\n").slice(0, 1950),
      allowedMentions: { parse: [] },
    });
  } catch (error) {
    logError("Failed to load Daily Drive from week-advance button", error);
    await interaction.editReply({
      content: "I couldn't load The Daily Drive right now. Please try again in a moment.",
      allowedMentions: { parse: [] },
    });
  }
}

export async function handleWeekAdvanceButton(
  interaction: ButtonInteraction,
): Promise<boolean> {
  if (!interaction.customId.startsWith(WEEK_ADVANCE_BUTTON_PREFIX)) {
    return false;
  }

  const parsed = parseWeekAdvanceCustomId(interaction.customId);
  if (!parsed) {
    await interaction.reply({
      content: "This button isn't available anymore.",
      ephemeral: true,
    });
    return true;
  }

  switch (parsed.action) {
    case "ready":
      await handleDeclareReadyClick(interaction, parsed);
      return true;
    case "matchups":
      await handleMatchupPreviewsClick(interaction, parsed);
      return true;
    case "recruiting":
      await handleRecruitingNewsClick(interaction);
      return true;
    case "newsletter":
      await handleDailyDriveClick(interaction, parsed);
      return true;
  }
}
