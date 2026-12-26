import {
  buildCoachDisplayNameByTeamKey,
  buildCoachDisplayNameMap,
  coachDisplayNameForMember,
  type CoachNameLink,
} from "@/lib/dynasty/coachName";
import { classifySeasonPhase } from "@/lib/season/phase";
import type { SeasonPhase } from "@/lib/season/types";
import { getWeekName } from "@/lib/weekSchedule";
import { buildEpisodeAgenda } from "./agenda";
import { buildVinnyBettingBoard, computeSpeedMismatchTotalBoost } from "./bettingBoard";
import {
  buildMatchupLine,
  buildOpeningFutures,
  computeSeasonRecord,
  computeTeamStrength,
  markBestBet,
  type OverUnderInput,
} from "./lines";
import { emptyBlitzMemory } from "./memory";
import { selectBlitzMode } from "./mode";
import {
  buildPlayerInsights,
  playerInsightNames,
  playerInsightNumbers,
  type PlayerStatInput,
} from "./playerInsights";
import { evaluateEpisodeReadiness } from "./readiness";
import {
  buildBlitzScoutingPacket,
  type ScoutingGameInput,
  type ScoutingRosterPlayerInput,
} from "./scouting";
import type {
  BlitzBoardKind,
  BlitzCoachPacket,
  BlitzCpuSpotlight,
  BlitzEpisodePacket,
  BlitzGameResult,
  BlitzGradedPickSummary,
  BlitzMemory,
  BlitzMode,
  BlitzPvpLine,
  BlitzSwing,
} from "./types";

/* Display only: schedule index 0 shows the granular label "Preseason Setup". */
function displayWeekName(index: number): string {
  return index === 0 ? "Preseason Setup" : getWeekName(index);
}

const SYNC_ACCOUNT = "pc-sync-01";

export interface PacketMemberInput {
  user_id: number;
  user_name: string;
  team_key: number;
  team_name: string;
}

export interface PacketStandingInput {
  team_key: number;
  name: string;
  conference?: string | null;
  conference_record?: string | null;
  overall?: number | null;
  offense?: number | null;
  defense?: number | null;
  rank?: number | null;
  record?: string | null;
  wins?: number | null;
  losses?: number | null;
  points_for?: number | null;
  points_against?: number | null;
  user_controlled?: boolean;
}

export interface PacketEloInput {
  teamKey?: number;
  memberUserId?: number;
  name: string;
  rating: number;
  games: number;
  rank: number;
  ratingChange?: number | null;
}

export interface PacketGameSideInput {
  team: string;
  team_key: number;
  score?: number | null;
  user_id?: number | null;
  user_name?: string | null;
  rank_at_game?: number | null;
}

export interface PacketGameInput {
  key: string;
  season: number;
  weekIndex: number;
  bowl_name?: string | null;
  played: boolean;
  home: PacketGameSideInput;
  away: PacketGameSideInput;
  box_score?: Record<string, unknown> | null;
}

export interface BuildBlitzPacketInput {
  seasonYear: number;
  weekIndex: number;
  previousWeekIndex: number | null;
  isPilot?: boolean;
  phase?: SeasonPhase;
  members: readonly PacketMemberInput[];
  links: readonly CoachNameLink[];
  standings: readonly PacketStandingInput[];
  eloRankings: readonly PacketEloInput[];
  completedLastWeekGames: readonly PacketGameInput[];
  upcomingGames: readonly PacketGameInput[];
  allCompletedSeasonGames?: readonly PacketGameInput[];
  /** Full season schedule so future unplayed PvP lookaheads can be scouted and priced. */
  allSeasonGames?: readonly PacketGameInput[];
  gradedPicks?: readonly BlitzGradedPickSummary[];
  seasonPicksForRecord?: ReadonlyArray<{
    atsResult: "win" | "loss" | "push" | "pending" | "void";
    ouResult: "win" | "loss" | "push" | "pending" | "void";
  }>;
  h2h?: BlitzEpisodePacket["h2h"];
  recruitingFacts?: readonly string[];
  memory?: BlitzMemory;
  /** Dynasty API roster rows (ratings and speed). Optional; omitted from packet when absent. */
  playerRosters?: readonly ScoutingRosterPlayerInput[] | null;
  /** Dynasty API season player stat rows. Used only outside preseason modes. */
  playerStats?: readonly PlayerStatInput[] | null;
  /** Set true when /v1/rosters failed so readiness holds rather than silently degrading. */
  rosterFetchFailed?: boolean;
  rosterPeriodId?: number | null;
  /** Stored Game of the Week key, including a Commissioner override. Falls back to the automatic pick. */
  gameOfTheWeekKey?: number | null;
}

function isHumanMember(member: PacketMemberInput): boolean {
  return member.user_name.trim().toLowerCase() !== SYNC_ACCOUNT;
}

