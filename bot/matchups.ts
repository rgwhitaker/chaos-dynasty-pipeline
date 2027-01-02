import type { Client, TextChannel } from "discord.js";
import { AttachmentBuilder, EmbedBuilder } from "discord.js";
import type {
  Game,
  RosterPlayer,
  Standing,
  TeamStat,
  TeamGame,
} from "cfb27-dynasty";
import { fetchSendableTextChannel } from "@/bot/channels";
import { getLeagueConfig, getMatchupChannelId } from "@/bot/config";
import { getDynastyApiClient, getDynastyMembersResponse } from "@/bot/dynastyStatus";
import { siteUrl } from "@/lib/website/siteLinks";
import { getApiPeriodDisplayName } from "@/bot/dynastyWeekSync";
import { logBot, logError, logWarn } from "@/bot/logger";
import {
  getMatchupPreviewStore,
  type MatchupPreviewMetadata,
} from "@/bot/store/matchupPreviewStore";
import { generateImage } from "@/lib/grok/client";

interface MatchupTeam {
  standing?: Standing;
  teamStats?: TeamStat;
  roster: RosterPlayer[];
  recent: TeamGame[];
  scoreFor: number;
  scoreAgainst: number;
}

export interface MatchupPreview {
  season: number;
  week: number;
  game: Game;
  home: MatchupTeam;
  away: MatchupTeam;
  homeTeamName: string;
  awayTeamName: string;
  homeWinProbability: number;
  projectedHomeScore: number;
  projectedAwayScore: number;
  headToHead?: { wins: number; losses: number; ties: number };
}

export interface MatchupRunResult {
  posted: number;
  skipped: number;
  failed: number;
  total: number;
  channelId?: string;
}

function numberStat(stats: Record<string, number> | undefined, ...names: string[]): number | undefined {
  if (!stats) return undefined;
  for (const name of names) {
    if (typeof stats[name] === "number") return stats[name];
  }
  return undefined;
}

function getRecord(standing?: Standing): string {
  return standing?.record?.trim() || `${standing?.wins ?? 0}-${standing?.losses ?? 0}`;
}

export function calculateMatchupProjection(
  home: { standing?: Standing; teamStats?: TeamStat },
  away: { standing?: Standing; teamStats?: TeamStat },
) {
  return buildProjection(home, away);
}

function buildProjection(
  home: { standing?: Standing; teamStats?: TeamStat },
  away: { standing?: Standing; teamStats?: TeamStat },
) {
  const homeRating = home.standing?.overall ?? 75;
  const awayRating = away.standing?.overall ?? 75;
  const ratingDifferential = homeRating - awayRating;
  const homeWinProbability = 1 / (1 + Math.pow(10, -ratingDifferential / 400));
  const offDiff = (home.standing?.offense ?? 75) - (away.standing?.defense ?? 75);
  const defDiff = (away.standing?.offense ?? 75) - (home.standing?.defense ?? 75);
  const expectedMargin = 7 + ratingDifferential * 0.12 + (offDiff - defDiff) * 0.08;
  const total = (numberStat(home.teamStats?.stats, "OffPointsPerGame") ?? 24)
    + (numberStat(away.teamStats?.stats, "OffPointsPerGame") ?? 24);
  const projectedHomeScore = Math.max(0, Math.round((total / 2) + expectedMargin / 2));
  const projectedAwayScore = Math.max(0, Math.round((total / 2) - expectedMargin / 2));
  return { homeWinProbability, projectedHomeScore, projectedAwayScore };
}

function rankLabel(rank: number | undefined): string {
  if (!rank || rank <= 0) return "NR";
  return `#${rank}`;
}

function recentFormLabel(team: MatchupTeam): string {
  if (team.recent.length === 0) return "No recent games";
  return team.recent.slice(0, 3).map((game) =>
    `${game.outcome ?? "?"}${game.team_score !== undefined && game.opponent_score !== undefined
      ? ` ${game.team_score}-${game.opponent_score}`
      : ""}`,
  ).join(" · ");
}

function keyPlayers(team: MatchupTeam): RosterPlayer[] {
  return [...team.roster]
    .sort((a, b) => b.overall - a.overall)
    .slice(0, 5);
}

