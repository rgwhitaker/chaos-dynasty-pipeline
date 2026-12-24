/**
 * Identity and presentation normalization for /sportsbook.
 *
 * Preferred coach display names are re resolved at render time from
 * dynasty_member_links, pc-sync-01 is excluded everywhere, and JPATT is always
 * written JPATT in the UI.
 */

import { normalizeDisplayName } from "@/lib/dynasty/coachName";
import { cfpOddsForCall } from "./sportsbookBoard";
import type {
  SportsbookBoard,
  SportsbookCfpOutlook,
  SportsbookConferenceFuturesGroup,
  SportsbookFuturesEntry,
  SportsbookGameLine,
} from "./sportsbookTypes";

export const SYNC_ACCOUNT = "pc-sync-01";

export interface SportsbookIdentityLink {
  memberUserId: number;
  teamKey: number;
  displayName?: string | null;
}

export interface SportsbookIdentityMember {
  user_id: number;
  user_name: string;
  team_key: number;
  team_name: string;
}

export interface SportsbookIdentity {
  /** Preferred coach name by team key for human coaches. */
  coachByTeam: Map<number, string>;
  /** Team name by team key for human coaches. */
  teamNameByTeam: Map<number, string>;
  /** Team keys owned by the pc-sync-01 sync account. */
  syncTeamIds: Set<number>;
  /** Coach name (lowercased stored variants) to team key, for stored board re resolution. */
  teamByName: Map<string, number>;
  /** Member user id by team key, used to join Elo rows. */
  memberUserIdByTeam: Map<number, number>;
}

export function isSyncAccount(name: string | null | undefined): boolean {
  return typeof name === "string" && name.trim().toLowerCase() === SYNC_ACCOUNT;
}

/** Written UI never shows the TTS only pronunciation of JPATT. */
export function writtenCoachName(name: string | null | undefined): string | null {
  if (name === null || name === undefined) return null;
  return name.replace(/\bjay[\s-]*pat\b/gi, "JPATT");
}

