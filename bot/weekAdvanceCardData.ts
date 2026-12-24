import type {
  AllAmericansResponse,
  Game,
  HeismanWatchResponse,
  LeagueResponse,
  Member,
  RosterPlayer,
  RostersResponse,
  ScheduleResponse,
  Standing,
  StandingsResponse,
} from "cfb27-dynasty";
import {
  buildCoachDisplayNameByTeamKey,
  buildCoachDisplayNameMap,
  coachDisplayNameForMember,
  isDynastySyncAccount,
  listActiveHumanCoaches,
  resolveCoachDisplayName,
} from "@/bot/dynastyMembers";
import {
  getDynastyApiClient,
  getDynastyStatusSnapshot,
  type DynastyStatusSnapshot,
} from "@/bot/dynastyStatus";
import { getApiPeriodKey, getWeekIndexFromApiPeriod } from "@/bot/dynastyWeekSync";
import { getEloRankings, type EloRankings } from "@/bot/elo";
import { getWeeklyRecruitingHighlights } from "@/bot/recruiting";
import {
  getNewsletterEditionStore,
  type NewsletterEdition,
} from "@/bot/store/newsletterEditionStore";
import {
  measureCardText,
  type WeekAdvanceCallout,
  type WeekAdvanceCardInput,
  type WeekAdvanceMatchupRow,
  type WeekAdvanceProgramRow,
  type WeekAdvancePulseTile,
} from "@/bot/ui/weekAdvanceCard";
import { getReadyStore } from "@/bot/store/readyStore";
import type { WeeklyRecruitingHighlights } from "@/lib/recruiting/news";
import type { WeekState } from "@/lib/types";
import {
  findWeekIndexByName,
  getWeekByIndex,
  getWeekName,
} from "@/lib/weekSchedule";

/* Display only: schedule index 0 shows the granular label "Preseason Setup". */
function displayWeekName(index: number): string {
  return index === 0 ? "Preseason Setup" : getWeekName(index);
}

export interface WeekAdvanceAnnouncementLike {
  periodKey: string;
  previousWeek: number;
  currentWeek: number;
  deadline?: string;
}

export interface WeekAdvanceCardDataDeps {
  getSnapshot?: () => Promise<DynastyStatusSnapshot>;
  getLeague?: () => Promise<LeagueResponse>;
  listSchedule?: (query: { season?: number }) => Promise<ScheduleResponse>;
  listStandings?: (query: { period?: string }) => Promise<StandingsResponse>;
  listAllAmericans?: (query: { season?: number }) => Promise<AllAmericansResponse>;
  listHeismanWatch?: () => Promise<HeismanWatchResponse>;
  listRosters?: (query: { scope?: "user" | "all"; season?: number }) => Promise<RostersResponse>;
  getEloRankings?: (leagueId?: number) => Promise<EloRankings | undefined>;
  getRecruitingHighlights?: () => Promise<WeeklyRecruitingHighlights | undefined>;
  getLatestPublishedEdition?: (leagueId: number) => Promise<NewsletterEdition | undefined>;
  getWeekState?: () => Promise<WeekState | undefined>;
}

const PULSE_TILE_WIDTH = 552;

export function parseAnnouncementPeriodKey(
  periodKey: string,
): { leagueId: number; season: number; periodId: number } | undefined {
  const match = periodKey.match(/^(\d+):(\d+):(\d+)$/);
  if (!match) return undefined;
  const leagueId = Number(match[1]);
  const season = Number(match[2]);
  const periodId = Number(match[3]);
  if (!Number.isSafeInteger(leagueId) || !Number.isSafeInteger(season) || !Number.isSafeInteger(periodId)) {
    return undefined;
  }
  return { leagueId, season, periodId };
}

/**
 * Normalize a schedule game's `displayed_week` string to a `WEEK_SCHEDULE` index.
 * Checks exact in-game names first ("Week 0", "Week 1", "Conference Championships", ...),
 * then falls back to `getWeekIndexFromApiPeriod` for API period formats ("2026 REG Wk 2").
 * Returns `undefined` for unmappable strings rather than guessing.
 */
export function normalizeScheduleWeekIndex(
  displayedWeek: string,
  season: number,
): number | undefined {
  const trimmed = displayedWeek.trim().replace(/\s+/g, " ");
  if (!trimmed) return undefined;
  const exact = findWeekIndexByName(trimmed);
  if (exact >= 0) return exact;
  return getWeekIndexFromApiPeriod({
    id: 0,
    season,
    season_text: trimmed,
    first_seen_at: "",
    last_seen_at: "",
  });
}

