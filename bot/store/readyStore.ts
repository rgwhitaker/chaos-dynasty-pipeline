import { getLeagueConfig } from "@/bot/config";
import { assertGameScheduleSnapshot, assignGame, buildGameAwareSummary, type GameSchedule, type GameScheduleSnapshot } from "@/bot/gameSchedule";
import { SupabaseReadyStore } from "@/bot/store/supabaseReadyStore";
import { getWeekAnnouncementStore } from "@/bot/store/weekAnnouncementStore";
import {
  generateAbbreviation,
  normalizeAbbreviation,
  normalizeEmoji,
  normalizeTeamName,
  slugifyTeamName,
} from "@/bot/store/teamNaming";
import {
  getSupabaseServiceClient,
  hasSupabaseServiceCredentials,
} from "@/lib/supabase/service";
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

/** Input used to create a new team via the store. */
export interface CreateTeamInput {
  /** Human-readable team name (already validated for length by the caller). */
  name: string;
  /** Optional short abbreviation; generated from the name when omitted. */
  abbreviation?: string;
  /** Optional emoji shown next to the team name in Discord messages. */
  emoji?: string;
}

/**
 * Fields that may be changed on an existing team. Only provided keys are
 * updated. `emoji` accepts `null` to explicitly clear a previously-set emoji.
 */
export interface UpdateTeamInput {
  name?: string;
  abbreviation?: string;
  emoji?: string | null;
}

/** Options controlling how a week's deadline is (re)calculated. */
export interface WeekDeadlineOptions {
  /**
   * Override the default deadline window (in hours) for the target week. When
   * omitted, the week's `defaultDurationHours` from the schedule is used (48h for
   * game weeks, 24h otherwise).
   */
  deadlineOverrideHours?: number;
}

export interface ApiWeekSyncResult {
  /** True when this is the first API period recorded for the dynasty. */
  initialized: boolean;
  /** True only when a previously recorded API period was replaced. */
  changed: boolean;
  previousWeekNumber: number;
  weekState: WeekState;
}

export interface CommissionerOverrideInput {
  actorDiscordId: string;
  weekIndex?: number;
  deadline?: string;
  pause?: boolean;
  resetClock?: { hours?: number; deadline?: string };
  reason?: string;
  now?: Date;
}

export interface CommissionerOverrideResult {
  before: WeekState;
  after: WeekState;
  auditId: number;
}

export interface CommissionerOverrideAuditRecord {
  id: number;
  dynastyId: string;
  action: "apply" | "pause" | "reset" | "clear" | "undo" | "expire_sync" | "rebind_sync";
  actorDiscordId?: string;
  apiPeriodKey?: string;
  beforeState: WeekState;
  afterState: WeekState;
  reason?: string;
  createdAt: string;
}

/**
 * Storage contract for the season calendar and legacy team records.
 *
 * Every method is async so that the in-memory implementation below can later be
 * swapped for a Supabase-backed one without touching any command code. Commands
 * should only ever depend on this interface via `getReadyStore()`.
 */
export interface ReadyStore {
  /** Current week + phase for the dynasty. */
  getWeekState(): Promise<WeekState>;
  /** Persist an API-observed period and synchronize the local calendar atomically. */
  syncWeekFromApi(periodKey: string, weekNumber: number): Promise<ApiWeekSyncResult>;
  /**
   * Set a week by its schedule index for internal calendar maintenance.
   * Recalculates the deadline from the target week's default duration unless an
   * override is supplied. Throws for an invalid index.
   */
  setCurrentWeek(weekNumber: number, options?: WeekDeadlineOptions): Promise<WeekState>;

  /** All teams in the dynasty. */
  listTeams(): Promise<Team[]>;
  getTeamById(teamId: string): Promise<Team | undefined>;
  /** Find the team a Discord user is linked to, if any. */
  getTeamByDiscordUserId(discordUserId: string): Promise<Team | undefined>;

  /**
   * Find a team whose name or abbreviation matches `query` (case-insensitive,
   * exact match). Used by `/register` to detect existing teams.
   */
  findTeamByNameOrAbbreviation(query: string): Promise<Team | undefined>;

