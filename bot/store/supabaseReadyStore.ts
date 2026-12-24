import type { SupabaseClient } from "@supabase/supabase-js";
import { assertGameScheduleSnapshot, assignGame, buildGameAwareSummary, type GameSchedule, type GameScheduleSnapshot } from "@/bot/gameSchedule";
import type {
  ApiWeekSyncResult,
  CommissionerOverrideInput,
  CommissionerOverrideResult,
  CreateTeamInput,
  ReadyStore,
  UpdateTeamInput,
  WeekDeadlineOptions,
} from "@/bot/store/readyStore";
import {
  generateAbbreviation,
  normalizeAbbreviation,
  normalizeEmoji,
  normalizeTeamName,
  slugifyTeamName,
} from "@/bot/store/teamNaming";
import {
  calculateDeadline,
  clampWeekIndex,
  getWeekByIndex,
  getWeekName,
  isValidWeekIndex,
} from "@/lib/weekSchedule";
import type {
  GameAssignment,
  LeagueConfig,
  ReadyStatus,
  ReadySummary,
  ReadySummaryEntry,
  Team,
  TeamReadyState,
  WeekState,
} from "@/lib/types";

/* Display only: schedule index 0 shows the granular label "Preseason Setup". */
function displayWeekName(index: number): string {
  return index === 0 ? "Preseason Setup" : getWeekName(index);
}

/** Table names used by the ready-to-advance system. */
const TABLES = {
  teams: "teams",
  dynastyState: "dynasty_state",
  teamReadyStates: "team_ready_states",
} as const;

/** Columns selected for a team row. Kept in one place so every query agrees. */
const TEAM_COLUMNS = "id, dynasty_id, name, abbreviation, emoji, discord_user_id";

/** Row shape for the `teams` table. */
interface TeamRow {
  id: string;
  dynasty_id: string;
  name: string;
  abbreviation: string | null;
  emoji: string | null;
  discord_user_id: string | null;
}

/** Row shape for the `dynasty_state` table (one row per dynasty). */
const DYNASTY_STATE_COLUMNS =
  "dynasty_id, current_week, deadline, week_started_at, game_schedule, game_schedule_updated_at, api_period_key, " +
  "override_api_period_key, override_week_set, override_deadline_set, override_paused, override_by_discord_id, " +
  "override_at, override_reason, override_prev_week, override_prev_deadline, override_prev_started_at";

interface DynastyStateRow {
  dynasty_id: string;
  current_week: number;
  deadline: string | null;
  week_started_at: string | null;
  game_schedule: GameSchedule;
  game_schedule_updated_at: string | null;
  api_period_key?: string | null;
  override_api_period_key?: string | null;
  override_week_set?: boolean | null;
  override_deadline_set?: boolean | null;
  override_paused?: boolean | null;
  override_by_discord_id?: string | null;
  override_at?: string | null;
  override_reason?: string | null;
  override_prev_week?: number | null;
  override_prev_deadline?: string | null;
  override_prev_started_at?: string | null;
}

interface OverrideRpcRow {
  audit_id: number | string;
  before_state: DynastyStateRow;
  after_state: DynastyStateRow;
}

