/**
 * Structured Vinny Castellano Betting Board builder (DBM-38 + Rob's PvP-first refinement).
 *
 * Priority order on VinnyBettingBoard:
 * 1. HEADLINE BILLING: PvP matchups (current week + upcoming lookaheads) with spread, moneyline,
 *    and a real dynamic Over/Under (from scoring pace when games exist, or off/def unit ratings
 *    + speed mismatches in early weeks; never a flat 54.5 default).
 * 2. PvP Team Totals and head-to-head Player Props (Anytime TD, passing/rushing/receiving yards)
 *    once real game/player stats exist, cleanly omitted (null) before stats exist.
 * 3. National Title futures (softmax by team strength), Conference Title futures grouped dynamically
 *    by real Standing.conference, Win Totals, Make/Miss CFP, Heisman futures, Lock, Fade, and
 *    benign celebrity anecdote.
 */

import {
  computeSeasonWinTotal,
  computeTeamStrength,
  probabilityToAmericanOdds,
  roundToHalfHook,
} from "./lines";
import type { PlayerStatInput } from "./playerInsights";
import type { BlitzScoutingPacket, MatchupScoutingPacket } from "./scouting";
import type {
  BlitzCoachPacket,
  BlitzGradedPickSummary,
  BlitzPvpLine,
  TotalBasis,
} from "./types";

export interface FuturesEntry {
  coach: string;
  team: string;
  teamKey: number;
  oddsLabel: string;
  probability: number;
  basis: "elo" | "elo_ovr_blend" | "roster_strength";
}

export interface ConferenceFuturesGroup {
  conference: string;
  entries: FuturesEntry[];
}

export interface PvpTeamTotalLine {
  gameId: string;
  homeTeamName: string;
  awayTeamName: string;
  homeTeamTotal: number;
  awayTeamTotal: number;
}

export interface PvpPlayerProp {
  gameId: string | null;
  player: string;
  team: string;
  prop: string;
  line: number | string;
}

export interface HeismanFutureEntry {
  player: string;
  team: string;
  coach: string | null;
  position: string;
  oddsLabel: string;
}

export interface BoardGameLine {
  gameId: string;
  weekIndex: number;
  weekLabel: string;
  isLookahead: boolean;
  homeTeamName: string;
  awayTeamName: string;
  homeCoachName: string | null;
  awayCoachName: string | null;
  spreadHome: number;
  spokenSpread: string;
  overUnder: number | null;
  totalBasis: TotalBasis;
  moneylineHome: string | null;
  moneylineAway: string | null;
  pickedSide: "home" | "away";
  pickedOu: "over" | "under" | null;
  edgePoints: number;
  vinnyNote: string;
  teamTotals: PvpTeamTotalLine | null;
}

export interface VinnyBettingBoard {
  /** Headline billing: current week PvP + upcoming lookahead PvP lines first. */
  pvpHeadlineBoard: BoardGameLine[];
  weeklyLines: BoardGameLine[];
  lookaheadLines: BoardGameLine[];
  /** Populated when real game scoring stats exist; null before games are played. */
  pvpTeamTotals: PvpTeamTotalLine[] | null;
  /** Head-to-head PvP player props (Anytime TD, pass/rush/rec yards) once real player stats exist; null otherwise. */
  playerProps: PvpPlayerProp[] | null;
  nationalTitleFutures: FuturesEntry[];
  conferenceTitleFutures: ConferenceFuturesGroup[];
  winTotals: Array<{ coach: string; team: string; winTotal: number; lean: "over" | "under" | null }>;
  cfpOutlook: Array<{ coach: string; team: string; call: "make" | "miss" | "bubble"; basis: string }>;
  heismanFutures: HeismanFutureEntry[];
  lockOfTheWeek: { gameId: string; pick: string; reason: string } | null;
  fade: { subject: string; reason: string };
  celebrityAnecdote: { celebrity: string; guidance: string };
  gradedReceipts: BlitzGradedPickSummary[];
  seasonRecord: { ats: string; ou: string };
}