  /**
   * Search teams by name or abbreviation for autocomplete. Matches are
   * case-insensitive substring matches; results are capped at `limit` (default
   * 25, Discord's autocomplete maximum).
   */
  searchTeams(query: string, limit?: number): Promise<Team[]>;

  /** Create a new team record and return it. */
  createTeam(input: CreateTeamInput): Promise<Team>;

  /**
   * Update an existing team's name, abbreviation, and/or emoji. Only the
   * provided fields are changed. Throws when the team does not exist.
   */
  updateTeam(teamId: string, updates: UpdateTeamInput): Promise<Team>;

  /** Delete a team and its readiness history. Throws when it does not exist. */
  deleteTeam(teamId: string): Promise<void>;

  /**
   * Link a Discord user to a team by setting `discord_user_id`. If the user is
   * already linked to a different team, they are removed from it first so a user
   * is only ever linked to one team.
   */
  linkTeamToDiscordUser(teamId: string, discordUserId: string): Promise<Team>;

  /**
   * Remove a Discord user's link to whatever team they are currently on.
   * Returns the team they were unlinked from, or `undefined` when the user was
   * not linked to any team.
   */
  unlinkDiscordUser(discordUserId: string): Promise<Team | undefined>;

  /** Persist readiness for the current week; reject a mismatched expected week. */
  setReadyStatus(
    teamId: string,
    status: ReadyStatus,
    discordUserId?: string,
    expectedWeekNumber?: number,
  ): Promise<TeamReadyState>;

  /** Set or clear a team's game for the current game week. */
  setGameAssignment(teamId: string, assignment: GameAssignment | null, expectedWeekNumber: number, expectedStartedAt?: string, expectedSchedule?: GameScheduleSnapshot): Promise<void>;

  /** Aggregated readiness snapshot for the current week. */
  getReadySummary(): Promise<ReadySummary>;

  /** Apply a commissioner week, deadline, pause, or fresh-reset override. */
  applyCommissionerOverride(input: CommissionerOverrideInput): Promise<CommissionerOverrideResult>;
  /** Clear the active commissioner override and restore pre-override values. */
  clearCommissionerOverride(actorDiscordId: string): Promise<WeekState>;
  /** Undo a recent commissioner override by audit ID (within 15 minutes). */
  undoCommissionerOverride(auditId: number, actorDiscordId: string, now?: Date): Promise<WeekState>;
}

/** Seed teams used while everything is in memory (pre-Supabase). */
function seedTeams(dynastyId: string): Team[] {
  const now = new Date().toISOString();
  const base: Array<Pick<Team, "id" | "name" | "mascot" | "conference">> = [
    { id: "team-thunder", name: "Chaos Thunder", mascot: "Bolts", conference: "East" },
    { id: "team-reign", name: "Midnight Reign", mascot: "Wolves", conference: "East" },
    { id: "team-blitz", name: "Prairie Blitz", mascot: "Bison", conference: "West" },
    { id: "team-surge", name: "Coastal Surge", mascot: "Krakens", conference: "West" },
  ];

  return base.map((team) => ({
    ...team,
    dynastyId,
    readyStatus: "NOT_READY",
    updatedAt: now,
  }));
}

/**
 * Apply optional Discord user <-> team links from the environment so testers can
 * map their own Discord id to a seeded team. Format (JSON):
 *   DISCORD_TEAM_LINKS=[{"discordUserId":"123","teamId":"team-thunder"}]
 * `teamName` may be used instead of `teamId` for convenience.
 */
function applyTeamLinks(teams: Team[]): void {
  const raw = process.env.DISCORD_TEAM_LINKS?.trim();
  if (!raw) {
    return;
  }

  let links: Array<{ discordUserId?: string; teamId?: string; teamName?: string }>;
  try {
    links = JSON.parse(raw);
  } catch {
    console.warn("[ready-store] DISCORD_TEAM_LINKS is not valid JSON; ignoring.");
    return;
  }

  if (!Array.isArray(links)) {
    return;
  }

  for (const link of links) {
    if (!link?.discordUserId) {
      continue;
    }

    const team = teams.find(
      (candidate) =>
        candidate.id === link.teamId ||
        candidate.name.toLowerCase() === link.teamName?.toLowerCase(),
    );

    if (team) {
      team.userId = link.discordUserId;
    }
  }
}

