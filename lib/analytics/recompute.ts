/* IO orchestration for recomputing and persisting CFB analytics snapshots.
   Single-flight per dynasty; never imports from bot/ or next/cache. */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { DynastyClient } from "cfb27-dynasty";
import { apiPeriodToScheduleIndex } from "@/lib/season/labels";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { computeAnalyticsSnapshot } from "./computeSnapshot";
import { createAnalyticsRepository, type AnalyticsRepository } from "./repository";
import type {
  AnalyticsEloHistoryInput,
  AnalyticsMemberLinkInput,
  AnalyticsRosterPlayerInput,
  AnalyticsRunStatus,
  AnalyticsSnapshot,
  AnalyticsTrigger,
} from "./types";

export interface RecomputeAnalyticsOptions {
  dynastyId: string;
  trigger: AnalyticsTrigger;
  apiClient: Pick<
    DynastyClient,
    | "getLeague"
    | "listMembers"
    | "listRosters"
    | "listSchedule"
    | "listStandings"
    | "listTeamStats"
    | "listPlayerStats"
  >;
  supabaseClient?: SupabaseClient;
  repository?: AnalyticsRepository;
  seasonYear?: number;
  weekIndex?: number;
  dryRun?: boolean;
  force?: boolean;
  timeoutMs?: number;
}

export interface RecomputeAnalyticsResult {
  status: AnalyticsRunStatus;
  dynastyId: string;
  seasonNumber: number;
  seasonYear: number;
  weekIndex: number;
  sourceDataVersion: number | null;
  rosterRows: number;
  matchupRows: number;
  teamSeasonRows: number;
  playerRows: number;
  warnings: string[];
  snapshot?: AnalyticsSnapshot;
}

const inFlightByDynasty = new Map<string, Promise<RecomputeAnalyticsResult>>();

async function resolveSeasonNumber(
  db: SupabaseClient,
  dynastyId: string,
  seasonYear: number,
): Promise<number> {
  const { data } = await db
    .from("dynasty_seasons")
    .select("season_number")
    .eq("dynasty_id", dynastyId)
    .eq("season_year", seasonYear)
    .maybeSingle();
  const num = data ? Number((data as { season_number: number }).season_number) : NaN;
  return Number.isFinite(num) && num >= 1 ? num : 1;
}

async function loadMemberLinks(
  db: SupabaseClient,
  leagueId: number,
): Promise<AnalyticsMemberLinkInput[]> {
  const { data, error } = await db
    .from("dynasty_member_links")
    .select("discord_user_id, member_user_id, team_key, display_name")
    .eq("league_id", leagueId);
  if (error || !data) return [];
  return data.map((row) => {
    const r = row as Record<string, unknown>;
    return {
      discord_user_id: typeof r.discord_user_id === "string" ? r.discord_user_id : null,
      member_user_id: Number(r.member_user_id),
      team_key: Number(r.team_key),
      display_name: typeof r.display_name === "string" ? r.display_name : null,
    };
  });
}

async function loadEloHistory(
  db: SupabaseClient,
  leagueId: number,
  seasonYear: number,
): Promise<AnalyticsEloHistoryInput[]> {
  const { data, error } = await db
    .from("elo_rating_history")
    .select("game_key, player_key, opponent_key, rating_before")
    .eq("league_id", leagueId)
    .eq("season", seasonYear);
  if (error || !data) return [];
  return data.map((row) => {
    const r = row as Record<string, unknown>;
    return {
      game_key: String(r.game_key),
      player_key: String(r.player_key),
      opponent_key: String(r.opponent_key),
      rating_before: Number(r.rating_before),
    };
  });
}

