import { filterActiveRecords } from "@/lib/records/types";
import { cache } from "react";
import { getOrLoad } from "./periodCache";
import { cachedDisplayRead } from "@/lib/cache/displayCache";
import type {
  Game,
  League,
  Recruit,
  RecruitingClass,
  RosterPlayer,
  Standing,
} from "cfb27-dynasty";
import { getLeagueConfig } from "@/bot/config";
import { getDynastyApiClient, getDynastyStatusSnapshot } from "@/bot/dynastyStatus";
import { getSeasonContextService } from "@/bot/seasonContext";
import { isSeasonContextReadsEnabled } from "@/lib/season";
import { getApiPeriodKey } from "@/bot/dynastyWeekSync";
import { resolveEffectiveDeadline } from "@/bot/effectiveDeadline";
import { getBlitzRoomStore } from "@/bot/store/blitzRoomStore";
import { getDynastyAdvanceStore } from "@/bot/store/dynastyAdvanceStore";
import { getEloStore } from "@/bot/store/eloStore";
import { getMatchupPreviewStore, type MatchupPreviewMetadata } from "@/bot/store/matchupPreviewStore";
import { getNewsletterEditionStore, type NewsletterEdition } from "@/bot/store/newsletterEditionStore";
import { getReadyStore } from "@/bot/store/readyStore";
import { getRecordBookStore } from "@/bot/store/recordBookStore";
import { getRecruitingNewsStore, type RecruitingNewsState } from "@/bot/store/recruitingNewsStore";
import { teamLogoSlug } from "@/bot/ui/teamLogos";
import type { BlitzEpisodeRow } from "@/lib/blitzRoom/types";
import type { EloHistoryEntry } from "@/lib/elo";
import type { LeagueRecordEventRow, LeagueRecordRow } from "@/lib/records/types";
import { getSupabaseServiceClient, hasSupabaseServiceCredentials } from "@/lib/supabase/service";
import { parseSeasonScopeParam } from "@/lib/season/scope";
import type { SeasonSummary } from "@/lib/season/types";
import {
  buildCoachNameAliases,
  buildXpostFeedItems,
  buildXpostSeasonOptions,
  emptyXpostFeedCopy,
  loadXpostFeedRows,
  resolveXpostSeasonScope,
  type XpostFeedData,
  type XpostFeedQueryClient,
} from "./xpostFeed";
import { getWeekName } from "@/lib/weekSchedule";
import {
  buildCoachPowerRows,
  buildDataFeedStatuses,
  formatEtDeadline,
  formatEtTimestamp,
  formatInGameWeekLabel,
  isSyncAccount,
  teamAccentColor,
  type CoachPowerRow,
  type DataFeedStatus,
} from "./dashboardHelpers";

import {
  buildHeadToHeadMatrix,
  type H2hCell,
  type RawH2hGame,
} from "./compareHelpers";

export * from "./dashboardHelpers";
export * from "./compareHelpers";

export const BLITZ_COVER_URL =
  "https://lgggkmoxyivodsbztcvm.supabase.co/storage/v1/object/public/chaos-blitz-room-episodes/assets/cbr-cover.png";

export interface NavMeta {
  weekLabel: string;
  syncKind: "Light" | "Weekly";
  leagueName: string;
  seasonYear: number;
}

export interface AdvanceClockInfo {
  leagueName: string;
  seasonYear: number;
  weekLabel: string;
  nextWeekLabel: string;
  deadlineText?: string;
  deadlinePaused: boolean;
  deadlineSource: "commissioner" | "early_advance" | "calendar" | "none";
  readyCount: number;
  totalCoaches: number;
  notReadyNames: string[];
}

export interface DashboardPageData {
  nav: NavMeta;
  clock: AdvanceClockInfo;
  coaches: CoachPowerRow[];
  latestEpisode?: BlitzEpisodeRow;
  latestNewsletter?: NewsletterEdition;
  recentRecords: LeagueRecordRow[];
  recentRecordEvents: LeagueRecordEventRow[];
  lastSyncAtText?: string;
  syncKind: "Light" | "Weekly";
  feeds: DataFeedStatus[];
  apiAvailable: boolean;
  xpostFeed: XpostFeedData;
}

export interface StandingsPageData {
  nav: NavMeta;
  coaches: CoachPowerRow[];
  conferences: string[];
  topElo: number;
  highestApCoach?: CoachPowerRow;
  biggestRiser?: { coachName: string; teamName: string; delta: number; logoSlug?: string };
  avgOverall: number;
  highestOvrCoach?: CoachPowerRow;
  eloHistory: EloHistoryEntry[];
  hasPlayedGames: boolean;
}

export interface ScheduleGameItem {
  key: number;
  season: number;
  weekLabel: string;
  played: boolean;
  isUserVsUser: boolean;
  isRanked: boolean;
  homeTeam: string;
  homeCoach?: string;
  homeLogoSlug?: string;
  homeAccent: string;
  homeRank?: number;
  homeScore?: number;
  awayTeam: string;
  awayCoach?: string;
  awayLogoSlug?: string;
  awayAccent: string;
  awayRank?: number;
  awayScore?: number;
  preview?: MatchupPreviewMetadata;
}

export interface SchedulePageData {
  nav: NavMeta;
  coaches: CoachPowerRow[];
  games: ScheduleGameItem[];
  weeks: string[];
  synced: boolean;
}

export interface RosterPlayerItem {
  playerKey: number;
  teamName: string;
  coachName: string;
  teamLogoSlug?: string;
  name: string;
  jersey: number;
  position: string;
  archetype: string;
  overall: number;
  classYear: string;
  redshirted: boolean;
  devTrait: string;
}

export interface RecruitingClassItem {
  rank: number;
  conferenceRank: number;
  teamKey: number;
  teamName: string;
  coachName?: string;
  logoSlug?: string;
  accentColor: string;
  conference: string;
  points: number;
  totalCommits: number;
  fiveStars: number;
  fourStars: number;
  threeStars: number;
  isUserTeam: boolean;
}

