import type { Client } from "discord.js";
import { NotFoundError } from "cfb27-dynasty";
import type { RecruitCommitsResponse } from "cfb27-dynasty";
import { fetchSendableTextChannel } from "@/bot/channels";
import { getDynastyApiKey, getRecruitingNewsChannelId } from "@/bot/config";
import {
  getDynastyApiClient,
  getDynastyStatusSnapshot,
  type DynastyStatusSnapshot,
} from "@/bot/dynastyStatus";
import {
  buildCoachDisplayNameByTeamKey,
  buildCoachDisplayNameMap,
  coachDisplayNameForMember,
  isDynastySyncAccount,
  normalizeDisplayName,
} from "@/bot/dynastyMembers";
import { logBot, logWarn } from "@/bot/logger";
import {
  getRecruitingNewsStore,
  type RecruitingNewsState,
} from "@/bot/store/recruitingNewsStore";
import { buildRecruitingComponents } from "@/bot/recruitingButtons";
import {
  renderRecruitingClassPoster,
  renderRecruitingCommitPoster,
} from "@/bot/ui/recruitingPoster";
import {
  buildRecruitingHighlights,
  classifyEvent,
  formatRecruitingSummary,
  recruitingEventKey,
  type RecruitingEventItem,
  type RecruitingLeagueTeam,
  type RecruitingSnapshot,
  type WeeklyRecruitingHighlights,
} from "@/lib/recruiting/news";

/**
 * Live /v1/recruits, /v1/recruits/classes and /v1/recruits/commits return
 * 404 with code "not_found" (or "not_synced") until recruiting data exists.
 * Any 404 NotFoundError from those endpoints means "no recruiting data yet".
 */
export function isRecruitingNoDataError(error: unknown): boolean {
  return error instanceof NotFoundError && error.status === 404;
}

const RECRUITING_TIMEOUT_MS = 20_000;
const RECRUITING_CACHE_MS = 5 * 60_000;

interface CachedRecruitingSnapshot {
  apiKey: string;
  fetchedAt: number;
  snapshot: RecruitingSnapshot | undefined;
}

const globalForRecruiting = globalThis as typeof globalThis & {
  recruitingNewsRunning?: boolean;
  recruitingNewsCheckedVersion?: number;
  recruitingNotSyncedLogged?: boolean;
  recruitingLastPoints?: Record<string, number>;
};

let cached: CachedRecruitingSnapshot | undefined;
let pending: { apiKey: string; promise: Promise<RecruitingSnapshot | undefined> } | undefined;

async function fetchRecruitingSnapshot(apiKey: string): Promise<RecruitingSnapshot | undefined> {
  const api = getDynastyApiClient();
  const requestOpts = { timeoutMs: RECRUITING_TIMEOUT_MS };

  let classesRes;
  let recruitsRes;
  let commitsRes: RecruitCommitsResponse | undefined;

  try {
    [classesRes, recruitsRes, commitsRes] = await Promise.all([
      api.listRecruitingClasses({ type: "overall" }, requestOpts),
      api.listRecruits({ type: "overall" }, requestOpts),
      api.listRecruitCommits({ type: "overall" }, requestOpts).catch((error) => {
        if (isRecruitingNoDataError(error)) {
          return undefined;
        }
        throw error;
      }),
    ]);
  } catch (error) {
    if (isRecruitingNoDataError(error)) {
      cached = { apiKey, fetchedAt: Date.now(), snapshot: undefined };
      return undefined;
    }
    throw error;
  }

  if (classesRes.league_id !== recruitsRes.league_id) {
    throw new Error("Dynasty API recruiting classes and recruits are from different leagues.");
  }
  if (commitsRes && commitsRes.league_id !== classesRes.league_id) {
    throw new Error("Dynasty API recruiting commits and classes are from different leagues.");
  }

  if (classesRes.data.length === 0 && recruitsRes.data.length === 0) {
    cached = { apiKey, fetchedAt: Date.now(), snapshot: undefined };
    return undefined;
  }

  const period = classesRes.period ?? recruitsRes.period;
  const season = period?.season ?? commitsRes?.season ?? 0;
  const classYear = classesRes.data[0]?.class_year;
  const snapshot: RecruitingSnapshot = {
    leagueId: classesRes.league_id,
    dataVersion: Math.max(
      classesRes.data_version,
      recruitsRes.data_version,
      commitsRes?.data_version ?? 0,
    ),
    period,
    season,
    classYear,
    classes: classesRes.data,
    recruits: recruitsRes.data,
    events: commitsRes?.data ?? [],
  };

  cached = { apiKey, fetchedAt: Date.now(), snapshot };
  return snapshot;
}