function isSyncSide(
  side: { user_id: number; user_name?: string },
  syncUserIds: ReadonlySet<number>,
): boolean {
  if (syncUserIds.has(side.user_id)) return true;
  if (side.user_name && isDynastySyncAccount({ user_name: side.user_name })) return true;
  return false;
}

function isHumanPvpGame(game: Game, syncUserIds: ReadonlySet<number>): boolean {
  return (
    game.home.user_id > 0 &&
    game.away.user_id > 0 &&
    !isSyncSide(game.home, syncUserIds) &&
    !isSyncSide(game.away, syncUserIds)
  );
}

function rankScore(rank: number | undefined): number {
  if (!rank || rank <= 0 || rank > 25) return 0;
  return 26 - rank;
}

function resolveCoachName(
  side: { user_id: number; user_name?: string; team_key: number; team: string },
  membersByUserId: ReadonlyMap<number, Member>,
  membersByTeamKey: ReadonlyMap<number, Member>,
  displayNameByMember: ReadonlyMap<number, string>,
  displayNameByTeam: ReadonlyMap<number, string>,
): string {
  const member =
    (side.user_id > 0 ? membersByUserId.get(side.user_id) : undefined) ??
    membersByTeamKey.get(side.team_key);
  const preferred =
    (side.user_id > 0 ? displayNameByMember.get(side.user_id) : undefined) ??
    (member ? displayNameByMember.get(member.user_id) : undefined) ??
    displayNameByTeam.get(side.team_key);
  return resolveCoachDisplayName({
    displayName: preferred,
    userName: side.user_name ?? member?.user_name,
    fallback: side.team,
  });
}

function buildKickoffSlot1(params: {
  activeCoaches: readonly Member[];
  standings?: readonly Standing[];
  allAmericans?: AllAmericansResponse["data"];
  heismanWatch?: HeismanWatchResponse["data"];
  rosters?: readonly RosterPlayer[];
  recruiting?: WeeklyRecruitingHighlights;
  displayNameByMember: ReadonlyMap<number, string>;
  displayNameByTeam: ReadonlyMap<number, string>;
}): WeekAdvancePulseTile | undefined {
  const {
    activeCoaches,
    standings,
    allAmericans,
    heismanWatch,
    rosters,
    recruiting,
    displayNameByMember,
    displayNameByTeam,
  } = params;
  const coachByTeamKey = new Map(activeCoaches.map((m) => [m.team_key, m]));

  // 1. Preseason Top 25 member ranks
  if (standings && standings.length > 0 && activeCoaches.length > 0) {
    const ranked = activeCoaches
      .map((coach) => {
        const standing = standings.find((s) => s.team_key === coach.team_key);
        return standing && standing.rank >= 1 && standing.rank <= 25
          ? { teamName: coach.team_name, rank: standing.rank }
          : undefined;
      })
      .filter((item): item is { teamName: string; rank: number } => Boolean(item))
      .sort((a, b) => a.rank - b.rank || a.teamName.localeCompare(b.teamName));

    if (ranked.length > 0) {
      const shown = ranked.slice(0, 2).map((item) => `${item.teamName} #${item.rank}`).join(" · ");
      const extra = ranked.length > 2 ? ` +${ranked.length - 2} more` : "";
      return { key: "TOP 25", value: `${shown}${extra}`, oneLine: true };
    }
  }

  // 2a. Preseason All-Americans on active human coaches' teams
  if (allAmericans && allAmericans.length > 0 && coachByTeamKey.size > 0) {
    const preseasonPlayers = allAmericans
      .filter((team) => /preseason/i.test(team.team))
      .flatMap((team) => team.players)
      .filter((player) => coachByTeamKey.has(player.team_key))
      .sort((a, b) => b.overall - a.overall || a.name.localeCompare(b.name));

    const uniquePlayers: typeof preseasonPlayers = [];
    const seenKeys = new Set<number>();
    for (const player of preseasonPlayers) {
      if (!seenKeys.has(player.player_key)) {
        seenKeys.add(player.player_key);
        uniquePlayers.push(player);
      }
    }

    if (uniquePlayers.length > 0) {
      const top = uniquePlayers[0];
      const teamName = coachByTeamKey.get(top.team_key)?.team_name ?? top.team_name;
      const extra = uniquePlayers.length > 1 ? ` +${uniquePlayers.length - 1} more` : "";
      return {
        key: "ALL-AMERICAN",
        value: `${top.name} (${top.position}) · ${teamName}${extra}`,
        oneLine: true,
      };
    }
  }

  // 2b. Heisman Watch entries on user teams
  if (heismanWatch && heismanWatch.length > 0) {
    const leagueCandidates = heismanWatch
      .filter((entry) =>
        entry.user_team && (coachByTeamKey.size === 0 || coachByTeamKey.has(entry.team_key)),
      )
      .sort((a, b) => a.rank - b.rank);
    if (leagueCandidates.length > 0) {
      const top = leagueCandidates[0];
      const teamName = coachByTeamKey.get(top.team_key)?.team_name ?? top.team_name;
      return {
        key: "HEISMAN WATCH",
        value: `#${top.rank} ${top.name} (${top.position}) · ${teamName}`,
        oneLine: true,
      };
    }
  }

  // 3. Roster / NIL leader (never reads dev_trait)
  if (rosters && rosters.length > 0 && coachByTeamKey.size > 0) {
    const byTeam = new Map<number, { nilSum: number; overallSum: number; count: number }>();
    for (const player of rosters) {
      if (!coachByTeamKey.has(player.team_key)) continue;
      const stats = byTeam.get(player.team_key) ?? { nilSum: 0, overallSum: 0, count: 0 };
      if (typeof player.nil_compensation === "number" && Number.isFinite(player.nil_compensation)) {
        stats.nilSum += player.nil_compensation;
      }
      if (typeof player.overall === "number" && Number.isFinite(player.overall)) {
        stats.overallSum += player.overall;
        stats.count += 1;
      }
      byTeam.set(player.team_key, stats);
    }

    const entries = [...byTeam.entries()];
    const nilSorted = entries
      .filter(([, stats]) => stats.nilSum > 0)
      .sort((a, b) => b[1].nilSum - a[1].nilSum || a[0] - b[0]);
    if (nilSorted.length > 0) {
      const coach = coachByTeamKey.get(nilSorted[0][0])!;
      return {
        key: "NIL LEADER",
        value: `${coach.team_name} · ${coachDisplayNameForMember(coach, displayNameByMember, displayNameByTeam)}`,
        oneLine: true,
      };
    }

    const ovrSorted = entries
      .filter(([, stats]) => stats.count > 0)
      .sort((a, b) => b[1].overallSum / b[1].count - a[1].overallSum / a[1].count || a[0] - b[0]);
    if (ovrSorted.length > 0) {
      const coach = coachByTeamKey.get(ovrSorted[0][0])!;
      return {
        key: "TOP ROSTER",
        value: `${coach.team_name} · ${coachDisplayNameForMember(coach, displayNameByMember, displayNameByTeam)}`,
        oneLine: true,
      };
    }
  }

  // 4. 5-star recruiting battles with >= 2 league schools
  if (recruiting?.available && recruiting.battles.length > 0) {
    const fiveStar = recruiting.battles.find(
      (battle) => battle.stars === 5 && battle.leagueSchools.length >= 2,
    );
    if (fiveStar) {
      return {
        key: "5-STAR BATTLE",
        value: `${fiveStar.name} (5★) · ${fiveStar.leagueSchools[0].teamName} vs ${fiveStar.leagueSchools[1].teamName}`,
        oneLine: true,
      };
    }
  }

  return undefined;
}