export interface RecruitWireItem {
  prospectKey: number;
  name: string;
  position: string;
  stars: number;
  nationalRank: number;
  stage: string;
  schoolName?: string;
  schoolLogoSlug?: string;
  transfer: boolean;
}

export interface RecruitingPageData {
  nav: NavMeta;
  classes: RecruitingClassItem[];
  recruits: RecruitWireItem[];
  newsState?: RecruitingNewsState;
  synced: boolean;
}

export interface RecordsPageData {
  nav: NavMeta;
  records: LeagueRecordRow[];
  recentEvents: LeagueRecordEventRow[];
}

async function safe<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch {
    return fallback;
  }
}

interface CoreLeagueBundle {
  league?: League;
  leagueId: number;
  seasonYear: number;
  weekLabel: string;
  nextWeekLabel: string;
  periodKey?: string;
  coaches: CoachPowerRow[];
  standings: Standing[];
  eloHistory: EloHistoryEntry[];
  lastSyncAtText?: string;
  syncKind: "Light" | "Weekly";
  deadlineText?: string;
  deadlinePaused: boolean;
  deadlineSource: "commissioner" | "early_advance" | "calendar" | "none";
  apiAvailable: boolean;
}

/** Per request status snapshot shared by the core bundle and the X post feed. */
export const loadStatusSnapshot = cache(() =>
  getDynastyStatusSnapshot({ cacheMaxAgeMs: 15_000, timeoutMs: 8_000 }),
);

const loadCoreLeagueBundle = cache(async function loadCoreLeagueBundle(): Promise<CoreLeagueBundle> {
  const supaReady = hasSupabaseServiceCredentials();
  const [snapshot, leagueResp, standingsResp, seasonCtx] = await Promise.all([
    safe(() => loadStatusSnapshot(), undefined),
    safe(() => getDynastyApiClient().getLeague({ timeoutMs: 8_000 }), undefined),
    safe(() => getDynastyApiClient().listStandings(undefined, { timeoutMs: 8_000 }), undefined),
    supaReady && isSeasonContextReadsEnabled()
      ? safe(() => getSeasonContextService().getActiveSeasonContext(getLeagueConfig().dynastyId), undefined)
      : Promise.resolve(undefined),
  ]);

  const league = leagueResp?.data;
  const leagueId = seasonCtx?.leagueId ?? snapshot?.response.league_id ?? league?.league_id ?? 0;
  const seasonYear =
    seasonCtx?.seasonYear ??
    snapshot?.response.period.season ??
    league?.calendar_year ??
    league?.seasons?.[0] ??
    0;
  const rawWeekLabel = seasonCtx?.weekLabel ?? snapshot?.periodDisplayName ?? league?.season_text ?? "Preseason Setup";
  const weekLabel = formatInGameWeekLabel(rawWeekLabel);
  const periodKey = snapshot ? getApiPeriodKey(snapshot.response) : undefined;
  const standings = standingsResp?.data ?? [];
  const [eloData, declarations, weekState] = await Promise.all([
    supaReady ? safe(() => getEloStore().loadRankings(leagueId), undefined) : Promise.resolve(undefined),
    supaReady && periodKey
      ? safe(() => getDynastyAdvanceStore().listDeclarations(leagueId, periodKey), [])
      : Promise.resolve([]),
    supaReady ? safe(() => getReadyStore().getWeekState(), undefined) : Promise.resolve(undefined),
  ]);

  // Compute Elo map + latest delta per playerKey
  const latestDeltaByPlayer = new Map<string, number>();
  const eloHistory = eloData?.history ?? [];
  for (const h of eloHistory) {
    latestDeltaByPlayer.set(h.playerKey, h.ratingAfter - h.ratingBefore);
  }
  const eloByDiscordId = new Map<string, { rating: number; delta: number }>();
  for (const r of eloData?.ratings ?? []) {
    if (r.discordUserId) {
      eloByDiscordId.set(r.discordUserId, {
        rating: r.rating,
        delta: latestDeltaByPlayer.get(r.playerKey) ?? 0,
      });
    }
  }

  const discordReadyIds = new Set(declarations.map((d) => d.memberUserId));
  const coaches = snapshot
    ? buildCoachPowerRows({
        members: snapshot.response.data,
        links: snapshot.links,
        standings,
        eloByDiscordId,
        discordReadyMemberIds: discordReadyIds,
        resolveLogoSlug: teamLogoSlug,
      })
    : [];

  let deadlineText: string | undefined;
  let deadlinePaused = false;
  let deadlineSource: "commissioner" | "early_advance" | "calendar" | "none" = "none";
  if (weekState) {
    const eff = resolveEffectiveDeadline({ week: weekState });
    if (eff.kind === "paused") {
      deadlinePaused = true;
      deadlineSource = "commissioner";
    } else if (eff.kind === "deadline") {
      deadlineText = formatEtDeadline(eff.iso);
      deadlineSource = eff.source;
    }
  }

  const nextWeekLabel =
    weekLabel === "Preseason Setup"
      ? "Week 0"
      : weekState
        ? formatInGameWeekLabel(getWeekName(weekState.weekNumber + 1))
        : "Next Week";

  const syncKind: "Light" | "Weekly" = (league?.seasons?.length ?? 0) > 0 ? "Weekly" : "Light";

  return {
    league,
    leagueId,
    seasonYear,
    weekLabel,
    nextWeekLabel,
    periodKey,
    coaches,
    standings,
    eloHistory,
    lastSyncAtText: formatEtTimestamp(league?.last_sync_at ?? snapshot?.pulledAt),
    syncKind,
    deadlineText,
    deadlinePaused,
    deadlineSource,
    apiAvailable: Boolean(snapshot || league),
  };
});

