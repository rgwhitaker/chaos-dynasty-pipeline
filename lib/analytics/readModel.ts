/* Shared, token-efficient consumer read helpers for pre-calculated CFB analytics. */

import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { createAnalyticsRepository, type AnalyticsRepository } from "./repository";
import { isSyncAccountUserName } from "./scouting";
import type {
  MatchupSpeedAnalyticsRow,
  PlayerSeasonAnalyticsRow,
  TeamRosterAnalyticsRow,
  TeamSeasonAnalyticsRow,
} from "./types";

const ET_TIMEZONE = "America/New_York";

export interface AnalyticsReadScope {
  dynastyId: string;
  seasonNumber?: number;
  weekIndex?: number;
  supabaseClient?: SupabaseClient;
  repository?: AnalyticsRepository;
}

export function formatEtTimestamp(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const formatted = new Intl.DateTimeFormat("en-US", {
    timeZone: ET_TIMEZONE,
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(date);
  return `${formatted} ET`;
}

async function resolveScope(scope: AnalyticsReadScope): Promise<{
  db: SupabaseClient;
  repo: AnalyticsRepository;
  seasonNumber: number;
  weekIndex: number | null;
  computedAtEt: string | null;
  stale: boolean;
}> {
  const db = scope.supabaseClient ?? getSupabaseServiceClient();
  const repo = scope.repository ?? createAnalyticsRepository(db);

  let seasonNumber = scope.seasonNumber;
  let activeWeekIndex: number | undefined;

  if (!seasonNumber) {
    const { data: activeSeason } = await db
      .from("dynasty_seasons")
      .select("season_number")
      .eq("dynasty_id", scope.dynastyId)
      .eq("status", "active")
      .maybeSingle();
    seasonNumber = activeSeason ? Number((activeSeason as { season_number: number }).season_number) : 1;
  }

  if (typeof scope.weekIndex !== "number") {
    const { data: seasonState } = await db
      .from("dynasty_season_state")
      .select("active_week_index")
      .eq("dynasty_id", scope.dynastyId)
      .maybeSingle();
    if (seasonState && typeof (seasonState as { active_week_index?: number }).active_week_index === "number") {
      activeWeekIndex = (seasonState as { active_week_index: number }).active_week_index;
    }
  }

  const weekIndex =
    typeof scope.weekIndex === "number"
      ? scope.weekIndex
      : await repo.getLatestComputedWeek(scope.dynastyId, seasonNumber, activeWeekIndex);

  if (weekIndex === null) {
    return { db, repo, seasonNumber, weekIndex: null, computedAtEt: null, stale: true };
  }

  const latestRun = await repo.getLatestOkRun(scope.dynastyId, seasonNumber, weekIndex);
  const runFinishedIso = latestRun?.finished_at ?? latestRun?.started_at ?? null;

  let stale = !latestRun;
  if (runFinishedIso) {
    const { data: latestGate } = await db
      .from("dynasty_week_sync_gates")
      .select("weekly_sync_finished_at")
      .eq("dynasty_id", scope.dynastyId)
      .not("weekly_sync_finished_at", "is", null)
      .order("weekly_sync_finished_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const syncFinished = (latestGate as { weekly_sync_finished_at?: string } | null)
      ?.weekly_sync_finished_at;
    if (syncFinished && Date.parse(runFinishedIso) < Date.parse(syncFinished)) {
      stale = true;
    }
  }

  return {
    db,
    repo,
    seasonNumber,
    weekIndex,
    computedAtEt: formatEtTimestamp(runFinishedIso),
    stale,
  };
}

function summarizeTopBottomRanks(row: TeamRosterAnalyticsRow): {
  top: Array<{ m: string; r: number; of: number }>;
  bottom: Array<{ m: string; r: number; of: number }>;
} {
  const entries = Object.entries(row.ranks_json ?? {})
    .filter(([, v]) => v && typeof v.rank === "number" && typeof v.of === "number")
    .map(([m, v]) => ({ m, r: v.rank, of: v.of }));
  const top = entries
    .slice()
    .sort((a, b) => a.r - b.r || a.m.localeCompare(b.m))
    .slice(0, 3);
  const bottom = entries
    .slice()
    .sort((a, b) => b.r - a.r || a.m.localeCompare(b.m))
    .slice(0, 3);
  return { top, bottom };
}

export async function getBlitzAnalyticsPacket(scope: AnalyticsReadScope) {
  const resolved = await resolveScope(scope);
  if (resolved.weekIndex === null) {
    return {
      seasonNumber: resolved.seasonNumber,
      weekIndex: null,
      computedAtEt: null,
      stale: true,
      teams: [],
      matchups: [],
      seasonRanks: [],
      playerLeaders: [],
    };
  }

  const [rosterRows, matchupRows, teamSeasonRows, playerRows] = await Promise.all([
    resolved.repo.readRosterRows(scope.dynastyId, resolved.seasonNumber, resolved.weekIndex),
    resolved.repo.readMatchupRows(scope.dynastyId, resolved.seasonNumber, resolved.weekIndex),
    resolved.repo.readTeamSeasonRows(scope.dynastyId, resolved.seasonNumber, resolved.weekIndex),
    resolved.repo.readPlayerSeasonRows(scope.dynastyId, resolved.seasonNumber, resolved.weekIndex),
  ]);

  const cleanRoster = rosterRows.filter((r) => !isSyncAccountUserName(r.coach_display_name));

  /* Current week PvP plus up to 2 upcoming lookahead PvP games. */
  const currentWeekMatchups = matchupRows.filter((m) => m.game_week_index === resolved.weekIndex);
  const upcomingGameKeys: number[] = [];
  for (const m of matchupRows) {
    if (m.game_week_index > resolved.weekIndex && !m.is_played) {
      if (!upcomingGameKeys.includes(m.game_key)) {
        upcomingGameKeys.push(m.game_key);
      }
      if (upcomingGameKeys.length >= 2) break;
    }
  }
  const lookaheadSet = new Set(upcomingGameKeys);
  const selectedMatchups = [
    ...currentWeekMatchups,
    ...matchupRows.filter((m) => lookaheadSet.has(m.game_key)),
  ];

  const teams = cleanRoster.map((r) => {
    const tb = summarizeTopBottomRanks(r);
    return {
      teamId: r.team_id,
      team: r.team_name,
      coach: r.coach_display_name,
      conf: r.conference,
      spd: r.team_speed_avg,
      wrSpd: r.wr_top3_speed_avg,
      cbSpd: r.cb_starters_speed_avg,
      qbArm: r.qb1_throw_power,
      qbArmBand: r.qb1_throw_power_band,
      talent: {
        spd95: r.players_speed_95_plus,
        ovr90: r.players_ovr_90_plus,
        ovr85: r.players_ovr_85_plus,
      },
      topRanks: tb.top,
      bottomRanks: tb.bottom,
    };
  });

  const matchups = selectedMatchups.map((m) => ({
    gameKey: m.game_key,
    wk: m.game_week_index,
    wkLabel: m.game_week_label,
    offTeamId: m.offense_team_id,
    defTeamId: m.defense_team_id,
    offCoach: m.offense_coach_display_name,
    defCoach: m.defense_coach_display_name,
    wrCbGap: m.wr_cb_unit_speed_gap,
    wrCbTier: m.wr_cb_speed_tier,
    mismatch: m.wr_cb_mismatch_flag,
    fastestWr: m.fastest_wr_name,
    fastestWrSpd: m.fastest_wr_speed,
    qbArm: m.offense_qb_throw_power,
    qbArmBand: m.offense_qb_throw_power_band,
    rushEdge: m.pass_rush_vs_ol_edge,
    verdicts: m.verdict_json,
  }));

  const seasonRanks = teamSeasonRows
    .filter((r) => r.games_played > 0)
    .map((r) => ({
      teamId: r.team_id,
      team: r.team_name,
      coach: r.coach_display_name,
      rec: `${r.wins}-${r.losses}${r.ties > 0 ? `-${r.ties}` : ""}`,
      pdPg: r.point_differential_per_game,
      pdRank: r.point_differential_rank,
      ypp: r.off_yards_per_play,
      yppRank: r.off_yards_per_play_rank,
      toMargin: r.turnover_margin,
      pace: r.scoring_pace_index,
    }));

  const leadersByGroup = new Map<string, PlayerSeasonAnalyticsRow[]>();
  for (const p of playerRows) {
    if (p.position_rank !== null && p.position_rank <= 3) {
      const list = leadersByGroup.get(p.position_group) ?? [];
      list.push(p);
      leadersByGroup.set(p.position_group, list);
    }
  }
  const playerLeaders = Array.from(leadersByGroup.entries()).map(([group, list]) => ({
    group,
    leaders: list
      .slice()
      .sort((a, b) => (a.position_rank ?? 99) - (b.position_rank ?? 99))
      .map((p) => ({
        name: p.player_name,
        team: p.team_name,
        pos: p.position,
        cat: p.rank_category,
        val: p.primary_value,
        rank: p.position_rank,
      })),
  }));

  return {
    seasonNumber: resolved.seasonNumber,
    weekIndex: resolved.weekIndex,
    computedAtEt: resolved.computedAtEt,
    stale: resolved.stale,
    teams,
    matchups,
    seasonRanks,
    playerLeaders,
  };
}

function matchesTeamQuery(row: { team_name: string; coach_display_name: string | null }, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return false;
  if (row.team_name.toLowerCase().includes(q)) return true;
  if (row.coach_display_name && row.coach_display_name.toLowerCase().includes(q)) return true;
  return false;
}

export async function getTeamAnalyticsAnswer(
  scope: AnalyticsReadScope & { teamQuery: string },
) {
  const resolved = await resolveScope(scope);
  if (resolved.weekIndex === null) {
    return { found: false, computedAtEt: null, stale: true, card: null };
  }

  const [rosterRows, teamSeasonRows] = await Promise.all([
    resolved.repo.readRosterRows(scope.dynastyId, resolved.seasonNumber, resolved.weekIndex),
    resolved.repo.readTeamSeasonRows(scope.dynastyId, resolved.seasonNumber, resolved.weekIndex),
  ]);

  const roster = rosterRows.find((r) => matchesTeamQuery(r, scope.teamQuery));
  if (!roster) {
    return { found: false, computedAtEt: resolved.computedAtEt, stale: resolved.stale, card: null };
  }
  const season = teamSeasonRows.find((s) => s.team_id === roster.team_id) ?? null;

  /* Compact card with at most 12 metrics, ranks included. */
  return {
    found: true,
    computedAtEt: resolved.computedAtEt,
    stale: resolved.stale,
    card: {
      team: roster.team_name,
      coach: roster.coach_display_name,
      conf: roster.conference,
      metrics: [
        { k: "team_speed_avg", v: roster.team_speed_avg, r: roster.team_speed_rank },
        { k: "wr_top3_speed_avg", v: roster.wr_top3_speed_avg, r: roster.wr_top3_speed_rank },
        { k: "cb_starters_speed_avg", v: roster.cb_starters_speed_avg, r: roster.cb_starters_speed_rank },
        { k: "qb1_throw_power", v: roster.qb1_throw_power, r: roster.qb1_throw_power_rank },
        { k: "ol_pass_block_power_avg", v: roster.ol_pass_block_power_avg, r: roster.ol_pass_block_rank },
        { k: "dl_power_moves_avg", v: roster.dl_power_moves_avg, r: roster.dl_pass_rush_rank },
        { k: "lb_speed_avg", v: roster.lb_speed_avg, r: roster.ranks_json.lb_speed_avg?.rank ?? null },
        { k: "offense_unit_rating", v: roster.offense_unit_rating, r: roster.ranks_json.offense_unit_rating?.rank ?? null },
        { k: "defense_unit_rating", v: roster.defense_unit_rating, r: roster.ranks_json.defense_unit_rating?.rank ?? null },
        { k: "point_differential_per_game", v: season?.point_differential_per_game ?? null, r: season?.point_differential_rank ?? null },
        { k: "off_yards_per_play", v: season?.off_yards_per_play ?? null, r: season?.off_yards_per_play_rank ?? null },
        { k: "scoring_pace_index", v: season?.scoring_pace_index ?? null, r: season?.scoring_pace_rank ?? null },
      ],
    },
  };
}

export async function getMatchupAnalyticsAnswer(
  scope: AnalyticsReadScope & { teamA: string; teamB: string },
) {
  const resolved = await resolveScope(scope);
  if (resolved.weekIndex === null) {
    return { found: false, computedAtEt: null, stale: true, directions: [] };
  }

  const [rosterRows, matchupRows] = await Promise.all([
    resolved.repo.readRosterRows(scope.dynastyId, resolved.seasonNumber, resolved.weekIndex),
    resolved.repo.readMatchupRows(scope.dynastyId, resolved.seasonNumber, resolved.weekIndex),
  ]);

  const teamA = rosterRows.find((r) => matchesTeamQuery(r, scope.teamA));
  const teamB = rosterRows.find((r) => matchesTeamQuery(r, scope.teamB));
  if (!teamA || !teamB) {
    return { found: false, computedAtEt: resolved.computedAtEt, stale: resolved.stale, directions: [] };
  }

  const matching = matchupRows.filter(
    (m) =>
      (m.offense_team_id === teamA.team_id && m.defense_team_id === teamB.team_id) ||
      (m.offense_team_id === teamB.team_id && m.defense_team_id === teamA.team_id),
  );

  return {
    found: matching.length > 0,
    computedAtEt: resolved.computedAtEt,
    stale: resolved.stale,
    directions: matching.map((m) => ({
      gameKey: m.game_key,
      wkLabel: m.game_week_label,
      offTeamId: m.offense_team_id,
      defTeamId: m.defense_team_id,
      offCoach: m.offense_coach_display_name,
      defCoach: m.defense_coach_display_name,
      wrCbGap: m.wr_cb_unit_speed_gap,
      wrCbTier: m.wr_cb_speed_tier,
      fastestWr: m.fastest_wr_name,
      fastestWrSpd: m.fastest_wr_speed,
      rbLbTier: m.rb_lb_speed_tier,
      qbArmBand: m.offense_qb_throw_power_band,
      rushEdge: m.pass_rush_vs_ol_edge,
    })),
  };
}

export async function getSportsbookAnalyticsInputs(scope: AnalyticsReadScope) {
  const resolved = await resolveScope(scope);
  if (resolved.weekIndex === null) {
    return {
      seasonNumber: resolved.seasonNumber,
      weekIndex: null,
      computedAtEt: null,
      stale: true,
      teams: [],
      matchups: [],
    };
  }

  const [rosterRows, teamSeasonRows, matchupRows] = await Promise.all([
    resolved.repo.readRosterRows(scope.dynastyId, resolved.seasonNumber, resolved.weekIndex),
    resolved.repo.readTeamSeasonRows(scope.dynastyId, resolved.seasonNumber, resolved.weekIndex),
    resolved.repo.readMatchupRows(scope.dynastyId, resolved.seasonNumber, resolved.weekIndex),
  ]);

  const seasonByTeam = new Map<number, TeamSeasonAnalyticsRow>();
  for (const s of teamSeasonRows) {
    seasonByTeam.set(s.team_id, s);
  }

  return {
    seasonNumber: resolved.seasonNumber,
    weekIndex: resolved.weekIndex,
    computedAtEt: resolved.computedAtEt,
    stale: resolved.stale,
    teams: rosterRows.map((r) => {
      const s = seasonByTeam.get(r.team_id);
      return {
        teamId: r.team_id,
        teamName: r.team_name,
        coachDisplayName: r.coach_display_name,
        offense_unit_rating: r.offense_unit_rating,
        defense_unit_rating: r.defense_unit_rating,
        team_avg_game_total: s?.team_avg_game_total ?? null,
        scoring_pace_index: s?.scoring_pace_index ?? null,
        games_played: s?.games_played ?? 0,
      };
    }),
    matchups: matchupRows.map((m: MatchupSpeedAnalyticsRow) => ({
      game_key: m.game_key,
      game_week_index: m.game_week_index,
      offense_team_id: m.offense_team_id,
      defense_team_id: m.defense_team_id,
      wr_cb_speed_tier: m.wr_cb_speed_tier,
      wr_cb_mismatch_flag: m.wr_cb_mismatch_flag,
      wr_cb_unit_speed_gap: m.wr_cb_unit_speed_gap,
      pass_rush_vs_ol_edge: m.pass_rush_vs_ol_edge,
    })),
  };
}

export async function getSeasonAnalyticsSeries(
  scope: AnalyticsReadScope & { teamId?: number },
) {
  const db = scope.supabaseClient ?? getSupabaseServiceClient();
  const repo = scope.repository ?? createAnalyticsRepository(db);
  const rows = await repo.readTeamSeasonSeries(scope.dynastyId, {
    seasonNumber: scope.seasonNumber,
    teamId: scope.teamId,
  });

  const playedRows = rows.filter((r) => r.games_played > 0);
  const latestComputed = rows.reduce<string | null>((max, r) => {
    if (!max || Date.parse(r.computed_at) > Date.parse(max)) return r.computed_at;
    return max;
  }, null);

  return {
    computedAtEt: formatEtTimestamp(latestComputed),
    stale: rows.length === 0,
    series: playedRows.map((r) => ({
      seasonNumber: r.season_number,
      seasonYear: r.season_year,
      weekIndex: r.week_index,
      teamId: r.team_id,
      teamName: r.team_name,
      coachDisplayName: r.coach_display_name,
      gamesPlayed: r.games_played,
      wins: r.wins,
      losses: r.losses,
      pointsForPerGame: r.points_for_per_game,
      pointsAgainstPerGame: r.points_against_per_game,
      pointDifferentialPerGame: r.point_differential_per_game,
      offYardsPerPlay: r.off_yards_per_play,
      turnoverMargin: r.turnover_margin,
      scoringPaceIndex: r.scoring_pace_index,
      sosOpponentEloAvg: r.sos_opponent_elo_avg,
    })),
  };
}
