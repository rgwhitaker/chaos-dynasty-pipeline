import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  type Client,
} from "discord.js";
import { fetchSendableTextChannel } from "@/bot/channels";
import { getAnnounceChannelId } from "@/bot/config";
import { logBot, logError } from "@/bot/logger";
import type { WeekSyncGateRow } from "@/lib/pacing/syncGate";
import {
  computeSeasonLeaderboard,
  computeWeeklyLeaderboard,
  getPickemStore,
  loadLeaguePickemContext,
  syncPickemWeek,
} from "@/lib/pickem";
import { hasSupabaseServiceCredentials } from "@/lib/supabase/service";
import { siteUrl } from "@/lib/website/siteLinks";

function buildPickemButtons(): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setStyle(ButtonStyle.Link)
      .setLabel("Make your picks")
      .setURL(siteUrl("/pickem")),
    new ButtonBuilder()
      .setStyle(ButtonStyle.Link)
      .setLabel("Survivor Pool")
      .setURL(siteUrl("/survivor")),
    new ButtonBuilder()
      .setStyle(ButtonStyle.Link)
      .setLabel("Coaches Poll")
      .setURL(siteUrl("/coaches-poll")),
  );
}

/**
 * Runs on weekly sync gate release:
 * 1. Scores the previous week (if any) and posts ONE silent #lobby results recap.
 * 2. Opens the new week's Pick'em and Survivor slate and posts at most ONE silent #lobby reminder.
 *
 * Strictly follows anti spam policy: silent notifications, zero @everyone, zero role pings.
 */
export async function processPickemAndSurvivorForGate(
  client: Client,
  gate: WeekSyncGateRow,
): Promise<void> {
  if (!hasSupabaseServiceCredentials()) return;

  try {
    const ctx = await loadLeaguePickemContext();
    const store = getPickemStore();
    const channelId = getAnnounceChannelId();
    const channel = channelId ? await fetchSendableTextChannel(client, channelId) : null;

    /* 1. Score previous week if applicable and post results once. */
    if (gate.weekIndex > 0) {
      const prevWeekIndex = gate.weekIndex - 1;
      const prevSync = await syncPickemWeek(ctx, prevWeekIndex, store);
      if (
        prevSync.week.status === "scored" &&
        !prevSync.week.resultsMessageId &&
        channel
      ) {
        const [weekPicks, weekTbs, seasonPicks, seasonTbs, weeks, survPicks] = await Promise.all([
          store.listPicksForWeek(ctx.dynastyId, ctx.seasonYear, prevWeekIndex),
          store.listTiebreakersForWeek(ctx.dynastyId, ctx.seasonYear, prevWeekIndex),
          store.listSeasonPicks(ctx.dynastyId, ctx.seasonYear),
          store.listSeasonTiebreakers(ctx.dynastyId, ctx.seasonYear),
          store.listWeeks(ctx.dynastyId, ctx.seasonYear),
          store.listSeasonSurvivorPicks(ctx.dynastyId, ctx.seasonYear),
        ]);

        const prevSurvPicks = survPicks.filter((p) => p.weekIndex === prevWeekIndex);
        if (weekPicks.length > 0 || prevSurvPicks.length > 0) {
          const weeklyBoard = computeWeeklyLeaderboard(
            weekPicks,
            weekTbs,
            prevSync.week.tiebreakerActualTotal,
          );
          const actualTotalByWeek = new Map(weeks.map((w) => [w.weekIndex, w.tiebreakerActualTotal]));
          const seasonBoard = computeSeasonLeaderboard(seasonPicks, seasonTbs, actualTotalByWeek);

          const winners = weeklyBoard.filter((e) => e.isWinner);
          const winnerLine =
            winners.length > 0
              ? winners.map((w) => `**${w.coachDisplayName}** (${w.points} pts, ${w.wins}-${w.losses})`).join(", ")
              : "No picks submitted";

          const leaderLine =
            seasonBoard.length > 0
              ? `**${seasonBoard[0].coachDisplayName}** (${seasonBoard[0].totalPoints} pts)`
              : "TBD";

          const survived = prevSurvPicks.filter((p) => p.resultStatus === "survived");
          const eliminated = prevSurvPicks.filter((p) => p.resultStatus === "eliminated");
          const survSummary =
            prevSurvPicks.length === 0
              ? "No survivor picks submitted."
              : `${survived.length} survived, ${eliminated.length} took a strike${
                  eliminated.length > 0
                    ? ` (${eliminated.map((e) => `${e.coachDisplayName} on ${e.pickedTeamName}`).join(", ")})`
                    : ""
                }.`;

          const embed = new EmbedBuilder()
            .setColor(0xf6d37b)
            .setTitle(`${prevSync.week.weekLabel} Pick'em and Survivor Results`)
            .addFields(
              { name: "Weekly Pick'em Winner", value: winnerLine, inline: false },
              { name: "Season Leader", value: leaderLine, inline: true },
              { name: "Survivor Update", value: survSummary, inline: false },
            )
            .setFooter({ text: `${ctx.leagueName} Season ${ctx.seasonYear}` });

          const sent = await channel.send({
            embeds: [embed],
            components: [buildPickemButtons()],
            flags: MessageFlags.SuppressNotifications,
            allowedMentions: { parse: [] },
          });
          await store.markResultsPosted(ctx.dynastyId, ctx.seasonYear, prevWeekIndex, sent.id);
          logBot(`Posted Pick'em and Survivor results for ${prevSync.week.weekLabel}`);
        }
      }
    }

    /* 2. Open the new week and post at most one silent reminder. */
    const currentSync = await syncPickemWeek(ctx, gate.weekIndex, store);
    if (
      currentSync.week.status === "open" &&
      currentSync.games.length > 0 &&
      !currentSync.week.reminderMessageId &&
      channel
    ) {
      const pvpCount = currentSync.games.filter((g) => g.category === "pvp").length;
      const featured = currentSync.games.find((g) => g.isTiebreaker) ?? currentSync.games[0];
      const featuredText = featured
        ? `${featured.awayTeamName} at ${featured.homeTeamName}`
        : "Featured matchup";

      const descriptionLines = [
        `${currentSync.week.weekLabel} Pick'em and Survivor are open.`,
        `${currentSync.games.length} notable games on the slate${pvpCount > 0 ? ` (including ${pvpCount} member vs member)` : ""}.`,
        `Tiebreaker game: ${featuredText}.`,
        "Picks lock at kickoff or the weekly advance deadline. Sign in with Discord on the site to lock yours in.",
        "Coaches Poll ballots are open. Rank your top 10 teams on the site.",
      ];

      const embed = new EmbedBuilder()
        .setColor(0xf6d37b)
        .setTitle(`${currentSync.week.weekLabel} Pick'em and Survivor Open`)
        .setDescription(descriptionLines.join("\n"))
        .setFooter({ text: `${ctx.leagueName} Season ${ctx.seasonYear}` });

      const sent = await channel.send({
        embeds: [embed],
        components: [buildPickemButtons()],
        flags: MessageFlags.SuppressNotifications,
        allowedMentions: { parse: [] },
      });
      await store.markReminderPosted(ctx.dynastyId, ctx.seasonYear, gate.weekIndex, sent.id);
      logBot(`Posted Pick'em and Survivor reminder for ${currentSync.week.weekLabel}`);
    }
  } catch (error) {
    logError("Pick'em and Survivor gate processing failed", error);
  }
}