const CELEBRITY_ANECDOTE_POOL: ReadonlyArray<{ celebrity: string; guidance: string }> = [
  {
    celebrity: "Bill Murray",
    guidance: "Lighthearted, benign story about spotting Bill Murray at a roadside diner or truck stop giving unsolicited football advice. Zero fake quotes, zero defamation.",
  },
  {
    celebrity: "Guy Fieri",
    guidance: "Lighthearted, benign story about running into Guy Fieri arguing over boneless wings at a hotel lobby before kickoff. Zero fake quotes, zero defamation.",
  },
  {
    celebrity: "Charles Barkley",
    guidance: "Lighthearted, benign story about seeing Charles Barkley lose a friendly putting contest at a charity golf outing. Zero fake quotes, zero defamation.",
  },
  {
    celebrity: "Matthew McConaughey",
    guidance: "Lighthearted, benign story about bumping into Matthew McConaughey at an airport coffee line talking college football tailgates. Zero fake quotes, zero defamation.",
  },
  {
    celebrity: "Snoop Dogg",
    guidance: "Lighthearted, benign story about spotting Snoop Dogg cheering at a youth flag football game on a Saturday morning. Zero fake quotes, zero defamation.",
  },
];

function computeSoftmaxEntries(
  items: ReadonlyArray<{ coach: BlitzCoachPacket; strength: number; basis: FuturesEntry["basis"] }>,
): FuturesEntry[] {
  if (items.length === 0) return [];
  const maxS = Math.max(...items.map((x) => x.strength));
  const exps = items.map((x) => Math.exp((x.strength - maxS) / 150));
  const sumExp = exps.reduce((a, b) => a + b, 0) || 1;

  return items
    .map((item, idx) => {
      const probability = Math.round((exps[idx] / sumExp) * 10000) / 10000;
      return {
        coach: item.coach.name,
        team: item.coach.team,
        teamKey: item.coach.teamId,
        oddsLabel: probabilityToAmericanOdds(exps[idx] / sumExp, 25),
        probability,
        basis: item.basis,
      };
    })
    .sort((a, b) => b.probability - a.probability || a.coach.localeCompare(b.coach));
}

export function computeSpeedMismatchTotalBoost(matchup: MatchupScoutingPacket | undefined): number {
  if (!matchup) return 0;
  let boost = 0;
  for (const comp of matchup.comparisons) {
    for (const verdict of comp.speedVerdicts) {
      if (verdict.tier === "cooked") boost += 3.0;
      else if (verdict.tier === "mismatch") boost += 1.5;
      else if (verdict.tier === "speed_neutralized") boost -= 1.0;
    }
  }
  return Math.max(-4, Math.min(8, Math.round(boost * 10) / 10));
}

function toBoardGameLine(
  line: BlitzPvpLine,
  weekIndex: number,
  weekLabel: string,
  hasRealGameStats: boolean,
): BoardGameLine {
  let teamTotals: PvpTeamTotalLine | null = null;
  if (hasRealGameStats && line.overUnder !== null && line.totalBasis === "team_scoring") {
    const impliedHome = roundToHalfHook((line.overUnder - line.spreadHome) / 2);
    const impliedAway = roundToHalfHook((line.overUnder + line.spreadHome) / 2);
    teamTotals = {
      gameId: line.gameId,
      homeTeamName: line.homeTeamName,
      awayTeamName: line.awayTeamName,
      homeTeamTotal: Math.max(10.5, impliedHome),
      awayTeamTotal: Math.max(10.5, impliedAway),
    };
  }

  return {
    gameId: line.gameId,
    weekIndex,
    weekLabel,
    isLookahead: line.isLookahead,
    homeTeamName: line.homeTeamName,
    awayTeamName: line.awayTeamName,
    homeCoachName: line.homeCoachName,
    awayCoachName: line.awayCoachName,
    spreadHome: line.spreadHome,
    spokenSpread: line.spokenSpread,
    overUnder: line.overUnder,
    totalBasis: line.totalBasis ?? (line.overUnder !== null ? "team_scoring" : "none"),
    moneylineHome: line.moneylineHome ?? null,
    moneylineAway: line.moneylineAway ?? null,
    pickedSide: line.pickedSide,
    pickedOu: line.pickedOu,
    edgePoints: line.edgePoints,
    vinnyNote: line.vinnyNote,
    teamTotals,
  };
}

