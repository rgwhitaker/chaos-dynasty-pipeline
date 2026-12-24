/* Core types for the pre-calculated CFB analytics layer. */

/* Meta scouting types come from the canonical Blitz Room rules module. */
export type {
  LbSpeedBand,
  QbMobilityBand,
  SpeedGapTier,
  SpeedGapVerdict,
  ThrowPowerBand,
} from "@/lib/blitzRoom/metaRules";

import type {
  LbSpeedBand,
  QbMobilityBand,
  SpeedGapTier,
  ThrowPowerBand,
} from "@/lib/blitzRoom/metaRules";

export type AnalyticsPositionGroup = "QB" | "RB" | "WR" | "TE" | "OL" | "DL" | "LB" | "DB" | "KP";
export type PlayerRankCategory =
  | "qb_passer_rating"
  | "rb_scrimmage"
  | "receiving"
  | "defense_disruption";

export type AnalyticsStatsSource = "api_cumulative" | "schedule_only" | "baseline";
export type AnalyticsTrigger = "gate_release" | "scheduler" | "cli_backfill";
export type AnalyticsRunStatus = "ok" | "partial" | "failed" | "skipped_unchanged";

export interface AnalyticsRankEntry {
  rank: number;
  percentile: number | null;
  of: number;
}

export type AnalyticsRanksMap = Record<string, AnalyticsRankEntry>;

export interface AnalyticsMemberInput {
  user_id: number;
  user_name: string;
  team_key: number;
  team_name: string;
}

export interface AnalyticsMemberLinkInput {
  discord_user_id?: string | null;
  member_user_id: number;
  team_key: number;
  display_name?: string | null;
}

export interface AnalyticsRosterPlayerInput {
  player_key: number;
  team_key: number;
  name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  position: string;
  archetype?: string | null;
  overall: number;
  class_year?: string | null;
  dev_trait?: string | null;
  ratings?: Record<string, number> | null;
  injured?: boolean | null;
  period_id?: number | null;
}

export interface AnalyticsGameSideInput {
  team: string;
  team_key: number;
  score: number;
  user_id: number;
  user_name?: string | null;
  rank_at_game?: number | null;
}

export interface AnalyticsScheduleGameInput {
  key: number;
  season: number;
  week: number;
  displayed_week?: string | null;
  bowl_name?: string | null;
  played: boolean;
  kind: string;
  has_box_score?: boolean;
  home: AnalyticsGameSideInput;
  away: AnalyticsGameSideInput;
}

export interface AnalyticsStandingInput {
  team_key: number;
  name: string;
  conference?: string | null;
  overall?: number | null;
  offense?: number | null;
  defense?: number | null;
  rank?: number | null;
  wins: number;
  losses: number;
  user_controlled?: boolean;
}

export interface AnalyticsTeamStatInput {
  team_key: number;
  team_id?: number;
  name: string;
  conference?: string | null;
  games_played: number;
  stats: Record<string, number>;
}

export interface AnalyticsPlayerStatInput {
  player_key: number;
  team_key: number;
  name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  position: string;
  overall?: number | null;
  stats: Record<string, number>;
}

export interface AnalyticsEloHistoryInput {
  game_key: string;
  player_key: string;
  opponent_key: string;
  rating_before: number;
}

export interface AnalyticsInputs {
  dynastyId: string;
  seasonNumber: number;
  seasonYear: number;
  weekIndex: number;
  /** True when computing for the active current period; false for historical backfill. */
  isCurrentWeek: boolean;
  sourceDataVersion: number | null;
  statsPeriodId: number | null;
  /** True when player stats period belongs to this same seasonYear. */
  playerStatsSeasonMatches?: boolean;
  members: AnalyticsMemberInput[];
  memberLinks?: AnalyticsMemberLinkInput[];
  rosters: AnalyticsRosterPlayerInput[];
  schedule: AnalyticsScheduleGameInput[];
  standings: AnalyticsStandingInput[];
  teamStats: AnalyticsTeamStatInput[];
  playerStats: AnalyticsPlayerStatInput[];
  eloHistory?: AnalyticsEloHistoryInput[];
  computedAt?: string;
}