interface ApiPeriodSyncRow extends DynastyStateRow {
  previous_period_key: string | null;
  previous_week: number;
  initialized: boolean;
  period_changed: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isApiPeriodSyncRow(value: unknown): value is ApiPeriodSyncRow {
  return (
    isRecord(value) &&
    typeof value.dynasty_id === "string" &&
    typeof value.current_week === "number" &&
    (value.deadline === null || typeof value.deadline === "string") &&
    (value.week_started_at === null || typeof value.week_started_at === "string") &&
    isRecord(value.game_schedule) &&
    (value.game_schedule_updated_at === null ||
      typeof value.game_schedule_updated_at === "string") &&
    (value.api_period_key === null || typeof value.api_period_key === "string") &&
    (value.previous_period_key === null || typeof value.previous_period_key === "string") &&
    typeof value.previous_week === "number" &&
    typeof value.initialized === "boolean" &&
    typeof value.period_changed === "boolean"
  );
}

/** Row shape for the `team_ready_states` table. */
interface TeamReadyStateRow {
  week: number;
  team_id: string;
  is_ready: boolean;
  updated_at: string;
  updated_by_discord_user_id: string | null;
}

function mapTeam(row: TeamRow, status: ReadyStatus, updatedAt: string): Team {
  return {
    id: row.id,
    dynastyId: row.dynasty_id,
    name: row.name,
    abbreviation: row.abbreviation ?? undefined,
    emoji: row.emoji ?? undefined,
    userId: row.discord_user_id ?? undefined,
    readyStatus: status,
    updatedAt,
  };
}

/**
 * Escape characters that are special inside a PostgREST `ilike` pattern so
 * user-supplied text is matched literally. The backslash is escaped first (it is
 * the escape character itself), `%` and `_` are LIKE wildcards, and
 * `,`/`(`/`)` would otherwise break out of the `or(...)` filter expression.
 */
function escapeIlike(value: string): string {
  return value.replace(/[\\%_,()]/g, (char) => `\\${char}`);
}

/**
 * Supabase-backed implementation of {@link ReadyStore}. Persists week state and
 * per-team readiness across restarts. Readiness is keyed by `(week, team_id)` so
 * advancing to a new week naturally starts every team as NOT_READY again.
 */
export class SupabaseReadyStore implements ReadyStore {
  private readonly config: LeagueConfig;
  private readonly client: SupabaseClient;

  constructor(config: LeagueConfig, client: SupabaseClient) {
    this.config = config;
    this.client = client;
  }

  async getWeekState(): Promise<WeekState> {
    const { data, error } = await this.client
      .from(TABLES.dynastyState)
      .select(DYNASTY_STATE_COLUMNS)
      .eq("dynasty_id", this.config.dynastyId)
      .maybeSingle<DynastyStateRow>();

    if (error) {
      throw new Error(`Failed to load week state: ${error.message}`);
    }

    if (!data) {
      // No state yet — initialize the dynasty at its configured start week.
      const startIndex = clampWeekIndex(this.config.startWeek);
      return this.upsertDynastyState(startIndex);
    }

    return this.mapWeekState(data);
  }

  async syncWeekFromApi(
    periodKey: string,
    weekNumber: number,
  ): Promise<ApiWeekSyncResult> {
    if (!isValidWeekIndex(weekNumber)) {
      throw new Error(`Invalid API week: ${weekNumber}`);
    }
    const week = getWeekByIndex(weekNumber);
    if (!week) {
      throw new Error(`No schedule entry exists for API week ${weekNumber}.`);
    }

    const startedAt = new Date();
    const { data, error } = await this.client
      .rpc("sync_dynasty_api_period", {
        p_dynasty_id: this.config.dynastyId,
        p_period_key: periodKey,
        p_week: weekNumber,
        p_deadline: calculateDeadline(week, undefined, startedAt),
        p_started_at: startedAt.toISOString(),
      });

    if (error) {
      throw new Error(`Failed to synchronize the Dynasty API week: ${error.message}`);
    }
    const result: unknown = data;
    const candidate = Array.isArray(result) ? result[0] : result;
    if (!isApiPeriodSyncRow(candidate)) {
      throw new Error("Dynasty API week synchronization returned no state.");
    }

    return {
      initialized: candidate.initialized,
      changed: candidate.period_changed,
      previousWeekNumber: candidate.previous_week,
      weekState: this.mapWeekState(candidate),
    };
  }

  async setCurrentWeek(
    weekNumber: number,
    options?: WeekDeadlineOptions,
  ): Promise<WeekState> {
    if (!isValidWeekIndex(weekNumber)) {
      throw new Error(`Invalid week: ${weekNumber}`);
    }
    // Reset readiness for the target week so every team starts NOT_READY,
    // clearing any stale rows from a previous visit. Jumping to a week must not
    // carry over (or appear to set) a ready status for any team.
    await this.clearReadyStates(weekNumber);
    return this.upsertDynastyState(weekNumber, options?.deadlineOverrideHours);
  }

  async listTeams(): Promise<Team[]> {
    const weekState = await this.getWeekState();
    const teams = await this.fetchTeamRows();
    const readyMap = await this.fetchReadyMap(weekState.weekNumber);

    return teams.map((row) => {
      const ready = readyMap.get(row.id);
      return mapTeam(
        row,
        ready?.is_ready ? "READY" : "NOT_READY",
        ready?.updated_at ?? weekState.advancedAt ?? new Date().toISOString(),
      );
    });
  }