function buildPvpPlayerProps(
  pvpLines: readonly BoardGameLine[],
  teamIdByGame: ReadonlyMap<string, { homeTeamId: number; awayTeamId: number }>,
  playerStats: readonly PlayerStatInput[],
  completedGamesCount: number,
): PvpPlayerProp[] | null {
  if (completedGamesCount < 1 || playerStats.length === 0 || pvpLines.length === 0) {
    return null;
  }

  const props: PvpPlayerProp[] = [];
  const gamesPlayedDivisor = Math.max(1, completedGamesCount);

  for (const line of pvpLines.slice(0, 3)) {
    const ids = teamIdByGame.get(line.gameId);
    if (!ids) continue;

    const teamMap = new Map<number, string>([
      [ids.homeTeamId, line.homeTeamName],
      [ids.awayTeamId, line.awayTeamName],
    ]);

    const relevant = playerStats.filter((p) => teamMap.has(p.team_key) && p.stats);

    const topPasser = relevant
      .filter((p) => (p.stats?.passYards ?? 0) > 0)
      .sort((a, b) => (b.stats?.passYards ?? 0) - (a.stats?.passYards ?? 0))[0];
    if (topPasser && topPasser.stats?.passYards) {
      props.push({
        gameId: line.gameId,
        player: topPasser.name,
        team: teamMap.get(topPasser.team_key) ?? "",
        prop: "Passing Yards",
        line: roundToHalfHook(topPasser.stats.passYards / gamesPlayedDivisor),
      });
    }

    const topRusher = relevant
      .filter((p) => (p.stats?.rushYards ?? 0) > 0)
      .sort((a, b) => (b.stats?.rushYards ?? 0) - (a.stats?.rushYards ?? 0))[0];
    if (topRusher && topRusher.stats?.rushYards) {
      props.push({
        gameId: line.gameId,
        player: topRusher.name,
        team: teamMap.get(topRusher.team_key) ?? "",
        prop: "Rushing Yards",
        line: roundToHalfHook(topRusher.stats.rushYards / gamesPlayedDivisor),
      });
    }

    const topReceiver = relevant
      .filter((p) => (p.stats?.receivingYards ?? 0) > 0)
      .sort((a, b) => (b.stats?.receivingYards ?? 0) - (a.stats?.receivingYards ?? 0))[0];
    if (topReceiver && topReceiver.stats?.receivingYards) {
      props.push({
        gameId: line.gameId,
        player: topReceiver.name,
        team: teamMap.get(topReceiver.team_key) ?? "",
        prop: "Receiving Yards",
        line: roundToHalfHook(topReceiver.stats.receivingYards / gamesPlayedDivisor),
      });
    }

    const topScorer = relevant
      .filter((p) => ((p.stats?.rushTDs ?? 0) + (p.stats?.receivingTDs ?? 0)) > 0)
      .sort(
        (a, b) =>
          ((b.stats?.rushTDs ?? 0) + (b.stats?.receivingTDs ?? 0)) -
          ((a.stats?.rushTDs ?? 0) + (a.stats?.receivingTDs ?? 0)),
      )[0];
    if (topScorer) {
      const tds = (topScorer.stats?.rushTDs ?? 0) + (topScorer.stats?.receivingTDs ?? 0);
      const tdProb = Math.min(0.75, Math.max(0.25, tds / (gamesPlayedDivisor * 1.4)));
      props.push({
        gameId: line.gameId,
        player: topScorer.name,
        team: teamMap.get(topScorer.team_key) ?? "",
        prop: "Anytime TD",
        line: probabilityToAmericanOdds(tdProb, 5),
      });
    }
  }

  return props.length > 0 ? props.slice(0, 8) : null;
}

