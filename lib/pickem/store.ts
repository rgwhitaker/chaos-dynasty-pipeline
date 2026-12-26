import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseServiceClient, hasSupabaseServiceCredentials } from "@/lib/supabase/service";
import type {
  PickemGameCategory,
  PickemGameRow,
  PickemPickMode,
  PickemPickResultStatus,
  PickemPickRow,
  PickemPickSide,
  PickemTiebreakerRow,
  PickemWeekRow,
  PickemWeekStatus,
  SurvivorPickResultStatus,
  SurvivorPickRow,
  SurvivorSettingsRow,
} from "./types";

interface DbWeekRow {
  id: string;
  dynasty_id: string;
  league_id: number;
  season_year: number;
  week_index: number;
  week_label: string;
  status: PickemWeekStatus;
  lock_at: string | null;
  tiebreaker_game_key: number | string | null;
  tiebreaker_actual_total: number | null;
  reminder_message_id: string | null;
  reminder_posted_at: string | null;
  results_message_id: string | null;
  results_posted_at: string | null;
  opened_at: string;
  scored_at: string | null;
}

interface DbGameRow {
  id: string;
  dynasty_id: string;
  season_year: number;
  week_index: number;
  game_key: number | string;
  sort_order: number;
  category: PickemGameCategory;
  home_team_key: number | string;
  home_team_name: string;
  home_coach_name: string | null;
  home_rank: number | null;
  away_team_key: number | string;
  away_team_name: string;
  away_coach_name: string | null;
  away_rank: number | null;
  spread_home: number | string | null;
  over_under: number | string | null;
  is_tiebreaker: boolean;
  is_played: boolean;
  home_score: number | null;
  away_score: number | null;
  winner_team_key: number | string | null;
  ats_winner_side: "home" | "away" | "push" | null;
  commissioner_override: boolean;
}

interface DbPickRow {
  id: string;
  dynasty_id: string;
  season_year: number;
  week_index: number;
  game_key: number | string;
  discord_user_id: string;
  coach_display_name: string;
  coach_team_key: number | string | null;
  picked_team_key: number | string;
  picked_side: PickemPickSide;
  pick_mode: PickemPickMode;
  result_status: PickemPickResultStatus;
  points_awarded: number | string;
  commissioner_override: boolean;
  submitted_at: string;
  updated_at: string;
}

interface DbTiebreakerRow {
  id: string;
  dynasty_id: string;
  season_year: number;
  week_index: number;
  discord_user_id: string;
  coach_display_name: string;
  predicted_total: number;
  updated_at: string;
}

interface DbSurvivorSettingsRow {
  dynasty_id: string;
  season_year: number;
  max_strikes: number;
  allow_team_reuse: boolean;
  updated_by_discord_id: string | null;
  updated_at: string;
}

interface DbSurvivorPickRow {
  id: string;
  dynasty_id: string;
  season_year: number;
  week_index: number;
  week_label: string;
  discord_user_id: string;
  coach_display_name: string;
  coach_team_key: number | string | null;
  game_key: number | string;
  picked_team_key: number | string;
  picked_team_name: string;
  opponent_team_name: string;
  result_status: SurvivorPickResultStatus;
  strikes_added: number;
  commissioner_override: boolean;
  submitted_at: string;
  updated_at: string;
}

