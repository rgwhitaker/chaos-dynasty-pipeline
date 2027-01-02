export type RecordCategory =
  | "streaks"
  | "h2h"
  | "single_game"
  | "single_season"
  | "career"
  | "upsets_margins"
  | "elo"
  | "championships_awards"
  | "recruiting_draft";

export type RecordScope =
  | "single_game"
  | "single_season"
  | "career"
  | "streak"
  | "h2h"
  | "elo"
  | "franchise";

export type RecordComparison = "higher" | "lower";
export type RecordEventKind = "established" | "broken" | "tied" | "extended";
export type RecordAlertStatus =
  | "suppressed_baseline"
  | "suppressed_self_extension"
  | "pending"
  | "claimed"
  | "posted"
  | "rolled_to_digest"
  | "failed";
export type RecordPriorityTier = 1 | 2 | 3;

export const RECORD_CATEGORIES: readonly RecordCategory[] = [
  "streaks",
  "h2h",
  "single_game",
  "single_season",
  "career",
  "upsets_margins",
  "elo",
  "championships_awards",
  "recruiting_draft",
];

export const RECORD_CATEGORY_LABELS: Record<RecordCategory, string> = {
  streaks: "Streaks",
  h2h: "Head-to-Head",
  single_game: "Single-Game",
  single_season: "Single-Season",
  career: "Career",
  upsets_margins: "Upsets & Margins",
  elo: "Peak Elo",
  championships_awards: "Championships & Awards",
  recruiting_draft: "Recruiting & Draft",
};

export interface RecordDefinition {
  key: string;
  /** Defaults to true. Inactive records stay stored but are hidden and no longer evaluated. */
  active: boolean;
  category: RecordCategory;
  scope: RecordScope;
  comparison: RecordComparison;
  displayLabel: string;
  shortUnit: string;
  priorityTier: RecordPriorityTier;
  minSample?: number;
  historicDebutThreshold?: number;
  minExtensionDelta: number;
  alertOnTier1Tie?: boolean;
  formatValue: (value: number) => string;
}

function fmtInt(n: number): string {
  return Math.round(n).toLocaleString("en-US");
}

function fmtDecimal(n: number): string {
  return Number.isInteger(n) ? n.toLocaleString("en-US") : n.toFixed(1);
}

function fmtPctProb(p: number): string {
  return String(Math.round(p * 1000) / 10) + "%";
}