function buildHeismanFutures(
  scouting: BlitzScoutingPacket | undefined,
  coaches: readonly BlitzCoachPacket[],
): HeismanFutureEntry[] {
  if (!scouting) return [];
  const coachByTeamKey = new Map(coaches.map((c) => [c.teamId, c.name]));
  const candidates: Array<{ player: string; team: string; coach: string | null; position: string; score: number }> = [];

  for (const team of scouting.teams) {
    if (!team.isUserTeam || !team.rosterAvailable) continue;
    const qb = team.units.qb1?.players[0];
    if (qb) {
      candidates.push({
        player: qb.name,
        team: team.team,
        coach: coachByTeamKey.get(team.teamKey) ?? team.coach,
        position: qb.position,
        score: qb.overall + 2,
      });
    }
    const wr = team.units.wrTop3?.players[0];
    if (wr && wr.overall >= 92) {
      candidates.push({
        player: wr.name,
        team: team.team,
        coach: coachByTeamKey.get(team.teamKey) ?? team.coach,
        position: wr.position,
        score: wr.overall + ((wr.speed ?? 90) >= 95 ? 1.5 : 0),
      });
    }
  }

  const top = candidates.sort((a, b) => b.score - a.score || a.player.localeCompare(b.player)).slice(0, 5);
  if (top.length === 0) return [];
  const maxScore = Math.max(...top.map((c) => c.score));
  const exps = top.map((c) => Math.exp((c.score - maxScore) / 3.5));
  const sumExp = exps.reduce((a, b) => a + b, 0) || 1;

  return top.map((c, i) => ({
    player: c.player,
    team: c.team,
    coach: c.coach,
    position: c.position,
    oddsLabel: probabilityToAmericanOdds(exps[i] / sumExp, 50),
  }));
}

export interface BuildVinnyBettingBoardInput {
  seasonYear: number;
  weekIndex: number;
  weekLabel: string;
  coaches: readonly BlitzCoachPacket[];
  ratedGamesByTeamId?: ReadonlyMap<number, number>;
  weeklyPvpLines: readonly BlitzPvpLine[];
  lookaheadPvpLines: Array<{ line: BlitzPvpLine; weekIndex: number; weekLabel: string }>;
  gradedReceipts: readonly BlitzGradedPickSummary[];
  seasonRecord: { ats: string; ou: string };
  completedSeasonGames: number;
  scouting?: BlitzScoutingPacket;
  playerStats?: readonly PlayerStatInput[];
}

