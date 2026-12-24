/**
 * Production data sources for /sportsbook. Kept separate from the pure loader
 * so unit tests can inject fakes without loading bot runtime modules.
 */

import { getLeagueConfig } from "@/bot/config";
import { getEloRankings } from "@/bot/elo";
import { getDynastyApiClient, getDynastyStatusSnapshot } from "@/bot/dynastyStatus";
import { getSeasonContextService } from "@/bot/seasonContext";
import { normalizeScheduleWeekIndex } from "@/bot/weekAdvanceCardData";
import { getSupabaseServiceClient, hasSupabaseServiceCredentials } from "@/lib/supabase/service";
import {
  ELIGIBLE_EPISODE_STATUSES,
  loadSportsbookData,
  mapRawEpisodeRow,
  type SportsbookActivePeriod,
  type SportsbookDeps,
  type SportsbookEpisodeCandidate,
  type SportsbookLiveInputs,
} from "./sportsbookData";
import type { SportsbookCoachInput, SportsbookGameInput } from "./sportsbookBoard";
import type { SportsbookIdentity } from "./sportsbookIdentity";
import type { RawParam } from "./sportsbookParams";
import { mapRawPickRow, type SportsbookPickRowInput } from "./sportsbookRecord";
import type { SportsbookRosterPlayer } from "./sportsbookScouting";
import type { SportsbookPageData } from "./sportsbookTypes";

async function defaultLoadEpisodes(dynastyId: string, seasonYear: number): Promise<SportsbookEpisodeCandidate[]> {
  const { data, error } = await getSupabaseServiceClient()
    .from("dynasty_blitz_episodes")
    .select("id, period_key, season_year, stage_index, week_index, week_label, status, is_dry_run, episode_revision, packet_json, updated_at, delivered_at")
    .eq("dynasty_id", dynastyId)
    .eq("season_year", seasonYear)
    .eq("is_dry_run", false)
    .in("status", Array.from(ELIGIBLE_EPISODE_STATUSES))
    .order("updated_at", { ascending: false })
    .limit(60);
  if (error) return [];
  return (data ?? []).map((r) => mapRawEpisodeRow(r as Record<string, unknown>));
}

async function defaultLoadSeasonPicks(dynastyId: string, seasonYear: number): Promise<SportsbookPickRowInput[]> {
  /* Missing table or empty table both yield an empty record. */
  const { data, error } = await getSupabaseServiceClient()
    .from("dynasty_blitz_pvp_picks")
    .select("*")
    .eq("dynasty_id", dynastyId)
    .eq("season_year", seasonYear)
    .order("created_at", { ascending: true });
  if (error) return [];
  return (data ?? []).map((r) => mapRawPickRow(r as Record<string, unknown>));
}

async function defaultGetActivePeriod(dynastyId: string): Promise<SportsbookActivePeriod | null> {
  try {
    const ctx = await getSeasonContextService().getActiveSeasonContext(dynastyId);
    return {
      seasonYear: ctx.seasonYear,
      stageIndex: ctx.stageIndex,
      weekIndex: ctx.weekIndex,
      apiPeriodKey: ctx.apiPeriodKey,
      lastSyncedAt: ctx.lastSyncedAt ?? null,
    };
  } catch {
    return null;
  }
}

