/* Supabase service-role persistence for pre-calculated CFB analytics tables. */

import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import type {
  AnalyticsRunRow,
  AnalyticsSnapshot,
  MatchupSpeedAnalyticsRow,
  PlayerSeasonAnalyticsRow,
  TeamRosterAnalyticsRow,
  TeamSeasonAnalyticsRow,
} from "./types";

export interface AnalyticsRepository {
  persistSnapshot(snapshot: AnalyticsSnapshot): Promise<{
    rosterRows: number;
    matchupRows: number;
    teamSeasonRows: number;
    playerRows: number;
  }>;
  recordRun(run: Omit<AnalyticsRunRow, "id">): Promise<AnalyticsRunRow | null>;
  getLatestOkRun(
    dynastyId: string,
    seasonNumber: number,
    weekIndex: number,
  ): Promise<AnalyticsRunRow | null>;
  getLatestComputedWeek(
    dynastyId: string,
    seasonNumber: number,
    maxWeekIndex?: number,
  ): Promise<number | null>;
  readRosterRows(
    dynastyId: string,
    seasonNumber: number,
    weekIndex: number,
  ): Promise<TeamRosterAnalyticsRow[]>;
  readMatchupRows(
    dynastyId: string,
    seasonNumber: number,
    weekIndex: number,
  ): Promise<MatchupSpeedAnalyticsRow[]>;
  readTeamSeasonRows(
    dynastyId: string,
    seasonNumber: number,
    weekIndex: number,
  ): Promise<TeamSeasonAnalyticsRow[]>;
  readPlayerSeasonRows(
    dynastyId: string,
    seasonNumber: number,
    weekIndex: number,
  ): Promise<PlayerSeasonAnalyticsRow[]>;
  readTeamSeasonSeries(
    dynastyId: string,
    options?: { seasonNumber?: number; teamId?: number },
  ): Promise<TeamSeasonAnalyticsRow[]>;
}