/** Period key for the in process cache, read from the per request core bundle. */
export async function loadCurrentPeriodKey(): Promise<string | undefined> {
  const core = await loadCoreLeagueBundle();
  return core.periodKey;
}

export async function loadNavMeta(): Promise<NavMeta> {
  const core = await loadCoreLeagueBundle();
  return {
    weekLabel: core.weekLabel,
    syncKind: core.syncKind,
    leagueName: core.league?.name ?? "ChaosTwo",
    seasonYear: core.seasonYear,
  };
}

async function loadXpostFeedForDashboard(
  core: CoreLeagueBundle,
  seasonParam: string | undefined,
): Promise<XpostFeedData> {
  const supaReady = hasSupabaseServiceCredentials();
  const [seasons, snapshot] = await Promise.all([
    supaReady
      ? safe(() => getSeasonContextService().listSeasons(getLeagueConfig().dynastyId), [] as SeasonSummary[])
      : Promise.resolve([] as SeasonSummary[]),
    supaReady
      ? safe(() => loadStatusSnapshot(), undefined)
      : Promise.resolve(undefined),
  ]);
  const parsed = parseSeasonScopeParam(seasonParam, seasons);
  const rawParam = (seasonParam ?? "").trim();
  const explicitYearFallback =
    parsed.scope.mode === "active" && /^\d{4}$/.test(rawParam) && seasons.length === 0
      ? Number(rawParam)
      : undefined;
  const resolved = resolveXpostSeasonScope({
    scope: parsed.scope,
    activeSeasonYear: core.seasonYear,
    seasons,
    explicitYearFallback,
  });

  let items: XpostFeedData["items"] = [];
  if (supaReady) {
    const rows = await safe(
      () =>
        loadXpostFeedRows(getSupabaseServiceClient() as unknown as XpostFeedQueryClient, {
          leagueId: core.leagueId,
          seasonYears: resolved.seasonYears,
        }),
      { blitzRows: [], recordBookRows: [], rumorMillRows: [] },
    );
    const aliases = buildCoachNameAliases(snapshot?.response.data ?? [], snapshot?.links ?? []);
    items = buildXpostFeedItems({
      blitzRows: rows.blitzRows,
      recordBookRows: rows.recordBookRows,
      rumorMillRows: rows.rumorMillRows ?? [],
      aliases,
      seasonYears: resolved.seasonYears,
    });
  }
  const empty = emptyXpostFeedCopy(resolved);
  return {
    items,
    scopeMode: resolved.mode,
    scopeLabel: resolved.label,
    seasonOptions: buildXpostSeasonOptions(seasons, resolved, core.seasonYear),
    allTimeHref: "/?season=all",
    allTimeSelected: resolved.mode === "all_time",
    activeHref: "/",
    emptyTitle: empty.title,
    emptyDetail: empty.detail,
  };
}

export interface LoadDashboardDataOptions {
  /** Raw ?season= query value: undefined (active), a 4 digit season year, or "all". */
  seasonParam?: string;
  /** Skip the X post feed so the home shell can stream it separately. */
  deferXpostFeed?: boolean;
}

const EMPTY_XPOST_FEED: XpostFeedData = {
  items: [],
  scopeMode: "active",
  scopeLabel: "",
  seasonOptions: [],
  allTimeHref: "/?season=all",
  allTimeSelected: false,
  activeHref: "/",
  emptyTitle: "",
  emptyDetail: "",
};

/** X post feed for the home page, loaded on its own so it can stream in. */
export async function loadHomeXpostFeed(seasonParam: string | undefined): Promise<XpostFeedData> {
  const core = await loadCoreLeagueBundle();
  return loadXpostFeedForDashboard(core, seasonParam);
}

interface FeedBadgeFlags {
  hasSchedule: boolean;
  hasRosters: boolean;
  hasRecruits: boolean;
  scheduleOk: boolean;
  rostersOk: boolean;
  recruitsOk: boolean;
}

async function loadFeedBadgeFlags(seasonYear: number): Promise<FeedBadgeFlags> {
  const [scheduleCheck, rostersCheck, recruitsCheck] = await Promise.all([
    getDynastyApiClient().listSchedule({ season: seasonYear }, { timeoutMs: 4_000 }).then(
      (r) => ({ ok: true, n: r?.data?.length ?? 0 }),
      () => ({ ok: false, n: 0 }),
    ),
    getDynastyApiClient().listRosters({ scope: "user" }, { timeoutMs: 4_000 }).then(
      (r) => ({ ok: true, n: r?.data?.length ?? 0 }),
      () => ({ ok: false, n: 0 }),
    ),
    getDynastyApiClient().listRecruitingClasses(undefined, { timeoutMs: 4_000 }).then(
      (r) => ({ ok: true, n: r?.data?.length ?? 0 }),
      () => ({ ok: false, n: 0 }),
    ),
  ]);
  return {
    hasSchedule: scheduleCheck.n > 0,
    hasRosters: rostersCheck.n > 0,
    hasRecruits: recruitsCheck.n > 0,
    scheduleOk: scheduleCheck.ok,
    rostersOk: rostersCheck.ok,
    recruitsOk: recruitsCheck.ok,
  };
}

