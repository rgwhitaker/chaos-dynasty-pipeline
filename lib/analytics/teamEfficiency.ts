/* Pure calculator for dynasty_team_season_analytics rows. */

import { computeCompetitionRanks, getTeamSeasonMetricDirection } from "./ranking";
import { LIVE_PLAYER_STAT_KEYS, LIVE_TEAM_STAT_KEYS, readNumericStat } from "./ratingKeys";
import { meanNullable, round1, round2 } from "./scouting";
import type {
  AnalyticsInputs,
  AnalyticsRanksMap,
  AnalyticsStatsSource,
  TeamSeasonAnalyticsRow,
  TrackedTeamInfo,
} from "./types";

const RANKED_TEAM_SEASON_METRICS: ReadonlyArray<{
  name: string;
  read: (row: TeamSeasonAnalyticsRow) => number | null;
}> = [
  { name: "points_for_per_game", read: (r) => r.points_for_per_game },
  { name: "points_against_per_game", read: (r) => r.points_against_per_game },
  { name: "point_differential", read: (r) => (r.games_played > 0 ? r.point_differential : null) },
  { name: "point_differential_per_game", read: (r) => r.point_differential_per_game },
  { name: "off_yards_per_game", read: (r) => r.off_yards_per_game },
  { name: "off_yards_per_play", read: (r) => r.off_yards_per_play },
  { name: "off_pass_yards_per_game", read: (r) => r.off_pass_yards_per_game },
  { name: "off_rush_yards_per_game", read: (r) => r.off_rush_yards_per_game },
  { name: "off_yards_per_pass_attempt", read: (r) => r.off_yards_per_pass_attempt },
  { name: "off_yards_per_rush", read: (r) => r.off_yards_per_rush },
  { name: "def_yards_per_game", read: (r) => r.def_yards_per_game },
  { name: "def_yards_per_play_faced_avg", read: (r) => r.def_yards_per_play_faced_avg },
  { name: "def_pass_yards_per_game", read: (r) => r.def_pass_yards_per_game },
  { name: "def_rush_yards_per_game", read: (r) => r.def_rush_yards_per_game },
  { name: "sacks_made", read: (r) => r.sacks_made },
  { name: "sacks_allowed", read: (r) => r.sacks_allowed },
  { name: "sack_differential", read: (r) => r.sack_differential },
  { name: "turnovers_forced", read: (r) => r.turnovers_forced },
  { name: "turnover_margin", read: (r) => r.turnover_margin },
  { name: "sos_opponent_elo_avg", read: (r) => r.sos_opponent_elo_avg },
  { name: "sos_opponent_win_pct_avg", read: (r) => r.sos_opponent_win_pct_avg },
  { name: "scoring_pace_index", read: (r) => r.scoring_pace_index },
];

export interface TeamEfficiencyResult {
  rows: TeamSeasonAnalyticsRow[];
  warnings: string[];
  hasPlayedSeasonGames: boolean;
}

