/* Pure calculator for dynasty_player_season_analytics rows. */

import { computeCompetitionRanks } from "./ranking";
import { LIVE_PLAYER_STAT_KEYS, readNumericStat } from "./ratingKeys";
import { resolveFullPlayerName, round1, round2 } from "./scouting";
import type {
  AnalyticsInputs,
  AnalyticsPositionGroup,
  PlayerRankCategory,
  PlayerSeasonAnalyticsRow,
  TrackedTeamInfo,
} from "./types";

export function mapPositionGroup(position: string): AnalyticsPositionGroup {
  const pos = (position || "").trim().toUpperCase();
  if (pos === "QB") return "QB";
  if (pos === "HB" || pos === "RB" || pos === "FB") return "RB";
  if (pos === "WR") return "WR";
  if (pos === "TE") return "TE";
  if (["LT", "LG", "C", "RG", "RT", "OL", "OT", "OG"].includes(pos)) return "OL";
  if (["LEDG", "REDG", "DT", "DL", "EDGE", "LE", "RE", "DE"].includes(pos)) return "DL";
  if (["SAM", "MIKE", "WILL", "LB", "MLB", "OLB", "ILB", "LOLB", "ROLB"].includes(pos)) return "LB";
  if (["CB", "NB", "FS", "SS", "S", "DB"].includes(pos)) return "DB";
  return "KP";
}

/**
 * NCAA passer efficiency rating:
 * (8.4 * passYards + 330 * passTD + 100 * passCompletion - 200 * passINT) / passAttempts
 */
export function computeNcaaPasserRating(input: {
  passYards: number;
  passTD: number;
  passCompletion: number;
  passINT: number;
  passAttempts: number;
}): number | null {
  if (!Number.isFinite(input.passAttempts) || input.passAttempts <= 0) return null;
  const raw =
    (8.4 * input.passYards +
      330 * input.passTD +
      100 * input.passCompletion -
      200 * input.passINT) /
    input.passAttempts;
  return round2(raw);
}