export async function loadRecruitingSnapshot(options?: {
  cacheMaxAgeMs?: number;
}): Promise<RecruitingSnapshot | undefined> {
  const apiKey = getDynastyApiKey();
  if (!apiKey) {
    throw new Error("DYNASTY_API_KEY is required to load recruiting data.");
  }
  const maxAge = options?.cacheMaxAgeMs ?? RECRUITING_CACHE_MS;
  if (cached?.apiKey === apiKey && maxAge > 0 && Date.now() - cached.fetchedAt <= maxAge) {
    return cached.snapshot;
  }
  if (pending?.apiKey === apiKey) {
    return pending.promise;
  }

  const request = { apiKey, promise: fetchRecruitingSnapshot(apiKey) };
  pending = request;
  try {
    return await request.promise;
  } finally {
    if (pending === request) pending = undefined;
  }
}

function leagueTeamsFromDynastySnapshot(
  dynastySnapshot: DynastyStatusSnapshot | undefined,
): RecruitingLeagueTeam[] {
  if (!dynastySnapshot) return [];
  const byMember = buildCoachDisplayNameMap(dynastySnapshot.links);
  const byTeam = buildCoachDisplayNameByTeamKey(dynastySnapshot.links);
  const teams = new Map<number, RecruitingLeagueTeam>();
  for (const member of dynastySnapshot.response.data) {
    const ownerName = isDynastySyncAccount(member)
      ? undefined
      : coachDisplayNameForMember(member, byMember, byTeam);
    teams.set(member.team_key, {
      teamKey: member.team_key,
      teamName: member.team_name,
      ownerName,
    });
  }
  for (const link of dynastySnapshot.links) {
    if (!teams.has(link.teamKey)) {
      teams.set(link.teamKey, {
        teamKey: link.teamKey,
        teamName: `Team ${link.teamKey}`,
        ownerName: normalizeDisplayName(link.displayName) ?? undefined,
      });
    }
  }
  return Array.from(teams.values());
}

function previousRanksToMap(ranks: Record<string, number>): Map<number, number> {
  const map = new Map<number, number>();
  for (const [key, value] of Object.entries(ranks)) {
    const numKey = Number(key);
    if (Number.isFinite(numKey) && Number.isFinite(value)) {
      map.set(numKey, value);
    }
  }
  return map;
}

function standingsToRankRecord(h: WeeklyRecruitingHighlights): Record<string, number> {
  const record: Record<string, number> = {};
  for (const s of h.leagueStandings) {
    if (s.rank > 0) {
      record[String(s.teamKey)] = s.rank;
    }
  }
  return record;
}

function standingsToPointsRecord(h: WeeklyRecruitingHighlights): Record<string, number> {
  const record: Record<string, number> = {};
  for (const s of h.leagueStandings) {
    record[String(s.teamKey)] = Number(s.points.toFixed(2));
  }
  return record;
}

async function resolveLeagueTeams(cacheMaxAgeMs: number): Promise<RecruitingLeagueTeam[]> {
  try {
    const status = await getDynastyStatusSnapshot({ cacheMaxAgeMs });
    return leagueTeamsFromDynastySnapshot(status);
  } catch (error) {
    logWarn(
      `Recruiting: could not load Dynasty members for owner names (${error instanceof Error ? error.message : String(error)}).`,
    );
    return [];
  }
}

/**
 * Shared read-only entry point for Wave 3 newsletter, chat, and buttons.
 * Never mutates `recruiting_news_state` or marks events as seen.
 */