function buildPriorWeekPvpSlot1(params: {
  schedule: readonly Game[];
  season: number;
  previousWeek: number;
  members: readonly Member[];
  syncUserIds: ReadonlySet<number>;
  displayNameByMember: ReadonlyMap<number, string>;
  displayNameByTeam: ReadonlyMap<number, string>;
}): WeekAdvancePulseTile | undefined {
  const {
    schedule,
    season,
    previousWeek,
    members,
    syncUserIds,
    displayNameByMember,
    displayNameByTeam,
  } = params;
  const pvpGames = schedule.filter((game) => {
    if (!game.played) return false;
    if (!isHumanPvpGame(game, syncUserIds)) return false;
    const weekIdx = normalizeScheduleWeekIndex(game.displayed_week, season);
    return weekIdx !== undefined && weekIdx === previousWeek;
  });

  if (pvpGames.length === 0) return undefined;

  const sorted = [...pvpGames].sort((a, b) => {
    const scoreA = rankScore(a.home.rank_at_game) + rankScore(a.away.rank_at_game);
    const scoreB = rankScore(b.home.rank_at_game) + rankScore(b.away.rank_at_game);
    return scoreB - scoreA || a.key - b.key;
  });

  const featured = sorted[0];
  const membersByUserId = new Map(members.map((m) => [m.user_id, m]));
  const membersByTeamKey = new Map(members.map((m) => [m.team_key, m]));
  const homeCoach = resolveCoachName(
    featured.home,
    membersByUserId,
    membersByTeamKey,
    displayNameByMember,
    displayNameByTeam,
  );
  const awayCoach = resolveCoachName(
    featured.away,
    membersByUserId,
    membersByTeamKey,
    displayNameByMember,
    displayNameByTeam,
  );

  const countLabel = pvpGames.length === 1 ? "1 PvP game" : `${pvpGames.length} PvP games`;
  let headline: string;
  if (featured.home.score === featured.away.score) {
    headline = `${countLabel} · ${homeCoach} tied ${awayCoach}`;
  } else if (featured.home.score > featured.away.score) {
    headline = `${countLabel} · ${homeCoach} took down ${awayCoach}`;
  } else {
    headline = `${countLabel} · ${awayCoach} took down ${homeCoach}`;
  }

  if (pvpGames.length > 1) {
    const withMore = `${headline} · +${pvpGames.length - 1} more`;
    const keyWidth = measureCardText("LAST WEEK", { size: 14, weight: 700, spacing: 1.5 });
    const available = PULSE_TILE_WIDTH - 16 - (16 + keyWidth + 18);
    if (measureCardText(withMore, { size: 16, weight: 700 }) <= available) {
      headline = withMore;
    }
  }

  return { key: "LAST WEEK", value: headline, oneLine: true };
}