function buildPosterPrompt(matchup: MatchupPreview): string {
  const homeStars = keyPlayers(matchup.home)
    .map((player) => `${player.name} (${player.position}, OVR ${player.overall})`)
    .join(", ");
  const awayStars = keyPlayers(matchup.away)
    .map((player) => `${player.name} (${player.position}, OVR ${player.overall})`)
    .join(", ");
  const h2h = matchup.headToHead
    ? `Stored/current head-to-head: ${matchup.homeTeamName} ${matchup.headToHead.wins}-${matchup.headToHead.losses}-${matchup.headToHead.ties}.`
    : "No stored head-to-head history.";

  return [
    "Create a premium 16:9 college football game-day matchup poster.",
    `Headline teams: ${matchup.awayTeamName} at ${matchup.homeTeamName}.`,
    `Team records: ${matchup.awayTeamName} ${getRecord(matchup.away.standing)}, ${matchup.homeTeamName} ${getRecord(matchup.home.standing)}.`,
    `Projected score: ${matchup.awayTeamName} ${matchup.projectedAwayScore}, ${matchup.homeTeamName} ${matchup.projectedHomeScore}.`,
    `Away stars: ${awayStars || "No verified star roster data available"}.`,
    `Home stars: ${homeStars || "No verified star roster data available"}.`,
    h2h,
    "Use an immersive stadium-night atmosphere, dramatic cinematic lighting, bold team-versus-team composition, realistic player energy, confetti, turf reflections, and a clean poster typography hierarchy.",
    "Visually distinct left/right team color treatment and a clear championship-hype tone.",
    "Do not invent player names, logos, records, scores, or extra text. Spell both supplied team names exactly and use only the supplied player names.",
  ].join("\n");
}

function buildEmbed(matchup: MatchupPreview): EmbedBuilder {
  const homeStars = keyPlayers(matchup.home);
  const awayStars = keyPlayers(matchup.away);
  const starLine = (players: RosterPlayer[]) => players.length
    ? players.map((player) => {
        const abilities = player.abilities.slice(0, 2).map((ability) => `${ability.name} T${ability.tier}`).join(", ");
        return `**${player.position} ${player.name}**, OVR ${player.overall}${abilities ? ` · ${abilities}` : ""}`;
      }).join("\n")
    : "No roster data available";

  const h2h = matchup.headToHead
    ? `${matchup.homeTeamName} ${matchup.headToHead.wins}-${matchup.headToHead.losses}-${matchup.headToHead.ties} (H2H)`
    : "No stored/current H2H";

  return new EmbedBuilder()
    .setTitle(`${matchup.awayTeamName} @ ${matchup.homeTeamName}`)
    .setURL(siteUrl("/schedule"))
    .setDescription(
      `**Projected:** ${matchup.awayTeamName} ${matchup.projectedAwayScore}, ` +
      `${matchup.projectedHomeScore} ${matchup.homeTeamName}\n` +
      `**Win probability:** ${matchup.homeTeamName} ${(matchup.homeWinProbability * 100).toFixed(1)}%`,
    )
    .addFields(
      {
        name: matchup.awayTeamName,
        value:
          `Record: **${getRecord(matchup.away.standing)}** · Rank: **${rankLabel(matchup.away.standing?.rank)}**\n` +
          `Overall: **${matchup.away.standing?.overall ?? "n/a"}** · Off: **${matchup.away.standing?.offense ?? "n/a"}** · Def: **${matchup.away.standing?.defense ?? "n/a"}**\n` +
          `Points for: **${numberStat(matchup.away.teamStats?.stats, "OffPointsPerGame")?.toFixed(1) ?? "n/a"} PPG** · Recent: ${recentFormLabel(matchup.away)}`,
        inline: true,
      },
      {
        name: matchup.homeTeamName,
        value:
          `Record: **${getRecord(matchup.home.standing)}** · Rank: **${rankLabel(matchup.home.standing?.rank)}**\n` +
          `Overall: **${matchup.home.standing?.overall ?? "n/a"}** · Off: **${matchup.home.standing?.offense ?? "n/a"}** · Def: **${matchup.home.standing?.defense ?? "n/a"}**\n` +
          `Points for: **${numberStat(matchup.home.teamStats?.stats, "OffPointsPerGame")?.toFixed(1) ?? "n/a"} PPG** · Recent: ${recentFormLabel(matchup.home)}`,
        inline: true,
      },
      { name: "Key players: Away", value: starLine(awayStars), inline: true },
      { name: "Key players: Home", value: starLine(homeStars), inline: true },
      { name: "Historical comparison", value: h2h, inline: false },
    )
    .setFooter({
      text:
        "Projection: Elo win probability P(H)=1/(1+10^(-Δoverall/400)); " +
        "score estimate combines overall, offense/defense, and PPG. " +
        matchup.game.displayed_week,
    });
}