function extractBoxScoreNotes(boxScore: Record<string, unknown> | null | undefined): string[] {
  if (!boxScore || typeof boxScore !== "object") return [];
  const notes: string[] = [];
  const readNum = (keys: string[]): number | null => {
    for (const k of keys) {
      const val = boxScore[k];
      if (typeof val === "number" && Number.isFinite(val)) return val;
    }
    return null;
  };
  const homeYds = readNum(["home_total_yards", "homeTotalYards"]);
  const awayYds = readNum(["away_total_yards", "awayTotalYards"]);
  if (homeYds !== null && awayYds !== null) {
    notes.push("Total yards: " + homeYds + " to " + awayYds);
  }
  const homeTo = readNum(["home_turnovers", "homeTurnovers"]);
  const awayTo = readNum(["away_turnovers", "awayTurnovers"]);
  if (homeTo !== null && awayTo !== null) {
    notes.push("Turnovers: " + homeTo + " to " + awayTo);
  }
  return notes;
}

export function collectAllowedNumbers(packet: Omit<BlitzEpisodePacket, "allowedNumbers" | "allowedNames">): string[] {
  const nums = new Set<string>([
    String(packet.seasonYear),
    String(packet.weekIndex),
    "0",
    "1",
    "2",
    "3",
    "4",
  ]);
  const addNum = (n: number | null | undefined) => {
    if (n === null || n === undefined || !Number.isFinite(n)) return;
    nums.add(String(n));
    nums.add(String(Math.abs(n)));
    nums.add(String(Math.round(n)));
    nums.add(String(Math.abs(Math.round(n))));
    if (!Number.isInteger(n)) {
      nums.add(n.toFixed(1));
      nums.add(Math.abs(n).toFixed(1));
    }
  };
  const extractFromString = (s: string | null | undefined) => {
    if (!s) return;
    const matches = s.match(/\d+(?:\.\d+)?/g);
    if (matches) {
      for (const m of matches) nums.add(m);
    }
  };

  for (const c of packet.coaches) {
    addNum(c.elo);
    addNum(c.eloRank);
    addNum(c.eloChange);
    addNum(c.apRank);
    addNum(c.ovr);
    addNum(c.offense);
    addNum(c.defense);
    extractFromString(c.record);
    extractFromString(c.conferenceRecord);
  }
  for (const g of packet.lastWeek.results) {
    addNum(g.homeScore);
    addNum(g.awayScore);
    addNum(Math.abs(g.homeScore - g.awayScore));
    addNum(g.homeScore + g.awayScore);
    addNum(g.homeRank);
    addNum(g.awayRank);
    for (const note of g.boxScoreNotes) extractFromString(note);
  }
  extractFromString(packet.vinny.seasonRecord.ats);
  extractFromString(packet.vinny.seasonRecord.ou);
  for (const gp of packet.vinny.gradedPicks) {
    addNum(gp.spreadHome);
    addNum(gp.overUnder);
    addNum(gp.blownCoverBy);
    extractFromString(gp.finalScore);
  }
  for (const line of packet.vinny.upcomingPvp) {
    addNum(line.spreadHome);
    addNum(line.overUnder);
    addNum(line.edgePoints);
    extractFromString(line.moneylineHome);
    extractFromString(line.moneylineAway);
  }
  if (packet.vinny.cpuSpotlight) {
    addNum(packet.vinny.cpuSpotlight.cpuRank);
    addNum(packet.vinny.cpuSpotlight.ovrGap);
    addNum(packet.vinny.cpuSpotlight.line.spreadHome);
    addNum(packet.vinny.cpuSpotlight.line.overUnder);
    addNum(packet.vinny.cpuSpotlight.line.edgePoints);
    extractFromString(packet.vinny.cpuSpotlight.line.moneylineHome);
    extractFromString(packet.vinny.cpuSpotlight.line.moneylineAway);
  }
  if (packet.vinny.futures) {
    for (const f of packet.vinny.futures) {
      addNum(f.seasonWinTotal);
      extractFromString(f.titleOddsLabel);
    }
  }
  if (packet.scouting) {
    for (const team of packet.scouting.teams) {
      for (const unit of Object.values(team.units)) {
        if (!unit) continue;
        addNum(unit.avgOverall);
        addNum(unit.avgSpeed);
        for (const p of unit.players) {
          addNum(p.overall);
          addNum(p.speed);
          for (const v of Object.values(p.ratings)) {
            if (typeof v === "number") addNum(v);
          }
        }
      }
    }
    for (const m of packet.scouting.matchups) {
      for (const qb of m.qbProfiles) {
        addNum(qb.throwPower);
        addNum(qb.speed);
      }
      for (const comp of m.comparisons) {
        addNum(comp.offense.value);
        addNum(comp.defense.value);
        addNum(comp.edge);
        extractFromString(comp.spokenFact);
        for (const v of comp.speedVerdicts) {
          addNum(v.attackerSpeed);
          addNum(v.gap);
          addNum(v.unitAverageGap);
          for (const ds of v.defenderSpeeds) addNum(ds);
        }
      }
    }
  }
  if (packet.bettingBoard) {
    const b = packet.bettingBoard;
    for (const line of b.pvpHeadlineBoard) {
      addNum(line.spreadHome);
      addNum(line.overUnder);
      addNum(line.edgePoints);
      extractFromString(line.moneylineHome);
      extractFromString(line.moneylineAway);
      if (line.teamTotals) {
        addNum(line.teamTotals.homeTeamTotal);
        addNum(line.teamTotals.awayTeamTotal);
      }
    }
    for (const line of [...(b.lookaheadLines ?? []), ...(b.weeklyLines ?? [])]) {
      addNum(line.spreadHome);
      addNum(line.overUnder);
      addNum(line.edgePoints);
      extractFromString(line.moneylineHome);
      extractFromString(line.moneylineAway);
    }
    for (const f of b.nationalTitleFutures) extractFromString(f.oddsLabel);
    for (const grp of b.conferenceTitleFutures) {
      for (const e of grp.entries) extractFromString(e.oddsLabel);
    }
    for (const wt of b.winTotals) addNum(wt.winTotal);
    for (const h of b.heismanFutures) extractFromString(h.oddsLabel);
    for (const prop of b.playerProps ?? []) {
      if (typeof prop.line === "number") addNum(prop.line);
      else extractFromString(prop.line);
    }
  }
  for (const r of packet.recruiting) extractFromString(r.fact);
  for (const h of packet.h2h) {
    for (const m of h.meetings) {
      addNum(m.seasonYear);
      extractFromString(m.score);
      extractFromString(m.weekLabel);
    }
  }
  extractFromString(packet.weekLabel);
  extractFromString(packet.previousWeekLabel);
  for (const ep of packet.memory.recentEpisodes) {
    extractFromString(ep.weekLabel);
    for (const b of ep.summaryBullets) extractFromString(b);
  }
  for (const bc of packet.memory.vinnyLedger.recentBlownCovers) {
    addNum(bc.missedBy);
    extractFromString(bc.line);
    extractFromString(bc.finalScore);
  }

  return Array.from(nums).sort();
}