function extractLiveInjury(player: RosterPlayer): string | undefined {
  const raw = player as unknown as Record<string, unknown>;
  const injuryVal = raw.injury ?? raw.injured;
  if (typeof injuryVal === "string" && injuryVal.trim().length > 0) {
    const lower = injuryVal.trim().toLowerCase();
    if (lower !== "none" && lower !== "healthy" && lower !== "false" && lower !== "0") {
      return injuryVal.trim();
    }
  }
  return undefined;
}

function buildMidSeasonFallbackSlot1(params: {
  activeCoaches: readonly Member[];
  rosters?: readonly RosterPlayer[];
  recruiting?: WeeklyRecruitingHighlights;
}): WeekAdvancePulseTile | undefined {
  const { activeCoaches, rosters, recruiting } = params;
  const coachByTeamKey = new Map(activeCoaches.map((m) => [m.team_key, m]));

  // Only show injury watch if real populated injury text exists on live roster payloads.
  if (rosters && rosters.length > 0 && coachByTeamKey.size > 0) {
    const injuredPlayers = rosters
      .filter((p) => coachByTeamKey.has(p.team_key))
      .map((p) => ({ player: p, injury: extractLiveInjury(p) }))
      .filter((entry): entry is { player: RosterPlayer; injury: string } => Boolean(entry.injury))
      .sort((a, b) => b.player.overall - a.player.overall || a.player.name.localeCompare(b.player.name));
    if (injuredPlayers.length > 0) {
      const top = injuredPlayers[0];
      const teamName = coachByTeamKey.get(top.player.team_key)?.team_name ?? "";
      return {
        key: "INJURY WATCH",
        value: `${top.player.name} (${top.player.position}, ${teamName}) · ${top.injury}`,
        oneLine: true,
      };
    }
  }

  if (recruiting?.available) {
    const flip = recruiting.flips.find((f) => f.isLeagueTeam && f.teamName);
    if (flip && flip.teamName) {
      return {
        key: "RECRUITING WATCH",
        value: `Flip: ${flip.name} → ${flip.teamName}`,
        oneLine: true,
      };
    }
    const topCommit = recruiting.topCommits.find((c) => c.isLeagueTeam && c.teamName);
    if (topCommit && topCommit.teamName) {
      return {
        key: "RECRUITING WATCH",
        value: `${topCommit.teamName} lands ${topCommit.stars}★ ${topCommit.name}`,
        oneLine: true,
      };
    }
    const battle = recruiting.battles.find((b) => b.leagueSchools.length >= 2);
    if (battle) {
      return {
        key: "RECRUITING WATCH",
        value: `${battle.name} (${battle.stars}★) · ${battle.leagueSchools[0].teamName} vs ${battle.leagueSchools[1].teamName}`,
        oneLine: true,
      };
    }
  }

  return undefined;
}

function safeInGameEditionWeekLabel(edition: NewsletterEdition): string | undefined {
  const candidates = [edition.recap?.label, edition.periodText];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const idx = normalizeScheduleWeekIndex(candidate, edition.season);
    if (idx !== undefined) return displayWeekName(idx);
  }
  return undefined;
}

export interface RankedCoachEntry {
  member: Member;
  coachName: string;
  elo: number;
  apRank?: number;
  rankSort: number;
  overall?: number;
  eloPosition: number;
}

/**
 * Sort active human coaches by Elo rating descending, breaking equal-Elo ties
 * (e.g. Preseason at 1,500) by AP/standings rank ascending, then team OVR descending,
 * then team name and coach display name ascending.
 */