export async function loadDashboardData(
  options: LoadDashboardDataOptions = {},
): Promise<DashboardPageData> {
  const core = await loadCoreLeagueBundle();
  const supaReady = hasSupabaseServiceCredentials();

  const [episodes, latestNewsletter, records, recordEvents, feedFlags, xpostFeed] =
    await Promise.all([
      supaReady
        ? safe(() => getBlitzRoomStore().listDeliveredEpisodeSummaries({ limit: 1 }), [])
        : Promise.resolve([]),
      supaReady
        ? safe(() => cachedDisplayRead("latestNewsletter", { leagueId: core.leagueId }, () => getNewsletterEditionStore().getLatestPublished(core.leagueId)), undefined)
        : Promise.resolve(undefined),
      supaReady
        ? safe(() => cachedDisplayRead("records", { leagueId: core.leagueId }, () => getRecordBookStore().listRecords(core.leagueId).then(filterActiveRecords)), [])
        : Promise.resolve([]),
      supaReady
        ? safe(() => cachedDisplayRead("recentRecordEvents", { leagueId: core.leagueId, limit: 5 }, () => getRecordBookStore().listRecentEvents(core.leagueId, 5).then(filterActiveRecords)), [])
        : Promise.resolve([]),
      getOrLoad("feedBadges", core.periodKey, () => loadFeedBadgeFlags(core.seasonYear), (f) => !(f.scheduleOk && f.rostersOk && f.recruitsOk)),
      options.deferXpostFeed
        ? Promise.resolve(null)
        : loadXpostFeedForDashboard(core, options.seasonParam),
    ]);

  const readyCount = core.coaches.filter((c) => c.readyStatus === "ready").length;
  const notReadyNames = core.coaches
    .filter((c) => c.readyStatus !== "ready")
    .map((c) => c.coachName);

  const hasRosters = feedFlags.value.hasRosters;
  const hasSchedule = feedFlags.value.hasSchedule;
  const hasRecruits = feedFlags.value.hasRecruits;
  const syncKind: "Light" | "Weekly" = hasRosters || hasSchedule || hasRecruits ? "Weekly" : core.syncKind;

  const nav: NavMeta = {
    weekLabel: core.weekLabel,
    syncKind,
    leagueName: core.league?.name ?? "ChaosTwo",
    seasonYear: core.seasonYear,
  };

  return {
    nav,
    clock: {
      leagueName: nav.leagueName,
      seasonYear: core.seasonYear,
      weekLabel: core.weekLabel,
      nextWeekLabel: core.nextWeekLabel,
      deadlineText: core.deadlineText,
      deadlinePaused: core.deadlinePaused,
      deadlineSource: core.deadlineSource,
      readyCount,
      totalCoaches: core.coaches.length,
      notReadyNames,
    },
    coaches: core.coaches,
    latestEpisode: episodes[0],
    latestNewsletter,
    recentRecords: records.slice(0, 4),
    recentRecordEvents: recordEvents,
    lastSyncAtText: core.lastSyncAtText,
    syncKind,
    feeds: buildDataFeedStatuses({
      hasLeague: Boolean(core.league),
      hasStandings: core.standings.length > 0,
      hasElo: core.coaches.length > 0,
      hasReady: core.coaches.length > 0,
      hasBlitzRoom: episodes.length > 0,
      hasRosters,
      hasSchedule,
      hasRecruits,
      hasRecords: records.length > 0,
    }),
    apiAvailable: core.apiAvailable,
    xpostFeed: xpostFeed ?? EMPTY_XPOST_FEED,
  };
}

export async function loadStandingsData(): Promise<StandingsPageData> {
  const core = await loadCoreLeagueBundle();
  const conferences = Array.from(new Set(core.coaches.map((c) => c.conference))).sort();
  const topElo = core.coaches.length > 0 ? Math.max(...core.coaches.map((c) => c.elo)) : 1500;
  const highestApCoach = [...core.coaches]
    .filter((c) => typeof c.apRank === "number")
    .sort((a, b) => (a.apRank ?? 999) - (b.apRank ?? 999))[0];
  const ovrCoaches = core.coaches.filter((c) => typeof c.overall === "number");
  const avgOverall =
    ovrCoaches.length > 0
      ? Number(
          (ovrCoaches.reduce((sum, c) => sum + (c.overall ?? 0), 0) / ovrCoaches.length).toFixed(1),
        )
      : 0;
  const highestOvrCoach = [...ovrCoaches].sort((a, b) => (b.overall ?? 0) - (a.overall ?? 0))[0];
  const riser = [...core.coaches]
    .filter((c) => c.eloDelta > 0)
    .sort((a, b) => b.eloDelta - a.eloDelta)[0];

  return {
    nav: {
      weekLabel: core.weekLabel,
      syncKind: core.syncKind,
      leagueName: core.league?.name ?? "ChaosTwo",
      seasonYear: core.seasonYear,
    },
    coaches: core.coaches,
    conferences,
    topElo,
    highestApCoach,
    biggestRiser: riser
      ? {
          coachName: riser.coachName,
          teamName: riser.teamName,
          delta: riser.eloDelta,
          logoSlug: riser.logoSlug,
        }
      : undefined,
    avgOverall,
    highestOvrCoach,
    eloHistory: core.eloHistory,
    hasPlayedGames: core.coaches.some((c) => c.wins + c.losses > 0) || core.eloHistory.length > 0,
  };
}

interface ScheduleListResult {
  rawCount: number;
  ok: boolean;
  games: ScheduleGameItem[];
  weeks: string[];
}