/**
 * In-memory ready store. State lives for the lifetime of the process only; it is
 * intentionally simple and mirrors the eventual Supabase tables (teams,
 * week_state, team_ready_state) so the swap is mechanical.
 */
export class InMemoryReadyStore implements ReadyStore {
  private readonly config: LeagueConfig;
  private readonly teams: Team[];
  /** Current week as a schedule index (see `lib/weekSchedule.ts`). */
  private currentWeekIndex: number;
  /** ISO deadline for the current week, if set. */
  private deadline?: string;
  private startedAt: string;
  private gameSchedule: GameSchedule = {};
  private gameScheduleUpdatedAt?: string;
  private lastApiPeriodKey?: string;
  private overrideApiPeriodKey?: string;
  private overrideWeekSet = false;
  private overrideDeadlineSet = false;
  private overridePaused = false;
  private overrideByDiscordId?: string;
  private overrideAt?: string;
  private overrideReason?: string;
  private overridePrevWeek?: number;
  private overridePrevDeadline?: string;
  private overridePrevStartedAt?: string;
  private nextAuditId = 1;
  readonly overrideAuditLog: CommissionerOverrideAuditRecord[] = [];
  /** Keyed by `${weekNumber}:${teamId}`. */
  private readonly readyStates = new Map<string, TeamReadyState>();

  constructor(config: LeagueConfig) {
    this.config = config;
    this.teams = seedTeams(config.dynastyId);
    applyTeamLinks(this.teams);
    this.currentWeekIndex = clampWeekIndex(config.startWeek);
    const startWeek = getWeekByIndex(this.currentWeekIndex);
    this.startedAt = new Date().toISOString();
    this.deadline = startWeek ? calculateDeadline(startWeek, undefined, new Date(this.startedAt)) : undefined;
  }

  /** Build a full {@link WeekState} from the current index + deadline. */
  private buildWeekState(): WeekState {
    const week = getWeekByIndex(this.currentWeekIndex);
    const overrideActive = Boolean(this.overrideApiPeriodKey);
    return {
      id: `${this.config.dynastyId}:week`,
      dynastyId: this.config.dynastyId,
      weekNumber: this.currentWeekIndex,
      weekName: displayWeekName(this.currentWeekIndex),
      isGameWeek: week?.isGameWeek ?? false,
      deadline: this.deadline,
      apiPeriodKey: this.lastApiPeriodKey,
      advancedAt: this.startedAt,
      gameScheduleUpdatedAt: this.gameScheduleUpdatedAt,
      phase: "READY_CHECK",
      overrideActive,
      overrideApiPeriodKey: this.overrideApiPeriodKey,
      overridePaused: this.overridePaused,
      overrideDeadlineSet: this.overrideDeadlineSet,
      overrideWeekSet: this.overrideWeekSet,
      overrideByDiscordId: this.overrideByDiscordId,
      overrideAt: this.overrideAt,
      overrideReason: this.overrideReason,
      overridePrevWeek: this.overridePrevWeek,
      overridePrevDeadline: this.overridePrevDeadline,
      overridePrevStartedAt: this.overridePrevStartedAt,
    };
  }

  private clearOverrideFields(): void {
    this.overrideApiPeriodKey = undefined;
    this.overrideWeekSet = false;
    this.overrideDeadlineSet = false;
    this.overridePaused = false;
    this.overrideByDiscordId = undefined;
    this.overrideAt = undefined;
    this.overrideReason = undefined;
    this.overridePrevWeek = undefined;
    this.overridePrevDeadline = undefined;
    this.overridePrevStartedAt = undefined;
  }

  private recordAudit(
    action: CommissionerOverrideAuditRecord["action"],
    beforeState: WeekState,
    afterState: WeekState,
    actorDiscordId?: string,
    reason?: string,
    now: Date = new Date(),
  ): number {
    const id = this.nextAuditId++;
    this.overrideAuditLog.push({
      id,
      dynastyId: this.config.dynastyId,
      action,
      actorDiscordId,
      apiPeriodKey: afterState.apiPeriodKey,
      beforeState,
      afterState,
      reason,
      createdAt: now.toISOString(),
    });
    return id;
  }