  async getTeamById(teamId: string): Promise<Team | undefined> {
    const { data, error } = await this.client
      .from(TABLES.teams)
      .select(TEAM_COLUMNS)
      .eq("dynasty_id", this.config.dynastyId)
      .eq("id", teamId)
      .maybeSingle<TeamRow>();

    if (error) {
      throw new Error(`Failed to load team ${teamId}: ${error.message}`);
    }

    return data ? this.hydrateTeam(data) : undefined;
  }

  async getTeamByDiscordUserId(discordUserId: string): Promise<Team | undefined> {
    const { data, error } = await this.client
      .from(TABLES.teams)
      .select(TEAM_COLUMNS)
      .eq("dynasty_id", this.config.dynastyId)
      .eq("discord_user_id", discordUserId)
      .maybeSingle<TeamRow>();

    if (error) {
      throw new Error(`Failed to load team for user ${discordUserId}: ${error.message}`);
    }

    return data ? this.hydrateTeam(data) : undefined;
  }

  async findTeamByNameOrAbbreviation(query: string): Promise<Team | undefined> {
    const needle = query.trim();
    if (!needle) {
      return undefined;
    }

    // Case-insensitive exact match on either name or abbreviation. `ilike`
    // without wildcards behaves as a case-insensitive equality check; the
    // escaping below neutralizes any `%`/`_` the user may have typed.
    const escaped = escapeIlike(needle);
    const { data, error } = await this.client
      .from(TABLES.teams)
      .select(TEAM_COLUMNS)
      .eq("dynasty_id", this.config.dynastyId)
      .or(`name.ilike.${escaped},abbreviation.ilike.${escaped}`)
      .limit(1)
      .maybeSingle<TeamRow>();

    if (error) {
      throw new Error(`Failed to find team "${needle}": ${error.message}`);
    }

    return data ? this.hydrateTeam(data) : undefined;
  }

  async searchTeams(query: string, limit = 25): Promise<Team[]> {
    const needle = query.trim();

    let request = this.client
      .from(TABLES.teams)
      .select(TEAM_COLUMNS)
      .eq("dynasty_id", this.config.dynastyId)
      .order("name", { ascending: true })
      .limit(limit);

    if (needle) {
      const pattern = `%${escapeIlike(needle)}%`;
      request = request.or(`name.ilike.${pattern},abbreviation.ilike.${pattern}`);
    }

    const { data, error } = await request;

    if (error) {
      throw new Error(`Failed to search teams: ${error.message}`);
    }

    const now = new Date().toISOString();
    return ((data as TeamRow[] | null) ?? []).map((row) =>
      mapTeam(row, "NOT_READY", now),
    );
  }

  async createTeam(input: CreateTeamInput): Promise<Team> {
    const name = normalizeTeamName(input.name);
    const abbreviation = input.abbreviation
      ? normalizeAbbreviation(input.abbreviation)
      : generateAbbreviation(name);
    const emoji = input.emoji ? normalizeEmoji(input.emoji) : undefined;

    const id = await this.generateTeamId(name);
    const row: Pick<
      TeamRow,
      "id" | "dynasty_id" | "name" | "abbreviation" | "emoji" | "discord_user_id"
    > = {
      id,
      dynasty_id: this.config.dynastyId,
      name,
      abbreviation: abbreviation || null,
      emoji: emoji ?? null,
      discord_user_id: null,
    };

    const { data, error } = await this.client
      .from(TABLES.teams)
      .insert(row)
      .select(TEAM_COLUMNS)
      .single<TeamRow>();

    if (error) {
      throw new Error(`Failed to create team "${name}": ${error.message}`);
    }

    return mapTeam(data, "NOT_READY", new Date().toISOString());
  }