export function computeTeamSeasonAnalytics(
  inputs: AnalyticsInputs,
  trackedTeams: readonly TrackedTeamInfo[],
): TeamEfficiencyResult {
  const computedAt = inputs.computedAt ?? new Date().toISOString();
  const warnings: string[] = [];

  /* Strictly played games in this season, honoring the as-of week index for historical backfill. */
  const eligiblePlayedGames = inputs.schedule.filter((g) => {
    if (g.season !== inputs.seasonYear) return false;
    if (g.played !== true) return false;
    if (!inputs.isCurrentWeek && g.week > inputs.weekIndex) return false;
    return true;
  });

  const hasPlayedSeasonGames = eligiblePlayedGames.length > 0;
  const leagueAvgGameTotal = hasPlayedSeasonGames
    ? eligiblePlayedGames.reduce((sum, g) => sum + (g.home.score + g.away.score), 0) /
      eligiblePlayedGames.length
    : null;

  const teamStatByTeam = new Map<number, (typeof inputs.teamStats)[number]>();
  for (const ts of inputs.teamStats) {
    teamStatByTeam.set(ts.team_key, ts);
  }

  const standingByTeam = new Map<number, (typeof inputs.standings)[number]>();
  for (const s of inputs.standings) {
    standingByTeam.set(s.team_key, s);
  }

  /* Sum player pass/rush yards and attempts per team for team YPA and YPC. */
  const playerAggByTeam = new Map<
    number,
    { passYards: number; passAttempts: number; rushYards: number; rushAttempts: number }
  >();
  for (const ps of inputs.playerStats) {
    const cur = playerAggByTeam.get(ps.team_key) ?? {
      passYards: 0,
      passAttempts: 0,
      rushYards: 0,
      rushAttempts: 0,
    };
    cur.passYards += readNumericStat(ps.stats, LIVE_PLAYER_STAT_KEYS.passYards) ?? 0;
    cur.passAttempts += readNumericStat(ps.stats, LIVE_PLAYER_STAT_KEYS.passAttempts) ?? 0;
    cur.rushYards += readNumericStat(ps.stats, LIVE_PLAYER_STAT_KEYS.rushYards) ?? 0;
    cur.rushAttempts += readNumericStat(ps.stats, LIVE_PLAYER_STAT_KEYS.rushAttempts) ?? 0;
    playerAggByTeam.set(ps.team_key, cur);
  }

  /* Map team_id -> Elo player_key ("discord:<id>") and index Elo history by game_key + player_key. */
  const eloKeyByTeam = new Map<number, string>();
  for (const team of trackedTeams) {
    if (team.discordUserId) {
      eloKeyByTeam.set(team.teamId, `discord:${team.discordUserId}`);
    }
  }
  const eloBeforeByGameAndPlayer = new Map<string, number>();
  for (const h of inputs.eloHistory ?? []) {
    eloBeforeByGameAndPlayer.set(`${h.game_key}::${h.player_key}`, h.rating_before);
  }

  const rows: TeamSeasonAnalyticsRow[] = [];

  for (const team of trackedTeams) {
    const teamGames = eligiblePlayedGames.filter(
      (g) => g.home.team_key === team.teamId || g.away.team_key === team.teamId,
    );
    const gamesPlayed = teamGames.length;
    const teamStat = teamStatByTeam.get(team.teamId);

    if (
      inputs.isCurrentWeek &&
      teamStat &&
      typeof teamStat.games_played === "number" &&
      teamStat.games_played !== gamesPlayed
    ) {
      warnings.push(
        `TeamStat games_played mismatch for ${team.teamName} (${team.teamId}): api=${teamStat.games_played}, schedule=${gamesPlayed}; using schedule count`,
      );
    }

    let wins = 0;
    let losses = 0;
    let ties = 0;
    let pointsFor = 0;
    let pointsAgainst = 0;
    let oneScoreWins = 0;
    let oneScoreLosses = 0;
    let oneScoreTies = 0;
    let homeWins = 0;
    let homeLosses = 0;
    let awayWins = 0;
    let awayLosses = 0;
    let sosUserOpponents = 0;
    let sosCpuOpponents = 0;
    const oppEloRatings: number[] = [];
    const oppWinPcts: number[] = [];
    const oppOffYppValues: number[] = [];

    for (const g of teamGames) {
      const isHome = g.home.team_key === team.teamId;
      const mySide = isHome ? g.home : g.away;
      const oppSide = isHome ? g.away : g.home;
      const myScore = mySide.score;
      const oppScore = oppSide.score;
      const margin = myScore - oppScore;
      const isOneScore = Math.abs(margin) <= 8;

      pointsFor += myScore;
      pointsAgainst += oppScore;

      if (margin > 0) {
        wins += 1;
        if (isOneScore) oneScoreWins += 1;
        if (isHome) homeWins += 1;
        else awayWins += 1;
      } else if (margin < 0) {
        losses += 1;
        if (isOneScore) oneScoreLosses += 1;
        if (isHome) homeLosses += 1;
        else awayLosses += 1;
      } else {
        ties += 1;
        if (isOneScore) oneScoreTies += 1;
      }

      const oppIsUser = oppSide.user_id !== -1 && eloKeyByTeam.has(oppSide.team_key);
      if (oppSide.user_id !== -1) {
        sosUserOpponents += 1;
      } else {
        sosCpuOpponents += 1;
      }

      if (oppIsUser) {
        const oppEloKey = eloKeyByTeam.get(oppSide.team_key)!;
        const eloGameKey = `schedule:${g.season}:${g.key}`;
        const ratingBefore = eloBeforeByGameAndPlayer.get(`${eloGameKey}::${oppEloKey}`);
        if (typeof ratingBefore === "number" && Number.isFinite(ratingBefore)) {
          oppEloRatings.push(ratingBefore);
        }
      }

      const oppStanding = standingByTeam.get(oppSide.team_key);
      if (oppStanding) {
        const oppTotalGames = oppStanding.wins + oppStanding.losses;
        if (oppTotalGames > 0) {
          oppWinPcts.push(oppStanding.wins / oppTotalGames);
        }
      }

      const oppTeamStat = teamStatByTeam.get(oppSide.team_key);
      const oppOffYpp = oppTeamStat
        ? readNumericStat(oppTeamStat.stats, LIVE_TEAM_STAT_KEYS.offYardsPerPlay)
        : null;
      if (oppOffYpp !== null) {
        oppOffYppValues.push(oppOffYpp);
      }
    }

    const pointDifferential = pointsFor - pointsAgainst;
    const statsSource: AnalyticsStatsSource =
      gamesPlayed === 0 ? "baseline" : inputs.isCurrentWeek ? "api_cumulative" : "schedule_only";

    const useCumulative = statsSource === "api_cumulative";
    const pfPg = gamesPlayed > 0 ? round2(pointsFor / gamesPlayed) : null;
    const paPg = gamesPlayed > 0 ? round2(pointsAgainst / gamesPlayed) : null;
    const pdPg = gamesPlayed > 0 ? round2(pointDifferential / gamesPlayed) : null;
    const teamAvgGameTotal =
      pfPg !== null && paPg !== null ? round2((pointsFor + pointsAgainst) / gamesPlayed) : null;
    const scoringPaceIndex =
      teamAvgGameTotal !== null && leagueAvgGameTotal !== null && leagueAvgGameTotal > 0
        ? round1((teamAvgGameTotal / leagueAvgGameTotal) * 100)
        : null;

    const st = useCumulative ? teamStat?.stats : undefined;
    const offTotalYardsRaw = readNumericStat(st, LIVE_TEAM_STAT_KEYS.offTotalYards);
    const offYardsPerGameRaw = readNumericStat(st, LIVE_TEAM_STAT_KEYS.offYardsPerGame);
    const offYardsPerPlayRaw = readNumericStat(st, LIVE_TEAM_STAT_KEYS.offYardsPerPlay);
    const offPassYpgRaw = readNumericStat(st, LIVE_TEAM_STAT_KEYS.offPassYardsPerGame);
    const offRushYpgRaw = readNumericStat(st, LIVE_TEAM_STAT_KEYS.offRushYardsPerGame);
    const defTotalYardsRaw = readNumericStat(st, LIVE_TEAM_STAT_KEYS.defTotalYards);
    const defYardsPerGameRaw = readNumericStat(st, LIVE_TEAM_STAT_KEYS.defYardsPerGame);
    const defPassYpgRaw = readNumericStat(st, LIVE_TEAM_STAT_KEYS.defPassYardsPerGame);
    const defRushYpgRaw = readNumericStat(st, LIVE_TEAM_STAT_KEYS.defRushYardsPerGame);
    const sacksMadeRaw = readNumericStat(st, LIVE_TEAM_STAT_KEYS.defSacks);
    const sacksAllowedRaw = readNumericStat(st, LIVE_TEAM_STAT_KEYS.offSacksAllowed);
    const turnoversForcedRaw = readNumericStat(st, LIVE_TEAM_STAT_KEYS.turnoverTakeaways);
    const turnoversLostRaw = readNumericStat(st, LIVE_TEAM_STAT_KEYS.turnoverGiveaways);
    const turnoverMarginRaw = readNumericStat(st, LIVE_TEAM_STAT_KEYS.turnoverDiff);

    const pAgg = useCumulative ? playerAggByTeam.get(team.teamId) : undefined;
    const offYpa =
      pAgg && pAgg.passAttempts > 0 ? round2(pAgg.passYards / pAgg.passAttempts) : null;
    const offYpc =
      pAgg && pAgg.rushAttempts > 0 ? round2(pAgg.rushYards / pAgg.rushAttempts) : null;

    const sacksMade = sacksMadeRaw !== null ? round1(sacksMadeRaw) : null;
    const sacksAllowed = sacksAllowedRaw !== null ? round1(sacksAllowedRaw) : null;
    const sackDifferential =
      sacksMade !== null && sacksAllowed !== null ? round1(sacksMade - sacksAllowed) : null;

    rows.push({
      dynasty_id: inputs.dynastyId,
      season_number: inputs.seasonNumber,
      season_year: inputs.seasonYear,
      week_index: inputs.weekIndex,
      team_id: team.teamId,
      team_name: team.teamName,
      conference: team.conference,
      coach_display_name: team.coachDisplayName,
      games_played: gamesPlayed,
      wins,
      losses,
      ties,
      points_for: pointsFor,
      points_against: pointsAgainst,
      points_for_per_game: pfPg,
      points_against_per_game: paPg,
      point_differential: pointDifferential,
      point_differential_per_game: pdPg,
      off_total_yards: offTotalYardsRaw !== null ? Math.round(offTotalYardsRaw) : null,
      off_yards_per_game: offYardsPerGameRaw !== null ? round2(offYardsPerGameRaw) : null,
      off_yards_per_play: offYardsPerPlayRaw !== null ? round2(offYardsPerPlayRaw) : null,
      off_pass_yards_per_game: offPassYpgRaw !== null ? round2(offPassYpgRaw) : null,
      off_rush_yards_per_game: offRushYpgRaw !== null ? round2(offRushYpgRaw) : null,
      off_yards_per_pass_attempt: offYpa,
      off_yards_per_rush: offYpc,
      def_total_yards: defTotalYardsRaw !== null ? Math.round(defTotalYardsRaw) : null,
      def_yards_per_game: defYardsPerGameRaw !== null ? round2(defYardsPerGameRaw) : null,
      def_yards_per_play: null,
      def_yards_per_play_source: "unavailable",
      def_yards_per_play_faced_avg: useCumulative ? meanNullable(oppOffYppValues, 2) : null,
      def_pass_yards_per_game: defPassYpgRaw !== null ? round2(defPassYpgRaw) : null,
      def_rush_yards_per_game: defRushYpgRaw !== null ? round2(defRushYpgRaw) : null,
      sacks_made: sacksMade,
      sacks_allowed: sacksAllowed,
      sack_differential: sackDifferential,
      turnovers_forced: turnoversForcedRaw !== null ? Math.round(turnoversForcedRaw) : null,
      turnovers_lost: turnoversLostRaw !== null ? Math.round(turnoversLostRaw) : null,
      turnover_margin: turnoverMarginRaw !== null ? Math.round(turnoverMarginRaw) : null,
      one_score_wins: oneScoreWins,
      one_score_losses: oneScoreLosses,
      one_score_ties: oneScoreTies,
      home_wins: homeWins,
      home_losses: homeLosses,
      away_wins: awayWins,
      away_losses: awayLosses,
      sos_opponent_elo_avg: gamesPlayed > 0 ? meanNullable(oppEloRatings, 2) : null,
      sos_opponent_win_pct_avg: gamesPlayed > 0 ? meanNullable(oppWinPcts, 3) : null,
      sos_user_opponents: sosUserOpponents,
      sos_cpu_opponents: sosCpuOpponents,
      team_avg_game_total: teamAvgGameTotal,
      scoring_pace_index: scoringPaceIndex,
      point_differential_rank: null,
      off_yards_per_play_rank: null,
      scoring_pace_rank: null,
      turnover_margin_rank: null,
      ranks_json: {},
      stats_source: statsSource,
      stats_period_id: useCumulative ? inputs.statsPeriodId : null,
      computed_at: computedAt,
    });
  }

  /* League ranks only among tracked teams with games_played >= 1. */
  const activeRows = rows.filter((r) => r.games_played >= 1);
  const ranksByTeam = new Map<number, AnalyticsRanksMap>();
  for (const r of rows) {
    ranksByTeam.set(r.team_id, {});
  }

  if (activeRows.length > 0) {
    for (const metric of RANKED_TEAM_SEASON_METRICS) {
      const direction = getTeamSeasonMetricDirection(metric.name);
      const computed = computeCompetitionRanks(
        activeRows.map((r) => ({ key: r.team_id, value: metric.read(r) })),
        direction,
      );
      for (const [teamId, entry] of computed.entries()) {
        ranksByTeam.get(teamId)![metric.name] = entry;
      }
    }
  }

  for (const row of rows) {
    const r = ranksByTeam.get(row.team_id) ?? {};
    row.ranks_json = r;
    row.point_differential_rank = r.point_differential?.rank ?? null;
    row.off_yards_per_play_rank = r.off_yards_per_play?.rank ?? null;
    row.scoring_pace_rank = r.scoring_pace_index?.rank ?? null;
    row.turnover_margin_rank = r.turnover_margin?.rank ?? null;
  }

  return { rows, warnings, hasPlayedSeasonGames };
}