  async getWeekState(): Promise<WeekState> {
    return this.buildWeekState();
  }

  async syncWeekFromApi(
    periodKey: string,
    weekNumber: number,
  ): Promise<ApiWeekSyncResult> {
    if (!isValidWeekIndex(weekNumber)) {
      throw new Error(`Invalid API week: ${weekNumber}`);
    }

    const previousWeekNumber = this.currentWeekIndex;
    const overrideActive = Boolean(this.overrideApiPeriodKey);

    // Case 1: Same API period.
    if (this.lastApiPeriodKey === periodKey) {
      if (overrideActive && this.overrideApiPeriodKey === periodKey) {
        return {
          initialized: false,
          changed: false,
          previousWeekNumber,
          weekState: this.buildWeekState(),
        };
      }
      if (previousWeekNumber !== weekNumber) {
        return {
          initialized: false,
          changed: false,
          previousWeekNumber,
          weekState: await this.setCurrentWeek(weekNumber),
        };
      }
      return {
        initialized: false,
        changed: false,
        previousWeekNumber,
        weekState: this.buildWeekState(),
      };
    }

    const initialized = this.lastApiPeriodKey === undefined;

    // Case 2: New genuine API period, catch-up (p_week === effective current_week).
    if (!initialized && weekNumber === this.currentWeekIndex) {
      const before = this.buildWeekState();
      this.lastApiPeriodKey = periodKey;
      if (overrideActive) {
        this.overrideApiPeriodKey = periodKey;
        const after = this.buildWeekState();
        this.recordAudit("rebind_sync", before, after, undefined, "API period caught up to overridden week");
      }
      return {
        initialized: false,
        changed: false,
        previousWeekNumber,
        weekState: this.buildWeekState(),
      };
    }

    // Case 3: First initialization OR new genuine API period with different week.
    const before = this.buildWeekState();
    this.clearOverrideFields();
    await this.setCurrentWeek(weekNumber);
    this.lastApiPeriodKey = periodKey;
    if (!initialized) {
      if (overrideActive) {
        this.recordAudit("expire_sync", before, this.buildWeekState(), undefined, "API period advanced to a new week");
      }
      await getWeekAnnouncementStore().enqueue({
        dynastyId: this.config.dynastyId, periodKey, previousWeek: previousWeekNumber,
        currentWeek: weekNumber, deadline: this.deadline,
      });
    }
    return {
      initialized,
      changed: !initialized,
      previousWeekNumber,
      weekState: this.buildWeekState(),
    };
  }

  async applyCommissionerOverride(input: CommissionerOverrideInput): Promise<CommissionerOverrideResult> {
    if (!this.lastApiPeriodKey) {
      throw new Error("The calendar hasn't synced with the Dynasty API yet.");
    }
    if (input.weekIndex !== undefined && !isValidWeekIndex(input.weekIndex)) {
      throw new Error(`Invalid week: ${input.weekIndex}`);
    }
    const now = input.now ?? new Date();
    const before = this.buildWeekState();

    if (!this.overrideApiPeriodKey) {
      this.overridePrevWeek = this.currentWeekIndex;
      this.overridePrevDeadline = this.deadline;
      this.overridePrevStartedAt = this.startedAt;
    }
    this.overrideApiPeriodKey = this.lastApiPeriodKey;

    if (input.weekIndex !== undefined) {
      this.currentWeekIndex = input.weekIndex;
      this.overrideWeekSet = true;
    }

    let action: CommissionerOverrideAuditRecord["action"] = "apply";
    if (input.pause) {
      this.overridePaused = true;
      action = "pause";
    } else if (input.resetClock) {
      const effectiveWeek = getWeekByIndex(this.currentWeekIndex);
      this.overridePaused = false;
      this.overrideDeadlineSet = true;
      this.startedAt = now.toISOString();
      if (input.resetClock.deadline) {
        this.deadline = input.resetClock.deadline;
      } else if (effectiveWeek) {
        this.deadline = calculateDeadline(effectiveWeek, input.resetClock.hours, now);
      }
      action = "reset";
    } else if (input.deadline !== undefined) {
      this.deadline = input.deadline;
      this.overrideDeadlineSet = true;
      this.overridePaused = false;
    }

    this.overrideByDiscordId = input.actorDiscordId;
    this.overrideAt = now.toISOString();
    this.overrideReason = input.reason;

    const after = this.buildWeekState();
    const auditId = this.recordAudit(action, before, after, input.actorDiscordId, input.reason, now);
    return { before, after, auditId };
  }