  async updateTeam(teamId: string, updates: UpdateTeamInput): Promise<Team> {
    const patch: Partial<Pick<TeamRow, "name" | "abbreviation" | "emoji">> = {};

    if (updates.name !== undefined) {
      patch.name = normalizeTeamName(updates.name);
    }
    if (updates.abbreviation !== undefined) {
      patch.abbreviation = normalizeAbbreviation(updates.abbreviation) || null;
    }
    if (updates.emoji !== undefined) {
      patch.emoji = updates.emoji === null ? null : (normalizeEmoji(updates.emoji) ?? null);
    }

    // Nothing to change — return the current team so callers get a fresh copy.
    if (Object.keys(patch).length === 0) {
      const existing = await this.getTeamById(teamId);
      if (!existing) {
        throw new Error(`Unknown team: ${teamId}`);
      }
      return existing;
    }

    const { data, error } = await this.client
      .from(TABLES.teams)
      .update(patch)
      .eq("dynasty_id", this.config.dynastyId)
      .eq("id", teamId)
      .select(TEAM_COLUMNS)
      .maybeSingle<TeamRow>();

    if (error) {
      throw new Error(`Failed to update team ${teamId}: ${error.message}`);
    }
    if (!data) {
      throw new Error(`Unknown team: ${teamId}`);
    }

    return this.hydrateTeam(data);
  }

  async deleteTeam(teamId: string): Promise<void> {
    const week = await this.getWeekState();
    if (week.isGameWeek) {
      await this.setGameAssignment(teamId, null, week.weekNumber, week.advancedAt);
    }
    // `team_ready_states` rows cascade on delete (see schema), so removing the
    // team row is enough to clean up its readiness history.
    const { data, error } = await this.client
      .from(TABLES.teams)
      .delete()
      .eq("dynasty_id", this.config.dynastyId)
      .eq("id", teamId)
      .select("id")
      .maybeSingle<{ id: string }>();

    if (error) {
      throw new Error(`Failed to delete team ${teamId}: ${error.message}`);
    }
    if (!data) {
      throw new Error(`Unknown team: ${teamId}`);
    }
  }

  async linkTeamToDiscordUser(teamId: string, discordUserId: string): Promise<Team> {
    // Remove the user from any team they were previously linked to. The
    // `discord_user_id` column is UNIQUE, so leaving a stale link would make the
    // update below fail.
    const { error: clearError } = await this.client
      .from(TABLES.teams)
      .update({ discord_user_id: null })
      .eq("dynasty_id", this.config.dynastyId)
      .eq("discord_user_id", discordUserId)
      .neq("id", teamId);

    if (clearError) {
      throw new Error(
        `Failed to unlink user ${discordUserId} from previous team: ${clearError.message}`,
      );
    }

    const { data, error } = await this.client
      .from(TABLES.teams)
      .update({ discord_user_id: discordUserId })
      .eq("dynasty_id", this.config.dynastyId)
      .eq("id", teamId)
      .select(TEAM_COLUMNS)
      .single<TeamRow>();

    if (error) {
      throw new Error(`Failed to link user to team ${teamId}: ${error.message}`);
    }

    return this.hydrateTeam(data);
  }

  async unlinkDiscordUser(discordUserId: string): Promise<Team | undefined> {
    const { data, error } = await this.client
      .from(TABLES.teams)
      .update({ discord_user_id: null })
      .eq("dynasty_id", this.config.dynastyId)
      .eq("discord_user_id", discordUserId)
      .select(TEAM_COLUMNS)
      .maybeSingle<TeamRow>();

    if (error) {
      throw new Error(`Failed to unlink user ${discordUserId}: ${error.message}`);
    }

    return data ? this.hydrateTeam(data) : undefined;
  }

  /** Build a team id that is unique within the dynasty. */
  private async generateTeamId(name: string): Promise<string> {
    const base = `team-${slugifyTeamName(name)}`;
    let candidate = base;
    let suffix = 2;

    // Cap the loop so a pathological data set can't spin forever; after a few
    // attempts fall back to a random suffix.
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const existing = await this.getTeamById(candidate);
      if (!existing) {
        return candidate;
      }
      candidate = `${base}-${suffix}`;
      suffix += 1;
    }

    return `${base}-${Math.random().toString(36).slice(2, 8)}`;
  }

