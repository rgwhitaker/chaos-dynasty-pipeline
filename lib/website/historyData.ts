import type { Game, HistoryEntry, Member, Standing } from "cfb27-dynasty";
import { getLeagueConfig } from "@/bot/config";
import { getDynastyApiClient, getDynastyStatusSnapshot } from "@/bot/dynastyStatus";
import { getSeasonContextService } from "@/bot/seasonContext";
import { getEloStore, type EloState } from "@/bot/store/eloStore";
import { getDynastyMemberLinkStore, type DynastyMemberLink } from "@/bot/store/dynastyMemberLinks";
import { teamLogoSlug } from "@/bot/ui/teamLogos";
import type { EloCoach, EloGame } from "@/lib/elo";
import { isSeasonContextReadsEnabled } from "@/lib/season";
import { hasSupabaseServiceCredentials } from "@/lib/supabase/service";
import type { SeasonSummary } from "@/lib/season/types";
import { formatInGameWeekLabel, type RawCoachMember } from "./dashboardHelpers";
import {
  buildChampionCards,
  buildCoachRecords,
  buildCoachRegistry,
  buildCoachResolver,
  buildHistoryGames,
  buildRivalryLog,
  buildRivalryMatrix,
  buildEloSeries,
  buildUpcomingPvpGames,
  parseHistoryTab,
  replayFullEloLedger,
  resolveHistorySeasonScope,
  type CoachRecordRow,
  type EloSeries,
  type HistoryCoach,
  type HistorySeasonScope,
  type HistoryTab,
  type QueryValue,
  type RivalryLogEntry,
  type RivalryMatrix,
  type SeasonChampionCard,
  type UpcomingPvpGame,
} from "./historyHelpers";

/* Server only loader for /history. Read only: no writes and no migrations. */

export interface HistoryNavMeta {
  weekLabel: string;
  syncKind: "Light" | "Weekly";
  leagueName: string;
  seasonYear: number;
}

export interface HistoryPageData {
  nav: HistoryNavMeta;
  tab: HistoryTab;
  scope: HistorySeasonScope;
  seasonOptions: { seasonYear: number; seasonNumber: number; label: string }[];
  activeSeasonNumber: number;
  coaches: HistoryCoach[];
  records: CoachRecordRow[];
  eloSeries: EloSeries;
  champions: SeasonChampionCard[];
  matrix: RivalryMatrix;
  rivalryLog: RivalryLogEntry[];
  upcoming: (UpcomingPvpGame & { coachAName: string; coachBName: string; seasonNumber: number })[];
  completedGameCount: number;
  playedPvpCount: number;
  archivedSeasonCount: number;
  dataUnavailable: boolean;
}

export interface LoadHistoryDataInput {
  tab?: QueryValue;
  season?: QueryValue;
}

async function safe<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch {
    return fallback;
  }
}

const EMPTY_ELO_STATE: EloState = { revision: 0, syncedSeasons: [], members: [], coaches: [], games: [] };

