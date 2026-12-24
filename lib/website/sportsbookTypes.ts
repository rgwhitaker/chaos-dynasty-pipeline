/**
 * View model types for the /sportsbook page (Vinny's Betting Board).
 *
 * These mirror the VinnyBettingBoard contract from the Blitz Room scouting
 * overhaul so a stored packet_json.bettingBoard can be rendered as is, while
 * keeping /sportsbook compilable on main before that shared module lands.
 */

export type SportsbookTotalBasis =
  | "team_scoring"
  | "league_average"
  | "ratings_and_speed"
  | "blended_pace"
  | "none";

export type SportsbookPickResult = "win" | "loss" | "push" | "pending" | "void";

export interface SportsbookFuturesEntry {
  coach: string;
  team: string;
  teamKey: number;
  oddsLabel: string;
  probability: number;
  basis: "elo" | "elo_ovr_blend" | "roster_strength";
}

export interface SportsbookConferenceFuturesGroup {
  conference: string;
  entries: SportsbookFuturesEntry[];
}

export interface SportsbookTeamTotalLine {
  gameId: string;
  homeTeamName: string;
  awayTeamName: string;
  homeTeamTotal: number;
  awayTeamTotal: number;
}

export interface SportsbookPlayerProp {
  gameId: string | null;
  player: string;
  team: string;
  prop: string;
  line: number | string;
}

export interface SportsbookHeismanEntry {
  player: string;
  team: string;
  coach: string | null;
  position: string;
  oddsLabel: string;
}

export interface SportsbookGameLine {
  gameId: string;
  weekIndex: number;
  weekLabel: string;
  isLookahead: boolean;
  homeTeamId?: number | null;
  awayTeamId?: number | null;
  homeTeamName: string;
  awayTeamName: string;
  homeCoachName: string | null;
  awayCoachName: string | null;
  spreadHome: number;
  spokenSpread?: string;
  overUnder: number | null;
  totalBasis: SportsbookTotalBasis;
  /** Optional blend sample size used for the Pace blended vs Scoring pace label. */
  paceSampleGames?: number | null;
  moneylineHome: string | null;
  moneylineAway: string | null;
  pickedSide: "home" | "away";
  pickedOu: "over" | "under" | null;
  edgePoints: number;
  vinnyNote: string;
  teamTotals: SportsbookTeamTotalLine | null;
}

export interface SportsbookWinTotal {
  coach: string;
  team: string;
  winTotal: number;
  lean: "over" | "under" | null;
}

export interface SportsbookCfpOutlook {
  coach: string;
  team: string;
  call: "make" | "miss" | "bubble";
  basis: string;
  makeOddsLabel?: string;
  missOddsLabel?: string;
}

export interface SportsbookGradedReceipt {
  matchup: string;
  spreadHome: number;
  overUnder: number | null;
  pickedSide: "home" | "away";
  pickedOu: "over" | "under" | null;
  finalScore: string;
  atsResult: SportsbookPickResult;
  ouResult: SportsbookPickResult;
  blownCoverBy: number | null;
  blownCoverOwner: string | null;
}

export interface SportsbookBoard {
  pvpHeadlineBoard: SportsbookGameLine[];
  weeklyLines: SportsbookGameLine[];
  lookaheadLines: SportsbookGameLine[];
  pvpTeamTotals: SportsbookTeamTotalLine[] | null;
  playerProps: SportsbookPlayerProp[] | null;
  nationalTitleFutures: SportsbookFuturesEntry[];
  conferenceTitleFutures: SportsbookConferenceFuturesGroup[];
  winTotals: SportsbookWinTotal[];
  cfpOutlook: SportsbookCfpOutlook[];
  heismanFutures: SportsbookHeismanEntry[];
  lockOfTheWeek: { gameId: string; pick: string; reason: string } | null;
  fade: { subject: string; reason: string } | null;
  celebrityAnecdote?: { celebrity: string; guidance: string } | null;
  gradedReceipts: SportsbookGradedReceipt[];
  seasonRecord: { ats: string; ou: string };
}

/** Cheap structural check for a stored packet_json.bettingBoard value. */
export function isVinnyBettingBoardShape(value: unknown): value is SportsbookBoard {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    Array.isArray(v.pvpHeadlineBoard) &&
    Array.isArray(v.nationalTitleFutures) &&
    Array.isArray(v.conferenceTitleFutures) &&
    Array.isArray(v.winTotals) &&
    Array.isArray(v.cfpOutlook)
  );
}

export interface SportsbookSeasonRecord {
  ats: string;
  ou: string;
  atsCounts: { wins: number; losses: number; pushes: number };
  ouCounts: { wins: number; losses: number; pushes: number };
}

export interface SportsbookLedgerRow {
  id: string;
  weekIndex: number;
  weekLabel: string;
  matchup: string;
  pick: string;
  finalScore: string | null;
  atsResult: SportsbookPickResult;
  ouResult: SportsbookPickResult;
  isLookahead: boolean;
}

export type SportsbookSource = "episode" | "live" | "archive_missing" | "unavailable";

export interface SportsbookPageData {
  seasonYear: number;
  weekLabel: string;
  isActiveSeason: boolean;
  source: SportsbookSource;
  sourceBadge: string;
  freshnessIso: string | null;
  freshnessLabelEt: string | null;
  board: SportsbookBoard | null;
  record: SportsbookSeasonRecord;
  ledger: SportsbookLedgerRow[];
  propsActive: boolean;
  edgePills: Record<string, string>;
  scopeWarning?: string;
  scopeNote?: string;
  unavailableMessage?: string;
  archiveMessage?: string;
}
