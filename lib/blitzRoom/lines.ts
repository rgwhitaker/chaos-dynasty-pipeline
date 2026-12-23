import type {
  BlitzCoachPacket,
  BlitzOpeningFuture,
  BlitzPickResult,
  BlitzPvpLine,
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
}

export function computePvpOverUnder(input: OverUnderInput): {
  overUnder: number;
  projectedTotal: number;
} {
  let base = 54.5;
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
  } else if (input.leagueCompletedGames >= 10 && input.leagueAvgTotalPoints !== null) {
    base = input.leagueAvgTotalPoints;
  }

  let tilt = 0;
  if (
    input.offHome !== null &&
    input.offAway !== null &&
    input.defHome !== null &&
    input.defAway !== null
  ) {
    tilt = clamp(0.15 * (((input.offHome + input.offAway) - (input.defHome + input.defAway)) / 2), -4, 4);
  }

  const projectedTotal = base + tilt;
  const hooked = roundToHalfHook(projectedTotal);
  const overUnder = clamp(hooked, 38.5, 80.5);
  return {
    overUnder: Math.round(overUnder * 10) / 10,
    projectedTotal: Math.round(projectedTotal * 10) / 10,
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

function eloWinProbability(ratingA: number, ratingB: number): number {
  return 1 / (1 + Math.pow(10, (ratingB - ratingA) / 400));
}

function spreadImpliedHomeProbability(spreadHome: number): number {
  const expectedMargin = -spreadHome;
  return 1 / (1 + Math.exp(-expectedMargin / 6.5));
}

export function buildMatchupLine(input: BuildMatchupLineInput): BlitzPvpLine {
  const { spreadHome } = computePvpSpread(input.homeStrength, input.awayStrength);
  const { overUnder, projectedTotal } = computePvpOverUnder(input.ouInput);

  const eloHomeProb = eloWinProbability(input.homeStrength + 40, input.awayStrength);
  const spreadHomeProb = spreadImpliedHomeProbability(spreadHome);
  const probDiff = eloHomeProb - spreadHomeProb;
  const edgePoints = Math.round(Math.abs(probDiff) * 1000) / 10;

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

  const pickedOu: "over" | "under" = projectedTotal >= overUnder + 1.5 ? "over" : "under";
  const pickedTeamName = pickedSide === "home" ? input.homeTeamName : input.awayTeamName;
  const spokenSpread = formatSpokenSpread(input.homeTeamName, input.awayTeamName, spreadHome);
  const pickSpreadVal = pickedSide === "home" ? spreadHome : -spreadHome;
  const pickSpreadLabel = pickSpreadVal > 0 ? "+" + pickSpreadVal.toFixed(1) : pickSpreadVal.toFixed(1);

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
    pickedSide,
    pickedTeamName,
    pickedOu,
    isBestBet: false,
    isLookahead: Boolean(input.isLookahead),
    isCpuSpotlight: Boolean(input.isCpuSpotlight),
    edgePoints,
    vinnyNote:
      pickedTeamName +
      " " +
      pickSpreadLabel +
      " and the " +
      pickedOu +
      " " +
      overUnder.toFixed(1),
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

export function buildOpeningFutures(coaches: readonly BlitzCoachPacket[]): BlitzOpeningFuture[] {
  const sorted = [...coaches].sort((a, b) => {
    const ovrDiff = (b.ovr ?? 80) - (a.ovr ?? 80);
    if (ovrDiff !== 0) return ovrDiff;
    const rankA = a.apRank ?? 99;
    const rankB = b.apRank ?? 99;
    if (rankA !== rankB) return rankA - rankB;
    return a.name.localeCompare(b.name);
  });

  const oddsLadder = ["+250", "+350", "+450", "+600", "+800", "+1000", "+1200", "+1500"];

  return sorted.map((coach, idx) => {
    const ovr = coach.ovr ?? 84;
    const rawWins = clamp(6.5 + (ovr - 80) * 0.28, 5.5, 11.5);
    const seasonWinTotal = roundToHalfHook(rawWins);
    return {
      coach: coach.name,
      team: coach.team,
      titleOddsLabel: oddsLadder[Math.min(idx, oddsLadder.length - 1)],
      seasonWinTotal,
    };
  });
}

export interface GradePickInput {
  spreadHome: number;
  overUnder: number;
  pickedSide: "home" | "away";
  pickedOu: "over" | "under";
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

  const total = game.homeScore + game.awayScore;
  let ou: Exclude<BlitzPickResult, "pending">;
  if (total === pick.overUnder) {
    ou = "push";
  } else {
    const overHit = total > pick.overUnder;
    ou = (pick.pickedOu === "over") === overHit ? "win" : "loss";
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