export function buildBlitzEpisodePacket(input: BuildBlitzPacketInput): BlitzEpisodePacket {
  const humanMembers = input.members.filter(isHumanMember);
  const byMember = buildCoachDisplayNameMap(input.links);
  const byTeam = buildCoachDisplayNameByTeamKey(input.links);

  const memberByTeamKey = new Map<number, PacketMemberInput>();
  const memberByUserId = new Map<number, PacketMemberInput>();
  for (const m of humanMembers) {
    memberByTeamKey.set(m.team_key, m);
    memberByUserId.set(m.user_id, m);
  }

  const standingByTeamKey = new Map<number, PacketStandingInput>();
  for (const s of input.standings) {
    standingByTeamKey.set(s.team_key, s);
  }

  const eloByMemberId = new Map<number, PacketEloInput>();
  const eloByTeamKey = new Map<number, PacketEloInput>();
  const ratedGamesByTeamId = new Map<number, number>();
  for (const e of input.eloRankings) {
    if (e.memberUserId !== undefined) eloByMemberId.set(e.memberUserId, e);
    if (e.teamKey !== undefined) {
      eloByTeamKey.set(e.teamKey, e);
      ratedGamesByTeamId.set(e.teamKey, e.games);
    }
  }

  const coaches: BlitzCoachPacket[] = humanMembers.map((m) => {
    const name = coachDisplayNameForMember(m, byMember, byTeam);
    const standing = standingByTeamKey.get(m.team_key);
    const elo = eloByMemberId.get(m.user_id) ?? eloByTeamKey.get(m.team_key);
    if (elo) ratedGamesByTeamId.set(m.team_key, elo.games);
    return {
      name,
      team: standing?.name ?? m.team_name,
      teamId: m.team_key,
      conference: standing?.conference ?? null,
      elo: elo ? Math.round(elo.rating) : null,
      eloRank: elo?.rank ?? null,
      eloChange:
        elo?.ratingChange !== undefined && elo?.ratingChange !== null
          ? Math.round(elo.ratingChange)
          : null,
      apRank: standing?.rank ?? null,
      ovr: standing?.overall ?? null,
      offense: standing?.offense ?? null,
      defense: standing?.defense ?? null,
      record: standing?.record ?? null,
      conferenceRecord: standing?.conference_record ?? null,
      wins: standing?.wins ?? null,
      losses: standing?.losses ?? null,
    };
  });

  const userOvrs = coaches.map((c) => c.ovr).filter((v): v is number => v !== null);
  const leagueMeanUserOvr =
    userOvrs.length > 0
      ? userOvrs.reduce((sum, v) => sum + v, 0) / userOvrs.length
      : 85;

  const resolveCoachForSide = (side: PacketGameSideInput): string | null => {
    if (side.user_name && side.user_name.trim().toLowerCase() === SYNC_ACCOUNT) {
      return null;
    }
    const member =
      (side.user_id ? memberByUserId.get(side.user_id) : undefined) ??
      memberByTeamKey.get(side.team_key);
    if (!member) return null;
    return coachDisplayNameForMember(member, byMember, byTeam);
  };

  const completedGames: BlitzGameResult[] = input.completedLastWeekGames
    .filter(
      (g) =>
        g.played &&
        g.home.score !== null &&
        g.home.score !== undefined &&
        g.away.score !== null &&
        g.away.score !== undefined,
    )
    .map((g) => {
      const homeCoach = resolveCoachForSide(g.home);
      const awayCoach = resolveCoachForSide(g.away);
      return {
        gameKey: g.key,
        seasonYear: g.season,
        weekIndex: g.weekIndex,
        weekLabel: displayWeekName(g.weekIndex),
        isPvp: Boolean(homeCoach && awayCoach),
        homeTeam: g.home.team,
        awayTeam: g.away.team,
        homeCoach,
        awayCoach,
        homeScore: g.home.score ?? 0,
        awayScore: g.away.score ?? 0,
        homeRank: g.home.rank_at_game ?? null,
        awayRank: g.away.rank_at_game ?? null,
        bowlName: g.bowl_name ?? null,
        boxScoreNotes: extractBoxScoreNotes(g.box_score),
      };
    });

  const mode: BlitzMode = selectBlitzMode({
    weekIndex: input.weekIndex,
    completedPriorGames: completedGames.length,
    isPilot: input.isPilot,
  });

  const weekLabel = displayWeekName(input.weekIndex);
  const previousWeekLabel =
    input.previousWeekIndex !== null ? displayWeekName(input.previousWeekIndex) : null;

  const phase: SeasonPhase =
    input.phase ??
    classifySeasonPhase(0, input.weekIndex);

  let biggestSwing: BlitzSwing | null = null;
  const coachesWithChange = coaches
    .filter((c) => c.eloChange !== null && c.eloChange !== 0)
    .sort((a, b) => Math.abs(b.eloChange ?? 0) - Math.abs(a.eloChange ?? 0));
  if (coachesWithChange.length > 0) {
    const top = coachesWithChange[0];
    const dir = (top.eloChange ?? 0) > 0 ? "surged +" + top.eloChange : "dropped " + top.eloChange;
    biggestSwing = {
      headline: top.name + " (" + top.team + ") " + dir + " Elo",
      coachName: top.name,
      teamName: top.team,
      eloChange: top.eloChange,
      gameKey:
        completedGames.find((g) => g.homeCoach === top.name || g.awayCoach === top.name)?.gameKey ??
        null,
    };
  } else if (completedGames.length > 0) {
    const topGame = [...completedGames].sort((a, b) => {
      if (a.isPvp !== b.isPvp) return a.isPvp ? -1 : 1;
      return Math.abs(a.homeScore - a.awayScore) - Math.abs(b.homeScore - b.awayScore);
    })[0];
    biggestSwing = {
      headline: topGame.homeTeam + " " + topGame.homeScore + ", " + topGame.awayTeam + " " + topGame.awayScore,
      coachName: topGame.homeCoach ?? topGame.awayCoach ?? topGame.homeTeam,
      teamName: topGame.homeTeam,
      eloChange: null,
      gameKey: topGame.gameKey,
    };
  }

  const rounds = [...completedGames]
    .sort((a, b) => {
      if (a.isPvp !== b.isPvp) return a.isPvp ? -1 : 1;
      return Math.abs(a.homeScore - a.awayScore) - Math.abs(b.homeScore - b.awayScore);
    })
    .slice(0, 3)
    .map((game) => ({
      topic: game.isPvp
        ? (game.homeCoach ?? game.homeTeam) + " vs " + (game.awayCoach ?? game.awayTeam)
        : (game.homeCoach ?? game.awayCoach ?? game.homeTeam) + " matchup",
      game,
      receipts: [
        game.homeTeam + " " + game.homeScore + ", " + game.awayTeam + " " + game.awayScore,
        ...game.boxScoreNotes,
      ],
    }));

  const seasonCompleted = input.allCompletedSeasonGames ?? input.completedLastWeekGames;
  const completedWithScores = seasonCompleted.filter(
    (g) =>
      g.played &&
      g.home.score !== null &&
      g.home.score !== undefined &&
      g.away.score !== null &&
      g.away.score !== undefined,
  );
  const leagueAvgTotalPoints =
    completedWithScores.length > 0
      ? completedWithScores.reduce((sum, g) => sum + (g.home.score ?? 0) + (g.away.score ?? 0), 0) /
        completedWithScores.length
      : null;

  /* Collect full season schedule for lookahead PvP games (earliest upcoming PvP first) */
  const allSchedule = input.allSeasonGames ?? [...input.upcomingGames, ...seasonCompleted];
  const currentUpcomingIds = new Set(input.upcomingGames.map((g) => g.key));
  const futurePvpGames = allSchedule
    .filter((g) => {
      if (g.played) return false;
      if (g.weekIndex <= input.weekIndex && currentUpcomingIds.has(g.key)) return false;
      if (g.weekIndex <= input.weekIndex) return false;
      return Boolean(resolveCoachForSide(g.home) && resolveCoachForSide(g.away));
    })
    .sort((a, b) => a.weekIndex - b.weekIndex || a.key.localeCompare(b.key));

  /* Build Deep Roster & Matchup Scouting Packet FIRST so speed verdicts can feed PvP dynamic totals */
  const gamesToScout: ScoutingGameInput[] = [];
  for (const g of input.upcomingGames) {
    if (g.played) continue;
    const homeCoach = resolveCoachForSide(g.home);
    const awayCoach = resolveCoachForSide(g.away);
    if (!homeCoach && !awayCoach) continue;
    const hs = standingByTeamKey.get(g.home.team_key);
    const as = standingByTeamKey.get(g.away.team_key);
    gamesToScout.push({
      gameId: g.key,
      weekIndex: g.weekIndex,
      weekLabel: displayWeekName(g.weekIndex),
      kind: homeCoach && awayCoach ? "user_vs_user" : "user_vs_cpu",
      isLookahead: mode === "preseason_pilot" || mode === "preseason",
      homeTeamKey: g.home.team_key,
      awayTeamKey: g.away.team_key,
      homeTeam: g.home.team,
      awayTeam: g.away.team,
      homeCoach,
      awayCoach,
      homeRank: g.home.rank_at_game ?? hs?.rank ?? null,
      awayRank: g.away.rank_at_game ?? as?.rank ?? null,
      homeRecord: hs?.record ?? null,
      awayRecord: as?.record ?? null,
    });
  }
  for (const g of futurePvpGames.slice(0, 2)) {
    const homeCoach = resolveCoachForSide(g.home);
    const awayCoach = resolveCoachForSide(g.away);
    const hs = standingByTeamKey.get(g.home.team_key);
    const as = standingByTeamKey.get(g.away.team_key);
    gamesToScout.push({
      gameId: g.key,
      weekIndex: g.weekIndex,
      weekLabel: displayWeekName(g.weekIndex),
      kind: "user_vs_user",
      isLookahead: true,
      homeTeamKey: g.home.team_key,
      awayTeamKey: g.away.team_key,
      homeTeam: g.home.team,
      awayTeam: g.away.team,
      homeCoach,
      awayCoach,
      homeRank: g.home.rank_at_game ?? hs?.rank ?? null,
      awayRank: g.away.rank_at_game ?? as?.rank ?? null,
      homeRecord: hs?.record ?? null,
      awayRecord: as?.record ?? null,
    });
  }

  const scouting = buildBlitzScoutingPacket({
    rosterSeason: input.seasonYear,
    rosterPeriodId: input.rosterPeriodId ?? null,
    scheduleGamesCount: allSchedule.length,
    userTeams: coaches.map((c) => ({
      teamKey: c.teamId,
      team: c.team,
      coach: c.name,
      isUserTeam: true,
      rank: c.apRank,
      record: c.record,
    })),
    gamesToScout,
    roster: input.playerRosters ?? [],
  });

  const scoutedMatchupByGameId = new Map(scouting.matchups.map((m) => [m.gameId, m]));

  const buildOuInputForGame = (
    gameId: string,
    homeKey: number,
    awayKey: number,
    isPvp: boolean,
  ): OverUnderInput => {
    const hs = standingByTeamKey.get(homeKey);
    const as = standingByTeamKey.get(awayKey);
    const hGames = (hs?.wins ?? 0) + (hs?.losses ?? 0);
    const aGames = (as?.wins ?? 0) + (as?.losses ?? 0);
    const speedMismatchBoost = isPvp
      ? computeSpeedMismatchTotalBoost(scoutedMatchupByGameId.get(gameId))
      : 0;
    return {
      homeGamesPlayed: hGames,
      awayGamesPlayed: aGames,
      homePointsForPerGame: hGames > 0 && hs?.points_for != null ? hs.points_for / hGames : null,
      homePointsAgainstPerGame: hGames > 0 && hs?.points_against != null ? hs.points_against / hGames : null,
      awayPointsForPerGame: aGames > 0 && as?.points_for != null ? as.points_for / aGames : null,
      awayPointsAgainstPerGame: aGames > 0 && as?.points_against != null ? as.points_against / aGames : null,
      leagueCompletedGames: completedWithScores.length,
      leagueAvgTotalPoints,
      offHome: hs?.offense ?? null,
      offAway: as?.offense ?? null,
      defHome: hs?.defense ?? null,
      defAway: as?.defense ?? null,
      speedMismatchBoost,
      allowRatingsAndSpeedFallback: isPvp,
    };
  };

  const strengthForTeam = (teamKey: number): number => {
    const elo = eloByTeamKey.get(teamKey);
    const standing = standingByTeamKey.get(teamKey);
    return computeTeamStrength({
      elo: elo ? elo.rating : null,
      ratedGames: elo?.games ?? 0,
      ovr: standing?.overall ?? null,
      leagueMeanUserOvr,
    });
  };

  const upcomingPvpRaw: BlitzPvpLine[] = [];
  const upcomingUserVsCpu: Array<{
    game: PacketGameInput;
    coachName: string;
    coachTeamKey: number;
    coachTeamName: string;
    cpuTeamKey: number;
    cpuTeamName: string;
    cpuRank: number | null;
    ovrGap: number | null;
  }> = [];

  for (const g of input.upcomingGames) {
    if (g.played) continue;
    const homeCoach = resolveCoachForSide(g.home);
    const awayCoach = resolveCoachForSide(g.away);
    if (homeCoach && awayCoach) {
      upcomingPvpRaw.push(
        buildMatchupLine({
          gameId: g.key,
          homeTeamId: g.home.team_key,
          awayTeamId: g.away.team_key,
          homeTeamName: g.home.team,
          awayTeamName: g.away.team,
          homeCoachName: homeCoach,
          awayCoachName: awayCoach,
          homeStrength: strengthForTeam(g.home.team_key),
          awayStrength: strengthForTeam(g.away.team_key),
          ouInput: buildOuInputForGame(g.key, g.home.team_key, g.away.team_key, true),
          isLookahead: mode === "preseason_pilot" || mode === "preseason",
          isCpuSpotlight: false,
        }),
      );
    } else if (homeCoach || awayCoach) {
      const coachIsHome = Boolean(homeCoach);
      const coachSide = coachIsHome ? g.home : g.away;
      const cpuSide = coachIsHome ? g.away : g.home;
      const coachStanding = standingByTeamKey.get(coachSide.team_key);
      const cpuStanding = standingByTeamKey.get(cpuSide.team_key);
      const ovrGap =
        coachStanding?.overall != null && cpuStanding?.overall != null
          ? cpuStanding.overall - coachStanding.overall
          : null;
      upcomingUserVsCpu.push({
        game: g,
        coachName: (homeCoach ?? awayCoach)!,
        coachTeamKey: coachSide.team_key,
        coachTeamName: coachSide.team,
        cpuTeamKey: cpuSide.team_key,
        cpuTeamName: cpuSide.team,
        cpuRank: cpuSide.rank_at_game ?? cpuStanding?.rank ?? null,
        ovrGap,
      });
    }
  }

  const lookaheadPvpLines = futurePvpGames.slice(0, 4).map((g) => ({
    weekIndex: g.weekIndex,
    weekLabel: displayWeekName(g.weekIndex),
    line: buildMatchupLine({
      gameId: g.key,
      homeTeamId: g.home.team_key,
      awayTeamId: g.away.team_key,
      homeTeamName: g.home.team,
      awayTeamName: g.away.team,
      homeCoachName: resolveCoachForSide(g.home),
      awayCoachName: resolveCoachForSide(g.away),
      homeStrength: strengthForTeam(g.home.team_key),
      awayStrength: strengthForTeam(g.away.team_key),
      ouInput: buildOuInputForGame(g.key, g.home.team_key, g.away.team_key, true),
      isLookahead: true,
      isCpuSpotlight: false,
    }),
  }));

  let upcomingPvp = markBestBet(upcomingPvpRaw);
  let cpuSpotlight: BlitzCpuSpotlight | null = null;
  let futures = null;
  let boardKind: BlitzBoardKind;

  if (upcomingPvp.length > 0) {
    boardKind = "pvp_lines";
    if (mode === "preseason_pilot" || mode === "preseason") {
      futures = buildOpeningFutures(coaches);
    }
  } else if (mode === "preseason_pilot" || mode === "preseason") {
    boardKind = "opening_futures";
    futures = buildOpeningFutures(coaches);
  } else if (upcomingUserVsCpu.length > 0) {
    boardKind = "cpu_chalk";
    const toughest = [...upcomingUserVsCpu].sort((a, b) => {
      const aRankScore = a.cpuRank !== null && a.cpuRank <= 25 ? 30 - a.cpuRank : 0;
      const bRankScore = b.cpuRank !== null && b.cpuRank <= 25 ? 30 - b.cpuRank : 0;
      if (bRankScore !== aRankScore) return bRankScore - aRankScore;
      return (b.ovrGap ?? -99) - (a.ovrGap ?? -99);
    })[0];

    const spotlightLine = markBestBet([
      buildMatchupLine({
        gameId: toughest.game.key,
        homeTeamId: toughest.game.home.team_key,
        awayTeamId: toughest.game.away.team_key,
        homeTeamName: toughest.game.home.team,
        awayTeamName: toughest.game.away.team,
        homeCoachName: resolveCoachForSide(toughest.game.home),
        awayCoachName: resolveCoachForSide(toughest.game.away),
        homeStrength: strengthForTeam(toughest.game.home.team_key),
        awayStrength: strengthForTeam(toughest.game.away.team_key),
        ouInput: buildOuInputForGame(
          toughest.game.key,
          toughest.game.home.team_key,
          toughest.game.away.team_key,
          false,
        ),
        isCpuSpotlight: true,
      }),
    ])[0];

    cpuSpotlight = {
      gameId: toughest.game.key,
      coachName: toughest.coachName,
      coachTeamName: toughest.coachTeamName,
      cpuTeamName: toughest.cpuTeamName,
      cpuRank: toughest.cpuRank,
      ovrGap: toughest.ovrGap,
      line: spotlightLine,
      reason: toughest.cpuRank
        ? "CPU spotlight against No. " + toughest.cpuRank + " " + toughest.cpuTeamName
        : "CPU chalk week trap game against " + toughest.cpuTeamName,
    };
  } else {
    boardKind = "opening_futures";
    futures = buildOpeningFutures(coaches);
    upcomingPvp = [];
  }

  const seasonRecord = input.seasonPicksForRecord
    ? computeSeasonRecord(input.seasonPicksForRecord)
    : input.memory?.vinnyLedger.seasonRecord ?? { ats: "0-0-0", ou: "0-0-0" };

  const bettingBoard = buildVinnyBettingBoard({
    seasonYear: input.seasonYear,
    weekIndex: input.weekIndex,
    weekLabel,
    coaches,
    ratedGamesByTeamId,
    weeklyPvpLines: upcomingPvp,
    lookaheadPvpLines,
    gradedReceipts: input.gradedPicks ?? [],
    seasonRecord,
    completedSeasonGames: completedWithScores.length,
    scouting,
    playerStats: input.playerStats ?? [],
  });

  const rawAgenda = buildEpisodeAgenda({
    phase,
    weekIndex: input.weekIndex,
    weekLabel,
    isPilot: Boolean(input.isPilot),
    schedule: allSchedule.map((g) => ({
      weekIndex: g.weekIndex,
      homeTeam: g.home.team,
      awayTeam: g.away.team,
      bowlName: g.bowl_name ?? null,
    })),
    scouting,
    hasCompletedLastWeekGames: completedGames.length > 0,
  });

  const { readiness, effectiveAgenda } = evaluateEpisodeReadiness({
    agenda: rawAgenda,
    scouting,
    bettingBoard,
    scheduleCount: allSchedule.length,
    standingsCount: input.standings.length,
    userTeamCount: coaches.length,
    lastWeekCompletedGames: completedGames.length,
    playerStatsCount: (input.playerStats ?? []).length,
    eloCount: input.eloRankings.length,
    rosterFetchFailed: input.rosterFetchFailed,
  });

  const basePacket: Omit<BlitzEpisodePacket, "allowedNumbers" | "allowedNames"> = {
    mode,
    seasonYear: input.seasonYear,
    weekIndex: input.weekIndex,
    weekLabel,
    previousWeekLabel,
    coaches,
    lastWeek: {
      completedGames: completedGames.length,
      results: completedGames,
      biggestSwing,
    },
    rounds,
    vinny: {
      gradedPicks: [...(input.gradedPicks ?? [])],
      seasonRecord,
      upcomingPvp,
      cpuSpotlight,
      futures,
      boardKind,
    },
    h2h: [...(input.h2h ?? [])],
    recruiting: (input.recruitingFacts ?? []).map((fact) => ({ fact })),
    memory: input.memory ?? emptyBlitzMemory(),
    scouting,
    bettingBoard,
    agenda: effectiveAgenda,
    readiness,
  };

  const players = buildPlayerInsights({
    teams: coaches.map((c) => ({ coach: c.name, team: c.team, teamId: c.teamId })),
    roster: input.playerRosters,
    stats: input.playerStats,
    upcomingPvp,
    includeUsage: mode !== "preseason" && mode !== "preseason_pilot",
  });
  if (players) basePacket.players = players;
  const playerNumbers = playerInsightNumbers(players);

  const scoutedPlayerNames: string[] = [];
  for (const t of scouting.teams) {
    for (const u of Object.values(t.units)) {
      if (!u) continue;
      for (const p of u.players) scoutedPlayerNames.push(p.name);
    }
    for (const p of t.unavailable) scoutedPlayerNames.push(p.name);
  }

  const allowedNames = Array.from(
    new Set([
      ...coaches.map((c) => c.name),
      ...coaches.map((c) => c.team),
      ...completedGames.flatMap((g) => [g.homeTeam, g.awayTeam]),
      ...upcomingPvp.flatMap((l) => [l.homeTeamName, l.awayTeamName]),
      ...lookaheadPvpLines.flatMap((l) => [l.line.homeTeamName, l.line.awayTeamName]),
      ...(cpuSpotlight ? [cpuSpotlight.coachTeamName, cpuSpotlight.cpuTeamName] : []),
      ...playerInsightNames(players),
      ...scoutedPlayerNames,
      bettingBoard.celebrityAnecdote.celebrity,
    ]),
  ).sort();

  const gameOfTheWeek = pickPacketGameOfTheWeek(input, coaches, standingByTeamKey);
  if (gameOfTheWeek) {
    basePacket.gameOfTheWeek = gameOfTheWeek;
    if (basePacket.agenda) {
      const target =
        basePacket.agenda.segments.find((seg) => seg.topic === "pvp_matchup_scout" || seg.topic === "week_slate" || seg.topic === "lookahead_scout") ??
        basePacket.agenda.segments.find((seg) => seg.topic !== "close");
      if (target) {
        target.brief = target.brief + " Also preview the Game of the Week: " + gameOfTheWeek.matchup + ".";
      }
    }
  }

  const gotwNumbers = gameOfTheWeek ? (gameOfTheWeek.matchup.match(/\d+/g) ?? []) : [];
  const gotwNames = gameOfTheWeek ? [gameOfTheWeek.homeTeam, gameOfTheWeek.awayTeam] : [];

  return {
    ...basePacket,
    allowedNumbers: Array.from(new Set([...collectAllowedNumbers(basePacket), ...playerNumbers.map(String), ...gotwNumbers])).sort(),
    allowedNames: Array.from(new Set([...allowedNames, ...gotwNames])).sort(),
  };
}