const RECORD_CATALOG_INPUT: Readonly<Record<string, Omit<RecordDefinition, "active"> & { active?: boolean }>> = {
  streak_pvp_wins: {
    key: "streak_pvp_wins",
    category: "streaks",
    scope: "streak",
    comparison: "higher",
    displayLabel: "Longest PvP Win Streak",
    shortUnit: "Straight PvP Wins",
    priorityTier: 1,
    minSample: 3,
    historicDebutThreshold: 5,
    minExtensionDelta: 3,
    alertOnTier1Tie: true,
    formatValue: (v) => fmtInt(v) + " Straight PvP Wins",
  },
  streak_overall_wins: {
    key: "streak_overall_wins",
    category: "streaks",
    scope: "streak",
    comparison: "higher",
    displayLabel: "Longest Overall Win Streak",
    shortUnit: "Straight Wins",
    priorityTier: 3,
    minSample: 5,
    historicDebutThreshold: 10,
    minExtensionDelta: 3,
    formatValue: (v) => fmtInt(v) + " Straight Wins",
  },
  streak_ranked_wins: {
    key: "streak_ranked_wins",
    active: false,
    category: "streaks",
    scope: "streak",
    comparison: "higher",
    displayLabel: "Longest Ranked Win Streak",
    shortUnit: "Straight Ranked Wins",
    priorityTier: 3,
    minSample: 3,
    historicDebutThreshold: 5,
    minExtensionDelta: 3,
    formatValue: (v) => fmtInt(v) + " Straight Ranked Wins",
  },
  streak_home_wins: {
    key: "streak_home_wins",
    active: false,
    category: "streaks",
    scope: "streak",
    comparison: "higher",
    displayLabel: "Longest Home Win Streak",
    shortUnit: "Straight Home Wins",
    priorityTier: 3,
    minSample: 5,
    historicDebutThreshold: 10,
    minExtensionDelta: 3,
    formatValue: (v) => fmtInt(v) + " Straight Home Wins",
  },
  h2h_win_streak: {
    key: "h2h_win_streak",
    category: "h2h",
    scope: "h2h",
    comparison: "higher",
    displayLabel: "Longest H2H Win Streak",
    shortUnit: "Straight H2H Wins",
    priorityTier: 2,
    minSample: 3,
    historicDebutThreshold: 5,
    minExtensionDelta: 3,
    formatValue: (v) => fmtInt(v) + " Straight H2H Wins",
  },
  h2h_series_lead: {
    key: "h2h_series_lead",
    category: "h2h",
    scope: "h2h",
    comparison: "higher",
    displayLabel: "Largest H2H Series Lead",
    shortUnit: "Game Series Lead",
    priorityTier: 2,
    minSample: 3,
    historicDebutThreshold: 5,
    minExtensionDelta: 3,
    formatValue: (v) => "+" + fmtInt(v) + " Series Lead",
  },
  h2h_highest_scoring_game: {
    key: "h2h_highest_scoring_game",
    category: "h2h",
    scope: "h2h",
    comparison: "higher",
    displayLabel: "Highest-Scoring PvP Game",
    shortUnit: "Combined Points",
    priorityTier: 2,
    historicDebutThreshold: 90,
    minExtensionDelta: 14,
    formatValue: (v) => fmtInt(v) + " Combined Points",
  },
  upset_poll_rank: {
    key: "upset_poll_rank",
    category: "upsets_margins",
    scope: "single_game",
    comparison: "higher",
    displayLabel: "Biggest Poll-Rank Upset",
    shortUnit: "Rank Spots",
    priorityTier: 1,
    minSample: 1,
    historicDebutThreshold: 15,
    minExtensionDelta: 5,
    formatValue: (v) => fmtInt(v) + "-Spot Poll Upset",
  },
  upset_elo: {
    key: "upset_elo",
    active: false,
    category: "upsets_margins",
    scope: "single_game",
    comparison: "lower",
    displayLabel: "Biggest Elo Upset",
    shortUnit: "Pre-Game Win Prob",
    priorityTier: 1,
    historicDebutThreshold: 0.2,
    minExtensionDelta: 0.05,
    formatValue: (v) => fmtPctProb(v) + " Win Prob Upset",
  },
  mov_pvp: {
    key: "mov_pvp",
    category: "upsets_margins",
    scope: "single_game",
    comparison: "higher",
    displayLabel: "Largest PvP Margin of Victory",
    shortUnit: "Point PvP Margin",
    priorityTier: 2,
    minSample: 1,
    historicDebutThreshold: 35,
    minExtensionDelta: 14,
    formatValue: (v) => fmtInt(v) + "-Point PvP Margin",
  },
  mov_overall: {
    key: "mov_overall",
    active: false,
    category: "upsets_margins",
    scope: "single_game",
    comparison: "higher",
    displayLabel: "Largest Overall Margin of Victory",
    shortUnit: "Point Margin",
    priorityTier: 3,
    minSample: 1,
    historicDebutThreshold: 45,
    minExtensionDelta: 14,
    formatValue: (v) => fmtInt(v) + "-Point Margin",
  },
  elo_peak: {
    key: "elo_peak",
    category: "elo",
    scope: "elo",
    comparison: "higher",
    displayLabel: "Peak Elo Rating",
    shortUnit: "Elo",
    priorityTier: 1,
    minSample: 1501,
    historicDebutThreshold: 1600,
    minExtensionDelta: 50,
    formatValue: (v) => fmtInt(v) + " Elo",
  },
  sg_team_points: {
    key: "sg_team_points",
    category: "single_game",
    scope: "single_game",
    comparison: "higher",
    displayLabel: "Single-Game Team Points",
    shortUnit: "Points",
    priorityTier: 2,
    minSample: 1,
    historicDebutThreshold: 70,
    minExtensionDelta: 14,
    formatValue: (v) => fmtInt(v) + " Points",
  },
  sg_pass_yards: {
    key: "sg_pass_yards",
    category: "single_game",
    scope: "single_game",
    comparison: "higher",
    displayLabel: "Single-Game Passing Yards",
    shortUnit: "Pass Yards",
    priorityTier: 2,
    minSample: 1,
    historicDebutThreshold: 500,
    minExtensionDelta: 50,
    formatValue: (v) => fmtInt(v) + " Pass Yards",
  },
  sg_pass_tds: {
    key: "sg_pass_tds",
    active: false,
    category: "single_game",
    scope: "single_game",
    comparison: "higher",
    displayLabel: "Single-Game Passing TDs",
    shortUnit: "Pass TDs",
    priorityTier: 2,
    minSample: 1,
    historicDebutThreshold: 6,
    minExtensionDelta: 2,
    formatValue: (v) => fmtInt(v) + " Pass TDs",
  },
  sg_rush_yards: {
    key: "sg_rush_yards",
    category: "single_game",
    scope: "single_game",
    comparison: "higher",
    displayLabel: "Single-Game Rushing Yards",
    shortUnit: "Rush Yards",
    priorityTier: 2,
    minSample: 1,
    historicDebutThreshold: 250,
    minExtensionDelta: 25,
    formatValue: (v) => fmtInt(v) + " Rush Yards",
  },
  sg_rush_tds: {
    key: "sg_rush_tds",
    active: false,
    category: "single_game",
    scope: "single_game",
    comparison: "higher",
    displayLabel: "Single-Game Rushing TDs",
    shortUnit: "Rush TDs",
    priorityTier: 2,
    minSample: 1,
    historicDebutThreshold: 4,
    minExtensionDelta: 2,
    formatValue: (v) => fmtInt(v) + " Rush TDs",
  },
  sg_rec_yards: {
    key: "sg_rec_yards",
    category: "single_game",
    scope: "single_game",
    comparison: "higher",
    displayLabel: "Single-Game Receiving Yards",
    shortUnit: "Rec Yards",
    priorityTier: 2,
    minSample: 1,
    historicDebutThreshold: 200,
    minExtensionDelta: 25,
    formatValue: (v) => fmtInt(v) + " Rec Yards",
  },
  sg_rec_tds: {
    key: "sg_rec_tds",
    active: false,
    category: "single_game",
    scope: "single_game",
    comparison: "higher",
    displayLabel: "Single-Game Receiving TDs",
    shortUnit: "Rec TDs",
    priorityTier: 2,
    minSample: 1,
    historicDebutThreshold: 4,
    minExtensionDelta: 2,
    formatValue: (v) => fmtInt(v) + " Rec TDs",
  },
  sg_def_sacks: {
    key: "sg_def_sacks",
    active: false,
    category: "single_game",
    scope: "single_game",
    comparison: "higher",
    displayLabel: "Single-Game Sacks",
    shortUnit: "Sacks",
    priorityTier: 2,
    minSample: 1,
    historicDebutThreshold: 4,
    minExtensionDelta: 2,
    formatValue: (v) => fmtDecimal(v) + " Sacks",
  },
  sg_def_ints: {
    key: "sg_def_ints",
    active: false,
    category: "single_game",
    scope: "single_game",
    comparison: "higher",
    displayLabel: "Single-Game Interceptions",
    shortUnit: "INTs",
    priorityTier: 2,
    minSample: 1,
    historicDebutThreshold: 3,
    minExtensionDelta: 2,
    formatValue: (v) => fmtInt(v) + " INTs",
  },
  ss_team_points: {
    key: "ss_team_points",
    category: "single_season",
    scope: "single_season",
    comparison: "higher",
    displayLabel: "Single-Season Team Points",
    shortUnit: "Points",
    priorityTier: 3,
    minSample: 1,
    minExtensionDelta: 50,
    formatValue: (v) => fmtInt(v) + " Points",
  },
  ss_team_total_yards: {
    key: "ss_team_total_yards",
    active: false,
    category: "single_season",
    scope: "single_season",
    comparison: "higher",
    displayLabel: "Single-Season Team Total Yards",
    shortUnit: "Total Yards",
    priorityTier: 3,
    minSample: 1,
    minExtensionDelta: 500,
    formatValue: (v) => fmtInt(v) + " Total Yards",
  },
  ss_team_sacks: {
    key: "ss_team_sacks",
    active: false,
    category: "single_season",
    scope: "single_season",
    comparison: "higher",
    displayLabel: "Single-Season Team Sacks",
    shortUnit: "Team Sacks",
    priorityTier: 3,
    minSample: 1,
    minExtensionDelta: 10,
    formatValue: (v) => fmtDecimal(v) + " Sacks",
  },
  ss_team_ints: {
    key: "ss_team_ints",
    active: false,
    category: "single_season",
    scope: "single_season",
    comparison: "higher",
    displayLabel: "Single-Season Team Interceptions",
    shortUnit: "Team INTs",
    priorityTier: 3,
    minSample: 1,
    minExtensionDelta: 5,
    formatValue: (v) => fmtInt(v) + " INTs",
  },
  ss_pass_yards: {
    key: "ss_pass_yards",
    category: "single_season",
    scope: "single_season",
    comparison: "higher",
    displayLabel: "Single-Season Passing Yards",
    shortUnit: "Pass Yards",
    priorityTier: 2,
    minSample: 1,
    minExtensionDelta: 500,
    formatValue: (v) => fmtInt(v) + " Pass Yards",
  },
  ss_pass_tds: {
    key: "ss_pass_tds",
    category: "single_season",
    scope: "single_season",
    comparison: "higher",
    displayLabel: "Single-Season Passing TDs",
    shortUnit: "Pass TDs",
    priorityTier: 2,
    minSample: 1,
    minExtensionDelta: 5,
    formatValue: (v) => fmtInt(v) + " Pass TDs",
  },
  ss_rush_yards: {
    key: "ss_rush_yards",
    category: "single_season",
    scope: "single_season",
    comparison: "higher",
    displayLabel: "Single-Season Rushing Yards",
    shortUnit: "Rush Yards",
    priorityTier: 2,
    minSample: 1,
    minExtensionDelta: 250,
    formatValue: (v) => fmtInt(v) + " Rush Yards",
  },
  ss_rush_tds: {
    key: "ss_rush_tds",
    active: false,
    category: "single_season",
    scope: "single_season",
    comparison: "higher",
    displayLabel: "Single-Season Rushing TDs",
    shortUnit: "Rush TDs",
    priorityTier: 2,
    minSample: 1,
    minExtensionDelta: 5,
    formatValue: (v) => fmtInt(v) + " Rush TDs",
  },
  ss_rec_yards: {
    key: "ss_rec_yards",
    category: "single_season",
    scope: "single_season",
    comparison: "higher",
    displayLabel: "Single-Season Receiving Yards",
    shortUnit: "Rec Yards",
    priorityTier: 2,
    minSample: 1,
    minExtensionDelta: 250,
    formatValue: (v) => fmtInt(v) + " Rec Yards",
  },
  ss_rec_tds: {
    key: "ss_rec_tds",
    active: false,
    category: "single_season",
    scope: "single_season",
    comparison: "higher",
    displayLabel: "Single-Season Receiving TDs",
    shortUnit: "Rec TDs",
    priorityTier: 2,
    minSample: 1,
    minExtensionDelta: 5,
    formatValue: (v) => fmtInt(v) + " Rec TDs",
  },
  ss_def_sacks: {
    key: "ss_def_sacks",
    category: "single_season",
    scope: "single_season",
    comparison: "higher",
    displayLabel: "Single-Season Sacks",
    shortUnit: "Sacks",
    priorityTier: 2,
    minSample: 1,
    minExtensionDelta: 5,
    formatValue: (v) => fmtDecimal(v) + " Sacks",
  },
  ss_def_ints: {
    key: "ss_def_ints",
    active: false,
    category: "single_season",
    scope: "single_season",
    comparison: "higher",
    displayLabel: "Single-Season Interceptions",
    shortUnit: "INTs",
    priorityTier: 2,
    minSample: 1,
    minExtensionDelta: 3,
    formatValue: (v) => fmtInt(v) + " INTs",
  },
  career_pass_yards: {
    key: "career_pass_yards",
    category: "career",
    scope: "career",
    comparison: "higher",
    displayLabel: "Career Passing Yards",
    shortUnit: "Career Pass Yards",
    priorityTier: 3,
    minSample: 1,
    minExtensionDelta: 500,
    formatValue: (v) => fmtInt(v) + " Career Pass Yards",
  },
  career_pass_tds: {
    key: "career_pass_tds",
    category: "career",
    scope: "career",
    comparison: "higher",
    displayLabel: "Career Passing TDs",
    shortUnit: "Career Pass TDs",
    priorityTier: 3,
    minSample: 1,
    minExtensionDelta: 5,
    formatValue: (v) => fmtInt(v) + " Career Pass TDs",
  },
  career_rush_yards: {
    key: "career_rush_yards",
    category: "career",
    scope: "career",
    comparison: "higher",
    displayLabel: "Career Rushing Yards",
    shortUnit: "Career Rush Yards",
    priorityTier: 3,
    minSample: 1,
    minExtensionDelta: 250,
    formatValue: (v) => fmtInt(v) + " Career Rush Yards",
  },
  career_rush_tds: {
    key: "career_rush_tds",
    active: false,
    category: "career",
    scope: "career",
    comparison: "higher",
    displayLabel: "Career Rushing TDs",
    shortUnit: "Career Rush TDs",
    priorityTier: 3,
    minSample: 1,
    minExtensionDelta: 5,
    formatValue: (v) => fmtInt(v) + " Career Rush TDs",
  },
  career_rec_yards: {
    key: "career_rec_yards",
    category: "career",
    scope: "career",
    comparison: "higher",
    displayLabel: "Career Receiving Yards",
    shortUnit: "Career Rec Yards",
    priorityTier: 3,
    minSample: 1,
    minExtensionDelta: 250,
    formatValue: (v) => fmtInt(v) + " Career Rec Yards",
  },
  career_rec_tds: {
    key: "career_rec_tds",
    active: false,
    category: "career",
    scope: "career",
    comparison: "higher",
    displayLabel: "Career Receiving TDs",
    shortUnit: "Career Rec TDs",
    priorityTier: 3,
    minSample: 1,
    minExtensionDelta: 5,
    formatValue: (v) => fmtInt(v) + " Career Rec TDs",
  },
  career_def_sacks: {
    key: "career_def_sacks",
    active: false,
    category: "career",
    scope: "career",
    comparison: "higher",
    displayLabel: "Career Sacks",
    shortUnit: "Career Sacks",
    priorityTier: 3,
    minSample: 1,
    minExtensionDelta: 5,
    formatValue: (v) => fmtDecimal(v) + " Career Sacks",
  },
  career_def_ints: {
    key: "career_def_ints",
    active: false,
    category: "career",
    scope: "career",
    comparison: "higher",
    displayLabel: "Career Interceptions",
    shortUnit: "Career INTs",
    priorityTier: 3,
    minSample: 1,
    minExtensionDelta: 3,
    formatValue: (v) => fmtInt(v) + " Career INTs",
  },
  natty_titles: {
    key: "natty_titles",
    category: "championships_awards",
    scope: "franchise",
    comparison: "higher",
    displayLabel: "Most National Championships",
    shortUnit: "National Titles",
    priorityTier: 1,
    minSample: 1,
    historicDebutThreshold: 1,
    minExtensionDelta: 1,
    alertOnTier1Tie: true,
    formatValue: (v) => fmtInt(v) + " National " + (v === 1 ? "Title" : "Titles"),
  },
  conf_titles: {
    key: "conf_titles",
    category: "championships_awards",
    scope: "franchise",
    comparison: "higher",
    displayLabel: "Most Conference Championships",
    shortUnit: "Conference Titles",
    priorityTier: 2,
    minSample: 1,
    minExtensionDelta: 1,
    formatValue: (v) => fmtInt(v) + " Conference " + (v === 1 ? "Title" : "Titles"),
  },
  heisman_wins: {
    key: "heisman_wins",
    category: "championships_awards",
    scope: "franchise",
    comparison: "higher",
    displayLabel: "Most Heisman Trophies",
    shortUnit: "Heisman Trophies",
    priorityTier: 1,
    minSample: 1,
    historicDebutThreshold: 1,
    minExtensionDelta: 1,
    alertOnTier1Tie: true,
    formatValue: (v) => fmtInt(v) + " Heisman " + (v === 1 ? "Trophy" : "Trophies"),
  },
  all_americans_season: {
    key: "all_americans_season",
    category: "championships_awards",
    scope: "single_season",
    comparison: "higher",
    displayLabel: "Most All-Americans in a Season",
    shortUnit: "All-Americans",
    priorityTier: 2,
    minSample: 1,
    minExtensionDelta: 2,
    formatValue: (v) => fmtInt(v) + " All-Americans",
  },
  all_americans_career: {
    key: "all_americans_career",
    active: false,
    category: "championships_awards",
    scope: "franchise",
    comparison: "higher",
    displayLabel: "Most Career All-Americans",
    shortUnit: "Career All-Americans",
    priorityTier: 3,
    minSample: 1,
    minExtensionDelta: 5,
    formatValue: (v) => fmtInt(v) + " Career All-Americans",
  },
  recruiting_class_points: {
    key: "recruiting_class_points",
    active: false,
    category: "recruiting_draft",
    scope: "single_season",
    comparison: "higher",
    displayLabel: "Highest Recruiting Class Points",
    shortUnit: "Class Points",
    priorityTier: 2,
    minSample: 1,
    minExtensionDelta: 25,
    formatValue: (v) => fmtDecimal(v) + " Class Points",
  },
  recruiting_class_rank: {
    key: "recruiting_class_rank",
    category: "recruiting_draft",
    scope: "single_season",
    comparison: "lower",
    displayLabel: "Best National Recruiting Class Rank",
    shortUnit: "National Rank",
    priorityTier: 2,
    minSample: 1,
    historicDebutThreshold: 1,
    minExtensionDelta: 3,
    formatValue: (v) => "#" + fmtInt(v) + " Recruiting Class",
  },
  recruiting_five_stars: {
    key: "recruiting_five_stars",
    category: "recruiting_draft",
    scope: "single_season",
    comparison: "higher",
    displayLabel: "Most 5-Star Commits in a Class",
    shortUnit: "5-Star Commits",
    priorityTier: 2,
    minSample: 1,
    historicDebutThreshold: 5,
    minExtensionDelta: 2,
    formatValue: (v) => fmtInt(v) + " Five-Star Commits",
  },
  recruiting_blue_chips: {
    key: "recruiting_blue_chips",
    active: false,
    category: "recruiting_draft",
    scope: "single_season",
    comparison: "higher",
    displayLabel: "Most Blue-Chip Commits in a Class",
    shortUnit: "Blue-Chip Commits",
    priorityTier: 2,
    minSample: 1,
    minExtensionDelta: 3,
    formatValue: (v) => fmtInt(v) + " Blue-Chip Commits",
  },
  draft_total_picks: {
    key: "draft_total_picks",
    active: false,
    category: "recruiting_draft",
    scope: "single_season",
    comparison: "higher",
    displayLabel: "Most NFL Draft Picks in a Class",
    shortUnit: "Draft Picks",
    priorityTier: 2,
    minSample: 1,
    minExtensionDelta: 3,
    formatValue: (v) => fmtInt(v) + " Draft Picks",
  },
  draft_first_rounders: {
    key: "draft_first_rounders",
    category: "recruiting_draft",
    scope: "single_season",
    comparison: "higher",
    displayLabel: "Most 1st-Round NFL Draft Picks",
    shortUnit: "1st-Round Picks",
    priorityTier: 2,
    minSample: 1,
    historicDebutThreshold: 3,
    minExtensionDelta: 2,
    formatValue: (v) => fmtInt(v) + " First-Round Picks",
  },
  draft_highest_ovr: {
    key: "draft_highest_ovr",
    active: false,
    category: "recruiting_draft",
    scope: "single_season",
    comparison: "higher",
    displayLabel: "Highest-Rated NFL Draft Pick",
    shortUnit: "OVR",
    priorityTier: 2,
    minSample: 1,
    minExtensionDelta: 2,
    formatValue: (v) => fmtInt(v) + " OVR Draft Pick",
  },
  pvp_win_pct: {
    key: "pvp_win_pct",
    category: "h2h",
    scope: "franchise",
    comparison: "higher",
    displayLabel: "Best All-Time PvP Win Percentage",
    shortUnit: "PvP Win Percentage",
    priorityTier: 1,
    minSample: 5,
    minExtensionDelta: 10,
    alertOnTier1Tie: true,
    formatValue: (v) => fmtDecimal(Math.round(v * 10) / 10) + "% PvP Win Rate",
  },
  pvp_losing_streak: {
    key: "pvp_losing_streak",
    category: "streaks",
    scope: "streak",
    comparison: "higher",
    displayLabel: "Hall of Shame: Longest PvP Losing Streak",
    shortUnit: "Straight PvP Losses",
    priorityTier: 2,
    minSample: 3,
    historicDebutThreshold: 5,
    minExtensionDelta: 3,
    formatValue: (v) => fmtInt(v) + " Straight PvP Losses",
  },
  comeback_pvp: {
    key: "comeback_pvp",
    category: "upsets_margins",
    scope: "single_game",
    comparison: "higher",
    displayLabel: "Biggest PvP Comeback",
    shortUnit: "Point PvP Comeback",
    priorityTier: 1,
    minSample: 8,
    historicDebutThreshold: 21,
    minExtensionDelta: 7,
    alertOnTier1Tie: true,
    formatValue: (v) => fmtInt(v) + " Point PvP Comeback",
  },
  postseason_wins: {
    key: "postseason_wins",
    category: "championships_awards",
    scope: "career",
    comparison: "higher",
    displayLabel: "Most Career Postseason Wins",
    shortUnit: "Postseason Wins",
    priorityTier: 2,
    minSample: 1,
    minExtensionDelta: 2,
    formatValue: (v) => fmtInt(v) + " Postseason " + (v === 1 ? "Win" : "Wins"),
  },
  rivalry_most_meetings: {
    key: "rivalry_most_meetings",
    category: "h2h",
    scope: "h2h",
    comparison: "higher",
    displayLabel: "Most Played PvP Rivalry",
    shortUnit: "PvP Meetings",
    priorityTier: 3,
    minSample: 2,
    minExtensionDelta: 1,
    formatValue: (v) => fmtInt(v) + " PvP " + (v === 1 ? "Meeting" : "Meetings"),
  },
};