async function defaultLoadLiveInputs(
  seasonYear: number,
  identity: SportsbookIdentity,
  leagueId: number | null,
): Promise<SportsbookLiveInputs> {
  const api = getDynastyApiClient();
  const [standings, schedule, elo, rosters, stats] = await Promise.all([
    api.listStandings({ period: "current" }).then((r) => r.data ?? []).catch(() => []),
    api.listSchedule({ season: seasonYear }).then((r) => r.data ?? []).catch(() => []),
    leagueId !== null ? getEloRankings(leagueId).catch(() => undefined) : Promise.resolve(undefined),
    api.listRosters().then((r) => r.data ?? []).catch(() => []),
    api.listPlayerStats().then((r) => r.data ?? []).catch(() => []),
  ]);

  const standingByTeam = new Map(standings.map((s) => [s.team_key, s]));
  const eloByMember = new Map<number, { rating: number; games: number }>();
  for (const r of elo?.rankings ?? []) eloByMember.set(r.memberUserId, { rating: r.rating, games: r.games });

  const coaches: SportsbookCoachInput[] = [];
  for (const [teamKey, name] of identity.coachByTeam) {
    const s = standingByTeam.get(teamKey);
    const memberUserId = identity.memberUserIdByTeam.get(teamKey);
    const e = memberUserId !== undefined ? eloByMember.get(memberUserId) : undefined;
    coaches.push({
      name,
      team: s?.name ?? identity.teamNameByTeam.get(teamKey) ?? "Team " + teamKey,
      teamId: teamKey,
      elo: e ? Math.round(e.rating) : null,
      ratedGames: e?.games ?? 0,
      apRank: s?.rank && s.rank > 0 ? s.rank : null,
      ovr: s?.overall ?? null,
      offense: s?.offense ?? null,
      defense: s?.defense ?? null,
      conference: s?.conference ?? null,
      wins: s?.wins ?? 0,
      losses: s?.losses ?? 0,
      pointsFor: s?.points_for ?? null,
      pointsAgainst: s?.points_against ?? null,
    });
  }

  const isUserSide = (side: { team_key: number; user_name?: string }) =>
    identity.coachByTeam.has(side.team_key) && !(side.user_name && side.user_name.trim().toLowerCase() === "pc-sync-01");

  const games: SportsbookGameInput[] = schedule
    .filter((g) => g.season === seasonYear)
    .map((g) => ({
      gameId: String(g.key),
      weekIndex: normalizeScheduleWeekIndex(g.displayed_week, g.season) ?? g.week,
      played: Boolean(g.played),
      homeTeamId: g.home.team_key,
      awayTeamId: g.away.team_key,
      homeTeamName: g.home.team,
      awayTeamName: g.away.team,
      homeScore: g.played && typeof g.home.score === "number" ? g.home.score : null,
      awayScore: g.played && typeof g.away.score === "number" ? g.away.score : null,
      homeIsUser: isUserSide(g.home),
      awayIsUser: isUserSide(g.away),
    }));

  return {
    coaches,
    games,
    roster: (rosters as SportsbookRosterPlayer[]).map((r) => ({
      player_key: r.player_key,
      team_key: r.team_key,
      name: r.name,
      position: r.position,
      overall: r.overall,
      injured: r.injured ?? null,
      ratings: r.ratings ?? null,
    })),
    playerStats: stats.map((s) => ({
      player_key: s.player_key,
      team_key: s.team_key,
      name: s.name,
      position: s.position,
      stats: s.stats ?? null,
    })),
  };
}

export function createDefaultSportsbookDeps(): SportsbookDeps {
  return {
    hasCredentials: () => hasSupabaseServiceCredentials(),
    dynastyId: () => getLeagueConfig().dynastyId,
    listSeasons: (dynastyId) => getSeasonContextService().listSeasons(dynastyId).catch(() => []),
    getActivePeriod: defaultGetActivePeriod,
    loadIdentity: async () => {
      const snapshot = await getDynastyStatusSnapshot({ cacheMaxAgeMs: 60_000 });
      memberUserIdByTeamCache.clear();
      for (const m of snapshot.response.data) memberUserIdByTeamCache.set(m.team_key, m.user_id);
      return {
        members: snapshot.response.data.map((m) => ({
          user_id: m.user_id,
          user_name: m.user_name,
          team_key: m.team_key,
          team_name: m.team_name,
        })),
        links: snapshot.links.map((l) => ({ memberUserId: l.memberUserId, teamKey: l.teamKey, displayName: l.displayName })),
        leagueId: snapshot.response.league_id ?? null,
        seasonYear: snapshot.response.period?.season ?? null,
        pulledAt: snapshot.pulledAt ?? null,
      };
    },
    loadEpisodes: defaultLoadEpisodes,
    loadSeasonPicks: defaultLoadSeasonPicks,
    loadLiveInputs: (seasonYear, identity, leagueId) => {
      for (const [teamKey, userId] of memberUserIdByTeamCache) identity.memberUserIdByTeam.set(teamKey, userId);
      return defaultLoadLiveInputs(seasonYear, identity, leagueId);
    },
  };
}

const memberUserIdByTeamCache = new Map<number, number>();

/** Load /sportsbook page data from Supabase and the Dynasty API. */
export function loadSportsbookPageData(rawSeason: RawParam): Promise<SportsbookPageData> {
  return loadSportsbookData(rawSeason, createDefaultSportsbookDeps());
}