export interface TrackedTeamInfo {
  teamId: number;
  teamName: string;
  conference: string | null;
  coachDisplayName: string;
  memberUserId: number;
  userName: string;
  discordUserId: string | null;
}

export interface TeamRosterAnalyticsRow {
  dynasty_id: string;
  season_number: number;
  season_year: number;
  week_index: number;
  team_id: number;
  team_name: string;
  conference: string | null;
  coach_display_name: string | null;
  roster_available: boolean;
  roster_period_id: number | null;
  roster_player_count: number;
  injured_count: number;
  team_speed_avg: number | null;
  starter_speed_avg: number | null;
  wr_top3_speed_avg: number | null;
  wr_top3_acceleration_avg: number | null;
  wr_top3_route_short_avg: number | null;
  wr_top3_route_med_avg: number | null;
  wr_top3_route_deep_avg: number | null;
  wr_top3_route_avg: number | null;
  cb_starters_speed_avg: number | null;
  cb_starters_man_avg: number | null;
  cb_starters_zone_avg: number | null;
  cb_starters_press_avg: number | null;
  safety_starters_speed_avg: number | null;
  safety_starters_man_avg: number | null;
  safety_starters_zone_avg: number | null;
  qb1_player_key: number | null;
  qb1_name: string | null;
  qb1_throw_power: number | null;
  qb1_throw_power_band: ThrowPowerBand | null;
  qb1_acc_short: number | null;
  qb1_acc_mid: number | null;
  qb1_acc_deep: number | null;
  qb1_speed: number | null;
  qb1_mobility_band: QbMobilityBand | null;
  rb1_speed: number | null;
  rb1_break_tackle: number | null;
  ol_pass_block_power_avg: number | null;
  ol_pass_block_finesse_avg: number | null;
  ol_pass_block_avg: number | null;
  ol_run_block_avg: number | null;
  ol_run_block_power_avg: number | null;
  ol_run_block_finesse_avg: number | null;
  ol_impact_block_avg: number | null;
  dl_power_moves_avg: number | null;
  dl_finesse_moves_avg: number | null;
  dl_block_shedding_avg: number | null;
  lb_speed_avg: number | null;
  lb_tackle_avg: number | null;
  lb_speed_band: LbSpeedBand | null;
  k1_kick_power: number | null;
  k1_kick_accuracy: number | null;
  offense_unit_rating: number | null;
  defense_unit_rating: number | null;
  players_speed_95_plus: number;
  players_ovr_90_plus: number;
  players_ovr_85_plus: number;
  team_speed_rank: number | null;
  wr_top3_speed_rank: number | null;
  cb_starters_speed_rank: number | null;
  qb1_throw_power_rank: number | null;
  ol_pass_block_rank: number | null;
  dl_pass_rush_rank: number | null;
  ranks_json: AnalyticsRanksMap;
  metrics_json: Record<string, unknown>;
  source_data_version: number | null;
  computed_at: string;
}

export interface MatchupSpeedAnalyticsRow {
  dynasty_id: string;
  season_number: number;
  season_year: number;
  week_index: number;
  game_key: number;
  game_week_index: number;
  game_week_label: string;
  is_played: boolean;
  offense_team_id: number;
  defense_team_id: number;
  offense_is_home: boolean;
  offense_coach_display_name: string | null;
  defense_coach_display_name: string | null;
  offense_roster_available: boolean;
  defense_roster_available: boolean;
  wr_top3_speed_avg: number | null;
  cb_starters_speed_avg: number | null;
  wr_cb_unit_speed_gap: number | null;
  fastest_wr_player_key: number | null;
  fastest_wr_name: string | null;
  fastest_wr_speed: number | null;
  fastest_wr_vs_slowest_cb_gap: number | null;
  wr_cb_speed_tier: SpeedGapTier | null;
  wr_cb_mismatch_flag: boolean | null;
  wr_safety_speed_tier: SpeedGapTier | null;
  rb_lb_speed_gap: number | null;
  rb_lb_speed_tier: SpeedGapTier | null;
  offense_qb_throw_power: number | null;
  offense_qb_throw_power_band: ThrowPowerBand | null;
  pass_rush_finesse_edge: number | null;
  pass_rush_power_edge: number | null;
  pass_rush_vs_ol_edge: number | null;
  verdict_json: Record<string, unknown>;
  computed_at: string;
}