  async clearCommissionerOverride(actorDiscordId: string): Promise<WeekState> {
    if (!this.overrideApiPeriodKey) {
      throw new Error("No active commissioner override to clear.");
    }
    const before = this.buildWeekState();
    if (this.overrideWeekSet && this.overridePrevWeek !== undefined) {
      this.currentWeekIndex = this.overridePrevWeek;
    }
    if (this.overrideDeadlineSet || this.overridePaused) {
      this.deadline = this.overridePrevDeadline;
      if (this.overridePrevStartedAt) {
        this.startedAt = this.overridePrevStartedAt;
      }
    }
    this.clearOverrideFields();
    const after = this.buildWeekState();
    this.recordAudit("clear", before, after, actorDiscordId);
    return after;
  }

  async undoCommissionerOverride(auditId: number, actorDiscordId: string, now: Date = new Date()): Promise<WeekState> {
    const target = this.overrideAuditLog.find((entry) => entry.id === auditId);
    if (!target) {
      throw new Error("Override audit record not found.");
    }
    const latest = this.overrideAuditLog[this.overrideAuditLog.length - 1];
    if (!latest || latest.id !== auditId) {
      throw new Error("Cannot undo: a newer override or sync change occurred.");
    }
    if (target.apiPeriodKey !== this.lastApiPeriodKey) {
      throw new Error("Cannot undo: the API period has changed since this override.");
    }
    if (now.getTime() - Date.parse(target.createdAt) > 15 * 60 * 1000) {
      throw new Error("Undo window (15 minutes) has expired. Use clear override instead.");
    }

    const before = this.buildWeekState();
    const restore = target.beforeState;
    this.currentWeekIndex = restore.weekNumber;
    this.deadline = restore.deadline;
    this.startedAt = restore.advancedAt ?? this.startedAt;
    this.overrideApiPeriodKey = restore.overrideApiPeriodKey;
    this.overrideWeekSet = Boolean(restore.overrideWeekSet);
    this.overrideDeadlineSet = Boolean(restore.overrideDeadlineSet);
    this.overridePaused = Boolean(restore.overridePaused);
    this.overrideByDiscordId = restore.overrideByDiscordId;
    this.overrideAt = restore.overrideAt;
    this.overrideReason = restore.overrideReason;
    this.overridePrevWeek = restore.overridePrevWeek;
    this.overridePrevDeadline = restore.overridePrevDeadline;
    this.overridePrevStartedAt = restore.overridePrevStartedAt;

    const after = this.buildWeekState();
    this.recordAudit("undo", before, after, actorDiscordId, `Undid audit #${auditId}`, now);
    return after;
  }

  async setCurrentWeek(
    weekNumber: number,
    options?: WeekDeadlineOptions,
  ): Promise<WeekState> {
    if (!isValidWeekIndex(weekNumber)) {
      throw new Error(`Invalid week: ${weekNumber}`);
    }
    const week = getWeekByIndex(weekNumber)!;
    this.currentWeekIndex = weekNumber;
    this.startedAt = new Date().toISOString();
    this.deadline = calculateDeadline(week, options?.deadlineOverrideHours, new Date(this.startedAt));
    this.gameSchedule = {};
    this.gameScheduleUpdatedAt = this.startedAt;
    // Reset readiness for the target week so every team starts NOT_READY,
    // clearing any stale rows from a previous visit. Jumping to a week must not
    // carry over (or appear to set) a ready status for any team.
    for (const key of [...this.readyStates.keys()]) {
      if (key.startsWith(`${weekNumber}:`)) {
        this.readyStates.delete(key);
      }
    }
    return this.buildWeekState();
  }

  async listTeams(): Promise<Team[]> {
    return this.teams.map((team) => ({ ...team }));
  }

  async getTeamById(teamId: string): Promise<Team | undefined> {
    const team = this.teams.find((candidate) => candidate.id === teamId);
    return team ? { ...team } : undefined;
  }