export function sortCoachesByElo(params: {
  activeCoaches: readonly Member[];
  eloRankings?: EloRankings;
  standingsByTeamKey: ReadonlyMap<number, Standing>;
  displayNameByMember: ReadonlyMap<number, string>;
  displayNameByTeam: ReadonlyMap<number, string>;
}): RankedCoachEntry[] {
  const {
    activeCoaches,
    eloRankings,
    standingsByTeamKey,
    displayNameByMember,
    displayNameByTeam,
  } = params;
  const eloByMemberId = new Map(
    (eloRankings?.rankings ?? []).map((entry) => [entry.memberUserId, Math.round(entry.rating)]),
  );

  const entries = activeCoaches.map((member) => {
    const standing = standingsByTeamKey.get(member.team_key);
    const rawRank = standing?.rank;
    const apRank = rawRank !== undefined && rawRank >= 1 && rawRank <= 25 ? rawRank : undefined;
    const rankSort = rawRank !== undefined && rawRank > 0 ? rawRank : 999;
    const overall = standing?.overall && standing.overall > 0 ? standing.overall : undefined;
    const elo = eloByMemberId.get(member.user_id) ?? 1500;
    const coachName = coachDisplayNameForMember(member, displayNameByMember, displayNameByTeam);
    return {
      member,
      coachName,
      elo,
      apRank,
      rankSort,
      overall,
      eloPosition: 0,
    };
  });

  entries.sort(
    (a, b) =>
      b.elo - a.elo ||
      a.rankSort - b.rankSort ||
      (b.overall ?? 0) - (a.overall ?? 0) ||
      a.member.team_name.localeCompare(b.member.team_name) ||
      a.coachName.localeCompare(b.coachName),
  );

  return entries.map((entry, idx) => ({ ...entry, eloPosition: idx + 1 }));
}