export function buildSportsbookIdentity(
  members: readonly SportsbookIdentityMember[],
  links: readonly SportsbookIdentityLink[],
): SportsbookIdentity {
  const byMember = new Map<number, string>();
  const byTeamLink = new Map<number, string>();
  for (const l of links) {
    const n = normalizeDisplayName(l.displayName);
    if (n) {
      byMember.set(l.memberUserId, n);
      byTeamLink.set(l.teamKey, n);
    }
  }
  const coachByTeam = new Map<number, string>();
  const teamNameByTeam = new Map<number, string>();
  const syncTeamIds = new Set<number>();
  const teamByName = new Map<string, number>();
  const memberUserIdByTeam = new Map<number, number>();
  for (const m of members) {
    if (isSyncAccount(m.user_name)) {
      syncTeamIds.add(m.team_key);
      continue;
    }
    const preferred = byMember.get(m.user_id) ?? byTeamLink.get(m.team_key) ?? normalizeDisplayName(m.user_name) ?? "Coach";
    const name = writtenCoachName(preferred) ?? "Coach";
    coachByTeam.set(m.team_key, name);
    memberUserIdByTeam.set(m.team_key, m.user_id);
    teamNameByTeam.set(m.team_key, m.team_name);
    teamByName.set(name.toLowerCase(), m.team_key);
    teamByName.set(m.user_name.trim().toLowerCase(), m.team_key);
    teamByName.set(m.team_name.trim().toLowerCase(), m.team_key);
  }
  return { coachByTeam, teamNameByTeam, syncTeamIds, teamByName, memberUserIdByTeam };
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function teamIdForName(
  identity: SportsbookIdentity,
  teamName: string,
  coachName: string | null | undefined,
  explicit: unknown,
): number | null {
  if (typeof explicit === "number") return explicit;
  const byTeam = identity.teamByName.get(teamName.trim().toLowerCase());
  if (byTeam !== undefined) return byTeam;
  if (coachName) {
    const byCoach = identity.teamByName.get(coachName.trim().toLowerCase());
    if (byCoach !== undefined) return byCoach;
  }
  return null;
}

function isSyncText(value: string | null | undefined): boolean {
  return typeof value === "string" && value.toLowerCase().includes(SYNC_ACCOUNT);
}

export interface NormalizedBoardResult {
  board: SportsbookBoard;
  /** gameId to home and away team ids, used for edge pills. */
  teamIdsByGame: Map<string, { homeTeamId: number | null; awayTeamId: number | null }>;
}

/**
 * Normalize any board (stored or live) into the view model: re resolve coach
 * names, drop pc-sync-01 entries, cap lookaheads at 4, fill CFP odds labels.
 */
export function normalizeBoardForDisplay(
  raw: SportsbookBoard,
  identity: SportsbookIdentity,
  lossesByTeam: ReadonlyMap<number, number> = new Map(),
): NormalizedBoardResult {
  const teamIdsByGame = new Map<string, { homeTeamId: number | null; awayTeamId: number | null }>();

  const normalizeLine = (lineRaw: unknown): SportsbookGameLine | null => {
    if (!lineRaw || typeof lineRaw !== "object") return null;
    const l = lineRaw as unknown as Record<string, unknown>;
    const homeTeamName = str(l.homeTeamName);
    const awayTeamName = str(l.awayTeamName);
    const storedHomeCoach = typeof l.homeCoachName === "string" ? l.homeCoachName : null;
    const storedAwayCoach = typeof l.awayCoachName === "string" ? l.awayCoachName : null;
    if (isSyncText(storedHomeCoach) || isSyncText(storedAwayCoach) || isSyncText(homeTeamName) || isSyncText(awayTeamName)) return null;
    if (l.isCpuSpotlight === true) return null;
    const homeTeamId = teamIdForName(identity, homeTeamName, storedHomeCoach, l.homeTeamId);
    const awayTeamId = teamIdForName(identity, awayTeamName, storedAwayCoach, l.awayTeamId);
    if ((homeTeamId !== null && identity.syncTeamIds.has(homeTeamId)) || (awayTeamId !== null && identity.syncTeamIds.has(awayTeamId))) return null;
    if (identity.coachByTeam.size > 0) {
      if (homeTeamId !== null && !identity.coachByTeam.has(homeTeamId)) return null;
      if (awayTeamId !== null && !identity.coachByTeam.has(awayTeamId)) return null;
      if ((homeTeamId === null && !storedHomeCoach) || (awayTeamId === null && !storedAwayCoach)) return null;
    }
    const gameId = str(l.gameId);
    teamIdsByGame.set(gameId, { homeTeamId, awayTeamId });
    const homeCoachName = writtenCoachName((homeTeamId !== null ? identity.coachByTeam.get(homeTeamId) : undefined) ?? storedHomeCoach);
    const awayCoachName = writtenCoachName((awayTeamId !== null ? identity.coachByTeam.get(awayTeamId) : undefined) ?? storedAwayCoach);
    const overUnder = num(l.overUnder);
    const basisRaw = typeof l.totalBasis === "string" ? l.totalBasis : overUnder !== null ? "team_scoring" : "none";
    return {
      gameId,
      weekIndex: typeof l.weekIndex === "number" ? l.weekIndex : 0,
      weekLabel: str(l.weekLabel),
      isLookahead: Boolean(l.isLookahead),
      homeTeamId,
      awayTeamId,
      homeTeamName,
      awayTeamName,
      homeCoachName,
      awayCoachName,
      spreadHome: num(l.spreadHome) ?? 0,
      spokenSpread: typeof l.spokenSpread === "string" ? l.spokenSpread : undefined,
      overUnder,
      totalBasis: (overUnder === null ? "none" : basisRaw) as SportsbookGameLine["totalBasis"],
      paceSampleGames: num(l.paceSampleGames),
      moneylineHome: typeof l.moneylineHome === "string" ? l.moneylineHome : null,
      moneylineAway: typeof l.moneylineAway === "string" ? l.moneylineAway : null,
      pickedSide: l.pickedSide === "away" ? "away" : "home",
      pickedOu: l.pickedOu === "over" || l.pickedOu === "under" ? l.pickedOu : null,
      edgePoints: num(l.edgePoints) ?? 0,
      vinnyNote: writtenCoachName(str(l.vinnyNote)) ?? "",
      teamTotals: (l.teamTotals as SportsbookGameLine["teamTotals"]) ?? null,
    };
  };

  const sourceLines: unknown[] = Array.isArray(raw.pvpHeadlineBoard) && raw.pvpHeadlineBoard.length > 0
    ? raw.pvpHeadlineBoard
    : [...(Array.isArray(raw.weeklyLines) ? raw.weeklyLines : []), ...(Array.isArray(raw.lookaheadLines) ? raw.lookaheadLines : [])];
  const lines = sourceLines.map(normalizeLine).filter((l): l is SportsbookGameLine => l !== null);
  const current = lines.filter((l) => !l.isLookahead);
  const lookahead = lines
    .filter((l) => l.isLookahead)
    .sort((a, b) => a.weekIndex - b.weekIndex || a.gameId.localeCompare(b.gameId, undefined, { numeric: true }))
    .slice(0, 4);

  const normalizeEntry = (eRaw: unknown): SportsbookFuturesEntry | null => {
    if (!eRaw || typeof eRaw !== "object") return null;
    const e = eRaw as unknown as Record<string, unknown>;
    const team = str(e.team);
    const coach = str(e.coach);
    if (isSyncText(coach) || isSyncText(team)) return null;
    const teamKey = typeof e.teamKey === "number" ? e.teamKey : teamIdForName(identity, team, coach, undefined);
    if (teamKey !== null && identity.syncTeamIds.has(teamKey)) return null;
    if (teamKey !== null && identity.coachByTeam.size > 0 && !identity.coachByTeam.has(teamKey)) return null;
    const resolved = (teamKey !== null ? identity.coachByTeam.get(teamKey) : undefined) ?? coach;
    return {
      coach: writtenCoachName(resolved) ?? resolved,
      team,
      teamKey: teamKey ?? -1,
      oddsLabel: str(e.oddsLabel),
      probability: num(e.probability) ?? 0,
      basis: (e.basis === "elo" || e.basis === "roster_strength" ? e.basis : "elo_ovr_blend") as SportsbookFuturesEntry["basis"],
    };
  };

  const nationalTitleFutures = (Array.isArray(raw.nationalTitleFutures) ? raw.nationalTitleFutures : [])
    .map(normalizeEntry)
    .filter((e): e is SportsbookFuturesEntry => e !== null);

  const conferenceTitleFutures: SportsbookConferenceFuturesGroup[] = (
    Array.isArray(raw.conferenceTitleFutures) ? raw.conferenceTitleFutures : []
  )
    .map((g) => ({
      conference: str((g as unknown as Record<string, unknown>)?.conference),
      entries: (Array.isArray(g?.entries) ? g.entries : [])
        .map(normalizeEntry)
        .filter((e): e is SportsbookFuturesEntry => e !== null),
    }))
    .filter((g) => g.entries.length > 0);

  const resolveCoachTeam = <T extends { coach: string; team: string }>(item: T): (T & { teamKey: number | null }) | null => {
    if (!item || isSyncText(item.coach) || isSyncText(item.team)) return null;
    const teamKey = teamIdForName(identity, str(item.team), item.coach, undefined);
    if (teamKey !== null && identity.syncTeamIds.has(teamKey)) return null;
    if (teamKey !== null && identity.coachByTeam.size > 0 && !identity.coachByTeam.has(teamKey)) return null;
    const coach = (teamKey !== null ? identity.coachByTeam.get(teamKey) : undefined) ?? item.coach;
    return { ...item, coach: writtenCoachName(coach) ?? coach, teamKey };
  };

  const winTotals = (Array.isArray(raw.winTotals) ? raw.winTotals : [])
    .map((w) => resolveCoachTeam(w))
    .filter((w): w is NonNullable<typeof w> => w !== null)
    .map((w) => ({ coach: w.coach, team: w.team, winTotal: w.winTotal, lean: w.lean ?? null }));

  const cfpOutlook: SportsbookCfpOutlook[] = (Array.isArray(raw.cfpOutlook) ? raw.cfpOutlook : [])
    .map((c) => resolveCoachTeam(c))
    .filter((c): c is NonNullable<typeof c> => c !== null)
    .map((c) => {
      const call = c.call === "make" || c.call === "miss" ? c.call : "bubble";
      const derived = cfpOddsForCall(call, c.teamKey !== null ? (lossesByTeam.get(c.teamKey) ?? 0) : 0);
      return {
        coach: c.coach,
        team: c.team,
        call,
        basis: str(c.basis),
        makeOddsLabel: typeof c.makeOddsLabel === "string" ? c.makeOddsLabel : derived.makeOddsLabel,
        missOddsLabel: typeof c.missOddsLabel === "string" ? c.missOddsLabel : derived.missOddsLabel,
      };
    });

  const heismanFutures = (Array.isArray(raw.heismanFutures) ? raw.heismanFutures : [])
    .filter((h) => h && !isSyncText(h.coach) && !isSyncText(h.team))
    .map((h) => {
      const teamKey = teamIdForName(identity, str(h.team), h.coach, undefined);
      const coach = (teamKey !== null ? identity.coachByTeam.get(teamKey) : undefined) ?? h.coach;
      return { ...h, coach: writtenCoachName(coach) };
    })
    .filter((h) => {
      const teamKey = teamIdForName(identity, str(h.team), h.coach, undefined);
      return teamKey === null || !identity.syncTeamIds.has(teamKey);
    });

  const playerProps = Array.isArray(raw.playerProps)
    ? raw.playerProps.filter((p) => p && !isSyncText(p.team))
    : null;

  let lockOfTheWeek = raw.lockOfTheWeek ?? null;
  if (lockOfTheWeek) {
    const known = [...current, ...lookahead].some((l) => l.gameId === lockOfTheWeek?.gameId);
    if (!known && sourceLines.length > 0) lockOfTheWeek = null;
    else lockOfTheWeek = { ...lockOfTheWeek, pick: writtenCoachName(lockOfTheWeek.pick) ?? "", reason: writtenCoachName(lockOfTheWeek.reason) ?? "" };
  }

  const fadeRaw = raw.fade ?? null;
  const fade = fadeRaw
    ? { subject: writtenCoachName(str(fadeRaw.subject)) ?? "", reason: writtenCoachName(str(fadeRaw.reason)) ?? "" }
    : null;

  return {
    board: {
      pvpHeadlineBoard: [...current, ...lookahead],
      weeklyLines: current,
      lookaheadLines: lookahead,
      pvpTeamTotals: Array.isArray(raw.pvpTeamTotals) ? raw.pvpTeamTotals : null,
      playerProps: playerProps && playerProps.length > 0 ? playerProps : null,
      nationalTitleFutures,
      conferenceTitleFutures,
      winTotals,
      cfpOutlook,
      heismanFutures,
      lockOfTheWeek,
      fade,
      celebrityAnecdote: raw.celebrityAnecdote ?? null,
      gradedReceipts: [],
      seasonRecord: raw.seasonRecord ?? { ats: "0-0-0", ou: "0-0-0" },
    },
    teamIdsByGame,
  };
}