  async getTeamByDiscordUserId(discordUserId: string): Promise<Team | undefined> {
    const team = this.teams.find((candidate) => candidate.userId === discordUserId);
    return team ? { ...team } : undefined;
  }

  async findTeamByNameOrAbbreviation(query: string): Promise<Team | undefined> {
    const needle = query.trim().toLowerCase();
    if (!needle) {
      return undefined;
    }

    const team = this.teams.find(
      (candidate) =>
        candidate.name.toLowerCase() === needle ||
        candidate.abbreviation?.toLowerCase() === needle,
    );
    return team ? { ...team } : undefined;
  }

  async searchTeams(query: string, limit = 25): Promise<Team[]> {
    const needle = query.trim().toLowerCase();

    const matches = this.teams.filter((candidate) => {
      if (!needle) {
        return true;
      }
      return (
        candidate.name.toLowerCase().includes(needle) ||
        (candidate.abbreviation?.toLowerCase().includes(needle) ?? false)
      );
    });

    return matches.slice(0, limit).map((team) => ({ ...team }));
  }

  async createTeam(input: CreateTeamInput): Promise<Team> {
    const name = normalizeTeamName(input.name);
    const abbreviation = input.abbreviation
      ? normalizeAbbreviation(input.abbreviation)
      : generateAbbreviation(name);
    const emoji = input.emoji ? normalizeEmoji(input.emoji) : undefined;

    const now = new Date().toISOString();
    const team: Team = {
      id: this.generateTeamId(name),
      dynastyId: this.config.dynastyId,
      name,
      abbreviation: abbreviation || undefined,
      emoji,
      readyStatus: "NOT_READY",
      updatedAt: now,
    };

    this.teams.push(team);
    return { ...team };
  }

  async updateTeam(teamId: string, updates: UpdateTeamInput): Promise<Team> {
    const team = this.teams.find((candidate) => candidate.id === teamId);
    if (!team) {
      throw new Error(`Unknown team: ${teamId}`);
    }

    if (updates.name !== undefined) {
      team.name = normalizeTeamName(updates.name);
    }
    if (updates.abbreviation !== undefined) {
      team.abbreviation = normalizeAbbreviation(updates.abbreviation) || undefined;
    }
    if (updates.emoji !== undefined) {
      team.emoji = updates.emoji === null ? undefined : normalizeEmoji(updates.emoji);
    }

    team.updatedAt = new Date().toISOString();
    return { ...team };
  }

  async deleteTeam(teamId: string): Promise<void> {
    const index = this.teams.findIndex((candidate) => candidate.id === teamId);
    if (index === -1) {
      throw new Error(`Unknown team: ${teamId}`);
    }

    if (this.buildWeekState().isGameWeek) {
      await this.setGameAssignment(teamId, null, this.currentWeekIndex, this.startedAt);
    }
    this.teams.splice(index, 1);
    delete this.gameSchedule[teamId];
    for (const [id, assignment] of Object.entries(this.gameSchedule)) {
      if (assignment === teamId) delete this.gameSchedule[id];
    }

    // Drop any readiness history for the removed team.
    for (const key of [...this.readyStates.keys()]) {
      if (key.endsWith(`:${teamId}`)) {
        this.readyStates.delete(key);
      }
    }
  }

  async linkTeamToDiscordUser(teamId: string, discordUserId: string): Promise<Team> {
    const team = this.teams.find((candidate) => candidate.id === teamId);
    if (!team) {
      throw new Error(`Unknown team: ${teamId}`);
    }

    // Remove the user from any team they were previously linked to so each user
    // is only ever linked to a single team.
    for (const other of this.teams) {
      if (other.id !== teamId && other.userId === discordUserId) {
        other.userId = undefined;
        other.updatedAt = new Date().toISOString();
      }
    }

    team.userId = discordUserId;
    team.updatedAt = new Date().toISOString();
    return { ...team };
  }

  async unlinkDiscordUser(discordUserId: string): Promise<Team | undefined> {
    const team = this.teams.find((candidate) => candidate.userId === discordUserId);
    if (!team) {
      return undefined;
    }

    team.userId = undefined;
    team.updatedAt = new Date().toISOString();
    return { ...team };
  }