async function loadScheduleList(core: CoreLeagueBundle): Promise<ScheduleListResult> {
  const coachByTeamKey = new Map(core.coaches.map((c) => [c.teamKey, c]));
  const coachByMemberId = new Map(core.coaches.map((c) => [c.memberUserId, c]));

  let scheduleOk = true;
  const scheduleResp = await getDynastyApiClient()
    .listSchedule({ season: core.seasonYear }, { timeoutMs: 6_000 })
    .catch(() => {
      scheduleOk = false;
      return undefined;
    });
  const rawGames: Game[] = scheduleResp?.data ?? [];

  const supaReady = hasSupabaseServiceCredentials();
  const previewMap = new Map<string, MatchupPreviewMetadata>();
  if (supaReady && rawGames.length > 0) {
    const distinctWeeks = Array.from(new Set(rawGames.map((g) => g.week))).slice(0, 4);
    const lists = await Promise.all(
      distinctWeeks.map((wk) =>
        safe(() => getMatchupPreviewStore().listForWeek(core.seasonYear, wk), []),
      ),
    );
    for (const list of lists) {
      for (const p of list) {
        previewMap.set(`${p.season}:${p.week}:${p.homeTeamKey}:${p.awayTeamKey}`, p);
      }
    }
  }

  const games: ScheduleGameItem[] = rawGames
    .filter((g) => !isSyncAccount(g.home.user_name) && !isSyncAccount(g.away.user_name))
    .filter((g) => coachByTeamKey.has(g.home.team_key) || coachByTeamKey.has(g.away.team_key))
    .map((g) => {
      const homeCoach = coachByMemberId.get(g.home.user_id) ?? coachByTeamKey.get(g.home.team_key);
      const awayCoach = coachByMemberId.get(g.away.user_id) ?? coachByTeamKey.get(g.away.team_key);
      const homeRank = g.home.rank_at_game && g.home.rank_at_game <= 25 ? g.home.rank_at_game : homeCoach?.apRank;
      const awayRank = g.away.rank_at_game && g.away.rank_at_game <= 25 ? g.away.rank_at_game : awayCoach?.apRank;
      return {
        key: g.key,
        season: g.season,
        weekLabel: formatInGameWeekLabel(g.displayed_week || `Week ${g.week}`),
        played: g.played,
        isUserVsUser: Boolean(homeCoach && awayCoach),
        isRanked: Boolean(homeRank || awayRank),
        homeTeam: g.home.team,
        homeCoach: homeCoach?.coachName,
        homeLogoSlug: teamLogoSlug(g.home.team),
        homeAccent: teamAccentColor(g.home.team),
        homeRank,
        homeScore: g.played ? g.home.score : undefined,
        awayTeam: g.away.team,
        awayCoach: awayCoach?.coachName,
        awayLogoSlug: teamLogoSlug(g.away.team),
        awayAccent: teamAccentColor(g.away.team),
        awayRank,
        awayScore: g.played ? g.away.score : undefined,
        preview: previewMap.get(`${g.season}:${g.week}:${g.home.team_key}:${g.away.team_key}`),
      };
    });

  const weeks = Array.from(new Set(games.map((g) => g.weekLabel)));
  return { rawCount: rawGames.length, ok: scheduleOk, games, weeks };
}

const loadScheduleDataCached = cache(async function loadScheduleData(): Promise<SchedulePageData> {
  const core = await loadCoreLeagueBundle();
  const cached = await getOrLoad(
    "schedule",
    core.periodKey,
    () => loadScheduleList(core),
    (result) => !result.ok,
  );
  const list = cached.value;

  return {
    nav: {
      weekLabel: core.weekLabel,
      syncKind: list.rawCount > 0 ? "Weekly" : core.syncKind,
      leagueName: core.league?.name ?? "ChaosTwo",
      seasonYear: core.seasonYear,
    },
    coaches: core.coaches,
    games: list.games,
    weeks: list.weeks,
    synced: list.rawCount > 0,
  };
});

export async function loadScheduleData(): Promise<SchedulePageData> {
  return loadScheduleDataCached();
}

/** Slim schedule rows for the home My Team strip, which only matches the current week by team name. */
export interface MyTeamScheduleGame {
  weekLabel: string;
  homeTeam: string;
  awayTeam: string;
}

export async function loadMyTeamScheduleGames(): Promise<MyTeamScheduleGame[]> {
  const schedule = await loadScheduleData();
  return schedule.games.map((g) => ({ weekLabel: g.weekLabel, homeTeam: g.homeTeam, awayTeam: g.awayTeam }));
}

export interface RostersPageData {
  nav: NavMeta;
  coaches: CoachPowerRow[];
  players: RosterPlayerItem[];
  synced: boolean;
  /** True when roster data could not be loaded and no cached value exists for this period. */
  loadFailed?: boolean;
  /** True when the live roster call failed and the last good value for this period is shown. */
  stale?: boolean;
}

export async function loadRostersData(): Promise<RostersPageData> {
  const rostersPromise = getDynastyApiClient()
    .listRosters({ scope: "user" }, { timeoutMs: 7_000 })
    .then(
      (resp) => ({ ok: true, data: resp?.data ?? [] }),
      () => ({ ok: false, data: [] as RosterPlayer[] }),
    );
  const core = await loadCoreLeagueBundle();
  const cached = await getOrLoad(
    "rosters",
    core.periodKey,
    async () => {
      const coachByTeamKey = new Map(core.coaches.map((c) => [c.teamKey, c]));
      const resp = await rostersPromise;
      const rawPlayers: RosterPlayer[] = resp.data;
      const players: RosterPlayerItem[] = rawPlayers
        .filter((p) => coachByTeamKey.has(p.team_key))
        .map((p) => {
          const coach = coachByTeamKey.get(p.team_key)!;
          return {
            playerKey: p.player_key,
            teamName: coach.teamName,
            coachName: coach.coachName,
            teamLogoSlug: coach.logoSlug,
            name: p.name,
            jersey: p.jersey,
            position: p.position,
            archetype: p.archetype,
            overall: p.overall,
            classYear: p.class_year,
            redshirted: p.redshirted,
            devTrait: p.dev_trait,
          };
        })
        .sort((a, b) => b.overall - a.overall || a.name.localeCompare(b.name));
      return { ok: resp.ok, rawCount: rawPlayers.length, players };
    },
    (result) => !result.ok,
  );
  const list = cached.value;
  const loadFailed = !list.ok && !cached.stale;

  return {
    nav: {
      weekLabel: core.weekLabel,
      syncKind: list.rawCount > 0 ? "Weekly" : core.syncKind,
      leagueName: core.league?.name ?? "ChaosTwo",
      seasonYear: core.seasonYear,
    },
    coaches: core.coaches,
    players: list.players,
    synced: list.rawCount > 0,
    loadFailed,
    stale: cached.stale,
  };
}