export async function loadMatchupHeadToHead(
  api: ReturnType<typeof getDynastyApiClient>,
  season: number,
  teamKey: number,
  opponentKey: number,
) {
  try {
    const [teamSchedule, seasons] = await Promise.all([
      api.getTeamSchedule(teamKey, { season }),
      api.listSeasons(),
    ]);
    const relevantSeasons = seasons.data.filter((item) => item <= season).slice(0, 6);
    const schedules = await Promise.all(
      relevantSeasons.map((item) =>
        item === season
          ? Promise.resolve(teamSchedule)
          : api.getTeamSchedule(teamKey, { season: item }).catch(() => undefined),
      ),
    );
    let wins = 0;
    let losses = 0;
    let ties = 0;
    for (const schedule of schedules) {
      for (const game of schedule?.data ?? []) {
        if (game.opponent_key !== opponentKey || !game.outcome) continue;
        if (game.outcome === "W") wins++;
        else if (game.outcome === "L") losses++;
        else if (game.outcome === "T") ties++;
      }
    }
    return wins + losses + ties > 0 ? { wins, losses, ties } : undefined;
  } catch (error) {
    logWarn(`Could not load H2H history for team ${teamKey} vs ${opponentKey}.`);
    return undefined;
  }
}

export async function generateAndPostMatchups(
  client: Client,
  options?: { week?: number; force?: boolean },
): Promise<MatchupRunResult> {
  if (!getDynastyApiClient) {
    throw new Error("Dynasty API client is unavailable.");
  }
  const channelId = getMatchupChannelId();
  if (!channelId) {
    throw new Error("MATCHUP_CHANNEL_ID or ANNOUNCE_CHANNEL_ID must be configured.");
  }
  const channel = await fetchSendableTextChannel(client, channelId);
  if (!channel) throw new Error(`Matchup channel ${channelId} is not a sendable text channel.`);

  const api = getDynastyApiClient();
  const snapshot = await getDynastyMembersResponse({ cacheMaxAgeMs: 60_000 });
  const season = snapshot.period.season;
  const weekLabel = options?.week === undefined
    ? getApiPeriodDisplayName(snapshot.period)
    : `Week ${options.week}`;

  const [schedule, standings, teamStats] = await Promise.all([
    api.listSchedule({ season, user_games: true }),
    api.listStandings({ period: "current" }),
    api.listTeamStats({ period: "current" }).catch(() => undefined),
  ]);

  const userGames = schedule.data.filter((game) =>
    game.displayed_week.trim().toLowerCase() === weekLabel.trim().toLowerCase() && !game.played &&
    game.home.user_id >= 0 && game.away.user_id >= 0,
  );

  const store = getMatchupPreviewStore();
  let posted = 0;
  let skipped = 0;
  let failed = 0;

  for (const game of userGames) {
    const week = game.week;
    if (!options?.force &&
      await store.wasPosted(season, week, game.home.team_key, game.away.team_key)) {
      skipped++;
      continue;
    }
    const claimToken = await store.claim(season, week, game.home.team_key, game.away.team_key);
    if (!claimToken) {
      skipped++;
      continue;
    }

    try {
      const standingMap = new Map(standings.data.map((standing) => [standing.team_key, standing]));
      const statMap = new Map(teamStats?.data.map((stat) => [stat.team_key, stat]) ?? []);

      const [homeRoster, awayRoster, homeSchedule, awaySchedule] = await Promise.all([
        api.listRosters({ season, team: game.home.team_key }).then((result) => result.data).catch(() => []),
        api.listRosters({ season, team: game.away.team_key }).then((result) => result.data).catch(() => []),
        api.getTeamSchedule(game.home.team_key, { season }).then((result) => result.data).catch(() => []),
        api.getTeamSchedule(game.away.team_key, { season }).then((result) => result.data).catch(() => []),
      ]);

      const home: MatchupTeam = {
        standing: standingMap.get(game.home.team_key),
        teamStats: statMap.get(game.home.team_key),
        roster: homeRoster,
        recent: homeSchedule.filter((item) => item.outcome).sort((a, b) => b.week - a.week).slice(0, 3),
        scoreFor: standingMap.get(game.home.team_key)?.points_for ?? 0,
        scoreAgainst: standingMap.get(game.home.team_key)?.points_against ?? 0,
      };
      const away: MatchupTeam = {
        standing: standingMap.get(game.away.team_key),
        teamStats: statMap.get(game.away.team_key),
        roster: awayRoster,
        recent: awaySchedule.filter((item) => item.outcome).sort((a, b) => b.week - a.week).slice(0, 3),
        scoreFor: standingMap.get(game.away.team_key)?.points_for ?? 0,
        scoreAgainst: standingMap.get(game.away.team_key)?.points_against ?? 0,
      };

      const projection = buildProjection(home, away);
      let headToHead = await loadMatchupHeadToHead(api, season, game.home.team_key, game.away.team_key);
      if (!headToHead) {
        const stored = await store.listForWeek(season, week);
        const storedRecord = stored.find((record) =>
          (record.homeTeamKey === game.home.team_key && record.awayTeamKey === game.away.team_key) ||
          (record.homeTeamKey === game.away.team_key && record.awayTeamKey === game.home.team_key)
        );
        if (storedRecord?.headToHead) {
          headToHead = storedRecord.homeTeamKey === game.home.team_key
            ? storedRecord.headToHead
            : {
                wins: storedRecord.headToHead.losses,
                losses: storedRecord.headToHead.wins,
                ties: storedRecord.headToHead.ties,
              };
        }
      }
      const matchup: MatchupPreview = {
        season,
        week,
        game,
        home,
        away,
        homeTeamName: game.home.team,
        awayTeamName: game.away.team,
        homeWinProbability: projection.homeWinProbability,
        projectedHomeScore: projection.projectedHomeScore,
        projectedAwayScore: projection.projectedAwayScore,
        headToHead,
      };

      const embed = buildEmbed(matchup);
      const image = await generateImage({ feature: "matchup_posters" }, buildPosterPrompt(matchup));
      const filename = `matchup-${season}-w${week}-${game.home.team_key}-vs-${game.away.team_key}.png`;
      const attachment = new AttachmentBuilder(image.buffer, { name: filename });
      embed.setImage(`attachment://${filename}`);

      try {
        await (channel as TextChannel).send({
          embeds: [embed],
          files: [attachment],
          allowedMentions: { parse: [] },
        });
        await store.markPosted({
          dynastyId: getLeagueConfig().dynastyId,
          season,
          week,
          homeTeamKey: game.home.team_key,
          awayTeamKey: game.away.team_key,
          homeTeam: game.home.team,
          awayTeam: game.away.team,
          projection: {
            homeScore: projection.projectedHomeScore,
            awayScore: projection.projectedAwayScore,
            homeWinProbability: projection.homeWinProbability,
          },
          headToHead,
          generatedAt: new Date().toISOString(),
        });
        posted++;
        logBot(`Posted matchup preview: ${matchup.awayTeamName} @ ${matchup.homeTeamName}`);
      } catch (error) {
        failed++;
        logError(`Failed to post matchup preview ${matchup.awayTeamName} @ ${matchup.homeTeamName}`, error);
      }
    } catch (error) {
      failed++;
      logError(`Failed to build matchup preview for ${game.away.team} @ ${game.home.team}`, error);
    } finally {
      try {
        await store.releaseClaim(season, week, game.home.team_key, game.away.team_key, claimToken);
      } catch (error) {
        logError(`Failed to release matchup preview claim for ${game.away.team} @ ${game.home.team}`, error);
      }
    }
  }

  return { posted, skipped, failed, total: userGames.length, channelId };
}
