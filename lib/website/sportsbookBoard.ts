/**
 * Vinny's Betting Board builder for the /sportsbook live path.
 *
 * Mirrors the VinnyBettingBoard contract used by the Blitz Room podcast so the
 * live board and a stored episode board share one shape. Pure functions only.
 */

import { formatInGameWeekLabel } from "@/lib/season/labels";
import {
  buildSportsbookMatchupLine,
  computeSeasonWinTotal,
  computeTeamStrength,
  probabilityToAmericanOdds,
  roundToHalfHook,
  type SportsbookBuiltLine,
  type SportsbookOverUnderInput,
} from "./sportsbookLines";
import type {
  SportsbookBoard,
  SportsbookCfpOutlook,
  SportsbookConferenceFuturesGroup,
  SportsbookFuturesEntry,
  SportsbookGameLine,
  SportsbookHeismanEntry,
  SportsbookPlayerProp,
  SportsbookTeamTotalLine,
} from "./sportsbookTypes";
import {
  buildTeamUnits,
  defenseUnitRating,
  edgePillFromVerdicts,
  matchupSpeedVerdicts,
  offenseUnitRating,
  speedBoostFromVerdicts,
  type SportsbookRosterPlayer,
  type TeamUnits,
} from "./sportsbookScouting";

export interface SportsbookCoachInput {
  name: string;
  team: string;
  teamId: number;
  elo: number | null;
  ratedGames: number;
  apRank: number | null;
  ovr: number | null;
  offense: number | null;
  defense: number | null;
  conference: string | null;
  wins: number;
  losses: number;
  pointsFor: number | null;
  pointsAgainst: number | null;
}

export interface SportsbookGameInput {
  gameId: string;
  weekIndex: number;
  played: boolean;
  homeTeamId: number;
  awayTeamId: number;
  homeTeamName: string;
  awayTeamName: string;
  homeScore: number | null;
  awayScore: number | null;
  homeIsUser: boolean;
  awayIsUser: boolean;
}

export interface SportsbookPlayerStatInput {
  player_key: number;
  team_key: number;
  name: string;
  position: string;
  stats?: Record<string, number> | null;
}

export interface BuildSportsbookBoardInput {
  seasonYear: number;
  weekIndex: number;
  weekLabel: string;
  coaches: readonly SportsbookCoachInput[];
  games: readonly SportsbookGameInput[];
  roster: readonly SportsbookRosterPlayer[];
  playerStats: readonly SportsbookPlayerStatInput[];
  seasonRecord?: { ats: string; ou: string };
}

export interface BuildSportsbookBoardResult {
  board: SportsbookBoard;
  edgePills: Record<string, string>;
  propsActive: boolean;
  unitsByTeam: Map<number, TeamUnits>;
}

const CELEBRITY_ANECDOTE_POOL: ReadonlyArray<{ celebrity: string; guidance: string }> = [
  { celebrity: "Bill Murray", guidance: "Lighthearted, benign story about spotting Bill Murray at a roadside diner." },
  { celebrity: "Guy Fieri", guidance: "Lighthearted, benign story about running into Guy Fieri before kickoff." },
  { celebrity: "Charles Barkley", guidance: "Lighthearted, benign story about seeing Charles Barkley at a charity golf outing." },
];

function computeSoftmaxEntries(
  items: ReadonlyArray<{ coach: SportsbookCoachInput; strength: number; basis: SportsbookFuturesEntry["basis"] }>,
): SportsbookFuturesEntry[] {
  if (items.length === 0) return [];
  const maxS = Math.max(...items.map((x) => x.strength));
  const exps = items.map((x) => Math.exp((x.strength - maxS) / 150));
  const sumExp = exps.reduce((a, b) => a + b, 0) || 1;
  return items
    .map((item, idx) => ({
      coach: item.coach.name,
      team: item.coach.team,
      teamKey: item.coach.teamId,
      oddsLabel: probabilityToAmericanOdds(exps[idx] / sumExp, 25),
      probability: Math.round((exps[idx] / sumExp) * 10000) / 10000,
      basis: item.basis,
    }))
    .sort((a, b) => b.probability - a.probability || a.coach.localeCompare(b.coach));
}