export async function loadRecruitingData(): Promise<RecruitingPageData> {
  const core = await loadCoreLeagueBundle();
  const coachByTeamKey = new Map(core.coaches.map((c) => [c.teamKey, c]));
  const coachByTeamName = new Map(core.coaches.map((c) => [c.teamName.trim().toLowerCase(), c]));
  const supaReady = hasSupabaseServiceCredentials();

  const [classesResp, recruitsResp, newsState] = await Promise.all([
    safe(() => getDynastyApiClient().listRecruitingClasses(undefined, { timeoutMs: 6_000 }), undefined),
    safe(() => getDynastyApiClient().listRecruits(undefined, { timeoutMs: 6_000 }), undefined),
    supaReady
      ? safe(() => getRecruitingNewsStore().load(core.leagueId, core.seasonYear), undefined)
      : Promise.resolve(undefined),
  ]);

  const rawClasses: RecruitingClass[] = classesResp?.data ?? [];
  const rawRecruits: Recruit[] = recruitsResp?.data ?? [];

  const classes: RecruitingClassItem[] = rawClasses
    .filter((rc) => rc.user_team || coachByTeamKey.has(rc.team_key))
    .map((rc) => {
      const coach = coachByTeamKey.get(rc.team_key);
      return {
        rank: rc.rank,
        conferenceRank: rc.conference_rank,
        teamKey: rc.team_key,
        teamName: rc.name,
        coachName: coach?.coachName,
        logoSlug: teamLogoSlug(rc.name),
        accentColor: teamAccentColor(rc.name),
        conference: rc.conference,
        points: rc.points,
        totalCommits: rc.commits.total,
        fiveStars: rc.commits.five_star,
        fourStars: rc.commits.four_star,
        threeStars: rc.commits.three_star,
        isUserTeam: Boolean(coach || rc.user_team),
      };
    })
    .sort((a, b) => a.rank - b.rank);

  const recruits: RecruitWireItem[] = rawRecruits
    .filter((r) => r.committed && r.school && (coachByTeamKey.has(r.school.team_id) || coachByTeamName.has(r.school.name.trim().toLowerCase())))
    .slice(0, 30)
    .map((r) => ({
      prospectKey: r.prospect_key,
      name: r.name,
      position: r.position,
      stars: r.stars,
      nationalRank: r.national_rank,
      stage: r.stage,
      schoolName: r.school?.name,
      schoolLogoSlug: r.school?.name ? teamLogoSlug(r.school.name) : undefined,
      transfer: r.transfer,
    }));

  return {
    nav: {
      weekLabel: core.weekLabel,
      syncKind: rawClasses.length > 0 ? "Weekly" : core.syncKind,
      leagueName: core.league?.name ?? "ChaosTwo",
      seasonYear: core.seasonYear,
    },
    classes,
    recruits,
    newsState,
    synced: rawClasses.length > 0 || rawRecruits.length > 0,
  };
}

export async function loadRecordsData(): Promise<RecordsPageData> {
  const core = await loadCoreLeagueBundle();
  const supaReady = hasSupabaseServiceCredentials();
  const [records, recentEvents] = await Promise.all([
    supaReady ? safe(() => cachedDisplayRead("records", { leagueId: core.leagueId }, () => getRecordBookStore().listRecords(core.leagueId).then(filterActiveRecords)), []) : Promise.resolve([]),
    supaReady
      ? safe(() => cachedDisplayRead("recentRecordEvents", { leagueId: core.leagueId, limit: 15 }, () => getRecordBookStore().listRecentEvents(core.leagueId, 15).then(filterActiveRecords)), [])
      : Promise.resolve([]),
  ]);

  return {
    nav: {
      weekLabel: core.weekLabel,
      syncKind: core.syncKind,
      leagueName: core.league?.name ?? "ChaosTwo",
      seasonYear: core.seasonYear,
    },
    records,
    recentEvents,
  };
}

export interface TeamDetailPageData {
  nav: NavMeta;
  coach: CoachPowerRow;
  games: ScheduleGameItem[];
  scheduleSynced: boolean;
  players: RosterPlayerItem[];
  rosterSynced: boolean;
  recruitingClass?: RecruitingClassItem;
  recruits: RecruitWireItem[];
  recruitingSynced: boolean;
  records: LeagueRecordRow[];
  h2hOpponents: Array<{ other: CoachPowerRow; wins: number; losses: number; ties: number }>;
}

export interface NewsletterArchivePageData {
  nav: NavMeta;
  editions: NewsletterEdition[];
}

