import { filterActiveRecords } from "@/lib/records/types";
import { cachedDisplayRead } from "@/lib/cache/displayCache";
import type { Game } from "cfb27-dynasty";
import { getLeagueConfig } from "@/bot/config";
import { isDynastySyncAccount, resolveCoachDisplayName } from "@/bot/dynastyMembers";
import { getDynastyApiClient, getDynastyStatusSnapshot } from "@/bot/dynastyStatus";
import { getWeekIndexFromApiPeriod } from "@/bot/dynastyWeekSync";
import { getMatchupPreviewStore, type MatchupPreviewMetadata } from "@/bot/store/matchupPreviewStore";
import { getRecordBookStore } from "@/bot/store/recordBookStore";
import { teamLogoSlug } from "@/bot/ui/teamLogos";
import { resolveWatchPartyWeek } from "./rules";
import { CFB_MEDIA_PERSONALITIES } from "@/lib/commentary/personalities";
import { hasSupabaseServiceCredentials } from "@/lib/supabase/service";
import { loadScheduleData, teamAccentColor, type NavMeta } from "@/lib/website/dashboardData";
import { loadSportsbookPageData } from "@/lib/website/sportsbookSources";

export interface WatchCoach {
  memberUserId: number;
  teamKey: number;
  discordUserId: string | null;
  coachName: string;
  teamName: string;
  logoSlug: string;
  accent: string;
  elo: number | null;
  record: string;
  wins: number;
  losses: number;
  apRank: number | null;
}

export interface WatchSide {
  coach: WatchCoach;
  score: number | null;
  isHome: boolean;
}

export interface WatchGame {
  gameKey: number;
  season: number;
  weekIndex: number;
  weekLabel: string;
  date: string;
  played: boolean;
  home: WatchSide;
  away: WatchSide;
  preview: MatchupPreviewMetadata | null;
  line: { spreadHome: number; overUnder: number | null; moneylineHome: string | null; moneylineAway: string | null } | null;
  headToHead: { homeWins: number; awayWins: number; ties: number } | null;
  recordStakes: string[];
  pregameNote: { personaName: string; personaHandle: string; text: string } | null;
  hasBoxScore: boolean;
}

export interface WatchLeague {
  nav: NavMeta;
  leagueId: number;
  seasonYear: number;
  currentWeekIndex: number | null;
  coaches: WatchCoach[];
  games: WatchGame[];
  apiAvailable: boolean;
}

async function safe<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch {
    return fallback;
  }
}

function isHumanSide(side: Game["home"], coachByMember: Map<number, WatchCoach>): boolean {
  if (side.user_id === -1) return false;
  if (side.user_name && isDynastySyncAccount({ user_name: side.user_name })) return false;
  return coachByMember.has(side.user_id);
}

function computeHeadToHead(games: Game[], aMember: number, bMember: number) {
  let aWins = 0;
  let bWins = 0;
  let ties = 0;
  for (const g of games) {
    if (!g.played) continue;
    const ids = [g.home.user_id, g.away.user_id];
    if (!ids.includes(aMember) || !ids.includes(bMember)) continue;
    if (g.home.score === g.away.score) ties += 1;
    else {
      const winner = g.home.score > g.away.score ? g.home.user_id : g.away.user_id;
      if (winner === aMember) aWins += 1;
      else bWins += 1;
    }
  }
  return { aWins, bWins, ties };
}

function buildPregameNote(game: Omit<WatchGame, "pregameNote">): WatchGame["pregameNote"] {
  const pool = CFB_MEDIA_PERSONALITIES;
  if (pool.length === 0) return null;
  const persona = pool[Math.abs(game.gameKey) % pool.length];
  const { home, away } = game;
  const parts: string[] = [];
  parts.push(away.coach.coachName + "'s " + away.coach.teamName + " visits " + home.coach.coachName + "'s " + home.coach.teamName + " in " + game.weekLabel + ".");
  if (home.coach.elo !== null && away.coach.elo !== null) {
    const diff = Math.round(home.coach.elo - away.coach.elo);
    if (Math.abs(diff) < 15) parts.push("The Elo ratings are nearly even, so this one could go either way.");
    else if (diff > 0) parts.push(home.coach.coachName + " brings the higher Elo rating into this one.");
    else parts.push(away.coach.coachName + " brings the higher Elo rating into this one.");
  }
  if (game.line) {
    const spread = game.line.spreadHome;
    if (spread === 0) parts.push("The sportsbook has it as a pick'em.");
    else if (spread < 0) parts.push("The sportsbook leans " + home.coach.teamName + " by " + Math.abs(spread).toFixed(1) + ".");
    else parts.push("The sportsbook leans " + away.coach.teamName + " by " + spread.toFixed(1) + ".");
  }
  return { personaName: persona.displayName, personaHandle: persona.handle, text: parts.join(" ") };
}