export async function getWeeklyRecruitingHighlights(options?: {
  cacheMaxAgeMs?: number;
  includeSeenEvents?: boolean;
}): Promise<WeeklyRecruitingHighlights | undefined> {
  const cacheMaxAgeMs = options?.cacheMaxAgeMs ?? RECRUITING_CACHE_MS;
  const snapshot = await loadRecruitingSnapshot({ cacheMaxAgeMs });
  if (!snapshot) return undefined;

  const [leagueTeams, state] = await Promise.all([
    resolveLeagueTeams(cacheMaxAgeMs),
    getRecruitingNewsStore().load(snapshot.leagueId, snapshot.season),
  ]);

  const highlights = buildRecruitingHighlights(snapshot, leagueTeams, {
    seenEventKeys: new Set(state.seenEventKeys),
    previousRanks: previousRanksToMap(state.previousRanks),
    includeSeenEvents: options?.includeSeenEvents ?? false,
  });

  return highlights.available ? highlights : undefined;
}

export interface RecruitingViewData {
  highlights: WeeklyRecruitingHighlights;
  /** League events from the current and previous period, regardless of seen state. */
  recentEvents: RecruitingEventItem[];
  /** All league events in the season, newest period first. */
  allLeagueEvents: RecruitingEventItem[];
}

export async function getRecruitingViewData(options?: {
  cacheMaxAgeMs?: number;
}): Promise<RecruitingViewData | undefined> {
  const cacheMaxAgeMs = options?.cacheMaxAgeMs ?? RECRUITING_CACHE_MS;
  const snapshot = await loadRecruitingSnapshot({ cacheMaxAgeMs });
  if (!snapshot) return undefined;

  const [leagueTeams, state] = await Promise.all([
    resolveLeagueTeams(cacheMaxAgeMs),
    getRecruitingNewsStore().load(snapshot.leagueId, snapshot.season),
  ]);

  const highlights = buildRecruitingHighlights(snapshot, leagueTeams, {
    seenEventKeys: new Set(state.seenEventKeys),
    previousRanks: previousRanksToMap(state.previousRanks),
    includeSeenEvents: false,
  });
  if (!highlights.available) return undefined;

  const allLeagueTeams: RecruitingLeagueTeam[] = highlights.leagueStandings.map((s) => ({
    teamKey: s.teamKey,
    teamName: s.teamName,
    ownerName: s.ownerName,
  }));

  const allLeagueEvents = snapshot.events
    .map((event) => classifyEvent(event, allLeagueTeams, snapshot.season))
    .filter((item) => item.isLeagueTeam || item.previousIsLeagueTeam);

  const distinctPeriods = Array.from(new Set(allLeagueEvents.map((e) => e.periodId))).sort(
    (a, b) => b - a,
  );
  const recentPeriodIds = new Set(distinctPeriods.slice(0, 2));
  if (snapshot.period?.id !== undefined) {
    recentPeriodIds.add(snapshot.period.id);
  }
  const recentEvents = allLeagueEvents.filter((e) => recentPeriodIds.has(e.periodId));

  return { highlights, recentEvents, allLeagueEvents };
}

function standingsChanged(
  h: WeeklyRecruitingHighlights,
  state: RecruitingNewsState,
  lastPoints: Record<string, number> | undefined,
): boolean {
  const currentRanks = standingsToRankRecord(h);
  const currentPoints = standingsToPointsRecord(h);

  const rankKeys = new Set([
    ...Object.keys(state.previousRanks),
    ...Object.keys(currentRanks),
  ]);
  for (const key of rankKeys) {
    if (state.previousRanks[key] !== currentRanks[key]) {
      return true;
    }
  }

  if (lastPoints) {
    const ptKeys = new Set([...Object.keys(lastPoints), ...Object.keys(currentPoints)]);
    for (const key of ptKeys) {
      if (lastPoints[key] !== currentPoints[key]) {
        return true;
      }
    }
  }

  return false;
}