export async function buildWeekAdvanceCardInput(
  announcement: WeekAdvanceAnnouncementLike,
  deps: WeekAdvanceCardDataDeps = {},
): Promise<WeekAdvanceCardInput> {
  const parsed = parseAnnouncementPeriodKey(announcement.periodKey);
  const leagueId = parsed?.leagueId;
  const season = parsed?.season;

  const isKickoff = announcement.currentWeek === 0 || announcement.currentWeek === 1;
  const currentWeekDef = getWeekByIndex(announcement.currentWeek);
  const isGameWeek = Boolean(currentWeekDef?.isGameWeek);
  const currentWeekName = displayWeekName(announcement.currentWeek);

  const getApi = () => getDynastyApiClient();

  const [
    snapshotRes,
    leagueRes,
    scheduleRes,
    standingsRes,
    eloRes,
    recruitingRes,
    editionRes,
    allAmericansRes,
    heismanRes,
    rostersRes,
  ] = await Promise.allSettled([
    deps.getSnapshot
      ? deps.getSnapshot()
      : getDynastyStatusSnapshot({ cacheMaxAgeMs: 60_000 }),
    deps.getLeague
      ? deps.getLeague()
      : getApi().getLeague(),
    deps.listSchedule
      ? deps.listSchedule({ season })
      : getApi().listSchedule({ season }),
    deps.listStandings
      ? deps.listStandings({ period: "current" })
      : getApi().listStandings({ period: "current" }),
    deps.getEloRankings
      ? deps.getEloRankings(leagueId)
      : getEloRankings(leagueId),
    deps.getRecruitingHighlights
      ? deps.getRecruitingHighlights()
      : getWeeklyRecruitingHighlights(),
    leagueId !== undefined
      ? (deps.getLatestPublishedEdition
          ? deps.getLatestPublishedEdition(leagueId)
          : getNewsletterEditionStore().getLatestPublished(leagueId))
      : Promise.resolve(undefined),
    isKickoff
      ? (deps.listAllAmericans
          ? deps.listAllAmericans({ season })
          : getApi().listAllAmericans({ season }))
      : Promise.resolve(undefined),
    isKickoff
      ? (deps.listHeismanWatch
          ? deps.listHeismanWatch()
          : getApi().listHeismanWatch())
      : Promise.resolve(undefined),
    deps.listRosters
      ? deps.listRosters({ scope: "user", season })
      : getApi().listRosters({ scope: "user", season }),
  ]);

  const snapshot = snapshotRes.status === "fulfilled" ? snapshotRes.value : undefined;
  const league = leagueRes.status === "fulfilled" ? leagueRes.value : undefined;
  const schedule = scheduleRes.status === "fulfilled" ? scheduleRes.value : undefined;
  const standings = standingsRes.status === "fulfilled" ? standingsRes.value : undefined;
  const eloRankings = eloRes.status === "fulfilled" ? eloRes.value : undefined;
  const recruiting = recruitingRes.status === "fulfilled" ? recruitingRes.value : undefined;
  const latestEdition = editionRes.status === "fulfilled" ? editionRes.value : undefined;
  const allAmericans = allAmericansRes.status === "fulfilled" ? allAmericansRes.value : undefined;
  const heismanWatch = heismanRes.status === "fulfilled" ? heismanRes.value : undefined;
  const rosters = rostersRes.status === "fulfilled" ? rostersRes.value : undefined;

  const allMembers = snapshot?.response.data ?? [];
  const links = snapshot?.links ?? [];
  const displayNameByMember = buildCoachDisplayNameMap(links);
  const displayNameByTeam = buildCoachDisplayNameByTeamKey(links);
  const activeCoaches = listActiveHumanCoaches(allMembers);
  const syncUserIds = new Set(
    allMembers.filter((m) => isDynastySyncAccount(m)).map((m) => m.user_id),
  );

  // Guard: if the live snapshot's period differs from the announcement's periodKey,
  // skip schedule/opponent slots that depend on "current" and render programs list only.
  const isStaleLivePeriod = Boolean(
    snapshot && getApiPeriodKey(snapshot.response) !== announcement.periodKey,
  );

  const standingsByTeamKey = new Map<number, Standing>(
    (standings?.data ?? []).map((s) => [s.team_key, s]),
  );

  // ---------- League Pulse tiles ----------
  const pulseTiles: WeekAdvancePulseTile[] = [];

  let slot1: WeekAdvancePulseTile | undefined;
  if (isKickoff) {
    slot1 = buildKickoffSlot1({
      activeCoaches,
      standings: standings?.data,
      allAmericans: allAmericans?.data,
      heismanWatch: heismanWatch?.data,
      rosters: rosters?.data,
      recruiting,
      displayNameByMember,
      displayNameByTeam,
    });
  } else {
    const resolvedSeason = season ?? schedule?.season ?? snapshot?.response.period.season ?? 0;
    if (schedule?.data && resolvedSeason > 0) {
      slot1 = buildPriorWeekPvpSlot1({
        schedule: schedule.data,
        season: resolvedSeason,
        previousWeek: announcement.previousWeek,
        members: allMembers,
        syncUserIds,
        displayNameByMember,
        displayNameByTeam,
      });
    }
    if (!slot1) {
      slot1 = buildMidSeasonFallbackSlot1({
        activeCoaches,
        rosters: rosters?.data,
        recruiting,
      });
    }
  }
  if (slot1) {
    pulseTiles.push(slot1);
  }

  const sortedCoaches = sortCoachesByElo({
    activeCoaches,
    eloRankings,
    standingsByTeamKey,
    displayNameByMember,
    displayNameByTeam,
  });

  // Tile 2: ELO LEADER (synced with Elo + AP-rank tie-broken leader)
  const rawEloLeader = eloRankings?.rankings[0];
  let eloLeaderTeamName: string | undefined;
  let eloLeaderDisplayName: string | undefined;
  let eloLeaderRating: number | undefined;
  if (rawEloLeader) {
    const rawRating = Math.round(rawEloLeader.rating);
    const topCoach = sortedCoaches[0];
    if (topCoach && topCoach.elo >= rawRating) {
      eloLeaderTeamName = topCoach.member.team_name;
      eloLeaderDisplayName = topCoach.coachName;
      eloLeaderRating = topCoach.elo;
    } else {
      const member = activeCoaches.find((m) => m.user_id === rawEloLeader.memberUserId);
      eloLeaderTeamName = member?.team_name;
      eloLeaderDisplayName =
        displayNameByMember.get(rawEloLeader.memberUserId) ??
        (member ? displayNameByTeam.get(member.team_key) : undefined) ??
        resolveCoachDisplayName({
          displayName: rawEloLeader.coachName,
          userName: rawEloLeader.userName,
        });
      eloLeaderRating = rawRating;
    }
    const resolvedLeaderName = eloLeaderDisplayName ?? rawEloLeader.coachName;
    const label = eloLeaderTeamName
      ? `${eloLeaderTeamName} · ${resolvedLeaderName}`
      : resolvedLeaderName;
    pulseTiles.push({
      key: "ELO LEADER",
      value: label,
      sub: `${(eloLeaderRating ?? rawRating).toLocaleString("en-US")} Elo`,
      teamName: eloLeaderTeamName,
    });
  }

  // Tile 3: RECRUITING
  if (recruiting?.available && recruiting.leagueStandings.length > 0) {
    const totalCommits = recruiting.leagueStandings.reduce(
      (sum, entry) => sum + (entry.commits?.total ?? 0),
      0,
    );
    const programCount = recruiting.leagueStandings.length;
    pulseTiles.push({
      key: "RECRUITING",
      value: `${totalCommits} ${totalCommits === 1 ? "commit" : "commits"}`,
      sub: `across all ${programCount} league programs`,
    });
  }

  // ---------- Body rows (Option C: Elo-sorted, zero .slice truncation) ----------
  const resolvedSeason = season ?? schedule?.season ?? snapshot?.response.period.season ?? 0;
  const currentWeekGames = (!isStaleLivePeriod && isGameWeek && schedule?.data && resolvedSeason > 0)
    ? schedule.data.filter(
        (game) => normalizeScheduleWeekIndex(game.displayed_week, resolvedSeason) === announcement.currentWeek,
      )
    : [];

  const membersByUserId = new Map(allMembers.map((m) => [m.user_id, m]));
  const membersByTeamKey = new Map(allMembers.map((m) => [m.team_key, m]));

  const bodyMode: "matchups" | "programs" = isGameWeek && !isStaleLivePeriod ? "matchups" : "programs";
  let matchups: WeekAdvanceMatchupRow[] | undefined;
  let programs: WeekAdvanceProgramRow[] | undefined;

  if (bodyMode === "matchups") {
    const hasCurrentWeekSlate = currentWeekGames.length > 0;
    matchups = sortedCoaches.map((entry): WeekAdvanceMatchupRow => {
      const coach = entry.member;
      const baseFields = {
        teamName: coach.team_name,
        coachName: entry.coachName,
        elo: entry.elo,
        apRank: entry.apRank,
        overall: entry.overall,
        eloPosition: entry.eloPosition,
      };
      if (hasCurrentWeekSlate) {
        const game = currentWeekGames.find(
          (g) => g.home.team_key === coach.team_key || g.away.team_key === coach.team_key,
        );
        if (!game) {
          return { ...baseFields, site: "BYE" };
        }
        const isHome = game.home.team_key === coach.team_key;
        const oppSide = isHome ? game.away : game.home;
        const oppStanding = standingsByTeamKey.get(oppSide.team_key);
        const oppRank = (oppStanding?.rank && oppStanding.rank > 0 ? oppStanding.rank : oppSide.rank_at_game) || undefined;
        const isPvp = isHumanPvpGame(game, syncUserIds);
        const opponentCoachName = isPvp
          ? resolveCoachName(
              oppSide,
              membersByUserId,
              membersByTeamKey,
              displayNameByMember,
              displayNameByTeam,
            )
          : undefined;
        return {
          ...baseFields,
          site: isHome ? "HOME" : "AWAY",
          opponentName: oppSide.team,
          opponentRank: oppRank && oppRank > 0 && oppRank <= 25 ? oppRank : undefined,
          opponentCoachName,
          isUserVsUser: isPvp,
        };
      }

      // Schedule unavailable fallback: Member.opponent
      const oppText = coach.opponent?.trim() ?? "";
      if (oppText.toLowerCase() === "bye") {
        return { ...baseFields, site: "BYE" };
      }
      if (oppText) {
        return {
          ...baseFields,
          fallbackOpponentText: `vs ${oppText}`,
        };
      }
      return baseFields;
    });
  } else {
    const recruitingByTeam = new Map(
      (recruiting?.leagueStandings ?? []).map((entry) => [entry.teamKey, entry]),
    );
    programs = sortedCoaches.map((entry): WeekAdvanceProgramRow => {
      const coach = entry.member;
      const cls = recruitingByTeam.get(coach.team_key);
      const recruitingSummary = cls
        ? `#${cls.rank} class · ${cls.commits.total} ${cls.commits.total === 1 ? "commit" : "commits"}`
        : undefined;
      return {
        teamName: coach.team_name,
        coachName: entry.coachName,
        elo: entry.elo,
        apRank: entry.apRank,
        overall: entry.overall,
        eloPosition: entry.eloPosition,
        recruitingSummary,
      };
    });
  }

  // ---------- What's New callouts ----------
  const callouts: WeekAdvanceCallout[] = [];

  // 1. ELO #1
  if (rawEloLeader) {
    const leaderName = eloLeaderDisplayName ?? rawEloLeader.coachName;
    const teamLabel = eloLeaderTeamName ?? leaderName;
    callouts.push({
      key: "ELO #1",
      title: `${teamLabel} leads`,
      body: `${leaderName} tops the Elo table heading into ${currentWeekName}.`,
      accent: "gold",
      logoTeamName: eloLeaderTeamName,
    });
  }

  // 2. TOP MATCHUP (game weeks, not stale) or THIS WEEK (non-game weeks)
  if (isGameWeek && !isStaleLivePeriod) {
    const pvpThisWeek = currentWeekGames
      .filter((game) => isHumanPvpGame(game, syncUserIds))
      .sort((a, b) => {
        const ra = rankScore(standingsByTeamKey.get(a.home.team_key)?.rank ?? a.home.rank_at_game) +
          rankScore(standingsByTeamKey.get(a.away.team_key)?.rank ?? a.away.rank_at_game);
        const rb = rankScore(standingsByTeamKey.get(b.home.team_key)?.rank ?? b.home.rank_at_game) +
          rankScore(standingsByTeamKey.get(b.away.team_key)?.rank ?? b.away.rank_at_game);
        return rb - ra || a.key - b.key;
      });

    if (pvpThisWeek.length > 0) {
      const top = pvpThisWeek[0];
      const homeRank = standingsByTeamKey.get(top.home.team_key)?.rank ?? top.home.rank_at_game ?? 0;
      const awayRank = standingsByTeamKey.get(top.away.team_key)?.rank ?? top.away.rank_at_game ?? 0;
      const homeStr = homeRank > 0 ? `#${homeRank} ${top.home.team}` : top.home.team;
      const awayStr = awayRank > 0 ? `#${awayRank} ${top.away.team}` : top.away.team;
      callouts.push({
        key: "TOP MATCHUP",
        title: `${homeStr} vs ${awayStr}`,
        body:
          pvpThisWeek.length === 1
            ? "The only user-vs-user game this week."
            : `${pvpThisWeek.length} user-vs-user games this week.`,
        accent: "orange",
        logoTeamName: top.away.team,
      });
    } else if (matchups && matchups.length > 0) {
      const withOpp = matchups
        .filter((row) => row.opponentName && (row.site === "HOME" || row.site === "AWAY"))
        .sort((a, b) => {
          const scoreA = rankScore(a.opponentRank);
          const scoreB = rankScore(b.opponentRank);
          return scoreB - scoreA || a.teamName.localeCompare(b.teamName);
        });
      if (withOpp.length > 0) {
        const best = withOpp[0];
        const oppStr = best.opponentRank ? `#${best.opponentRank} ${best.opponentName}` : best.opponentName!;
        const sep = best.site === "AWAY" ? "@" : "vs";
        callouts.push({
          key: "TOP MATCHUP",
          title: `${best.teamName} ${sep} ${oppStr}`,
          body: "Highest-ranked opponent on the slate.",
          accent: "orange",
          logoTeamName: best.opponentName,
        });
      }
    }
  } else if (!isGameWeek) {
    callouts.push({
      key: "THIS WEEK",
      title: "No games scheduled",
      body: "Use the time for recruiting and roster prep.",
      accent: "blue",
    });
  }

  // 3. RECRUITING WATCH
  if (recruiting?.available) {
    callouts.push({
      key: "RECRUITING WATCH",
      title: "Recruiting News is live",
      body: "New commits and flips for your class.",
      accent: "green",
    });
  } else {
    callouts.push({
      key: "RECRUITING WATCH",
      title: "Recruiting News",
      body: "Updates appear after the next Dynasty sync.",
      accent: "green",
    });
  }

  // 4. DAILY DRIVE
  if (latestEdition && latestEdition.status === "published") {
    const editionWeek = safeInGameEditionWeekLabel(latestEdition);
    callouts.push({
      key: "DAILY DRIVE",
      title: "Latest edition posted",
      body: editionWeek
        ? `Recaps, upsets and Elo movers from ${editionWeek}.`
        : "Recaps, upsets and Elo movers from last week.",
      accent: "blue",
      variant: "note",
    });
  } else {
    callouts.push({
      key: "DAILY DRIVE",
      title: "Daily Drive",
      body: "Recaps, upsets and Elo movers after games.",
      accent: "blue",
      variant: "note",
    });
  }

  let effectiveWeek = announcement.currentWeek;
  let effectiveDeadline = announcement.deadline;
  let deadlinePaused = false;
  try {
    const weekState = deps.getWeekState
      ? await deps.getWeekState()
      : await getReadyStore().getWeekState();
    if (weekState && weekState.apiPeriodKey === announcement.periodKey && weekState.overrideActive) {
      if (weekState.overrideWeekSet) {
        effectiveWeek = weekState.weekNumber;
      }
      if (weekState.overridePaused) {
        deadlinePaused = true;
        effectiveDeadline = undefined;
      } else if (weekState.overrideDeadlineSet && weekState.deadline) {
        effectiveDeadline = weekState.deadline;
      }
    }
  } catch {
    // Non-fatal: fall back to announcement payload.
  }

  return {
    dynastyName: league?.data?.name?.trim() || undefined,
    previousWeek: announcement.previousWeek,
    currentWeek: effectiveWeek,
    deadline: effectiveDeadline,
    deadlinePaused,
    pulseTiles,
    bodyMode,
    matchups,
    programs,
    callouts: callouts.slice(0, 4),
  };
}