/** Make or Miss CFP odds derived from the call and losses (spec Section 6.4). */
export function cfpOddsForCall(
  call: "make" | "miss" | "bubble",
  losses: number,
): { makeOddsLabel: string; missOddsLabel: string } {
  const base = call === "make" ? 0.7 : call === "bubble" ? 0.45 : 0.2;
  const pMake = Math.max(0.03, Math.min(0.97, base - Math.max(0, losses) * 0.06));
  return {
    makeOddsLabel: probabilityToAmericanOdds(pMake, 5),
    missOddsLabel: probabilityToAmericanOdds(1 - pMake, 5),
  };
}

function toGameLine(line: SportsbookBuiltLine, hasRealGameStats: boolean): SportsbookGameLine {
  let teamTotals: SportsbookTeamTotalLine | null = null;
  if (hasRealGameStats && line.overUnder !== null && line.totalBasis === "team_scoring" && line.paceSampleGames >= 2) {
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
    weekIndex: line.weekIndex,
    weekLabel: line.weekLabel,
    isLookahead: line.isLookahead,
    homeTeamId: line.homeTeamId,
    awayTeamId: line.awayTeamId,
    homeTeamName: line.homeTeamName,
    awayTeamName: line.awayTeamName,
    homeCoachName: line.homeCoachName,
    awayCoachName: line.awayCoachName,
    spreadHome: line.spreadHome,
    spokenSpread: line.spokenSpread,
    overUnder: line.overUnder,
    totalBasis: line.totalBasis,
    paceSampleGames: line.paceSampleGames,
    moneylineHome: line.moneylineHome,
    moneylineAway: line.moneylineAway,
    pickedSide: line.pickedSide,
    pickedOu: line.pickedOu,
    edgePoints: line.edgePoints,
    vinnyNote: line.vinnyNote,
    teamTotals,
  };
}

function buildPlayerProps(
  lines: readonly SportsbookGameLine[],
  playerStats: readonly SportsbookPlayerStatInput[],
  completedGames: number,
): SportsbookPlayerProp[] | null {
  if (completedGames < 1 || playerStats.length === 0 || lines.length === 0) return null;
  const props: SportsbookPlayerProp[] = [];
  const divisor = Math.max(1, completedGames);
  for (const line of lines.slice(0, 3)) {
    const teamMap = new Map<number, string>();
    if (typeof line.homeTeamId === "number") teamMap.set(line.homeTeamId, line.homeTeamName);
    if (typeof line.awayTeamId === "number") teamMap.set(line.awayTeamId, line.awayTeamName);
    const relevant = playerStats.filter((p) => teamMap.has(p.team_key) && p.stats);
    const top = (key: string) =>
      relevant
        .filter((p) => (p.stats?.[key] ?? 0) > 0)
        .sort((a, b) => (b.stats?.[key] ?? 0) - (a.stats?.[key] ?? 0))[0];
    const passer = top("passYards");
    if (passer) {
      props.push({ gameId: line.gameId, player: passer.name, team: teamMap.get(passer.team_key) ?? "", prop: "Passing Yards", line: roundToHalfHook((passer.stats?.passYards ?? 0) / divisor) });
    }
    const rusher = top("rushYards");
    if (rusher) {
      props.push({ gameId: line.gameId, player: rusher.name, team: teamMap.get(rusher.team_key) ?? "", prop: "Rushing Yards", line: roundToHalfHook((rusher.stats?.rushYards ?? 0) / divisor) });
    }
    const receiver = top("receivingYards");
    if (receiver) {
      props.push({ gameId: line.gameId, player: receiver.name, team: teamMap.get(receiver.team_key) ?? "", prop: "Receiving Yards", line: roundToHalfHook((receiver.stats?.receivingYards ?? 0) / divisor) });
    }
    const tdsOf = (p: SportsbookPlayerStatInput) => (p.stats?.rushTDs ?? 0) + (p.stats?.receivingTDs ?? 0);
    const scorer = relevant.filter((p) => tdsOf(p) > 0).sort((a, b) => tdsOf(b) - tdsOf(a))[0];
    if (scorer) {
      const tdProb = Math.min(0.75, Math.max(0.25, tdsOf(scorer) / (divisor * 1.4)));
      props.push({ gameId: line.gameId, player: scorer.name, team: teamMap.get(scorer.team_key) ?? "", prop: "Anytime TD", line: probabilityToAmericanOdds(tdProb, 5) });
    }
  }
  return props.length > 0 ? props.slice(0, 8) : null;
}