export interface TeamSeasonAnalyticsRow {
  dynasty_id: string;
  season_number: number;
  season_year: number;
  week_index: number;
  team_id: number;
  team_name: string;
  conference: string | null;
  coach_display_name: string | null;
  games_played: number;
  wins: number;
  losses: number;
  ties: number;
  points_for: number;
  points_against: number;
  points_for_per_game: number | null;
  points_against_per_game: number | null;
  point_differential: number;
  point_differential_per_game: number | null;
  off_total_yards: number | null;
  off_yards_per_game: number | null;
  off_yards_per_play: number | null;
  off_pass_yards_per_game: number | null;
  off_rush_yards_per_game: number | null;
  off_yards_per_pass_attempt: number | null;
  off_yards_per_rush: number | null;
  def_total_yards: number | null;
  def_yards_per_game: number | null;
  def_yards_per_play: number | null;
  def_yards_per_play_source: "unavailable";
  def_yards_per_play_faced_avg: number | null;
  def_pass_yards_per_game: number | null;
  def_rush_yards_per_game: number | null;
  sacks_made: number | null;
  sacks_allowed: number | null;
  sack_differential: number | null;
  turnovers_forced: number | null;
  turnovers_lost: number | null;
  turnover_margin: number | null;
  one_score_wins: number;
  one_score_losses: number;
  one_score_ties: number;
  home_wins: number;
  home_losses: number;
  away_wins: number;
  away_losses: number;
  sos_opponent_elo_avg: number | null;
  sos_opponent_win_pct_avg: number | null;
  sos_user_opponents: number;
  sos_cpu_opponents: number;
  team_avg_game_total: number | null;
  scoring_pace_index: number | null;
  point_differential_rank: number | null;
  off_yards_per_play_rank: number | null;
  scoring_pace_rank: number | null;
  turnover_margin_rank: number | null;
  ranks_json: AnalyticsRanksMap;
  stats_source: AnalyticsStatsSource;
  stats_period_id: number | null;
  computed_at: string;
}

export interface PlayerSeasonAnalyticsRow {
  dynasty_id: string;
  season_number: number;
  season_year: number;
  week_index: number;
  player_key: number;
  team_id: number;
  team_name: string;
  player_name: string;
  position: string;
  position_group: AnalyticsPositionGroup;
  overall: number | null;
  games_played: number;
  qb_passer_rating_ncaa: number | null;
  api_passer_rating: number | null;
  qb_yards_per_attempt: number | null;
  qb_completion_pct: number | null;
  pass_td: number | null;
  pass_int: number | null;
  qb_td_int_ratio: number | null;
  rb_yards_per_carry: number | null;
  rb_scrimmage_yards: number | null;
  rb_scrimmage_yards_per_game: number | null;
  wr_yards_per_reception: number | null;
  wr_yards_per_game: number | null;
  def_tackles_for_loss_per_game: number | null;
  def_sacks_per_game: number | null;
  def_ints_per_game: number | null;
  rank_category: PlayerRankCategory | null;
  primary_value: number | null;
  league_rank: number | null;
  position_rank: number | null;
  stats_json: Record<string, unknown>;
  computed_at: string;
}

export interface AnalyticsRunRow {
  id?: number;
  dynasty_id: string;
  season_number: number;
  week_index: number;
  trigger: AnalyticsTrigger;
  status: AnalyticsRunStatus;
  source_data_version: number | null;
  roster_rows: number;
  matchup_rows: number;
  team_season_rows: number;
  player_rows: number;
  warnings_json: string[];
  error: string | null;
  started_at: string;
  finished_at: string | null;
}

export interface AnalyticsSnapshot {
  dynastyId: string;
  seasonNumber: number;
  seasonYear: number;
  weekIndex: number;
  rosterRows: TeamRosterAnalyticsRow[];
  matchupRows: MatchupSpeedAnalyticsRow[];
  teamSeasonRows: TeamSeasonAnalyticsRow[];
  playerRows: PlayerSeasonAnalyticsRow[];
  warnings: string[];
}