export function createAnalyticsRepository(client?: SupabaseClient): AnalyticsRepository {
  const db = (): SupabaseClient => client ?? getSupabaseServiceClient();

  async function cleanupSingleKeySlice(
    table: string,
    dynastyId: string,
    seasonNumber: number,
    weekIndex: number,
    keyColumn: string,
    keepKeys: readonly number[],
  ): Promise<void> {
    const { data: existing, error: selErr } = await db()
      .from(table)
      .select(keyColumn)
      .eq("dynasty_id", dynastyId)
      .eq("season_number", seasonNumber)
      .eq("week_index", weekIndex);
    if (selErr) throw selErr;

    const keepSet = new Set(keepKeys.map((k) => Number(k)));
    const staleKeys = (existing ?? [])
      .map((row) => Number((row as unknown as Record<string, unknown>)[keyColumn]))
      .filter((k) => Number.isFinite(k) && !keepSet.has(k));

    if (staleKeys.length === 0) return;

    const { error: delErr } = await db()
      .from(table)
      .delete()
      .eq("dynasty_id", dynastyId)
      .eq("season_number", seasonNumber)
      .eq("week_index", weekIndex)
      .in(keyColumn, staleKeys);
    if (delErr) throw delErr;
  }

  async function cleanupMatchupSlice(
    dynastyId: string,
    seasonNumber: number,
    weekIndex: number,
    keepPairs: ReadonlyArray<{ game_key: number; offense_team_id: number }>,
  ): Promise<void> {
    const { data: existing, error: selErr } = await db()
      .from("dynasty_matchup_speed_analytics")
      .select("game_key, offense_team_id")
      .eq("dynasty_id", dynastyId)
      .eq("season_number", seasonNumber)
      .eq("week_index", weekIndex);
    if (selErr) throw selErr;

    const keepSet = new Set(keepPairs.map((p) => `${p.game_key}:${p.offense_team_id}`));
    const stale = (existing ?? []).filter((row) => {
      const r = row as unknown as { game_key: number; offense_team_id: number };
      return !keepSet.has(`${Number(r.game_key)}:${Number(r.offense_team_id)}`);
    });

    for (const row of stale) {
      const r = row as unknown as { game_key: number; offense_team_id: number };
      const { error: delErr } = await db()
        .from("dynasty_matchup_speed_analytics")
        .delete()
        .eq("dynasty_id", dynastyId)
        .eq("season_number", seasonNumber)
        .eq("week_index", weekIndex)
        .eq("game_key", Number(r.game_key))
        .eq("offense_team_id", Number(r.offense_team_id));
      if (delErr) throw delErr;
    }
  }

  return {
    async persistSnapshot(snapshot: AnalyticsSnapshot) {
      const { dynastyId, seasonNumber, weekIndex } = snapshot;

      if (snapshot.rosterRows.length > 0) {
        const { error } = await db()
          .from("dynasty_team_roster_analytics")
          .upsert(snapshot.rosterRows, {
            onConflict: "dynasty_id,season_number,week_index,team_id",
          });
        if (error) throw error;
      }
      await cleanupSingleKeySlice(
        "dynasty_team_roster_analytics",
        dynastyId,
        seasonNumber,
        weekIndex,
        "team_id",
        snapshot.rosterRows.map((r) => r.team_id),
      );

      if (snapshot.matchupRows.length > 0) {
        const { error } = await db()
          .from("dynasty_matchup_speed_analytics")
          .upsert(snapshot.matchupRows, {
            onConflict: "dynasty_id,season_number,week_index,game_key,offense_team_id",
          });
        if (error) throw error;
      }
      await cleanupMatchupSlice(
        dynastyId,
        seasonNumber,
        weekIndex,
        snapshot.matchupRows.map((r) => ({
          game_key: r.game_key,
          offense_team_id: r.offense_team_id,
        })),
      );

      if (snapshot.teamSeasonRows.length > 0) {
        const { error } = await db()
          .from("dynasty_team_season_analytics")
          .upsert(snapshot.teamSeasonRows, {
            onConflict: "dynasty_id,season_number,week_index,team_id",
          });
        if (error) throw error;
      }
      await cleanupSingleKeySlice(
        "dynasty_team_season_analytics",
        dynastyId,
        seasonNumber,
        weekIndex,
        "team_id",
        snapshot.teamSeasonRows.map((r) => r.team_id),
      );

      if (snapshot.playerRows.length > 0) {
        const { error } = await db()
          .from("dynasty_player_season_analytics")
          .upsert(snapshot.playerRows, {
            onConflict: "dynasty_id,season_number,week_index,player_key",
          });
        if (error) throw error;
      }
      await cleanupSingleKeySlice(
        "dynasty_player_season_analytics",
        dynastyId,
        seasonNumber,
        weekIndex,
        "player_key",
        snapshot.playerRows.map((r) => r.player_key),
      );

      return {
        rosterRows: snapshot.rosterRows.length,
        matchupRows: snapshot.matchupRows.length,
        teamSeasonRows: snapshot.teamSeasonRows.length,
        playerRows: snapshot.playerRows.length,
      };
    },

    async recordRun(run: Omit<AnalyticsRunRow, "id">): Promise<AnalyticsRunRow | null> {
      const { data, error } = await db()
        .from("dynasty_analytics_runs")
        .insert(run)
        .select("*")
        .maybeSingle();
      if (error) throw error;
      return (data as AnalyticsRunRow | null) ?? null;
    },

    async getLatestOkRun(
      dynastyId: string,
      seasonNumber: number,
      weekIndex: number,
    ): Promise<AnalyticsRunRow | null> {
      const { data, error } = await db()
        .from("dynasty_analytics_runs")
        .select("*")
        .eq("dynasty_id", dynastyId)
        .eq("season_number", seasonNumber)
        .eq("week_index", weekIndex)
        .eq("status", "ok")
        .order("started_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      return (data as AnalyticsRunRow | null) ?? null;
    },

    async getLatestComputedWeek(
      dynastyId: string,
      seasonNumber: number,
      maxWeekIndex?: number,
    ): Promise<number | null> {
      let query = db()
        .from("dynasty_team_roster_analytics")
        .select("week_index")
        .eq("dynasty_id", dynastyId)
        .eq("season_number", seasonNumber);
      if (typeof maxWeekIndex === "number" && Number.isFinite(maxWeekIndex)) {
        query = query.lte("week_index", maxWeekIndex);
      }
      const { data, error } = await query
        .order("week_index", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      const w = Number((data as { week_index: number }).week_index);
      return Number.isFinite(w) ? w : null;
    },

    async readRosterRows(dynastyId, seasonNumber, weekIndex) {
      const { data, error } = await db()
        .from("dynasty_team_roster_analytics")
        .select("*")
        .eq("dynasty_id", dynastyId)
        .eq("season_number", seasonNumber)
        .eq("week_index", weekIndex)
        .order("team_id", { ascending: true });
      if (error) throw error;
      return (data ?? []) as TeamRosterAnalyticsRow[];
    },

    async readMatchupRows(dynastyId, seasonNumber, weekIndex) {
      const { data, error } = await db()
        .from("dynasty_matchup_speed_analytics")
        .select("*")
        .eq("dynasty_id", dynastyId)
        .eq("season_number", seasonNumber)
        .eq("week_index", weekIndex)
        .order("game_week_index", { ascending: true })
        .order("game_key", { ascending: true });
      if (error) throw error;
      return (data ?? []) as MatchupSpeedAnalyticsRow[];
    },

    async readTeamSeasonRows(dynastyId, seasonNumber, weekIndex) {
      const { data, error } = await db()
        .from("dynasty_team_season_analytics")
        .select("*")
        .eq("dynasty_id", dynastyId)
        .eq("season_number", seasonNumber)
        .eq("week_index", weekIndex)
        .order("team_id", { ascending: true });
      if (error) throw error;
      return (data ?? []) as TeamSeasonAnalyticsRow[];
    },

    async readPlayerSeasonRows(dynastyId, seasonNumber, weekIndex) {
      const { data, error } = await db()
        .from("dynasty_player_season_analytics")
        .select("*")
        .eq("dynasty_id", dynastyId)
        .eq("season_number", seasonNumber)
        .eq("week_index", weekIndex)
        .order("player_key", { ascending: true });
      if (error) throw error;
      return (data ?? []) as PlayerSeasonAnalyticsRow[];
    },

    async readTeamSeasonSeries(dynastyId, options = {}) {
      let query = db()
        .from("dynasty_team_season_analytics")
        .select("*")
        .eq("dynasty_id", dynastyId);
      if (typeof options.seasonNumber === "number") {
        query = query.eq("season_number", options.seasonNumber);
      }
      if (typeof options.teamId === "number") {
        query = query.eq("team_id", options.teamId);
      }
      const { data, error } = await query
        .order("season_number", { ascending: true })
        .order("week_index", { ascending: true })
        .order("team_id", { ascending: true });
      if (error) throw error;
      return (data ?? []) as TeamSeasonAnalyticsRow[];
    },
  };
}