export async function loadTeamDetailData(rawSlug: string): Promise<TeamDetailPageData | null> {
  const normalizedSlug = rawSlug.trim().toLowerCase() === "miami-fl"
    ? "miami"
    : rawSlug.trim().toLowerCase();
  if (!normalizedSlug || normalizedSlug === "pc-sync-01") return null;

  const core = await loadCoreLeagueBundle();
  const coach = core.coaches.find(
    (c) => c.teamSlug === normalizedSlug || c.logoSlug === normalizedSlug,
  );
  if (!coach) return null;

  const supaReady = hasSupabaseServiceCredentials();
  const coachByTeamKey = new Map(core.coaches.map((c) => [c.teamKey, c]));
  const coachByMemberId = new Map(core.coaches.map((c) => [c.memberUserId, c]));

  const [scheduleResp, rostersResp, classesResp, recruitsResp, allRecords, eloState] = await Promise.all([
    safe(() => getDynastyApiClient().listSchedule({ season: core.seasonYear }, { timeoutMs: 5_000 }), undefined),
    safe(() => getDynastyApiClient().listRosters({ scope: "user" }, { timeoutMs: 5_000 }), undefined),
    safe(() => getDynastyApiClient().listRecruitingClasses(undefined, { timeoutMs: 5_000 }), undefined),
    safe(() => getDynastyApiClient().listRecruits(undefined, { timeoutMs: 5_000 }), undefined),
    supaReady ? safe(() => cachedDisplayRead("records", { leagueId: core.leagueId }, () => getRecordBookStore().listRecords(core.leagueId).then(filterActiveRecords)), []) : Promise.resolve([]),
    supaReady ? safe(() => getEloStore().load(core.leagueId), undefined) : Promise.resolve(undefined),
  ]);

  const rawGames = scheduleResp?.data ?? [];
  const games: ScheduleGameItem[] = rawGames
    .filter((g) => !isSyncAccount(g.home.user_name) && !isSyncAccount(g.away.user_name))
    .filter((g) => g.home.team_key === coach.teamKey || g.away.team_key === coach.teamKey)
    .map((g) => {
      const homeCoach = coachByMemberId.get(g.home.user_id) ?? coachByTeamKey.get(g.home.team_key);
      const awayCoach = coachByMemberId.get(g.away.user_id) ?? coachByTeamKey.get(g.away.team_key);
      const homeRank = g.home.rank_at_game && g.home.rank_at_game <= 25 ? g.home.rank_at_game : homeCoach?.apRank;
      const awayRank = g.away.rank_at_game && g.away.rank_at_game <= 25 ? g.away.rank_at_game : awayCoach?.apRank;
      return {
        key: g.key,
        season: g.season,
        weekLabel: formatInGameWeekLabel(g.displayed_week || `Week ${g.week}`),
        played: g.played,
        isUserVsUser: Boolean(homeCoach && awayCoach),
        isRanked: Boolean(homeRank || awayRank),
        homeTeam: g.home.team,
        homeCoach: homeCoach?.coachName,
        homeLogoSlug: teamLogoSlug(g.home.team),
        homeAccent: teamAccentColor(g.home.team),
        homeRank,
        homeScore: g.played ? g.home.score : undefined,
        awayTeam: g.away.team,
        awayCoach: awayCoach?.coachName,
        awayLogoSlug: teamLogoSlug(g.away.team),
        awayAccent: teamAccentColor(g.away.team),
        awayRank,
        awayScore: g.played ? g.away.score : undefined,
      };
    });

  const rawPlayers = rostersResp?.data ?? [];
  const players: RosterPlayerItem[] = rawPlayers
    .filter((p) => p.team_key === coach.teamKey)
    .map((p) => ({
      playerKey: p.player_key,
      teamKey: p.team_key,
      teamName: coach.teamName,
      coachName: coach.coachName,
      teamLogoSlug: coach.logoSlug,
      name: p.name,
      jersey: p.jersey,
      position: p.position,
      archetype: p.archetype,
      overall: p.overall,
      classYear: p.class_year,
      redshirted: p.redshirted,
      devTrait: p.dev_trait,
    }))
    .sort((a, b) => b.overall - a.overall || a.name.localeCompare(b.name));

  const rawClasses = classesResp?.data ?? [];
  const matchedClass = rawClasses.find((rc) => rc.team_key === coach.teamKey);
  const recruitingClass: RecruitingClassItem | undefined = matchedClass
    ? {
        rank: matchedClass.rank,
        conferenceRank: matchedClass.conference_rank,
        teamKey: matchedClass.team_key,
        teamName: matchedClass.name,
        coachName: coach.coachName,
        logoSlug: coach.logoSlug,
        accentColor: coach.accentColor,
        conference: matchedClass.conference,
        points: matchedClass.points,
        totalCommits: matchedClass.commits.total,
        fiveStars: matchedClass.commits.five_star,
        fourStars: matchedClass.commits.four_star,
        threeStars: matchedClass.commits.three_star,
        isUserTeam: true,
      }
    : undefined;

  const rawRecruits = recruitsResp?.data ?? [];
  const recruits: RecruitWireItem[] = rawRecruits
    .filter(
      (r) =>
        r.committed &&
        r.school &&
        (r.school.team_id === coach.teamKey ||
          r.school.name.trim().toLowerCase() === coach.teamName.trim().toLowerCase()),
    )
    .slice(0, 12)
    .map((r) => ({
      prospectKey: r.prospect_key,
      name: r.name,
      position: r.position,
      stars: r.stars,
      nationalRank: r.national_rank,
      stage: r.stage,
      schoolName: r.school?.name,
      schoolLogoSlug: r.school?.name ? teamLogoSlug(r.school.name) : undefined,
      transfer: r.transfer,
    }));

  const teamRecords = allRecords.filter(
    (rec) =>
      rec.holderTeamKey === coach.teamKey ||
      rec.holderMemberUserId === coach.memberUserId ||
      rec.holderTeamName?.trim().toLowerCase() === coach.teamName.trim().toLowerCase(),
  );

  const rawH2hGames: RawH2hGame[] = [
    ...(eloState?.games ?? []).map((eg) => ({
      gameKey: eg.gameKey,
      season: eg.season,
      weekLabel: formatInGameWeekLabel(eg.weekLabel),
      played: true,
      homeTeamKey: eg.sideOne.teamKey,
      homeMemberUserId: eg.sideOne.memberUserId,
      homeUserName: eg.sideOne.userName,
      homeScore: eg.sideOne.score,
      awayTeamKey: eg.sideTwo.teamKey,
      awayMemberUserId: eg.sideTwo.memberUserId,
      awayUserName: eg.sideTwo.userName,
      awayScore: eg.sideTwo.score,
    })),
    ...rawGames.map((g) => ({
      gameKey: String(g.key),
      season: g.season,
      weekLabel: formatInGameWeekLabel(g.displayed_week || `Week ${g.week}`),
      played: g.played,
      homeTeamKey: g.home.team_key,
      homeMemberUserId: g.home.user_id,
      homeUserName: g.home.user_name,
      homeScore: g.home.score,
      awayTeamKey: g.away.team_key,
      awayMemberUserId: g.away.user_id,
      awayUserName: g.away.user_name,
      awayScore: g.away.score,
    })),
  ];

  const { matrix } = buildHeadToHeadMatrix({ coaches: core.coaches, games: rawH2hGames });
  const h2hOpponents = core.coaches
    .filter((other) => other.teamSlug !== coach.teamSlug)
    .map((other) => {
      const cell = matrix[coach.teamSlug]?.[other.teamSlug];
      return {
        other,
        wins: cell?.wins ?? 0,
        losses: cell?.losses ?? 0,
        ties: cell?.ties ?? 0,
      };
    });

  return {
    nav: {
      weekLabel: core.weekLabel,
      syncKind: rawGames.length > 0 || rawPlayers.length > 0 ? "Weekly" : core.syncKind,
      leagueName: core.league?.name ?? "ChaosTwo",
      seasonYear: core.seasonYear,
    },
    coach,
    games,
    scheduleSynced: rawGames.length > 0,
    players,
    rosterSynced: rawPlayers.length > 0,
    recruitingClass,
    recruits,
    recruitingSynced: rawClasses.length > 0 || rawRecruits.length > 0,
    records: teamRecords,
    h2hOpponents,
  };
}