export const RECORD_CATALOG: Readonly<Record<string, RecordDefinition>> = Object.fromEntries(
  Object.entries(RECORD_CATALOG_INPUT).map(([key, def]) => [key, { ...def, active: def.active ?? true }]),
);

export function activeRecordKeys(): string[] {
  return Object.values(RECORD_CATALOG)
    .filter((def) => def.active !== false)
    .map((def) => def.key);
}

/** Filter stored records or events, using either application or database field names. */
export function filterActiveRecords<T extends object>(
  rows: readonly T[],
): T[] {
  const active = new Set(activeRecordKeys());
  return rows.filter((row) => {
    const r = row as { recordKey?: unknown; record_key?: unknown };
    return active.has(String(r.recordKey ?? r.record_key ?? ""));
  });
}

export function getRecordDefinition(recordKey: string): RecordDefinition | undefined {
  return RECORD_CATALOG[recordKey];
}

export interface TiedHolder {
  holderKey: string;
  memberUserId?: number;
  userName?: string;
  teamKey?: number;
  teamName?: string;
  playerKey?: number;
  playerName?: string;
  position?: string;
  season: number;
  weekLabel: string;
}

export interface RecordCandidate {
  recordKey: string;
  value: number;
  displayValue?: string;
  holderKey: string;
  holderMemberUserId?: number;
  holderUserName?: string;
  holderTeamKey?: number;
  holderTeamName?: string;
  holderPlayerKey?: number;
  holderPlayerName?: string;
  holderPosition?: string;
  opponentMemberUserId?: number;
  opponentUserName?: string;
  opponentTeamKey?: number;
  opponentTeamName?: string;
  season: number;
  weekLabel: string;
  apiPeriodKey: string;
  gameKey?: string;
  userSeasonCount?: number;
  matchupContext?: "pvp" | "ranked" | "cpu";
  metadata?: Record<string, unknown>;
}

