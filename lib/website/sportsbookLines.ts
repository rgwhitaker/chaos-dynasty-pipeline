/**
 * Sportsbook line math for /sportsbook.
 *
 * Spread and strength math delegate to the shared lib/blitzRoom/lines.ts used by
 * the podcast. The dynamic Over/Under implements the blended formula from the
 * Vinny's Betting Board page spec: a ratings and speed prior blended smoothly
 * with real scoring pace, clamped to 41.5 through 74.5, and null (never a flat
 * default) when nothing is available.
 */

import {
  computePvpSpread,
  computeTeamStrength,
  formatSpokenSpread,
  roundToHalfHook,
} from "@/lib/blitzRoom/lines";
import type { SportsbookTotalBasis } from "./sportsbookTypes";

export { computePvpSpread, computeTeamStrength, formatSpokenSpread, roundToHalfHook };

export const SPORTSBOOK_TOTAL_MIN = 41.5;
export const SPORTSBOOK_TOTAL_MAX = 74.5;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function finiteOrNull(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function probabilityToAmericanOdds(prob: number, roundStep = 5): string {
  const p = clamp(prob, 0.02, 0.98);
  const raw = p >= 0.5 ? -(p / (1 - p)) * 100 : ((1 - p) / p) * 100;
  const rounded = Math.round(raw / roundStep) * roundStep;
  if (rounded >= 0) return "+" + Math.max(100, rounded);
  return String(Math.min(-105, rounded));
}

export function eloWinProbability(ratingA: number, ratingB: number): number {
  return 1 / (1 + Math.pow(10, (ratingB - ratingA) / 400));
}

function spreadImpliedHomeProbability(spreadHome: number): number {
  const expectedMargin = -spreadHome;
  return 1 / (1 + Math.exp(-expectedMargin / 6.5));
}

export interface SportsbookOverUnderInput {
  homeGamesPlayed: number;
  awayGamesPlayed: number;
  homePointsForPerGame: number | null;
  homePointsAgainstPerGame: number | null;
  awayPointsForPerGame: number | null;
  awayPointsAgainstPerGame: number | null;
  leagueCompletedGames: number;
  leagueAvgTotalPoints: number | null;
  /** Offensive unit rating O (weighted starter unit averages) or team offense fallback. */
  offHome: number | null;
  offAway: number | null;
  /** Defensive unit rating D (weighted starter unit averages) or team defense fallback. */
  defHome: number | null;
  defAway: number | null;
  speedMismatchBoost?: number | null;
}

export interface SportsbookOverUnderResult {
  overUnder: number | null;
  projectedTotal: number | null;
  totalBasis: SportsbookTotalBasis;
  prior: number | null;
  pace: number | null;
  blendWeight: number;
  paceSampleGames: number;
}

/** Rating prior: 52 + (offAvg - 85) * 0.45 - (defAvg - 85) * 0.35 + matchup * 0.55 + speedBoost. */
export function computeRatingsPrior(input: {
  offHome: number | null;
  offAway: number | null;
  defHome: number | null;
  defAway: number | null;
  speedMismatchBoost?: number | null;
}): number | null {
  const offHome = finiteOrNull(input.offHome);
  const offAway = finiteOrNull(input.offAway);
  const defHome = finiteOrNull(input.defHome);
  const defAway = finiteOrNull(input.defAway);
  if (offHome === null || offAway === null || defHome === null || defAway === null) return null;
  const speedRaw = finiteOrNull(input.speedMismatchBoost) ?? 0;
  const speedBoost = clamp(speedRaw, -4, 8);
  const offAvg = (offHome + offAway) / 2;
  const defAvg = (defHome + defAway) / 2;
  const matchup = ((offHome - defAway) + (offAway - defHome)) / 2;
  return 52 + (offAvg - 85) * 0.45 - (defAvg - 85) * 0.35 + matchup * 0.55 + speedBoost;
}

/** Rating implied points scored by an offense against a defense. */
function impliedTeamPoints(offense: number | null, opponentDefense: number | null): number | null {
  if (offense === null || opponentDefense === null) return null;
  return 26 + (offense - 85) * 0.25 - (opponentDefense - 85) * 0.2;
}

export function computeSportsbookOverUnder(input: SportsbookOverUnderInput): SportsbookOverUnderResult {
  const prior = computeRatingsPrior(input);

  const hPf = finiteOrNull(input.homePointsForPerGame);
  const hPa = finiteOrNull(input.homePointsAgainstPerGame);
  const aPf = finiteOrNull(input.awayPointsForPerGame);
  const aPa = finiteOrNull(input.awayPointsAgainstPerGame);
  const homeHas = input.homeGamesPlayed > 0 && hPf !== null && hPa !== null;
  const awayHas = input.awayGamesPlayed > 0 && aPf !== null && aPa !== null;
  const offHome = finiteOrNull(input.offHome);
  const offAway = finiteOrNull(input.offAway);
  const defHome = finiteOrNull(input.defHome);
  const defAway = finiteOrNull(input.defAway);

  let pace: number | null = null;
  if (homeHas && awayHas) {
    pace = ((hPf as number) + (aPa as number) + (aPf as number) + (hPa as number)) / 2;
  } else if (homeHas) {
    const awayScores = impliedTeamPoints(offAway, defHome);
    const homeScores = impliedTeamPoints(offHome, defAway);
    if (awayScores !== null && homeScores !== null) {
      pace = ((hPf as number) + awayScores + homeScores + (hPa as number)) / 2;
    }
  } else if (awayHas) {
    const homeScores = impliedTeamPoints(offHome, defAway);
    const awayScores = impliedTeamPoints(offAway, defHome);
    if (homeScores !== null && awayScores !== null) {
      pace = (homeScores + (aPa as number) + (aPf as number) + awayScores) / 2;
    }
  }

  const n = Math.max(0, Math.min(input.homeGamesPlayed, input.awayGamesPlayed));
  const w = n / (n + 2);

  let projected: number | null = null;
  let totalBasis: SportsbookTotalBasis = "none";
  let blendWeight = 0;

  if (prior !== null && pace !== null) {
    blendWeight = w;
    projected = (1 - w) * prior + w * pace;
    totalBasis = w > 0 ? "team_scoring" : "ratings_and_speed";
  } else if (prior !== null) {
    projected = prior;
    totalBasis = "ratings_and_speed";
  } else if (pace !== null) {
    projected = pace;
    totalBasis = "team_scoring";
  } else if (input.leagueCompletedGames >= 10 && finiteOrNull(input.leagueAvgTotalPoints) !== null) {
    projected = input.leagueAvgTotalPoints;
    totalBasis = "league_average";
  }

  if (projected === null) {
    return {
      overUnder: null,
      projectedTotal: null,
      totalBasis: "none",
      prior,
      pace,
      blendWeight: 0,
      paceSampleGames: n,
    };
  }

  const hooked = roundToHalfHook(projected);
  const overUnder = clamp(hooked, SPORTSBOOK_TOTAL_MIN, SPORTSBOOK_TOTAL_MAX);
  return {
    overUnder: Math.round(overUnder * 10) / 10,
    projectedTotal: Math.round(projected * 10) / 10,
    totalBasis,
    prior,
    pace,
    blendWeight,
    paceSampleGames: n,
  };
}

/** Card label for a total basis (spec Section 4.6). */
export function totalBasisLabel(
  basis: SportsbookTotalBasis | string | null | undefined,
  paceSampleGames?: number | null,
): string {
  switch (basis) {
    case "ratings_and_speed":
      return "Ratings based";
    case "blended_pace":
      return "Pace blended";
    case "team_scoring":
      if (typeof paceSampleGames === "number" && paceSampleGames >= 4) return "Scoring pace";
      return "Pace blended";
    case "league_average":
      return "League pace";
    default:
      return "Off the board";
  }
}

export interface SportsbookMatchupLineInput {
  gameId: string;
  homeTeamId: number;
  awayTeamId: number;
  homeTeamName: string;
  awayTeamName: string;
  homeCoachName: string | null;
  awayCoachName: string | null;
  homeStrength: number;
  awayStrength: number;
  ouInput: SportsbookOverUnderInput;
  isLookahead: boolean;
  weekIndex: number;
  weekLabel: string;
}

export interface SportsbookBuiltLine {
  gameId: string;
  weekIndex: number;
  weekLabel: string;
  isLookahead: boolean;
  homeTeamId: number;
  awayTeamId: number;
  homeTeamName: string;
  awayTeamName: string;
  homeCoachName: string | null;
  awayCoachName: string | null;
  spreadHome: number;
  spokenSpread: string;
  overUnder: number | null;
  projectedTotal: number | null;
  totalBasis: SportsbookTotalBasis;
  paceSampleGames: number;
  moneylineHome: string;
  moneylineAway: string;
  pickedSide: "home" | "away";
  pickedTeamName: string;
  pickedOu: "over" | "under" | null;
  edgePoints: number;
  vinnyNote: string;
}

/** Build one PvP line: shared spread math, blended dynamic total, moneylines, and Vinny's lean. */
export function buildSportsbookMatchupLine(input: SportsbookMatchupLineInput): SportsbookBuiltLine {
  const { spreadHome } = computePvpSpread(input.homeStrength, input.awayStrength);
  const ou = computeSportsbookOverUnder(input.ouInput);

  const eloHomeProb = eloWinProbability(input.homeStrength + 40, input.awayStrength);
  const spreadHomeProb = spreadImpliedHomeProbability(spreadHome);
  const probDiff = eloHomeProb - spreadHomeProb;
  const edgePoints = Math.round(Math.abs(probDiff) * 1000) / 10;

  const moneylineHome = probabilityToAmericanOdds(eloHomeProb, 5);
  const moneylineAway = probabilityToAmericanOdds(1 - eloHomeProb, 5);

  let pickedSide: "home" | "away";
  if (Math.abs(probDiff) < 0.015) {
    if (spreadHome > 0 && spreadHome <= 1.5) {
      pickedSide = "home";
    } else {
      pickedSide = spreadHome < 0 ? "home" : "away";
    }
  } else {
    pickedSide = probDiff > 0 ? "home" : "away";
  }

  const pickedOu: "over" | "under" | null =
    ou.overUnder !== null && ou.projectedTotal !== null
      ? ou.projectedTotal >= ou.overUnder + 1.5
        ? "over"
        : "under"
      : null;

  const pickedTeamName = pickedSide === "home" ? input.homeTeamName : input.awayTeamName;
  const pickSpreadVal = pickedSide === "home" ? spreadHome : -spreadHome;
  const pickSpreadLabel = pickSpreadVal > 0 ? "+" + pickSpreadVal.toFixed(1) : pickSpreadVal.toFixed(1);
  const vinnyNote =
    ou.overUnder !== null && pickedOu !== null
      ? pickedTeamName + " " + pickSpreadLabel + " and the " + pickedOu + " " + ou.overUnder.toFixed(1)
      : pickedTeamName + " " + pickSpreadLabel;

  return {
    gameId: input.gameId,
    weekIndex: input.weekIndex,
    weekLabel: input.weekLabel,
    isLookahead: input.isLookahead,
    homeTeamId: input.homeTeamId,
    awayTeamId: input.awayTeamId,
    homeTeamName: input.homeTeamName,
    awayTeamName: input.awayTeamName,
    homeCoachName: input.homeCoachName,
    awayCoachName: input.awayCoachName,
    spreadHome,
    spokenSpread: formatSpokenSpread(input.homeTeamName, input.awayTeamName, spreadHome),
    overUnder: ou.overUnder,
    projectedTotal: ou.projectedTotal,
    totalBasis: ou.totalBasis,
    paceSampleGames: ou.paceSampleGames,
    moneylineHome,
    moneylineAway,
    pickedSide,
    pickedTeamName,
    pickedOu,
    edgePoints,
    vinnyNote,
  };
}

export function computeSeasonWinTotal(ovr: number | null): number {
  const rawWins = clamp(6.5 + ((ovr ?? 84) - 80) * 0.28, 5.5, 11.5);
  return roundToHalfHook(rawWins);
}