export async function loadNewsletterArchiveData(): Promise<NewsletterArchivePageData> {
  const core = await loadCoreLeagueBundle();
  const supaReady = hasSupabaseServiceCredentials();
  const editions = supaReady
    ? await safe(() => getNewsletterEditionStore().listPublished(core.leagueId, 20), [])
    : [];

  return {
    nav: {
      weekLabel: core.weekLabel,
      syncKind: core.syncKind,
      leagueName: core.league?.name ?? "ChaosTwo",
      seasonYear: core.seasonYear,
    },
    editions,
  };
}

export interface ComparePageData {
  nav: NavMeta;
  coaches: CoachPowerRow[];
  matrix: Record<string, Record<string, H2hCell>>;
  totalMeetings: number;
}

export async function loadCompareData(): Promise<ComparePageData> {
  const core = await loadCoreLeagueBundle();
  const supaReady = hasSupabaseServiceCredentials();
  const [eloState, scheduleResp] = await Promise.all([
    supaReady ? safe(() => getEloStore().load(core.leagueId), undefined) : Promise.resolve(undefined),
    safe(() => getDynastyApiClient().listSchedule({ season: core.seasonYear }, { timeoutMs: 5_000 }), undefined),
  ]);

  const swingByGameKey = new Map<string, number>();
  for (const h of core.eloHistory) {
    if (!swingByGameKey.has(h.gameKey)) {
      swingByGameKey.set(h.gameKey, Math.round(h.ratingAfter - h.ratingBefore));
    }
  }

  const rawGames: RawH2hGame[] = [
    ...(eloState?.games ?? []).map((eg) => ({
      gameKey: eg.gameKey,
      season: eg.season,
      weekLabel: formatInGameWeekLabel(eg.weekLabel),
      played: true,
      homeTeamKey: eg.sideOne.teamKey,
      homeMemberUserId: eg.sideOne.memberUserId,
      homeUserName: eg.sideOne.userName,
      homeScore: eg.sideOne.score,
      awayTeamKey: eg.sideTwo.teamKey,
      awayMemberUserId: eg.sideTwo.memberUserId,
      awayUserName: eg.sideTwo.userName,
      awayScore: eg.sideTwo.score,
      homeEloSwing: swingByGameKey.get(eg.gameKey),
    })),
    ...(scheduleResp?.data ?? []).map((g) => ({
      gameKey: String(g.key),
      season: g.season,
      weekLabel: formatInGameWeekLabel(g.displayed_week || `Week ${g.week}`),
      played: g.played,
      homeTeamKey: g.home.team_key,
      homeMemberUserId: g.home.user_id,
      homeUserName: g.home.user_name,
      homeScore: g.home.score,
      awayTeamKey: g.away.team_key,
      awayMemberUserId: g.away.user_id,
      awayUserName: g.away.user_name,
      awayScore: g.away.score,
      homeEloSwing: swingByGameKey.get(String(g.key)),
    })),
  ];

  const { matrix, totalMeetings } = buildHeadToHeadMatrix({
    coaches: core.coaches,
    games: rawGames,
  });

  return {
    nav: {
      weekLabel: core.weekLabel,
      syncKind: core.syncKind,
      leagueName: core.league?.name ?? "ChaosTwo",
      seasonYear: core.seasonYear,
    },
    coaches: core.coaches,
    matrix,
    totalMeetings,
  };
}

/**
 * Compact roster payload for the Rosters page. Repeated team, coach and logo
 * strings move into a small team dictionary, and each player becomes a tuple.
 * Every player is kept so the team and position filters still see the full list.
 */
export interface CompactRosterTeam {
  teamName: string;
  coachName: string;
  teamLogoSlug?: string;
}

export type CompactRosterPlayer = [
  playerKey: number,
  teamIndex: number,
  name: string,
  jersey: number,
  position: string,
  archetype: string,
  overall: number,
  classYear: string,
  redshirted: 0 | 1,
  devTrait: string,
];

export interface CompactRosters {
  teams: CompactRosterTeam[];
  players: CompactRosterPlayer[];
}

export function compactRosters(players: readonly RosterPlayerItem[]): CompactRosters {
  const teams: CompactRosterTeam[] = [];
  const index = new Map<string, number>();
  const out: CompactRosterPlayer[] = [];
  for (const p of players) {
    const key = p.teamName + "|" + p.coachName + "|" + (p.teamLogoSlug ?? "");
    let i = index.get(key);
    if (i === undefined) {
      i = teams.length;
      index.set(key, i);
      teams.push({ teamName: p.teamName, coachName: p.coachName, teamLogoSlug: p.teamLogoSlug });
    }
    out.push([
      p.playerKey,
      i,
      p.name,
      p.jersey,
      p.position,
      p.archetype,
      p.overall,
      p.classYear,
      p.redshirted ? 1 : 0,
      p.devTrait,
    ]);
  }
  return { teams, players: out };
}