function pickPacketGameOfTheWeek(
  input: BuildBlitzPacketInput,
  coaches: BlitzCoachPacket[],
  standingByTeamKey: Map<number, PacketStandingInput>,
): BlitzEpisodePacket["gameOfTheWeek"] {
  const coachByTeam = new Map(coaches.map((c) => [c.teamId, c]));
  const games = (input.allSeasonGames ?? input.upcomingGames).filter((g) => g.weekIndex === input.weekIndex);
  const candidates: BlitzGotwCandidate[] = [];
  for (const g of games) {
    const side = (s: PacketGameSideInput) => {
      const coach = coachByTeam.get(s.team_key);
      const human = Boolean(coach) && (s.user_name ?? "").trim().toLowerCase() !== "pc-sync-01" && s.user_id !== -1;
      const rank = [s.rank_at_game, standingByTeamKey.get(s.team_key)?.rank].find(
        (r) => typeof r === "number" && r >= 1 && r <= 25,
      );
      return {
        teamKey: s.team_key,
        teamName: s.team,
        memberUserId: human && coach ? s.team_key : null,
        coachName: human && coach ? coach.name : null,
        rank: typeof rank === "number" ? rank : null,
        elo: human && coach ? coach.elo : null,
        record: standingByTeamKey.get(s.team_key)?.record ?? null,
        score: null,
      };
    };
    const home = side(g.home);
    const away = side(g.away);
    if (home.memberUserId === null && away.memberUserId === null) continue;
    const key = Number(g.key);
    candidates.push({
      gameKey: Number.isFinite(key) ? key : candidates.length,
      weekIndex: g.weekIndex,
      played: g.played,
      home,
      away,
      spreadHome: null,
      recordStakes: 0,
      rivalry: false,
    });
  }
  const stored = input.gameOfTheWeekKey ?? null;
  const auto = selectGameOfTheWeek(candidates);
  const chosen = (stored !== null ? candidates.find((c) => c.gameKey === stored) : undefined) ??
    (auto ? candidates.find((c) => c.gameKey === auto.gameKey) : undefined);
  if (!chosen) return undefined;
  const reason = auto && auto.gameKey === chosen.gameKey ? auto.reason : "Featured as the Game of the Week.";
  return {
    gameKey: chosen.gameKey,
    weekLabel: weekLabelFor(input.weekIndex),
    matchup: matchupLabel(chosen),
    reason,
    homeTeam: chosen.home.teamName,
    awayTeam: chosen.away.teamName,
  };
}