  /** Build a unique team id from a name, appending a suffix on collision. */
  private generateTeamId(name: string): string {
    const base = `team-${slugifyTeamName(name)}`;
    let candidate = base;
    let suffix = 2;
    while (this.teams.some((team) => team.id === candidate)) {
      candidate = `${base}-${suffix}`;
      suffix += 1;
    }
    return candidate;
  }

  async setReadyStatus(
    teamId: string,
    status: ReadyStatus,
    discordUserId?: string,
    expectedWeekNumber?: number,
  ): Promise<TeamReadyState> {
    const team = this.teams.find((candidate) => candidate.id === teamId);
    if (!team) {
      throw new Error(`Unknown team: ${teamId}`);
    }
    if (expectedWeekNumber !== undefined && expectedWeekNumber !== this.currentWeekIndex) {
      throw new Error("The week changed before readiness could be updated.");
    }

    const existing = this.readyStates.get(this.readyKey(this.currentWeekIndex, teamId));
    if (existing?.status === status) return { ...existing };

    const now = new Date().toISOString();
    team.readyStatus = status;
    team.updatedAt = now;

    const readyState: TeamReadyState = {
      teamId,
      weekNumber: this.currentWeekIndex,
      status,
      updatedByDiscordUserId: discordUserId,
      updatedAt: now,
    };

    this.readyStates.set(this.readyKey(this.currentWeekIndex, teamId), readyState);
    return { ...readyState };
  }

  async getReadySummary(): Promise<ReadySummary> {
    const weekState = this.buildWeekState();
    const weekNumber = weekState.weekNumber;

    const entries: ReadySummaryEntry[] = this.teams.map((team) => {
      const readyState = this.readyStates.get(this.readyKey(weekNumber, team.id));
      return {
        team: { ...team },
        status: readyState?.status ?? "NOT_READY",
        gameAssignment: this.gameSchedule[team.id],
        updatedAt: readyState?.updatedAt,
        updatedByDiscordUserId: readyState?.updatedByDiscordUserId,
      };
    });

    return buildGameAwareSummary(weekState, entries, this.config);
  }

  async setGameAssignment(teamId: string, assignment: GameAssignment | null, expectedWeekNumber: number, expectedStartedAt?: string, expectedSchedule?: GameScheduleSnapshot): Promise<void> {
    if (expectedWeekNumber !== this.currentWeekIndex || expectedStartedAt !== this.startedAt || !this.buildWeekState().isGameWeek) {
      throw new Error("The current game week changed; refresh and try again.");
    }
    const teamIds = this.teams.map((team) => team.id);
    assertGameScheduleSnapshot(expectedSchedule, this.gameSchedule, teamIds);
    const result = assignGame(this.gameSchedule, teamIds, teamId, assignment);
    this.gameSchedule = result.schedule;
    if (result.changedTeamIds.length) this.gameScheduleUpdatedAt = new Date().toISOString();
    for (const id of result.changedTeamIds) {
      this.readyStates.delete(this.readyKey(this.currentWeekIndex, id));
      const team = this.teams.find((candidate) => candidate.id === id);
      if (team) team.readyStatus = "NOT_READY";
    }
  }

  private readyKey(weekNumber: number, teamId: string): string {
    return `${weekNumber}:${teamId}`;
  }
}

const globalForStore = globalThis as typeof globalThis & {
  readyStore?: ReadyStore;
};

/**
 * Singleton accessor. Uses a global so the store survives Next.js hot reloads in
 * development (same trick used for the Discord client).
 *
 * When Supabase service credentials are configured the persistent
 * {@link SupabaseReadyStore} is used; otherwise it falls back to the in-memory
 * store so local development works without any external dependencies.
 */
export function getReadyStore(): ReadyStore {
  if (!globalForStore.readyStore) {
    const config = getLeagueConfig();

    if (hasSupabaseServiceCredentials()) {
      globalForStore.readyStore = new SupabaseReadyStore(config, getSupabaseServiceClient());
    } else {
      console.warn(
        "[ready-store] Supabase credentials not found; using in-memory store. " +
          "State will not persist across restarts.",
      );
      globalForStore.readyStore = new InMemoryReadyStore(config);
    }
  }

  return globalForStore.readyStore;
}