export function buildVinnyBettingBoard(input: BuildVinnyBettingBoardInput): VinnyBettingBoard {
  const leagueMeanOvr =
    input.coaches.length > 0
      ? input.coaches.reduce((sum, c) => sum + (c.ovr ?? 85), 0) / input.coaches.length
      : 85;

  const strengthItems = input.coaches.map((coach) => {
    const ratedGames = input.ratedGamesByTeamId?.get(coach.teamId) ?? 0;
    const strength = computeTeamStrength({
      elo: coach.elo,
      ratedGames,
      ovr: coach.ovr,
      leagueMeanUserOvr: leagueMeanOvr,
    });
    const basis: FuturesEntry["basis"] =
      ratedGames >= 3 ? "elo" : ratedGames >= 1 || coach.elo !== null ? "elo_ovr_blend" : "roster_strength";
    return { coach, strength, basis };
  });

  const nationalTitleFutures = computeSoftmaxEntries(strengthItems);

  /* Conference Title futures grouped dynamically by Standing.conference (never hardcoded) */
  const byConf = new Map<string, typeof strengthItems>();
  for (const item of strengthItems) {
    const conf = (item.coach.conference ?? "").trim();
    if (!conf) continue;
    const list = byConf.get(conf) ?? [];
    list.push(item);
    byConf.set(conf, list);
  }
  const conferenceTitleFutures: ConferenceFuturesGroup[] = Array.from(byConf.entries())
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
    .map(([conference, items]) => ({
      conference,
      entries: computeSoftmaxEntries(items),
    }));

  const winTotals = nationalTitleFutures.map((entry, idx) => {
    const coach = input.coaches.find((c) => c.teamId === entry.teamKey);
    const winTotal = computeSeasonWinTotal(coach?.ovr ?? null);
    const lean: "over" | "under" | null =
      idx === 0 ? "over" : idx === nationalTitleFutures.length - 1 ? "under" : null;
    return {
      coach: entry.coach,
      team: entry.team,
      winTotal,
      lean,
    };
  });

  const cfpOutlook = nationalTitleFutures.map((entry, idx) => {
    const coach = input.coaches.find((c) => c.teamId === entry.teamKey);
    const losses = coach?.losses ?? 0;
    let call: "make" | "miss" | "bubble";
    let basis: string;
    if (losses >= 3) {
      call = "miss";
      basis = "Vinny's call: three or more losses puts the bracket out of reach";
    } else if (idx < 3 || (coach?.apRank !== null && (coach?.apRank ?? 99) <= 10)) {
      call = "make";
      basis = "Vinny's call: top tier strength rank and playoff profile";
    } else if (idx < 5) {
      call = "bubble";
      basis = "Vinny's call: needs a statement PvP win to lock a bid";
    } else {
      call = "miss";
      basis = "Vinny's call: uphill climb in a crowded league";
    }
    return { coach: entry.coach, team: entry.team, call, basis };
  });

  const hasRealGameStats = input.completedSeasonGames >= 2;
  const weeklyLines = input.weeklyPvpLines.map((l) =>
    toBoardGameLine(l, input.weekIndex, input.weekLabel, hasRealGameStats),
  );
  const lookaheadLines = input.lookaheadPvpLines.map((item) =>
    toBoardGameLine(item.line, item.weekIndex, item.weekLabel, hasRealGameStats),
  );

  /* HEADLINE BILLING: current week PvP + upcoming lookahead PvP lines */
  const pvpHeadlineBoard = [...weeklyLines, ...lookaheadLines];

  const teamTotalsList = pvpHeadlineBoard
    .map((l) => l.teamTotals)
    .filter((t): t is PvpTeamTotalLine => t !== null);
  const pvpTeamTotals = teamTotalsList.length > 0 ? teamTotalsList : null;

  const teamIdByGame = new Map<string, { homeTeamId: number; awayTeamId: number }>();
  for (const l of input.weeklyPvpLines) {
    teamIdByGame.set(l.gameId, { homeTeamId: l.homeTeamId, awayTeamId: l.awayTeamId });
  }
  for (const item of input.lookaheadPvpLines) {
    teamIdByGame.set(item.line.gameId, {
      homeTeamId: item.line.homeTeamId,
      awayTeamId: item.line.awayTeamId,
    });
  }

  const playerProps = buildPvpPlayerProps(
    pvpHeadlineBoard,
    teamIdByGame,
    input.playerStats ?? [],
    input.completedSeasonGames,
  );

  const heismanFutures = buildHeismanFutures(input.scouting, input.coaches);

  /* Lock of the Week: largest edgePoints among weekly lines, or lookahead lines when week has no PvP */
  const lockPool = weeklyLines.length > 0 ? weeklyLines : lookaheadLines;
  let lockOfTheWeek: VinnyBettingBoard["lockOfTheWeek"] = null;
  if (lockPool.length > 0) {
    const best = lockPool.slice().sort((a, b) => b.edgePoints - a.edgePoints)[0];
    lockOfTheWeek = {
      gameId: best.gameId,
      pick: best.vinnyNote,
      reason:
        "Largest model edge on the board (" +
        best.edgePoints.toFixed(1) +
        " points) in " +
        best.awayTeamName +
        " at " +
        best.homeTeamName +
        ".",
    };
  }

  const longestShot = nationalTitleFutures[nationalTitleFutures.length - 1];
  const fade = longestShot
    ? {
        subject: longestShot.coach + " (" + longestShot.team + ")",
        reason:
          "Longest title price on the board at " +
          longestShot.oddsLabel +
          " until the roster proves it in PvP play.",
      }
    : {
        subject: "Public chalk",
        reason: "Waiting on real game tape before laying heavy chalk.",
      };

  const anecdoteIdx = Math.abs(input.seasonYear + input.weekIndex) % CELEBRITY_ANECDOTE_POOL.length;
  const celebrityAnecdote = CELEBRITY_ANECDOTE_POOL[anecdoteIdx];

  return {
    pvpHeadlineBoard,
    weeklyLines,
    lookaheadLines,
    pvpTeamTotals,
    playerProps,
    nationalTitleFutures,
    conferenceTitleFutures,
    winTotals,
    cfpOutlook,
    heismanFutures,
    lockOfTheWeek,
    fade,
    celebrityAnecdote,
    gradedReceipts: [...input.gradedReceipts],
    seasonRecord: { ...input.seasonRecord },
  };
}