/* Local copy of the Game of the Week selection order (lib/gameOfTheWeek/selection.ts).
   Kept inline so the Blitz packet test loaders, which stub unknown imports, keep working. */
interface BlitzGotwSide {
  teamKey: number;
  teamName: string;
  memberUserId: number | null;
  coachName: string | null;
  rank: number | null;
  elo: number | null;
  record: string | null;
  score: number | null;
}

interface BlitzGotwCandidate {
  gameKey: number;
  weekIndex: number;
  played: boolean;
  home: BlitzGotwSide;
  away: BlitzGotwSide;
  spreadHome: number | null;
  recordStakes: number;
  rivalry: boolean;
}

function blitzGotwRanked(rank: number | null): boolean {
  return typeof rank === "number" && rank >= 1 && rank <= 25;
}

function matchupLabel(game: BlitzGotwCandidate): string {
  const label = (side: BlitzGotwSide) => {
    const rank = blitzGotwRanked(side.rank) ? "No. " + side.rank + " " : "";
    return side.coachName ? side.coachName + "'s " + rank + side.teamName : rank + side.teamName;
  };
  return label(game.away) + " at " + label(game.home);
}

function weekLabelFor(weekIndex: number): string {
  return displayWeekName(weekIndex);
}

function selectGameOfTheWeek(
  games: readonly BlitzGotwCandidate[],
): { gameKey: number; reason: string } | null {
  const tierOf = (g: BlitzGotwCandidate) => {
    const h = g.home.memberUserId !== null;
    const a = g.away.memberUserId !== null;
    if (!h && !a) return null;
    if (h && a) return 0;
    if (blitzGotwRanked(g.home.rank) && blitzGotwRanked(g.away.rank)) return 1;
    return 2;
  };
  const tiered = games.map((g) => ({ g, t: tierOf(g) })).filter((x) => x.t !== null);
  if (tiered.length === 0) return null;
  const eloGap = (g: BlitzGotwCandidate) =>
    g.home.elo === null || g.away.elo === null ? 9999 : Math.abs(g.home.elo - g.away.elo);
  const spreadGap = (g: BlitzGotwCandidate) => (g.spreadHome === null ? 99 : Math.abs(g.spreadHome));
  const pvp = tiered.filter((x) => x.t === 0);
  if (pvp.length > 0) {
    pvp.sort((a, b) => eloGap(a.g) - eloGap(b.g) || spreadGap(a.g) - spreadGap(b.g) || a.g.gameKey - b.g.gameKey);
    const g = pvp[0].g;
    const gap = g.home.elo !== null && g.away.elo !== null ? " with a " + Math.round(eloGap(g)) + " point Elo gap" : "";
    return { gameKey: g.gameKey, reason: "Coach vs coach: " + matchupLabel(g) + ", the closest coach matchup this week" + gap + "." };
  }
  const ranked = tiered.filter((x) => x.t === 1);
  if (ranked.length > 0) {
    const sum = (g: BlitzGotwCandidate) => (g.home.rank ?? 30) + (g.away.rank ?? 30);
    ranked.sort((a, b) => sum(a.g) - sum(b.g) || spreadGap(a.g) - spreadGap(b.g) || a.g.gameKey - b.g.gameKey);
    const g = ranked[0].g;
    return { gameKey: g.gameKey, reason: "No coach vs coach game this week. " + matchupLabel(g) + " is the best ranked vs ranked member game." };
  }
  const stakes = (g: BlitzGotwCandidate) =>
    g.recordStakes * 3 + (g.rivalry ? 2 : 0) + (blitzGotwRanked(g.home.rank) ? 2 : 0) + (blitzGotwRanked(g.away.rank) ? 2 : 0);
  tiered.sort((a, b) => stakes(b.g) - stakes(a.g) || a.g.gameKey - b.g.gameKey);
  const g = tiered[0].g;
  return { gameKey: g.gameKey, reason: "No coach vs coach or ranked vs ranked game this week. " + matchupLabel(g) + " is the highest stakes member game." };
}