  async setReadyStatus(
    teamId: string,
    status: ReadyStatus,
    discordUserId?: string,
    expectedWeekNumber?: number,
  ): Promise<TeamReadyState> {
    const team = await this.getTeamById(teamId);
    if (!team) {
      throw new Error(`Unknown team: ${teamId}`);
    }

    const weekState = await this.getWeekState();
    if (expectedWeekNumber !== undefined && expectedWeekNumber !== weekState.weekNumber) {
      throw new Error("The week changed before readiness could be updated.");
    }
    const existing = (await this.fetchReadyMap(weekState.weekNumber, [teamId])).get(teamId);
    if (existing && existing.is_ready === (status === "READY")) {
      return {
        teamId,
        weekNumber: weekState.weekNumber,
        status,
        updatedByDiscordUserId: existing.updated_by_discord_user_id ?? undefined,
        updatedAt: existing.updated_at,
      };
    }
    const now = new Date().toISOString();
    const row: TeamReadyStateRow = {
      week: weekState.weekNumber,
      team_id: teamId,
      is_ready: status === "READY",
      updated_at: now,
      updated_by_discord_user_id: discordUserId ?? null,
    };

    const { error } = await this.client
      .from(TABLES.teamReadyStates)
      .upsert(row, { onConflict: "week,team_id" });

    if (error) {
      throw new Error(`Failed to set ready status for ${teamId}: ${error.message}`);
    }

    return {
      teamId,
      weekNumber: weekState.weekNumber,
      status,
      updatedByDiscordUserId: discordUserId,
      updatedAt: now,
    };
  }

  async getReadySummary(): Promise<ReadySummary> {
    const weekState = await this.getWeekState();
    const { data: state, error: stateError } = await this.client
      .from(TABLES.dynastyState)
      .select("dynasty_id, current_week, deadline, week_started_at, game_schedule, game_schedule_updated_at")
      .eq("dynasty_id", this.config.dynastyId)
      .single<DynastyStateRow>();
    if (stateError) throw new Error(`Failed to load game schedule: ${stateError.message}`);
    if (state.current_week !== weekState.weekNumber ||
        (state.week_started_at ?? undefined) !== weekState.advancedAt ||
        (state.game_schedule_updated_at ?? undefined) !== weekState.gameScheduleUpdatedAt) {
      throw new Error("The week changed while loading readiness; please retry.");
    }
    const teams = await this.fetchTeamRows();
    const readyMap = await this.fetchReadyMap(weekState.weekNumber);

    const entries: ReadySummaryEntry[] = teams.map((row) => {
      const ready = readyMap.get(row.id);
      const status: ReadyStatus = ready?.is_ready ? "READY" : "NOT_READY";
      return {
        team: mapTeam(row, status, ready?.updated_at ?? new Date().toISOString()),
        status,
        gameAssignment: state.game_schedule[row.id],
        updatedAt: ready?.updated_at,
        updatedByDiscordUserId: ready?.updated_by_discord_user_id ?? undefined,
      };
    });

    return buildGameAwareSummary(weekState, entries, this.config);
  }

  async setGameAssignment(teamId: string, assignment: GameAssignment | null, expectedWeekNumber: number, expectedStartedAt?: string, expectedSchedule?: GameScheduleSnapshot): Promise<void> {
    const week = await this.getWeekState();
    if (!week.isGameWeek || week.weekNumber !== expectedWeekNumber || week.advancedAt !== expectedStartedAt) {
      throw new Error("The current game week changed; refresh and try again.");
    }
    const { data, error } = await this.client.from(TABLES.dynastyState)
      .select("dynasty_id, current_week, deadline, week_started_at, game_schedule, game_schedule_updated_at")
      .eq("dynasty_id", this.config.dynastyId).single<DynastyStateRow>();
    if (error) throw new Error(`Failed to load game schedule: ${error.message}`);
    if (data.current_week !== expectedWeekNumber || (data.week_started_at ?? undefined) !== expectedStartedAt) {
      throw new Error("The current game week changed; refresh and try again.");
    }
    const teams = await this.fetchTeamRows();
    const teamIds = teams.map((team) => team.id);
    assertGameScheduleSnapshot(expectedSchedule, data.game_schedule, teamIds);
    const result = assignGame(data.game_schedule, teamIds, teamId, assignment);
    if (result.changedTeamIds.length === 0) return;
    const { error: saveError } = await this.client.rpc("set_week_game_schedule", {
      p_dynasty_id: this.config.dynastyId,
      p_week: expectedWeekNumber,
      p_started_at: expectedStartedAt ?? null,
      p_expected: data.game_schedule,
      p_schedule: result.schedule,
      p_changed_teams: result.changedTeamIds,
    });
    if (saveError) throw new Error(`Failed to save game schedule: ${saveError.message}`);
  }