async function runRecomputeInternal(
  options: RecomputeAnalyticsOptions,
): Promise<RecomputeAnalyticsResult> {
  const startedAt = new Date().toISOString();
  const db = options.supabaseClient ?? getSupabaseServiceClient();
  const repo = options.repository ?? createAnalyticsRepository(db);
  const reqOpts = options.timeoutMs ? { timeoutMs: Math.min(options.timeoutMs, 20_000) } : { timeoutMs: 15_000 };

  const leagueRes = await options.apiClient.getLeague(reqOpts);
  const league = leagueRes.data;
  const leagueId = leagueRes.league_id;
  const currentPeriod = league.current_period;
  const activeSeasonYear = currentPeriod?.season ?? league.calendar_year;
  const activeWeekIndex =
    (currentPeriod
      ? apiPeriodToScheduleIndex(currentPeriod.season, currentPeriod.season_text)
      : undefined) ?? 1;

  const targetSeasonYear = options.seasonYear ?? activeSeasonYear;
  const targetWeekIndex = options.weekIndex ?? activeWeekIndex;
  const isCurrentWeek =
    targetSeasonYear === activeSeasonYear && targetWeekIndex === activeWeekIndex;
  const sourceDataVersion =
    typeof leagueRes.data_version === "number" ? leagueRes.data_version : null;

  const seasonNumber = await resolveSeasonNumber(db, options.dynastyId, targetSeasonYear);

  /* Skip unchanged recomputes unless force or cli_backfill or dryRun. */
  if (!options.dryRun && !options.force && options.trigger !== "cli_backfill" && sourceDataVersion !== null) {
    const latestOk = await repo.getLatestOkRun(options.dynastyId, seasonNumber, targetWeekIndex);
    if (latestOk && latestOk.source_data_version === sourceDataVersion) {
      /* Unchanged data: return early without logging a skipped_unchanged run row,
         so frequent scheduler polls do not fill dynasty_analytics_runs with no-op rows. */
      return {
        status: "skipped_unchanged",
        dynastyId: options.dynastyId,
        seasonNumber,
        seasonYear: targetSeasonYear,
        weekIndex: targetWeekIndex,
        sourceDataVersion,
        rosterRows: latestOk.roster_rows,
        matchupRows: latestOk.matchup_rows,
        teamSeasonRows: latestOk.team_season_rows,
        playerRows: latestOk.player_rows,
        warnings: [],
      };
    }
  }

  try {
    const [
      membersRes,
      rostersRes,
      scheduleRes,
      standingsRes,
      teamStatsRes,
      playerStatsRes,
      memberLinks,
      eloHistory,
    ] = await Promise.all([
      options.apiClient.listMembers(undefined, reqOpts),
      options.apiClient.listRosters({ season: targetSeasonYear, scope: "user" }, reqOpts),
      options.apiClient.listSchedule({ season: targetSeasonYear }, reqOpts),
      options.apiClient.listStandings(undefined, reqOpts),
      options.apiClient.listTeamStats(undefined, reqOpts),
      options.apiClient.listPlayerStats(undefined, reqOpts),
      loadMemberLinks(db, leagueId),
      loadEloHistory(db, leagueId, targetSeasonYear),
    ]);

    const playerStatsSeasonMatches =
      !playerStatsRes.period || playerStatsRes.period.season === targetSeasonYear;

    const snapshot = computeAnalyticsSnapshot({
      dynastyId: options.dynastyId,
      seasonNumber,
      seasonYear: targetSeasonYear,
      weekIndex: targetWeekIndex,
      isCurrentWeek,
      sourceDataVersion,
      statsPeriodId: teamStatsRes.period?.id ?? currentPeriod?.id ?? null,
      playerStatsSeasonMatches,
      members: membersRes.data ?? [],
      memberLinks,
      rosters: (rostersRes.data ?? []) as unknown as AnalyticsRosterPlayerInput[],
      schedule: scheduleRes.data ?? [],
      standings: standingsRes.data ?? [],
      teamStats: teamStatsRes.data ?? [],
      playerStats: playerStatsRes.data ?? [],
      eloHistory,
      computedAt: new Date().toISOString(),
    });

    if (options.dryRun) {
      return {
        status: "ok",
        dynastyId: options.dynastyId,
        seasonNumber,
        seasonYear: targetSeasonYear,
        weekIndex: targetWeekIndex,
        sourceDataVersion,
        rosterRows: snapshot.rosterRows.length,
        matchupRows: snapshot.matchupRows.length,
        teamSeasonRows: snapshot.teamSeasonRows.length,
        playerRows: snapshot.playerRows.length,
        warnings: snapshot.warnings,
        snapshot,
      };
    }

    const counts = await repo.persistSnapshot(snapshot);
    await repo.recordRun({
      dynasty_id: options.dynastyId,
      season_number: seasonNumber,
      week_index: targetWeekIndex,
      trigger: options.trigger,
      status: "ok",
      source_data_version: sourceDataVersion,
      roster_rows: counts.rosterRows,
      matchup_rows: counts.matchupRows,
      team_season_rows: counts.teamSeasonRows,
      player_rows: counts.playerRows,
      warnings_json: snapshot.warnings,
      error: null,
      started_at: startedAt,
      finished_at: new Date().toISOString(),
    });

    return {
      status: "ok",
      dynastyId: options.dynastyId,
      seasonNumber,
      seasonYear: targetSeasonYear,
      weekIndex: targetWeekIndex,
      sourceDataVersion,
      ...counts,
      warnings: snapshot.warnings,
      snapshot,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!options.dryRun) {
      await repo
        .recordRun({
          dynasty_id: options.dynastyId,
          season_number: seasonNumber,
          week_index: targetWeekIndex,
          trigger: options.trigger,
          status: "failed",
          source_data_version: sourceDataVersion,
          roster_rows: 0,
          matchup_rows: 0,
          team_season_rows: 0,
          player_rows: 0,
          warnings_json: [],
          error: message,
          started_at: startedAt,
          finished_at: new Date().toISOString(),
        })
        .catch(() => undefined);
    }
    throw error;
  }
}

export async function recomputeCfbAnalyticsSnapshot(
  options: RecomputeAnalyticsOptions,
): Promise<RecomputeAnalyticsResult> {
  const existing = inFlightByDynasty.get(options.dynastyId);
  if (existing) return existing;

  const task = runRecomputeInternal(options).finally(() => {
    inFlightByDynasty.delete(options.dynastyId);
  });
  inFlightByDynasty.set(options.dynastyId, task);
  return task;
}