export function computePlayerSeasonAnalytics(
  inputs: AnalyticsInputs,
  trackedTeams: readonly TrackedTeamInfo[],
  hasPlayedSeasonGames: boolean,
): PlayerSeasonAnalyticsRow[] {
  /* Rows exist only when at least one schedule game has played === true,
     the player stats period belongs to the same season, and this is the current week. */
  if (!hasPlayedSeasonGames) return [];
  if (inputs.playerStatsSeasonMatches === false) return [];
  if (!inputs.isCurrentWeek) return [];

  const computedAt = inputs.computedAt ?? new Date().toISOString();
  const teamById = new Map<number, TrackedTeamInfo>();
  for (const t of trackedTeams) {
    teamById.set(t.teamId, t);
  }

  const rows: PlayerSeasonAnalyticsRow[] = [];

  for (const p of inputs.playerStats) {
    const team = teamById.get(p.team_key);
    /* Exclude pc-sync-01 and any non-tracked teams. */
    if (!team) continue;

    const gamesPlayed = readNumericStat(p.stats, LIVE_PLAYER_STAT_KEYS.gamesPlayed) ?? 0;
    if (gamesPlayed < 1) continue;

    const positionGroup = mapPositionGroup(p.position);
    const passYards = readNumericStat(p.stats, LIVE_PLAYER_STAT_KEYS.passYards) ?? 0;
    const passAttempts = readNumericStat(p.stats, LIVE_PLAYER_STAT_KEYS.passAttempts) ?? 0;
    const passCompletion = readNumericStat(p.stats, LIVE_PLAYER_STAT_KEYS.passCompletion) ?? 0;
    const passTD = readNumericStat(p.stats, LIVE_PLAYER_STAT_KEYS.passTD) ?? 0;
    const passINT = readNumericStat(p.stats, LIVE_PLAYER_STAT_KEYS.passINT) ?? 0;
    const apiPasserRatingRaw = readNumericStat(p.stats, LIVE_PLAYER_STAT_KEYS.passerRating);

    const rushYards = readNumericStat(p.stats, LIVE_PLAYER_STAT_KEYS.rushYards) ?? 0;
    const rushAttempts = readNumericStat(p.stats, LIVE_PLAYER_STAT_KEYS.rushAttempts) ?? 0;
    const rushTD = readNumericStat(p.stats, LIVE_PLAYER_STAT_KEYS.rushTD) ?? 0;

    const receivingYards = readNumericStat(p.stats, LIVE_PLAYER_STAT_KEYS.receivingYards) ?? 0;
    const receptions = readNumericStat(p.stats, LIVE_PLAYER_STAT_KEYS.receiveReceptions) ?? 0;
    const receiveTD = readNumericStat(p.stats, LIVE_PLAYER_STAT_KEYS.receiveTouchdowns) ?? 0;

    const defTfl = readNumericStat(p.stats, LIVE_PLAYER_STAT_KEYS.defenseTacklesForLoss) ?? 0;
    const defSacks = readNumericStat(p.stats, LIVE_PLAYER_STAT_KEYS.defenseSacks) ?? 0;
    const defInts = readNumericStat(p.stats, LIVE_PLAYER_STAT_KEYS.defenseInterceptions) ?? 0;

    const qbPasserRatingNcaa =
      passAttempts > 0
        ? computeNcaaPasserRating({ passYards, passTD, passCompletion, passINT, passAttempts })
        : null;
    const qbYpa = passAttempts > 0 ? round2(passYards / passAttempts) : null;
    const qbCompPct = passAttempts > 0 ? round1((100 * passCompletion) / passAttempts) : null;
    const qbTdIntRatio = passAttempts > 0 && passINT > 0 ? round2(passTD / passINT) : null;

    const rbYpc = rushAttempts > 0 ? round2(rushYards / rushAttempts) : null;
    const rbScrimmageYards = Math.round(rushYards + receivingYards);
    const rbScrimmageYpg = round2(rbScrimmageYards / gamesPlayed);

    const wrYpr = receptions > 0 ? round2(receivingYards / receptions) : null;
    const wrYpg = round2(receivingYards / gamesPlayed);

    const defTflPg = round2(defTfl / gamesPlayed);
    const defSacksPg = round2(defSacks / gamesPlayed);
    const defIntsPg = round2(defInts / gamesPlayed);

    let rankCategory: PlayerRankCategory | null = null;
    let primaryValue: number | null = null;

    if (positionGroup === "QB" && passAttempts >= 10 && qbPasserRatingNcaa !== null) {
      rankCategory = "qb_passer_rating";
      primaryValue = qbPasserRatingNcaa;
    } else if (positionGroup === "RB" && rushAttempts / gamesPlayed >= 5) {
      rankCategory = "rb_scrimmage";
      primaryValue = rbScrimmageYpg;
    } else if ((positionGroup === "WR" || positionGroup === "TE") && receptions / gamesPlayed >= 2) {
      rankCategory = "receiving";
      primaryValue = wrYpg;
    } else if (
      (positionGroup === "DL" || positionGroup === "LB" || positionGroup === "DB") &&
      defSacks + defTfl + 2 * defInts > 0
    ) {
      rankCategory = "defense_disruption";
      primaryValue = round2((defSacks + defTfl + 2 * defInts) / gamesPlayed);
    }

    rows.push({
      dynasty_id: inputs.dynastyId,
      season_number: inputs.seasonNumber,
      season_year: inputs.seasonYear,
      week_index: inputs.weekIndex,
      player_key: p.player_key,
      team_id: team.teamId,
      team_name: team.teamName,
      player_name: resolveFullPlayerName(p),
      position: p.position,
      position_group: positionGroup,
      overall: typeof p.overall === "number" && Number.isFinite(p.overall) ? Math.round(p.overall) : null,
      games_played: Math.round(gamesPlayed),
      qb_passer_rating_ncaa: qbPasserRatingNcaa,
      api_passer_rating:
        apiPasserRatingRaw !== null && passAttempts > 0 ? round2(apiPasserRatingRaw) : null,
      qb_yards_per_attempt: qbYpa,
      qb_completion_pct: qbCompPct,
      pass_td: passAttempts > 0 ? Math.round(passTD) : null,
      pass_int: passAttempts > 0 ? Math.round(passINT) : null,
      qb_td_int_ratio: qbTdIntRatio,
      rb_yards_per_carry: rbYpc,
      rb_scrimmage_yards: rushAttempts > 0 || receptions > 0 ? rbScrimmageYards : null,
      rb_scrimmage_yards_per_game: rushAttempts > 0 || receptions > 0 ? rbScrimmageYpg : null,
      wr_yards_per_reception: wrYpr,
      wr_yards_per_game: receptions > 0 ? wrYpg : null,
      def_tackles_for_loss_per_game: defTfl > 0 ? defTflPg : null,
      def_sacks_per_game: defSacks > 0 ? defSacksPg : null,
      def_ints_per_game: defInts > 0 ? defIntsPg : null,
      rank_category: rankCategory,
      primary_value: primaryValue,
      league_rank: null,
      position_rank: null,
      stats_json: {
        passYards,
        passAttempts,
        passCompletion,
        passTD,
        passINT,
        rushYards,
        rushAttempts,
        rushTD,
        receivingYards,
        receiveReceptions: receptions,
        receiveTouchdowns: receiveTD,
        defenseTacklesForLoss: defTfl,
        defenseSacks: defSacks,
        defenseInterceptions: defInts,
      },
      computed_at: computedAt,
    });
  }

  /* Competition ranks within each category (league_rank) and within (category, position_group) (position_rank). */
  const categories: PlayerRankCategory[] = [
    "qb_passer_rating",
    "rb_scrimmage",
    "receiving",
    "defense_disruption",
  ];

  for (const cat of categories) {
    const qualified = rows.filter((r) => r.rank_category === cat && r.primary_value !== null);
    const leagueRanks = computeCompetitionRanks(
      qualified.map((r) => ({ key: r.player_key, value: r.primary_value })),
      "higher",
    );
    for (const row of qualified) {
      row.league_rank = leagueRanks.get(row.player_key)?.rank ?? null;
    }

    const byPosGroup = new Map<AnalyticsPositionGroup, PlayerSeasonAnalyticsRow[]>();
    for (const row of qualified) {
      const bucket = byPosGroup.get(row.position_group);
      if (bucket) bucket.push(row);
      else byPosGroup.set(row.position_group, [row]);
    }
    for (const groupRows of byPosGroup.values()) {
      const posRanks = computeCompetitionRanks(
        groupRows.map((r) => ({ key: r.player_key, value: r.primary_value })),
        "higher",
      );
      for (const row of groupRows) {
        row.position_rank = posRanks.get(row.player_key)?.rank ?? null;
      }
    }
  }

  return rows.sort((a, b) => a.player_key - b.player_key);
}