export async function processRecruitingNews(
  client: Client,
  dynastySnapshot: DynastyStatusSnapshot,
): Promise<void> {
  if (globalForRecruiting.recruitingNewsRunning) return;
  const version = dynastySnapshot.response.data_version;
  if (globalForRecruiting.recruitingNewsCheckedVersion === version) {
    return;
  }

  globalForRecruiting.recruitingNewsRunning = true;
  try {
    const snapshot = await loadRecruitingSnapshot({ cacheMaxAgeMs: 0 });
    if (!snapshot) {
      if (!globalForRecruiting.recruitingNotSyncedLogged) {
        globalForRecruiting.recruitingNotSyncedLogged = true;
        logBot(
          "Recruiting data is not synced or empty yet; skipping recruiting news until data appears.",
        );
      }
      globalForRecruiting.recruitingNewsCheckedVersion = version;
      return;
    }

    // Re-arm once data appears so future seasons / resets can log cleanly.
    globalForRecruiting.recruitingNotSyncedLogged = false;

    const store = getRecruitingNewsStore();
    const state = await store.load(snapshot.leagueId, snapshot.season);
    const leagueTeams = leagueTeamsFromDynastySnapshot(dynastySnapshot);

    const allEventKeys = snapshot.events.map((e) => recruitingEventKey(snapshot.season, e));
    const highlights = buildRecruitingHighlights(snapshot, leagueTeams, {
      seenEventKeys: new Set(state.seenEventKeys),
      previousRanks: previousRanksToMap(state.previousRanks),
      includeSeenEvents: false,
    });

    // Baseline rule: first run for a league+season records existing events silently.
    if (!state.baselined) {
      await store.save({
        leagueId: snapshot.leagueId,
        season: snapshot.season,
        baselined: true,
        seenEventKeys: allEventKeys,
        lastAnnouncedDataVersion: snapshot.dataVersion,
        lastAnnouncedPeriodId: snapshot.period?.id,
        previousRanks: standingsToRankRecord(highlights),
      });
      globalForRecruiting.recruitingLastPoints = standingsToPointsRecord(highlights);
      globalForRecruiting.recruitingNewsCheckedVersion = version;
      logBot(
        `Baselined recruiting news for league ${snapshot.leagueId} season ${snapshot.season} (${allEventKeys.length} existing event(s)).`,
      );
      return;
    }

    const periodChanged =
      snapshot.period?.id !== undefined &&
      snapshot.period.id !== state.lastAnnouncedPeriodId;
    const hasNewEvents = highlights.newEvents.length > 0;
    const shouldPost =
      hasNewEvents ||
      (periodChanged &&
        standingsChanged(highlights, state, globalForRecruiting.recruitingLastPoints));

    if (!shouldPost) {
      globalForRecruiting.recruitingNewsCheckedVersion = version;
      return;
    }

    const channelId = getRecruitingNewsChannelId();
    if (!channelId) {
      globalForRecruiting.recruitingNewsCheckedVersion = version;
      return;
    }

    const channel = await fetchSendableTextChannel(client, channelId);
    if (!channel) {
      logWarn(`Recruiting news channel ${channelId} is not a sendable text channel.`);
      return;
    }

    const poster = hasNewEvents
      ? await renderRecruitingCommitPoster(highlights, highlights.newEvents)
      : await renderRecruitingClassPoster(highlights);
    const content = formatRecruitingSummary(highlights);
    const components = buildRecruitingComponents(highlights, {
      activeView: hasNewEvents ? "commits" : "standings",
    });

    await channel.send({
      content,
      files: [{ attachment: poster.attachment, name: poster.name }],
      components,
      allowedMentions: { parse: [] },
    });

    await store.save({
      leagueId: snapshot.leagueId,
      season: snapshot.season,
      baselined: true,
      seenEventKeys: [...state.seenEventKeys, ...allEventKeys],
      lastAnnouncedDataVersion: snapshot.dataVersion,
      lastAnnouncedPeriodId: snapshot.period?.id ?? state.lastAnnouncedPeriodId,
      previousRanks: standingsToRankRecord(highlights),
    });
    globalForRecruiting.recruitingLastPoints = standingsToPointsRecord(highlights);
    globalForRecruiting.recruitingNewsCheckedVersion = version;
  } catch (error) {
    globalForRecruiting.recruitingNewsCheckedVersion = undefined;
    throw error;
  } finally {
    globalForRecruiting.recruitingNewsRunning = false;
  }
}

export function resetRecruitingStateForTests(): void {
  cached = undefined;
  pending = undefined;
  globalForRecruiting.recruitingNewsRunning = false;
  globalForRecruiting.recruitingNewsCheckedVersion = undefined;
  globalForRecruiting.recruitingNotSyncedLogged = false;
  globalForRecruiting.recruitingLastPoints = undefined;
}