export async function loadHistoryData(input: LoadHistoryDataInput = {}): Promise<HistoryPageData> {
  const tab = parseHistoryTab(input.tab);
  const supaReady = hasSupabaseServiceCredentials();
  const dynastyId = getLeagueConfig().dynastyId;
  let dataUnavailable = false;

  const api = await safe(async () => getDynastyApiClient(), undefined);
  const [snapshot, leagueResp, standingsResp, membersResp] = await Promise.all([
    safe(() => getDynastyStatusSnapshot({ cacheMaxAgeMs: 15_000, timeoutMs: 8_000 }), undefined),
    api ? safe(() => api.getLeague({ timeoutMs: 8_000 }), undefined) : Promise.resolve(undefined),
    api ? safe(() => api.listStandings(undefined, { timeoutMs: 8_000 }), undefined) : Promise.resolve(undefined),
    api ? safe(() => api.listMembers(undefined, { timeoutMs: 8_000 }), undefined) : Promise.resolve(undefined),
  ]);

  const league = leagueResp?.data;
  const readsEnabled = supaReady && isSeasonContextReadsEnabled();
  const [seasonCtx, seasonsRaw] = await Promise.all([
    readsEnabled
      ? safe(() => getSeasonContextService().getActiveSeasonContext(dynastyId), undefined)
      : Promise.resolve(undefined),
    readsEnabled
      ? safe(() => getSeasonContextService().listSeasons(dynastyId), [] as SeasonSummary[])
      : Promise.resolve([] as SeasonSummary[]),
  ]);

  const leagueId = seasonCtx?.leagueId ?? snapshot?.response.league_id ?? league?.league_id ?? 0;
  const seasonYear =
    seasonCtx?.seasonYear ??
    snapshot?.response.period.season ??
    league?.calendar_year ??
    league?.seasons?.[0] ??
    seasonsRaw[0]?.seasonYear ??
    0;
  const rawWeekLabel = seasonCtx?.weekLabel ?? snapshot?.periodDisplayName ?? league?.season_text ?? "Preseason Setup";
  const weekLabel = formatInGameWeekLabel(rawWeekLabel);
  const standings: Standing[] = standingsResp?.data ?? [];
  const members: (Member | RawCoachMember)[] = membersResp?.data ?? snapshot?.response.data ?? [];

  if (!snapshot && !membersResp) dataUnavailable = true;

  const [eloState, links] = await Promise.all([
    supaReady
      ? safe(() => getEloStore().load(leagueId), EMPTY_ELO_STATE)
      : Promise.resolve(EMPTY_ELO_STATE),
    supaReady
      ? safe(() => getDynastyMemberLinkStore().listForLeague(leagueId), (snapshot?.links ?? []) as DynastyMemberLink[])
      : Promise.resolve((snapshot?.links ?? []) as DynastyMemberLink[]),
  ]);

  const seasons: SeasonSummary[] = seasonsRaw.length > 0
    ? seasonsRaw
    : [{
        dynastyId,
        leagueId,
        seasonYear,
        seasonNumber: 1,
        status: "active",
        startedAt: null,
        completedAt: null,
        championTeamName: null,
        championCoachName: null,
      }];

  const scope = resolveHistorySeasonScope(input.season, seasonsRaw, seasonYear);
  const firstSeasonYear = Math.min(...seasons.map((s) => s.seasonYear), seasonYear);
  const seasonNumberByYear = new Map<number, number>();
  for (const s of seasons) seasonNumberByYear.set(s.seasonYear, s.seasonNumber);

  const scheduleYears = [...new Set([...scope.seasonYears, seasonYear])];
  const [schedules, historyResp] = await Promise.all([
    Promise.all(
      scheduleYears.map((y) =>
        api
          ? safe(async () => (await api.listSchedule({ season: y }, { timeoutMs: 8_000 })).data, [] as Game[])
          : Promise.resolve([] as Game[]),
      ),
    ),
    api
      ? safe(async () => (await api.listLeagueHistory({ since: firstSeasonYear }, { timeoutMs: 8_000 })).data, undefined)
      : Promise.resolve(undefined),
  ]);
  const history: HistoryEntry[] = (historyResp ?? []).filter((h) => h.season >= firstSeasonYear);

  const eloCoaches: EloCoach[] = eloState.coaches ?? [];
  const eloGames: EloGame[] = eloState.games ?? [];
  const replay = replayFullEloLedger({ games: eloGames, coaches: eloCoaches, kFactor: eloState.kFactor });

  const linkInputs = links.map((l) => ({
    memberUserId: l.memberUserId,
    teamKey: l.teamKey,
    displayName: l.displayName,
    discordUserId: l.discordUserId,
  }));
  const coaches = buildCoachRegistry({ members, links: linkInputs, standings, eloCoaches }).map((c) => ({
    ...c,
    teamSlug: teamLogoSlug(c.teamName) ?? c.teamSlug,
  }));
  const resolver = buildCoachResolver(coaches);

  const games = buildHistoryGames({ eloGames, schedules, standings });
  const upcomingRaw = buildUpcomingPvpGames(schedules, resolver);
  const nameOf = (id: number) => resolver.byMember.get(id)?.coachName ?? "Coach";

  const records = buildCoachRecords({
    coaches,
    games,
    history,
    eloHistory: replay.history,
    eloCoaches,
    seasonYears: scope.seasonYears,
    resolver,
  });
  const eloSeries = buildEloSeries({
    coaches,
    eloHistory: replay.history,
    eloCoaches,
    resolver,
    seasonYears: scope.seasonYears,
    seasonNumberByYear,
    firstSeasonYear,
  });
  const champions = buildChampionCards({
    seasons,
    activeSeasonYear: seasonYear,
    history,
    games,
    resolver,
    seasonYears: scope.seasonYears,
  });
  const matrix = buildRivalryMatrix({ coaches, games, resolver, seasonYears: scope.seasonYears, upcoming: upcomingRaw });
  const rivalryLog = buildRivalryLog({
    games,
    resolver,
    seasonYears: scope.seasonYears,
    eloHistory: replay.history,
    seasonNumberByYear,
    firstSeasonYear,
  });

  const scopedGames = games.filter((g) => scope.seasonYears.includes(g.season));
  const syncKind: "Light" | "Weekly" = (league?.seasons?.length ?? 0) > 0 ? "Weekly" : "Light";

  return {
    nav: {
      weekLabel,
      syncKind,
      leagueName: league?.name ?? "Chaos Dynasty",
      seasonYear,
    },
    tab,
    scope,
    seasonOptions: [...seasons]
      .sort((a, b) => b.seasonYear - a.seasonYear)
      .map((s) => ({
        seasonYear: s.seasonYear,
        seasonNumber: s.seasonNumber,
        label: "Season " + s.seasonNumber + " (" + s.seasonYear + ")",
      })),
    activeSeasonNumber: seasonNumberByYear.get(seasonYear) ?? 1,
    coaches,
    records,
    eloSeries,
    champions,
    matrix,
    rivalryLog,
    upcoming: upcomingRaw
      .filter((u) => scope.seasonYears.includes(u.season))
      .map((u) => ({
        ...u,
        coachAName: nameOf(u.coachA),
        coachBName: nameOf(u.coachB),
        seasonNumber: seasonNumberByYear.get(u.season) ?? 1,
      })),
    completedGameCount: scopedGames.length,
    playedPvpCount: rivalryLog.length,
    archivedSeasonCount: seasons.filter((s) => s.status !== "active").length,
    dataUnavailable: dataUnavailable || coaches.length === 0,
  };
}