function numOrNull(val: number | string | null | undefined): number | null {
  if (val === null || val === undefined) return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function mapWeek(row: DbWeekRow): PickemWeekRow {
  return {
    id: row.id,
    dynastyId: row.dynasty_id,
    leagueId: row.league_id,
    seasonYear: row.season_year,
    weekIndex: row.week_index,
    weekLabel: row.week_label,
    status: row.status,
    lockAt: row.lock_at,
    tiebreakerGameKey: numOrNull(row.tiebreaker_game_key),
    tiebreakerActualTotal: row.tiebreaker_actual_total,
    reminderMessageId: row.reminder_message_id,
    reminderPostedAt: row.reminder_posted_at,
    resultsMessageId: row.results_message_id,
    resultsPostedAt: row.results_posted_at,
    openedAt: row.opened_at,
    scoredAt: row.scored_at,
  };
}

function mapGame(row: DbGameRow): PickemGameRow {
  return {
    id: row.id,
    dynastyId: row.dynasty_id,
    seasonYear: row.season_year,
    weekIndex: row.week_index,
    gameKey: Number(row.game_key),
    sortOrder: row.sort_order,
    category: row.category,
    homeTeamKey: Number(row.home_team_key),
    homeTeamName: row.home_team_name,
    homeCoachName: row.home_coach_name,
    homeRank: row.home_rank,
    awayTeamKey: Number(row.away_team_key),
    awayTeamName: row.away_team_name,
    awayCoachName: row.away_coach_name,
    awayRank: row.away_rank,
    spreadHome: numOrNull(row.spread_home),
    overUnder: numOrNull(row.over_under),
    isTiebreaker: row.is_tiebreaker,
    isPlayed: row.is_played,
    homeScore: row.home_score,
    awayScore: row.away_score,
    winnerTeamKey: numOrNull(row.winner_team_key),
    atsWinnerSide: row.ats_winner_side,
    commissionerOverride: row.commissioner_override,
  };
}

function mapPick(row: DbPickRow): PickemPickRow {
  return {
    id: row.id,
    dynastyId: row.dynasty_id,
    seasonYear: row.season_year,
    weekIndex: row.week_index,
    gameKey: Number(row.game_key),
    discordUserId: row.discord_user_id,
    coachDisplayName: row.coach_display_name,
    coachTeamKey: numOrNull(row.coach_team_key),
    pickedTeamKey: Number(row.picked_team_key),
    pickedSide: row.picked_side,
    pickMode: row.pick_mode,
    resultStatus: row.result_status,
    pointsAwarded: Number(row.points_awarded),
    commissionerOverride: row.commissioner_override,
    submittedAt: row.submitted_at,
    updatedAt: row.updated_at,
  };
}

function mapTiebreaker(row: DbTiebreakerRow): PickemTiebreakerRow {
  return {
    id: row.id,
    dynastyId: row.dynasty_id,
    seasonYear: row.season_year,
    weekIndex: row.week_index,
    discordUserId: row.discord_user_id,
    coachDisplayName: row.coach_display_name,
    predictedTotal: row.predicted_total,
    updatedAt: row.updated_at,
  };
}

function mapSurvivorSettings(row: DbSurvivorSettingsRow): SurvivorSettingsRow {
  return {
    dynastyId: row.dynasty_id,
    seasonYear: row.season_year,
    maxStrikes: row.max_strikes,
    allowTeamReuse: row.allow_team_reuse,
    updatedByDiscordId: row.updated_by_discord_id,
    updatedAt: row.updated_at,
  };
}

function mapSurvivorPick(row: DbSurvivorPickRow): SurvivorPickRow {
  return {
    id: row.id,
    dynastyId: row.dynasty_id,
    seasonYear: row.season_year,
    weekIndex: row.week_index,
    weekLabel: row.week_label,
    discordUserId: row.discord_user_id,
    coachDisplayName: row.coach_display_name,
    coachTeamKey: numOrNull(row.coach_team_key),
    gameKey: Number(row.game_key),
    pickedTeamKey: Number(row.picked_team_key),
    pickedTeamName: row.picked_team_name,
    opponentTeamName: row.opponent_team_name,
    resultStatus: row.result_status,
    strikesAdded: row.strikes_added,
    commissionerOverride: row.commissioner_override,
    submittedAt: row.submitted_at,
    updatedAt: row.updated_at,
  };
}

export interface PickemStore {
  listWeeks(dynastyId: string, seasonYear: number): Promise<PickemWeekRow[]>;
  getWeek(dynastyId: string, seasonYear: number, weekIndex: number): Promise<PickemWeekRow | null>;
  upsertWeek(input: {
    dynastyId: string;
    leagueId: number;
    seasonYear: number;
    weekIndex: number;
    weekLabel: string;
    status?: PickemWeekStatus;
    lockAt?: string | null;
    tiebreakerGameKey?: number | null;
    tiebreakerActualTotal?: number | null;
    scoredAt?: string | null;
  }): Promise<PickemWeekRow>;
  markReminderPosted(
    dynastyId: string,
    seasonYear: number,
    weekIndex: number,
    messageId: string,
  ): Promise<void>;
  markResultsPosted(
    dynastyId: string,
    seasonYear: number,
    weekIndex: number,
    messageId: string,
  ): Promise<void>;
  listGamesForWeek(dynastyId: string, seasonYear: number, weekIndex: number): Promise<PickemGameRow[]>;
  upsertGames(games: PickemGameRow[]): Promise<void>;
  listPicksForWeek(dynastyId: string, seasonYear: number, weekIndex: number): Promise<PickemPickRow[]>;
  listSeasonPicks(dynastyId: string, seasonYear: number): Promise<PickemPickRow[]>;
  upsertPicks(picks: PickemPickRow[]): Promise<void>;
  listTiebreakersForWeek(
    dynastyId: string,
    seasonYear: number,
    weekIndex: number,
  ): Promise<PickemTiebreakerRow[]>;
  listSeasonTiebreakers(dynastyId: string, seasonYear: number): Promise<PickemTiebreakerRow[]>;
  upsertTiebreaker(tb: PickemTiebreakerRow): Promise<void>;
  getSurvivorSettings(dynastyId: string, seasonYear: number): Promise<SurvivorSettingsRow>;
  upsertSurvivorSettings(input: {
    dynastyId: string;
    seasonYear: number;
    maxStrikes: number;
    allowTeamReuse?: boolean;
    updatedByDiscordId: string | null;
  }): Promise<SurvivorSettingsRow>;
  listSeasonSurvivorPicks(dynastyId: string, seasonYear: number): Promise<SurvivorPickRow[]>;
  upsertSurvivorPick(pick: SurvivorPickRow): Promise<void>;
  upsertSurvivorPicks(picks: SurvivorPickRow[]): Promise<void>;
  resetWeek(dynastyId: string, seasonYear: number, weekIndex: number): Promise<void>;
}

export class SupabasePickemStore implements PickemStore {
  constructor(private readonly client: SupabaseClient) {}

  async listWeeks(dynastyId: string, seasonYear: number): Promise<PickemWeekRow[]> {
    const { data, error } = await this.client
      .from("pickem_weeks")
      .select("*")
      .eq("dynasty_id", dynastyId)
      .eq("season_year", seasonYear)
      .order("week_index", { ascending: true });
    if (error) throw new Error(`Failed to list pickem_weeks: ${error.message}`);
    return (data as DbWeekRow[]).map(mapWeek);
  }

  async getWeek(
    dynastyId: string,
    seasonYear: number,
    weekIndex: number,
  ): Promise<PickemWeekRow | null> {
    const { data, error } = await this.client
      .from("pickem_weeks")
      .select("*")
      .eq("dynasty_id", dynastyId)
      .eq("season_year", seasonYear)
      .eq("week_index", weekIndex)
      .maybeSingle();
    if (error) throw new Error(`Failed to get pickem_weeks: ${error.message}`);
    return data ? mapWeek(data as DbWeekRow) : null;
  }

  async upsertWeek(input: {
    dynastyId: string;
    leagueId: number;
    seasonYear: number;
    weekIndex: number;
    weekLabel: string;
    status?: PickemWeekStatus;
    lockAt?: string | null;
    tiebreakerGameKey?: number | null;
    tiebreakerActualTotal?: number | null;
    scoredAt?: string | null;
  }): Promise<PickemWeekRow> {
    const existing = await this.getWeek(input.dynastyId, input.seasonYear, input.weekIndex);
    const nowIso = new Date().toISOString();
    const payload = {
      dynasty_id: input.dynastyId,
      league_id: input.leagueId,
      season_year: input.seasonYear,
      week_index: input.weekIndex,
      week_label: input.weekLabel,
      status: input.status ?? existing?.status ?? "open",
      lock_at: input.lockAt !== undefined ? input.lockAt : (existing?.lockAt ?? null),
      tiebreaker_game_key:
        input.tiebreakerGameKey !== undefined
          ? input.tiebreakerGameKey
          : (existing?.tiebreakerGameKey ?? null),
      tiebreaker_actual_total:
        input.tiebreakerActualTotal !== undefined
          ? input.tiebreakerActualTotal
          : (existing?.tiebreakerActualTotal ?? null),
      scored_at: input.scoredAt !== undefined ? input.scoredAt : (existing?.scoredAt ?? null),
      updated_at: nowIso,
    };

    const { data, error } = await this.client
      .from("pickem_weeks")
      .upsert(payload, { onConflict: "dynasty_id,season_year,week_index" })
      .select("*")
      .single();
    if (error) throw new Error(`Failed to upsert pickem_weeks: ${error.message}`);
    return mapWeek(data as DbWeekRow);
  }

  async markReminderPosted(
    dynastyId: string,
    seasonYear: number,
    weekIndex: number,
    messageId: string,
  ): Promise<void> {
    const nowIso = new Date().toISOString();
    const { error } = await this.client
      .from("pickem_weeks")
      .update({
        reminder_message_id: messageId,
        reminder_posted_at: nowIso,
        updated_at: nowIso,
      })
      .eq("dynasty_id", dynastyId)
      .eq("season_year", seasonYear)
      .eq("week_index", weekIndex);
    if (error) throw new Error(`Failed to mark reminder posted: ${error.message}`);
  }

  async markResultsPosted(
    dynastyId: string,
    seasonYear: number,
    weekIndex: number,
    messageId: string,
  ): Promise<void> {
    const nowIso = new Date().toISOString();
    const { error } = await this.client
      .from("pickem_weeks")
      .update({
        results_message_id: messageId,
        results_posted_at: nowIso,
        updated_at: nowIso,
      })
      .eq("dynasty_id", dynastyId)
      .eq("season_year", seasonYear)
      .eq("week_index", weekIndex);
    if (error) throw new Error(`Failed to mark results posted: ${error.message}`);
  }

  async listGamesForWeek(
    dynastyId: string,
    seasonYear: number,
    weekIndex: number,
  ): Promise<PickemGameRow[]> {
    const { data, error } = await this.client
      .from("pickem_games")
      .select("*")
      .eq("dynasty_id", dynastyId)
      .eq("season_year", seasonYear)
      .eq("week_index", weekIndex)
      .order("sort_order", { ascending: true });
    if (error) throw new Error(`Failed to list pickem_games: ${error.message}`);
    return (data as DbGameRow[]).map(mapGame);
  }

  async upsertGames(games: PickemGameRow[]): Promise<void> {
    if (games.length === 0) return;
    const nowIso = new Date().toISOString();
    const rows = games.map((g) => ({
      dynasty_id: g.dynastyId,
      season_year: g.seasonYear,
      week_index: g.weekIndex,
      game_key: g.gameKey,
      sort_order: g.sortOrder,
      category: g.category,
      home_team_key: g.homeTeamKey,
      home_team_name: g.homeTeamName,
      home_coach_name: g.homeCoachName,
      home_rank: g.homeRank,
      away_team_key: g.awayTeamKey,
      away_team_name: g.awayTeamName,
      away_coach_name: g.awayCoachName,
      away_rank: g.awayRank,
      spread_home: g.spreadHome,
      over_under: g.overUnder,
      is_tiebreaker: g.isTiebreaker,
      is_played: g.isPlayed,
      home_score: g.homeScore,
      away_score: g.awayScore,
      winner_team_key: g.winnerTeamKey,
      ats_winner_side: g.atsWinnerSide,
      commissioner_override: g.commissionerOverride,
      updated_at: nowIso,
    }));
    const { error } = await this.client
      .from("pickem_games")
      .upsert(rows, { onConflict: "dynasty_id,season_year,week_index,game_key" });
    if (error) throw new Error(`Failed to upsert pickem_games: ${error.message}`);
  }

  async listPicksForWeek(
    dynastyId: string,
    seasonYear: number,
    weekIndex: number,
  ): Promise<PickemPickRow[]> {
    const { data, error } = await this.client
      .from("pickem_picks")
      .select("*")
      .eq("dynasty_id", dynastyId)
      .eq("season_year", seasonYear)
      .eq("week_index", weekIndex);
    if (error) throw new Error(`Failed to list pickem_picks: ${error.message}`);
    return (data as DbPickRow[]).map(mapPick);
  }

  async listSeasonPicks(dynastyId: string, seasonYear: number): Promise<PickemPickRow[]> {
    const { data, error } = await this.client
      .from("pickem_picks")
      .select("*")
      .eq("dynasty_id", dynastyId)
      .eq("season_year", seasonYear);
    if (error) throw new Error(`Failed to list season pickem_picks: ${error.message}`);
    return (data as DbPickRow[]).map(mapPick);
  }

  async upsertPicks(picks: PickemPickRow[]): Promise<void> {
    if (picks.length === 0) return;
    const nowIso = new Date().toISOString();
    const rows = picks.map((p) => ({
      dynasty_id: p.dynastyId,
      season_year: p.seasonYear,
      week_index: p.weekIndex,
      game_key: p.gameKey,
      discord_user_id: p.discordUserId,
      coach_display_name: p.coachDisplayName,
      coach_team_key: p.coachTeamKey,
      picked_team_key: p.pickedTeamKey,
      picked_side: p.pickedSide,
      pick_mode: p.pickMode,
      result_status: p.resultStatus,
      points_awarded: p.pointsAwarded,
      commissioner_override: p.commissionerOverride,
      submitted_at: p.submittedAt || nowIso,
      updated_at: nowIso,
    }));
    const { error } = await this.client
      .from("pickem_picks")
      .upsert(rows, { onConflict: "dynasty_id,season_year,week_index,game_key,discord_user_id" });
    if (error) throw new Error(`Failed to upsert pickem_picks: ${error.message}`);
  }

  async listTiebreakersForWeek(
    dynastyId: string,
    seasonYear: number,
    weekIndex: number,
  ): Promise<PickemTiebreakerRow[]> {
    const { data, error } = await this.client
      .from("pickem_tiebreakers")
      .select("*")
      .eq("dynasty_id", dynastyId)
      .eq("season_year", seasonYear)
      .eq("week_index", weekIndex);
    if (error) throw new Error(`Failed to list pickem_tiebreakers: ${error.message}`);
    return (data as DbTiebreakerRow[]).map(mapTiebreaker);
  }

  async listSeasonTiebreakers(
    dynastyId: string,
    seasonYear: number,
  ): Promise<PickemTiebreakerRow[]> {
    const { data, error } = await this.client
      .from("pickem_tiebreakers")
      .select("*")
      .eq("dynasty_id", dynastyId)
      .eq("season_year", seasonYear);
    if (error) throw new Error(`Failed to list season pickem_tiebreakers: ${error.message}`);
    return (data as DbTiebreakerRow[]).map(mapTiebreaker);
  }

  async upsertTiebreaker(tb: PickemTiebreakerRow): Promise<void> {
    const nowIso = new Date().toISOString();
    const { error } = await this.client.from("pickem_tiebreakers").upsert(
      {
        dynasty_id: tb.dynastyId,
        season_year: tb.seasonYear,
        week_index: tb.weekIndex,
        discord_user_id: tb.discordUserId,
        coach_display_name: tb.coachDisplayName,
        predicted_total: tb.predictedTotal,
        updated_at: nowIso,
      },
      { onConflict: "dynasty_id,season_year,week_index,discord_user_id" },
    );
    if (error) throw new Error(`Failed to upsert pickem_tiebreakers: ${error.message}`);
  }

  async getSurvivorSettings(dynastyId: string, seasonYear: number): Promise<SurvivorSettingsRow> {
    const { data, error } = await this.client
      .from("survivor_settings")
      .select("*")
      .eq("dynasty_id", dynastyId)
      .eq("season_year", seasonYear)
      .maybeSingle();
    if (error) throw new Error(`Failed to get survivor_settings: ${error.message}`);
    if (data) {
      return mapSurvivorSettings(data as DbSurvivorSettingsRow);
    }
    return {
      dynastyId,
      seasonYear,
      maxStrikes: 1,
      allowTeamReuse: false,
      updatedByDiscordId: null,
      updatedAt: new Date().toISOString(),
    };
  }

  async upsertSurvivorSettings(input: {
    dynastyId: string;
    seasonYear: number;
    maxStrikes: number;
    allowTeamReuse?: boolean;
    updatedByDiscordId: string | null;
  }): Promise<SurvivorSettingsRow> {
    const nowIso = new Date().toISOString();
    const { data, error } = await this.client
      .from("survivor_settings")
      .upsert(
        {
          dynasty_id: input.dynastyId,
          season_year: input.seasonYear,
          max_strikes: input.maxStrikes,
          allow_team_reuse: input.allowTeamReuse ?? false,
          updated_by_discord_id: input.updatedByDiscordId,
          updated_at: nowIso,
        },
        { onConflict: "dynasty_id,season_year" },
      )
      .select("*")
      .single();
    if (error) throw new Error(`Failed to upsert survivor_settings: ${error.message}`);
    return mapSurvivorSettings(data as DbSurvivorSettingsRow);
  }

  async listSeasonSurvivorPicks(
    dynastyId: string,
    seasonYear: number,
  ): Promise<SurvivorPickRow[]> {
    const { data, error } = await this.client
      .from("survivor_picks")
      .select("*")
      .eq("dynasty_id", dynastyId)
      .eq("season_year", seasonYear)
      .order("week_index", { ascending: true });
    if (error) throw new Error(`Failed to list survivor_picks: ${error.message}`);
    return (data as DbSurvivorPickRow[]).map(mapSurvivorPick);
  }

  async upsertSurvivorPick(pick: SurvivorPickRow): Promise<void> {
    await this.upsertSurvivorPicks([pick]);
  }

  async upsertSurvivorPicks(picks: SurvivorPickRow[]): Promise<void> {
    if (picks.length === 0) return;
    const nowIso = new Date().toISOString();
    const rows = picks.map((p) => ({
      dynasty_id: p.dynastyId,
      season_year: p.seasonYear,
      week_index: p.weekIndex,
      week_label: p.weekLabel,
      discord_user_id: p.discordUserId,
      coach_display_name: p.coachDisplayName,
      coach_team_key: p.coachTeamKey,
      game_key: p.gameKey,
      picked_team_key: p.pickedTeamKey,
      picked_team_name: p.pickedTeamName,
      opponent_team_name: p.opponentTeamName,
      result_status: p.resultStatus,
      strikes_added: p.strikesAdded,
      commissioner_override: p.commissionerOverride,
      submitted_at: p.submittedAt || nowIso,
      updated_at: nowIso,
    }));
    const { error } = await this.client
      .from("survivor_picks")
      .upsert(rows, { onConflict: "dynasty_id,season_year,week_index,discord_user_id" });
    if (error) throw new Error(`Failed to upsert survivor_picks: ${error.message}`);
  }

  async resetWeek(dynastyId: string, seasonYear: number, weekIndex: number): Promise<void> {
    const tables = ["pickem_picks", "pickem_tiebreakers", "survivor_picks", "pickem_games"] as const;
    for (const table of tables) {
      const { error } = await this.client
        .from(table)
        .delete()
        .eq("dynasty_id", dynastyId)
        .eq("season_year", seasonYear)
        .eq("week_index", weekIndex);
      if (error) throw new Error(`Failed to reset ${table}: ${error.message}`);
    }
    const { error: weekErr } = await this.client
      .from("pickem_weeks")
      .update({
        status: "open",
        tiebreaker_actual_total: null,
        scored_at: null,
        results_message_id: null,
        results_posted_at: null,
        updated_at: new Date().toISOString(),
      })
      .eq("dynasty_id", dynastyId)
      .eq("season_year", seasonYear)
      .eq("week_index", weekIndex);
    if (weekErr) throw new Error(`Failed to reset pickem_weeks: ${weekErr.message}`);
  }
}

let cachedStore: PickemStore | null = null;

export function getPickemStore(): PickemStore {
  if (cachedStore) return cachedStore;
  if (!hasSupabaseServiceCredentials()) {
    throw new Error("Supabase service credentials are required for Pick'em and Survivor storage.");
  }
  cachedStore = new SupabasePickemStore(getSupabaseServiceClient());
  return cachedStore;
}