  /** Resolve a team's readiness for the current week when only the row is known. */
  private async hydrateTeam(row: TeamRow): Promise<Team> {
    const weekState = await this.getWeekState();
    const readyMap = await this.fetchReadyMap(weekState.weekNumber, [row.id]);
    const ready = readyMap.get(row.id);
    return mapTeam(
      row,
      ready?.is_ready ? "READY" : "NOT_READY",
      ready?.updated_at ?? new Date().toISOString(),
    );
  }

  /** Delete all readiness rows for a week so every team starts NOT_READY. */
  private async clearReadyStates(weekNumber: number): Promise<void> {
    const { error } = await this.client
      .from(TABLES.teamReadyStates)
      .delete()
      .eq("week", weekNumber);

    if (error) {
      throw new Error(
        `Failed to reset ready states for week ${weekNumber}: ${error.message}`,
      );
    }
  }

  private async fetchTeamRows(): Promise<TeamRow[]> {
    const { data, error } = await this.client
      .from(TABLES.teams)
      .select(TEAM_COLUMNS)
      .eq("dynasty_id", this.config.dynastyId)
      .order("name", { ascending: true });

    if (error) {
      throw new Error(`Failed to list teams: ${error.message}`);
    }

    return (data as TeamRow[] | null) ?? [];
  }

  private async fetchReadyMap(
    weekNumber: number,
    teamIds?: string[],
  ): Promise<Map<string, TeamReadyStateRow>> {
    let query = this.client
      .from(TABLES.teamReadyStates)
      .select("week, team_id, is_ready, updated_at, updated_by_discord_user_id")
      .eq("week", weekNumber);

    if (teamIds && teamIds.length > 0) {
      query = query.in("team_id", teamIds);
    }

    const { data, error } = await query;

    if (error) {
      throw new Error(`Failed to load ready states: ${error.message}`);
    }

    const map = new Map<string, TeamReadyStateRow>();
    for (const row of (data as TeamReadyStateRow[] | null) ?? []) {
      map.set(row.team_id, row);
    }
    return map;
  }

  private async upsertDynastyState(
    weekNumber: number,
    deadlineOverrideHours?: number,
  ): Promise<WeekState> {
    const week = getWeekByIndex(weekNumber);
    const startedAt = new Date().toISOString();
    const deadline = week
      ? calculateDeadline(week, deadlineOverrideHours, new Date(startedAt))
      : null;

    const row: DynastyStateRow = {
      dynasty_id: this.config.dynastyId,
      current_week: weekNumber,
      deadline,
      week_started_at: startedAt,
      game_schedule: {},
      game_schedule_updated_at: startedAt,
    };

    const { data, error } = await this.client
      .from(TABLES.dynastyState)
      .upsert(row, { onConflict: "dynasty_id" })
      .select(DYNASTY_STATE_COLUMNS)
      .single<DynastyStateRow>();

    if (error) {
      throw new Error(`Failed to save week state: ${error.message}`);
    }

    return this.mapWeekState(data);
  }

