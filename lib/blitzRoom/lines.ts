import type {
  BlitzCoachPacket,
  BlitzOpeningFuture,
  BlitzPickResult,
  BlitzPvpLine,
  TotalBasis,
} from "./types";

export interface TeamStrengthInput {
  elo: number | null;
  ratedGames: number;
  ovr: number | null;
  leagueMeanUserOvr: number;
}

export function computeTeamStrength(input: TeamStrengthInput): number {
  const baseElo = input.ratedGames >= 1 && input.elo !== null ? input.elo : 1500;
  if (input.ratedGames < 3) {
    const ovr = input.ovr ?? input.leagueMeanUserOvr;
    const ovrElo = 1500 + (ovr - input.leagueMeanUserOvr) * 8;
    return 0.5 * baseElo + 0.5 * ovrElo;
  }
  return baseElo;
}

/**
 * Round to nearest 0.5, and if whole integer push away from zero by 0.5
 * so every spread and total carries a half-point hook.
 */
export function roundToHalfHook(value: number): number {
  let rounded = Math.round(value * 2) / 2;
  if (Number.isInteger(rounded)) {
    rounded = rounded >= 0 ? rounded + 0.5 : rounded - 0.5;
  }
  return Math.round(rounded * 10) / 10;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function formatSpokenSpread(
  homeTeamName: string,
  awayTeamName: string,
  spreadHome: number,
): string {
  if (spreadHome < 0) {
    return homeTeamName + " " + spreadHome.toFixed(1);
  }
  return awayTeamName + " -" + Math.abs(spreadHome).toFixed(1);
}

export function computePvpSpread(
  strengthHome: number,
  strengthAway: number,
): { spreadHome: number; rawHome: number } {
  const eloPoints = (strengthHome - strengthAway) / 25;
  const homeField = 2.5;
  const rawHome = eloPoints + homeField;
  const hooked = roundToHalfHook(rawHome);
  const spreadHome = clamp(-hooked, -28.5, 28.5);
  return {
    spreadHome: Math.round(spreadHome * 10) / 10,
    rawHome,
  };
}

export function probabilityToAmericanOdds(prob: number, roundStep = 5): string {
  const p = clamp(prob, 0.02, 0.98);
  let raw: number;
  if (p >= 0.5) {
    raw = -(p / (1 - p)) * 100;
  } else {
    raw = ((1 - p) / p) * 100;
  }
  const rounded = Math.round(raw / roundStep) * roundStep;
  if (rounded >= 0) return "+" + Math.max(100, rounded);
  return String(Math.min(-105, rounded));
}

export interface OverUnderInput {
  homeGamesPlayed: number;
  awayGamesPlayed: number;
  homePointsForPerGame: number | null;
  homePointsAgainstPerGame: number | null;
  awayPointsForPerGame: number | null;
  awayPointsAgainstPerGame: number | null;
  leagueCompletedGames: number;
  leagueAvgTotalPoints: number | null;
  offHome: number | null;
  offAway: number | null;
  defHome: number | null;
  defAway: number | null;
  /**
   * Optional speed mismatch boost (in points) from scouting SpeedGapVerdicts
   * for early-season PvP dynamic totals (Rob's refinement).
   */
  speedMismatchBoost?: number | null;
  /**
   * When true (PvP games), derive a distinct early-season dynamic total from
   * offensive/defensive unit ratings and speed mismatches when no game scoring exists yet.
   * Never falls back to a flat hardcoded 54.5.
   */
  allowRatingsAndSpeedFallback?: boolean;
}

export function computePvpOverUnder(input: OverUnderInput): {
  overUnder: number | null;
  projectedTotal: number | null;
  totalBasis: TotalBasis;
} {
  let base: number | null = null;
  let totalBasis: TotalBasis = "none";

  if (
    input.homeGamesPlayed >= 2 &&
    input.awayGamesPlayed >= 2 &&
    input.homePointsForPerGame !== null &&
    input.homePointsAgainstPerGame !== null &&
    input.awayPointsForPerGame !== null &&
    input.awayPointsAgainstPerGame !== null
  ) {
    base =
      (input.homePointsForPerGame +
        input.homePointsAgainstPerGame +
        input.awayPointsForPerGame +
        input.awayPointsAgainstPerGame) /
      2;
    totalBasis = "team_scoring";
  } else if (input.leagueCompletedGames >= 10 && input.leagueAvgTotalPoints !== null) {
    base = input.leagueAvgTotalPoints;
    totalBasis = "league_average";
  } else if (input.allowRatingsAndSpeedFallback) {
    const hasRatings =
      input.offHome !== null &&
      input.offAway !== null &&
      input.defHome !== null &&
      input.defAway !== null;
    const speedBoost =
      typeof input.speedMismatchBoost === "number" && Number.isFinite(input.speedMismatchBoost)
        ? clamp(input.speedMismatchBoost, -4, 8)
        : 0;
    if (hasRatings) {
      /* Dynamic early-season PvP total from offensive/defensive unit ratings + speed mismatches */
      const offAvg = (input.offHome! + input.offAway!) / 2;
      const defAvg = (input.defHome! + input.defAway!) / 2;
      const ratingDelta = offAvg - defAvg;
      const offLevel = (offAvg - 85) * 0.45;
      const defSuppression = (defAvg - 85) * 0.35;
      base = 52 + offLevel - defSuppression + ratingDelta * 0.55 + speedBoost;
      totalBasis = "ratings_and_speed";
    } else if (speedBoost !== 0) {
      base = 51 + speedBoost;
      totalBasis = "ratings_and_speed";
    }
  }

  if (base === null || totalBasis === "none") {
    return {
      overUnder: null,
      projectedTotal: null,
      totalBasis: "none",
    };
  }

  let tilt = 0;
  if (
    totalBasis !== "ratings_and_speed" &&
    input.offHome !== null &&
    input.offAway !== null &&
    input.defHome !== null &&
    input.defAway !== null
  ) {
    tilt = clamp(
      0.15 * (((input.offHome + input.offAway) - (input.defHome + input.defAway)) / 2),
      -4,
      4,
    );
  }

  const projectedTotal = base + tilt;
  const hooked = roundToHalfHook(projectedTotal);
  const overUnder = clamp(hooked, 38.5, 80.5);
  return {
    overUnder: Math.round(overUnder * 10) / 10,
    projectedTotal: Math.round(projectedTotal * 10) / 10,
    totalBasis,
  };
}

export interface BuildMatchupLineInput {
  gameId: string;
  homeTeamId: number;
  awayTeamId: number;
  homeTeamName: string;
  awayTeamName: string;
  homeCoachName: string | null;
  awayCoachName: string | null;
  homeStrength: number;
  awayStrength: number;
  ouInput: OverUnderInput;
  isLookahead?: boolean;
  isCpuSpotlight?: boolean;
}

export function eloWinProbability(ratingA: number, ratingB: number): number {
  return 1 / (1 + Math.pow(10, (ratingB - ratingA) / 400));
}

export function spreadImpliedHomeProbability(spreadHome: number): number {
  const expectedMargin = -spreadHome;
  return 1 / (1 + Math.exp(-expectedMargin / 6.5));
}

export function buildMatchupLine(input: BuildMatchupLineInput): BlitzPvpLine {
  const { spreadHome } = computePvpSpread(input.homeStrength, input.awayStrength);
  const { overUnder, projectedTotal, totalBasis } = computePvpOverUnder(input.ouInput);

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
    overUnder !== null && projectedTotal !== null
      ? projectedTotal >= overUnder + 1.5
        ? "over"
        : "under"
      : null;

  const pickedTeamName = pickedSide === "home" ? input.homeTeamName : input.awayTeamName;
  const spokenSpread = formatSpokenSpread(input.homeTeamName, input.awayTeamName, spreadHome);
  const pickSpreadVal = pickedSide === "home" ? spreadHome : -spreadHome;
  const pickSpreadLabel = pickSpreadVal > 0 ? "+" + pickSpreadVal.toFixed(1) : pickSpreadVal.toFixed(1);

  const vinnyNote =
    overUnder !== null && pickedOu !== null
      ? pickedTeamName + " " + pickSpreadLabel + " and the " + pickedOu + " " + overUnder.toFixed(1)
      : pickedTeamName + " " + pickSpreadLabel;

  return {
    gameId: input.gameId,
    homeTeamId: input.homeTeamId,
    awayTeamId: input.awayTeamId,
    homeTeamName: input.homeTeamName,
    awayTeamName: input.awayTeamName,
    homeCoachName: input.homeCoachName,
    awayCoachName: input.awayCoachName,
    spreadHome,
    spokenSpread,
    overUnder,
    totalBasis,
    moneylineHome,
    moneylineAway,
    pickedSide,
    pickedTeamName,
    pickedOu,
    isBestBet: false,
    isLookahead: Boolean(input.isLookahead),
    isCpuSpotlight: Boolean(input.isCpuSpotlight),
    edgePoints,
    vinnyNote,
  };
}

export function markBestBet(lines: BlitzPvpLine[]): BlitzPvpLine[] {
  if (lines.length === 0) return [];
  let bestIdx = 0;
  for (let i = 1; i < lines.length; i += 1) {
    if (lines[i].edgePoints > lines[bestIdx].edgePoints) {
      bestIdx = i;
    }
  }
  return lines.map((line, i) => ({
    ...line,
    isBestBet: i === bestIdx,
  }));
}

export function computeSeasonWinTotal(ovr: number | null): number {
  const effectiveOvr = ovr ?? 84;
  const rawWins = clamp(6.5 + (effectiveOvr - 80) * 0.28, 5.5, 11.5);
  return roundToHalfHook(rawWins);
}

export function buildOpeningFutures(coaches: readonly BlitzCoachPacket[]): BlitzOpeningFuture[] {
  const leagueMean =
    coaches.length > 0
      ? coaches.reduce((sum, c) => sum + (c.ovr ?? 85), 0) / coaches.length
      : 85;
  const strengths = coaches.map((c) => ({
    coach: c,
    strength: computeTeamStrength({
      elo: c.elo,
      ratedGames: 0,
      ovr: c.ovr,
      leagueMeanUserOvr: leagueMean,
    }),
  }));

  const maxS = Math.max(...strengths.map((s) => s.strength), 1500);
  const exps = strengths.map((s) => Math.exp((s.strength - maxS) / 150));
  const sumExp = exps.reduce((a, b) => a + b, 0) || 1;

  return strengths
    .map((item, idx) => ({
      coach: item.coach,
      prob: exps[idx] / sumExp,
    }))
    .sort((a, b) => b.prob - a.prob || a.coach.name.localeCompare(b.coach.name))
    .map((item) => ({
      coach: item.coach.name,
      team: item.coach.team,
      titleOddsLabel: probabilityToAmericanOdds(item.prob, 25),
      seasonWinTotal: computeSeasonWinTotal(item.coach.ovr),
    }));
}

export interface GradePickInput {
  spreadHome: number;
  overUnder: number | null;
  pickedSide: "home" | "away";
  pickedOu: "over" | "under" | null;
}

export interface GradePickOutput {
  ats: Exclude<BlitzPickResult, "pending">;
  ou: Exclude<BlitzPickResult, "pending">;
  blownCoverBy: number | null;
}

export function gradePvpPick(
  pick: GradePickInput,
  game: { played: boolean; homeScore: number; awayScore: number } | null | undefined,
): GradePickOutput {
  if (!game || !game.played) {
    return { ats: "void", ou: "void", blownCoverBy: null };
  }

  const adjustedHome = (game.homeScore - game.awayScore) + pick.spreadHome;
  let ats: Exclude<BlitzPickResult, "pending">;
  if (adjustedHome === 0) {
    ats = "push";
  } else {
    const homeCovered = adjustedHome > 0;
    const pickedHome = pick.pickedSide === "home";
    ats = homeCovered === pickedHome ? "win" : "loss";
  }

  let ou: Exclude<BlitzPickResult, "pending">;
  if (pick.overUnder === null || pick.pickedOu === null) {
    ou = "void";
  } else {
    const total = game.homeScore + game.awayScore;
    if (total === pick.overUnder) {
      ou = "push";
    } else {
      const overHit = total > pick.overUnder;
      ou = (pick.pickedOu === "over") === overHit ? "win" : "loss";
    }
  }

  const blownCoverBy =
    adjustedHome === 0 ? null : Math.round(Math.abs(adjustedHome) * 10) / 10;

  return { ats, ou, blownCoverBy };
}

export function computeSeasonRecord(
  picks: ReadonlyArray<{ atsResult: BlitzPickResult; ouResult: BlitzPickResult }>,
): { ats: string; ou: string } {
  const count = (key: "atsResult" | "ouResult") => {
    let w = 0;
    let l = 0;
    let p = 0;
    for (const pick of picks) {
      if (pick[key] === "win") w += 1;
      else if (pick[key] === "loss") l += 1;
      else if (pick[key] === "push") p += 1;
    }
    return w + "-" + l + "-" + p;
  };
  return {
    ats: count("atsResult"),
    ou: count("ouResult"),
  };
}