export async function loadWatchLeague(options: { includeDetails?: boolean } = {}): Promise<WatchLeague> {
  const includeDetails = options.includeDetails !== false;
  const schedule = await loadScheduleData();
  const snapshot = await safe(() => getDynastyStatusSnapshot({ cacheMaxAgeMs: 30_000, timeoutMs: 8_000 }), undefined);
  const leagueId = snapshot?.response.league_id ?? 0;
  const seasonYear = schedule.nav.seasonYear;
  const currentWeekIndex = snapshot ? (getWeekIndexFromApiPeriod(snapshot.response.period) ?? null) : null;

  const links = snapshot?.links ?? [];
  const coaches: WatchCoach[] = schedule.coaches
    .filter((c) => !isDynastySyncAccount({ user_name: c.coachName }) )
    .map((c) => {
      const link = links.find((l) => l.memberUserId === c.memberUserId);
      return {
        memberUserId: c.memberUserId,
        teamKey: c.teamKey,
        discordUserId: link?.discordUserId ?? null,
        coachName: resolveCoachDisplayName({ displayName: link?.displayName, userName: c.coachName }),
        teamName: c.teamName,
        logoSlug: c.logoSlug ?? teamLogoSlug(c.teamName) ?? "",
        accent: c.accentColor || teamAccentColor(c.teamName),
        elo: Number.isFinite(c.elo) ? Math.round(c.elo) : null,
        record: c.record,
        wins: c.wins,
        losses: c.losses,
        apRank: c.apRank ?? null,
      };
    });
  const coachByMember = new Map(coaches.map((c) => [c.memberUserId, c]));

  const scheduleResp = await safe(
    () => getDynastyApiClient().listSchedule({ season: seasonYear }, { timeoutMs: 8_000 }),
    undefined,
  );
  const rawGames: Game[] = scheduleResp?.data ?? [];

  const supaReady = hasSupabaseServiceCredentials();
  const pvpRaw = rawGames.filter(
    (g) => g.kind === "user_vs_user" && isHumanSide(g.home, coachByMember) && isHumanSide(g.away, coachByMember),
  );

  const previewMap = new Map<string, MatchupPreviewMetadata>();
  if (includeDetails && supaReady && pvpRaw.length > 0) {
    const weeks = Array.from(new Set(pvpRaw.map((g) => g.week)));
    const lists = await Promise.all(
      weeks.map((wk) => safe(() => getMatchupPreviewStore().listForWeek(seasonYear, wk), [])),
    );
    for (const list of lists) {
      for (const p of list) previewMap.set(p.season + ":" + p.week + ":" + p.homeTeamKey + ":" + p.awayTeamKey, p);
    }
  }

  const lineMap = new Map<string, WatchGame["line"]>();
  if (includeDetails && pvpRaw.length > 0) {
    const book = await safe(() => loadSportsbookPageData(undefined), null);
    const board = book?.board;
    if (board) {
      for (const line of [...board.pvpHeadlineBoard, ...board.weeklyLines, ...board.lookaheadLines]) {
        if (!lineMap.has(line.gameId)) {
          lineMap.set(line.gameId, {
            spreadHome: line.spreadHome,
            overUnder: line.overUnder,
            moneylineHome: line.moneylineHome,
            moneylineAway: line.moneylineAway,
          });
        }
      }
    }
  }

  const records = includeDetails && supaReady && leagueId ? await safe(() => cachedDisplayRead("records", { leagueId }, () => getRecordBookStore().listRecords(leagueId).then(filterActiveRecords)), []) : [];

  const games: WatchGame[] = pvpRaw.map((g) => {
    const homeCoach = coachByMember.get(g.home.user_id)!;
    const awayCoach = coachByMember.get(g.away.user_id)!;
    const preview =
      previewMap.get(g.season + ":" + g.week + ":" + g.home.team_key + ":" + g.away.team_key) ??
      previewMap.get(g.season + ":" + g.week + ":" + g.away.team_key + ":" + g.home.team_key) ??
      null;
    let headToHead: WatchGame["headToHead"] = null;
    if (preview?.headToHead) {
      const flipped = preview.homeTeamKey !== g.home.team_key;
      headToHead = flipped
        ? { homeWins: preview.headToHead.losses, awayWins: preview.headToHead.wins, ties: preview.headToHead.ties }
        : { homeWins: preview.headToHead.wins, awayWins: preview.headToHead.losses, ties: preview.headToHead.ties };
    } else {
      const h2h = computeHeadToHead(rawGames, homeCoach.memberUserId, awayCoach.memberUserId);
      headToHead = { homeWins: h2h.aWins, awayWins: h2h.bWins, ties: h2h.ties };
    }

    const teamKeys = new Set([g.home.team_key, g.away.team_key]);
    const memberIds = new Set([homeCoach.memberUserId, awayCoach.memberUserId]);
    const recordStakes = records
      .filter(
        (r) =>
          (r.holderTeamKey !== undefined && teamKeys.has(r.holderTeamKey)) ||
          (r.holderMemberUserId !== undefined && memberIds.has(r.holderMemberUserId)),
      )
      .slice(0, 4)
      .map((r) => {
        const holder = coaches.find(
          (c) => c.teamKey === r.holderTeamKey || c.memberUserId === r.holderMemberUserId,
        );
        return (holder ? holder.coachName + " holds " : "Record: ") + r.displayLabel + " (" + r.displayValue + ")";
      });

    const resolvedWeek = resolveWatchPartyWeek(g.displayed_week, g.week, g.season);
    const base: Omit<WatchGame, "pregameNote"> = {
      gameKey: g.key,
      season: g.season,
      weekIndex: resolvedWeek.weekIndex,
      weekLabel: resolvedWeek.weekLabel,
      date: g.date,
      played: Boolean(g.played),
      home: { coach: homeCoach, score: g.played ? g.home.score : null, isHome: true },
      away: { coach: awayCoach, score: g.played ? g.away.score : null, isHome: false },
      preview,
      line: lineMap.get(String(g.key)) ?? null,
      headToHead,
      recordStakes,
      hasBoxScore: Boolean(g.has_box_score),
    };
    return { ...base, pregameNote: g.played ? null : buildPregameNote(base) };
  });

  games.sort((a, b) => a.weekIndex - b.weekIndex || a.gameKey - b.gameKey);

  return {
    nav: schedule.nav,
    leagueId,
    seasonYear,
    currentWeekIndex,
    coaches,
    games,
    apiAvailable: rawGames.length > 0,
  };
}

export function dynastyIdForWatch(): string {
  return getLeagueConfig().dynastyId;
}