  async applyCommissionerOverride(input: CommissionerOverrideInput): Promise<CommissionerOverrideResult> {
    if (input.weekIndex !== undefined && !isValidWeekIndex(input.weekIndex)) {
      throw new Error(`Invalid week: ${input.weekIndex}`);
    }
    const now = input.now ?? new Date();
    let action: "apply" | "pause" | "reset" = "apply";
    let deadlineIso: string | null = input.deadline ?? null;
    let startedAtIso: string | null = null;
    if (input.pause) {
      action = "pause";
    } else if (input.resetClock) {
      action = "reset";
      startedAtIso = now.toISOString();
      if (input.resetClock.deadline) {
        deadlineIso = input.resetClock.deadline;
      } else {
        const current = await this.getWeekState();
        const effectiveWeekIndex = input.weekIndex ?? current.weekNumber;
        const effectiveWeek = getWeekByIndex(effectiveWeekIndex);
        if (!effectiveWeek) {
          throw new Error(`Invalid week: ${effectiveWeekIndex}`);
        }
        deadlineIso = calculateDeadline(effectiveWeek, input.resetClock.hours, now);
      }
    }

    const { data, error } = await this.client.rpc("apply_commissioner_override", {
      p_dynasty_id: this.config.dynastyId,
      p_actor_discord_id: input.actorDiscordId,
      p_action: action,
      p_week: input.weekIndex ?? null,
      p_deadline: deadlineIso,
      p_started_at: startedAtIso,
      p_set_week: input.weekIndex !== undefined,
      p_set_deadline: input.deadline !== undefined && !input.pause && !input.resetClock,
      p_pause: Boolean(input.pause),
      p_reset_clock: Boolean(input.resetClock),
      p_reason: input.reason ?? null,
      p_now: now.toISOString(),
    });
    if (error) {
      throw new Error(`Failed to apply commissioner override: ${error.message}`);
    }
    const row = (Array.isArray(data) ? data[0] : data) as OverrideRpcRow | undefined;
    if (!row || !row.before_state || !row.after_state) {
      throw new Error("Commissioner override returned no state.");
    }
    return {
      auditId: Number(row.audit_id),
      before: this.mapWeekState(row.before_state),
      after: this.mapWeekState(row.after_state),
    };
  }

  async clearCommissionerOverride(actorDiscordId: string): Promise<WeekState> {
    const { data, error } = await this.client.rpc("clear_commissioner_override", {
      p_dynasty_id: this.config.dynastyId,
      p_actor_discord_id: actorDiscordId,
    });
    if (error) {
      throw new Error(`Failed to clear commissioner override: ${error.message}`);
    }
    const row = (Array.isArray(data) ? data[0] : data) as OverrideRpcRow | undefined;
    if (!row || !row.after_state) {
      throw new Error("Clearing commissioner override returned no state.");
    }
    return this.mapWeekState(row.after_state);
  }

  async undoCommissionerOverride(auditId: number, actorDiscordId: string): Promise<WeekState> {
    const { data, error } = await this.client.rpc("undo_commissioner_override", {
      p_dynasty_id: this.config.dynastyId,
      p_audit_id: auditId,
      p_actor_discord_id: actorDiscordId,
    });
    if (error) {
      throw new Error(`Failed to undo commissioner override: ${error.message}`);
    }
    const row = (Array.isArray(data) ? data[0] : data) as OverrideRpcRow | undefined;
    if (!row || !row.after_state) {
      throw new Error("Undoing commissioner override returned no state.");
    }
    return this.mapWeekState(row.after_state);
  }

  private mapWeekState(row: DynastyStateRow): WeekState {
    const week = getWeekByIndex(row.current_week);
    const overrideActive = Boolean(row.override_api_period_key);
    return {
      id: `${row.dynasty_id}:week`,
      dynastyId: row.dynasty_id,
      weekNumber: row.current_week,
      weekName: displayWeekName(row.current_week),
      isGameWeek: week?.isGameWeek ?? false,
      deadline: row.deadline ?? undefined,
      apiPeriodKey: row.api_period_key ?? undefined,
      advancedAt: row.week_started_at ?? undefined,
      gameScheduleUpdatedAt: row.game_schedule_updated_at ?? undefined,
      phase: "READY_CHECK",
      overrideActive,
      overrideApiPeriodKey: row.override_api_period_key ?? undefined,
      overridePaused: Boolean(row.override_paused),
      overrideDeadlineSet: Boolean(row.override_deadline_set),
      overrideWeekSet: Boolean(row.override_week_set),
      overrideByDiscordId: row.override_by_discord_id ?? undefined,
      overrideAt: row.override_at ?? undefined,
      overrideReason: row.override_reason ?? undefined,
      overridePrevWeek: row.override_prev_week ?? undefined,
      overridePrevDeadline: row.override_prev_deadline ?? undefined,
      overridePrevStartedAt: row.override_prev_started_at ?? undefined,
    };
  }
}