export interface LeagueRecordRow {
  leagueId: number;
  recordKey: string;
  category: RecordCategory;
  scope: RecordScope;
  comparison: RecordComparison;
  displayLabel: string;
  currentValue: number;
  displayValue: string;
  holderKey: string;
  holderMemberUserId?: number;
  holderUserName?: string;
  holderTeamKey?: number;
  holderTeamName?: string;
  holderPlayerKey?: number;
  holderPlayerName?: string;
  holderPosition?: string;
  opponentMemberUserId?: number;
  opponentUserName?: string;
  opponentTeamKey?: number;
  opponentTeamName?: string;
  season: number;
  weekLabel: string;
  apiPeriodKey: string;
  gameKey?: string;
  achievedAt: string;
  brokenFromValue?: number;
  brokenFromDisplayValue?: string;
  brokenFromHolderKey?: string;
  brokenFromMemberUserId?: number;
  brokenFromUserName?: string;
  brokenFromTeamName?: string;
  brokenFromPlayerName?: string;
  lastAnnouncedValue?: number;
  lastAnnouncedAt?: string;
  tiedHolders: TiedHolder[];
  isBaseline: boolean;
  metadata: Record<string, unknown>;
  createdAt?: string;
  updatedAt?: string;
}

export interface LeagueRecordEventRow {
  id: string;
  leagueId: number;
  recordKey: string;
  category: RecordCategory;
  eventKind: RecordEventKind;
  season: number;
  periodId: number;
  weekLabel: string;
  apiPeriodKey: string;
  gameKey?: string;
  holderKey: string;
  holderMemberUserId?: number;
  holderUserName?: string;
  holderTeamKey?: number;
  holderTeamName?: string;
  holderPlayerKey?: number;
  holderPlayerName?: string;
  holderPosition?: string;
  opponentMemberUserId?: number;
  opponentUserName?: string;
  opponentTeamName?: string;
  previousValue?: number;
  previousDisplayValue?: string;
  previousHolderKey?: string;
  previousMemberUserId?: number;
  previousUserName?: string;
  previousTeamName?: string;
  previousPlayerName?: string;
  newValue: number;
  newDisplayValue: string;
  priorityTier: RecordPriorityTier;
  priorityScore: number;
  alertStatus: RecordAlertStatus;
  personaId?: string;
  broadcastCopy?: string;
  channelId?: string;
  discordMessageId?: string;
  claimToken?: string;
  leaseUntil?: string;
  attempts: number;
  lastError?: string;
  postedAt?: string;
  metadata: Record<string, unknown>;
  createdAt?: string;
  updatedAt?: string;
}

export interface LeagueRecordSyncState {
  leagueId: number;
  lastSeason?: number;
  lastPeriodId?: number;
  lastPeriodText?: string;
  lastDataVersion?: number;
  lastPersonaId?: string;
  lastRunAt?: string;
  updatedAt?: string;
}

export interface DraftResultRecord {
  round: number;
  player_key: number;
  first_name: string;
  last_name: string;
  position: string;
  overall: number;
  team_key: number;
  team_name: string;
  user_team: boolean;
  season?: number;
}