function buildHeismanFutures(
  coaches: readonly SportsbookCoachInput[],
  unitsByTeam: ReadonlyMap<number, TeamUnits>,
): SportsbookHeismanEntry[] {
  const candidates: Array<{ player: string; team: string; coach: string | null; position: string; score: number }> = [];
  for (const coach of coaches) {
    const units = unitsByTeam.get(coach.teamId);
    if (!units || !units.rosterAvailable) continue;
    const qb = units.qb1?.players[0];
    if (qb) candidates.push({ player: qb.name, team: coach.team, coach: coach.name, position: qb.position, score: qb.overall + 2 });
    const wr = units.wrTop3?.players[0];
    if (wr && wr.overall >= 92) {
      candidates.push({ player: wr.name, team: coach.team, coach: coach.name, position: wr.position, score: wr.overall + ((wr.speed ?? 90) >= 95 ? 1.5 : 0) });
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

export function buildSportsbookBoard(input: BuildSportsbookBoardInput): BuildSportsbookBoardResult {
  const coaches = input.coaches;
  const coachByTeam = new Map(coaches.map((c) => [c.teamId, c]));
  const leagueMeanOvr =
    coaches.length > 0 ? coaches.reduce((sum, c) => sum + (c.ovr ?? 85), 0) / coaches.length : 85;

  const unitsByTeam = new Map<number, TeamUnits>();
  for (const c of coaches) unitsByTeam.set(c.teamId, buildTeamUnits(c.teamId, input.roster));

  /* Scoring pace from played games with scores. */
  const completed = input.games.filter((g) => g.played && g.homeScore !== null && g.awayScore !== null);
  const paceByTeam = new Map<number, { games: number; pf: number; pa: number }>();
  const addPace = (teamId: number, pf: number, pa: number) => {
    const cur = paceByTeam.get(teamId) ?? { games: 0, pf: 0, pa: 0 };
    cur.games += 1;
    cur.pf += pf;
    cur.pa += pa;
    paceByTeam.set(teamId, cur);
  };
  for (const g of completed) {
    addPace(g.homeTeamId, g.homeScore as number, g.awayScore as number);
    addPace(g.awayTeamId, g.awayScore as number, g.homeScore as number);
  }
  const leagueAvgTotalPoints =
    completed.length > 0
      ? completed.reduce((sum, g) => sum + (g.homeScore ?? 0) + (g.awayScore ?? 0), 0) / completed.length
      : null;

  const strengthFor = (teamId: number): number => {
    const c = coachByTeam.get(teamId);
    return computeTeamStrength({
      elo: c?.elo ?? null,
      ratedGames: c?.ratedGames ?? 0,
      ovr: c?.ovr ?? null,
      leagueMeanUserOvr: leagueMeanOvr,
    });
  };

  const unitRating = (teamId: number, side: "off" | "def"): number | null => {
    const units = unitsByTeam.get(teamId) ?? null;
    const fromRoster = side === "off" ? offenseUnitRating(units) : defenseUnitRating(units);
    if (fromRoster !== null) return fromRoster;
    const c = coachByTeam.get(teamId);
    return side === "off" ? (c?.offense ?? null) : (c?.defense ?? null);
  };

  const edgePills: Record<string, string> = {};

  const ouInputFor = (g: SportsbookGameInput): SportsbookOverUnderInput => {
    const hp = paceByTeam.get(g.homeTeamId);
    const ap = paceByTeam.get(g.awayTeamId);
    const verdicts = matchupSpeedVerdicts(
      unitsByTeam.get(g.homeTeamId) ?? null,
      g.homeTeamName,
      unitsByTeam.get(g.awayTeamId) ?? null,
      g.awayTeamName,
    );
    const pill = edgePillFromVerdicts(verdicts);
    if (pill) edgePills[g.gameId] = pill;
    return {
      homeGamesPlayed: hp?.games ?? 0,
      awayGamesPlayed: ap?.games ?? 0,
      homePointsForPerGame: hp && hp.games > 0 ? hp.pf / hp.games : null,
      homePointsAgainstPerGame: hp && hp.games > 0 ? hp.pa / hp.games : null,
      awayPointsForPerGame: ap && ap.games > 0 ? ap.pf / ap.games : null,
      awayPointsAgainstPerGame: ap && ap.games > 0 ? ap.pa / ap.games : null,
      leagueCompletedGames: completed.length,
      leagueAvgTotalPoints,
      offHome: unitRating(g.homeTeamId, "off"),
      offAway: unitRating(g.awayTeamId, "off"),
      defHome: unitRating(g.homeTeamId, "def"),
      defAway: unitRating(g.awayTeamId, "def"),
      speedMismatchBoost: speedBoostFromVerdicts(verdicts),
    };
  };

  const isPvp = (g: SportsbookGameInput) =>
    g.homeIsUser && g.awayIsUser && coachByTeam.has(g.homeTeamId) && coachByTeam.has(g.awayTeamId);

  const buildLine = (g: SportsbookGameInput, isLookahead: boolean) =>
    buildSportsbookMatchupLine({
      gameId: g.gameId,
      homeTeamId: g.homeTeamId,
      awayTeamId: g.awayTeamId,
      homeTeamName: g.homeTeamName,
      awayTeamName: g.awayTeamName,
      homeCoachName: coachByTeam.get(g.homeTeamId)?.name ?? null,
      awayCoachName: coachByTeam.get(g.awayTeamId)?.name ?? null,
      homeStrength: strengthFor(g.homeTeamId),
      awayStrength: strengthFor(g.awayTeamId),
      ouInput: ouInputFor(g),
      isLookahead,
      weekIndex: g.weekIndex,
      weekLabel: formatInGameWeekLabel(g.weekIndex),
    });

  const byWeekThenId = (a: SportsbookGameInput, b: SportsbookGameInput) =>
    a.weekIndex - b.weekIndex || a.gameId.localeCompare(b.gameId, undefined, { numeric: true });

  const weeklyGames = input.games
    .filter((g) => !g.played && g.weekIndex === input.weekIndex && isPvp(g))
    .sort(byWeekThenId);
  const lookaheadGames = input.games
    .filter((g) => !g.played && g.weekIndex > input.weekIndex && isPvp(g))
    .sort(byWeekThenId)
    .slice(0, 4);

  const hasRealGameStats = completed.length >= 2;
  const weeklyLines = weeklyGames.map((g) => toGameLine(buildLine(g, false), hasRealGameStats));
  const lookaheadLines = lookaheadGames.map((g) => toGameLine(buildLine(g, true), hasRealGameStats));
  const pvpHeadlineBoard = [...weeklyLines, ...lookaheadLines];

  const teamTotalsList = pvpHeadlineBoard
    .map((l) => l.teamTotals)
    .filter((t): t is SportsbookTeamTotalLine => t !== null);
  const pvpTeamTotals = teamTotalsList.length > 0 ? teamTotalsList : null;

  const propsActive = completed.length >= 1 && input.playerStats.length > 0;
  const playerProps = propsActive ? buildPlayerProps(pvpHeadlineBoard, input.playerStats, completed.length) : null;

  const strengthItems = coaches.map((coach) => {
    const strength = computeTeamStrength({
      elo: coach.elo,
      ratedGames: coach.ratedGames,
      ovr: coach.ovr,
      leagueMeanUserOvr: leagueMeanOvr,
    });
    const basis: SportsbookFuturesEntry["basis"] =
      coach.ratedGames >= 3 ? "elo" : coach.ratedGames >= 1 || coach.elo !== null ? "elo_ovr_blend" : "roster_strength";
    return { coach, strength, basis };
  });
  const nationalTitleFutures = computeSoftmaxEntries(strengthItems);

  const byConf = new Map<string, typeof strengthItems>();
  for (const item of strengthItems) {
    const conf = (item.coach.conference ?? "").trim();
    if (!conf) continue;
    const list = byConf.get(conf) ?? [];
    list.push(item);
    byConf.set(conf, list);
  }
  const conferenceTitleFutures: SportsbookConferenceFuturesGroup[] = Array.from(byConf.entries())
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
    .map(([conference, items]) => ({ conference, entries: computeSoftmaxEntries(items) }));

  const winTotals = nationalTitleFutures.map((entry, idx) => {
    const coach = coachByTeam.get(entry.teamKey);
    return {
      coach: entry.coach,
      team: entry.team,
      winTotal: computeSeasonWinTotal(coach?.ovr ?? null),
      lean: (idx === 0 ? "over" : idx === nationalTitleFutures.length - 1 ? "under" : null) as "over" | "under" | null,
    };
  });

  const cfpOutlook: SportsbookCfpOutlook[] = nationalTitleFutures.map((entry, idx) => {
    const coach = coachByTeam.get(entry.teamKey);
    const losses = coach?.losses ?? 0;
    let call: "make" | "miss" | "bubble";
    let basis: string;
    if (losses >= 3) {
      call = "miss";
      basis = "Vinny's call: three or more losses puts the bracket out of reach";
    } else if (idx < 3 || (coach?.apRank !== null && coach?.apRank !== undefined && coach.apRank <= 10)) {
      call = "make";
      basis = "Vinny's call: top tier strength rank and playoff profile";
    } else if (idx < 5) {
      call = "bubble";
      basis = "Vinny's call: needs a statement PvP win to lock a bid";
    } else {
      call = "miss";
      basis = "Vinny's call: uphill climb in a crowded league";
    }
    return { coach: entry.coach, team: entry.team, call, basis, ...cfpOddsForCall(call, losses) };
  });

  const heismanFutures = buildHeismanFutures(coaches, unitsByTeam);

  const lockPool = weeklyLines.length > 0 ? weeklyLines : lookaheadLines;
  let lockOfTheWeek: SportsbookBoard["lockOfTheWeek"] = null;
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
        reason: "Longest title price on the board at " + longestShot.oddsLabel + " until the roster proves it in PvP play.",
      }
    : { subject: "Public chalk", reason: "Waiting on real game tape before laying heavy chalk." };

  const anecdoteIdx = Math.abs(input.seasonYear + input.weekIndex) % CELEBRITY_ANECDOTE_POOL.length;

  const board: SportsbookBoard = {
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
    celebrityAnecdote: CELEBRITY_ANECDOTE_POOL[anecdoteIdx],
    gradedReceipts: [],
    seasonRecord: input.seasonRecord ?? { ats: "0-0-0", ou: "0-0-0" },
  };

  return { board, edgePills, propsActive, unitsByTeam };
}
