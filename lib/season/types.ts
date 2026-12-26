export type SeasonPhase =
  | "preseason"
  | "regular"
  | "conference_championship"
  | "bowl_cfp"
  | "offseason";

export type WebsiteSeasonPhaseId =
  | "preseason"
  | "regular"
  | "conf_champs"
  | "bowls_cfp"
  | "offseason";

export type SeasonStatus = "active" | "completed" | "archived";

export type SeasonSurface = "bot" | "blitz_room" | "website" | "record_book" | "elo" | "hall_of_fame";

export type SurfaceReceiptStatus = "ok" | "skipped" | "failed";

export interface SurfaceReceipt {
  result: SurfaceReceiptStatus;
  detail?: string;
  processedAt: string;
}

export interface SeasonSummary {
  dynastyId: string;
  leagueId: number | null;
  seasonYear: number;
  seasonNumber: number;
  status: SeasonStatus;
  startedAt: string | null;
  completedAt: string | null;
  championTeamId?: number | null;
  championTeamName: string | null;
  championCoachName: string | null;
}

export type EffectiveDeadlineLike =
  | { kind: "deadline"; iso: string; source: "commissioner" | "early_advance" | "calendar" }
  | { kind: "paused" }
  | { kind: "none" };

export interface ActiveSeasonContext extends SeasonSummary {
  stageIndex: number;
  weekIndex: number;
  apiWeekIndex: number;
  weekLabel: string;
  phase: SeasonPhase;
  isPlayableWeek: boolean;
  isOverridden: boolean;
  isPaused: boolean;
  apiPeriodKey: string | null;
  apiPeriodId: number | null;
  apiSeasonText: string | null;
  apiAdvanceDeadline: string | null;
  effectiveDeadline: EffectiveDeadlineLike;
  lastResolved: boolean;
  lastSyncedAt: string;
  lastTransitionId: number | null;
}

export interface SeasonContext extends SeasonSummary {
  weeksSeen: Array<{
    weekIndex: number;
    stageIndex: number;
    label: string;
    phase: SeasonPhase;
  }>;
  finalEloSnapshot: unknown | null;
  summary: Record<string, unknown>;
}

export type WeekCursorInput =
  | "current"
  | "previous"
  | "next"
  | { seasonYear: number; weekIndex: number }
  | { seasonYear: number; stageIndex: number; weekIndex: number };

export interface ResolvedWeekCursor {
  seasonYear: number;
  seasonNumber: number;
  stageIndex: number;
  weekIndex: number;
  label: string;
  phase: SeasonPhase;
  isActiveSeason: boolean;
  isCurrentWeek: boolean;
  crossedSeasonBoundary: boolean;
  atEndOfSeason?: boolean;
}

export type SeasonScope =
  | { mode: "active" }
  | { mode: "season"; seasonYear: number }
  | { mode: "all_time" };

export interface ParsedSeasonScopeResult {
  scope: SeasonScope;
  warning?: string;
}

export interface ResolvedSeasonScope {
  seasons: number[];
  isAllTime: boolean;
  notFound?: boolean;
}

export interface IncomingApiSnapshot {
  leagueId: number;
  period: { id: number; season: number; season_text: string };
  effectiveWeekIndex: number;
  apiDeadline: string | null;
  overrideActive: boolean;
  observedAt: string;
}

export type SeasonTransitionOutcome =
  | "initial_sync"
  | "no_op"
  | "week_advance"
  | "week_skip"
  | "stage_change"
  | "season_rollover"
  | "commissioner_week_change"
  | "commissioner_force_reset"
  | "regression_rejected"
  | "unresolved_label"
  | "stale_retry_exhausted";

export type SeasonTransitionDbType =
  | "initial_sync"
  | "week_advance"
  | "week_skip"
  | "stage_change"
  | "season_rollover"
  | "commissioner_week_change"
  | "commissioner_force_reset"
  | "unresolved_label"
  | "regression_rejected";

export type SeasonTransitionStatus = "accepted" | "rejected" | "observed";

export interface SeasonTransitionEvent {
  transitionId: number;
  dynastyId: string;
  leagueId: number | null;
  type: SeasonTransitionOutcome;
  from: { seasonYear: number; stageIndex: number; weekIndex: number; label: string } | null;
  to: { seasonYear: number; stageIndex: number; weekIndex: number; label: string; phase: SeasonPhase };
  skippedWeekIndexes: number[];
  isSeasonRollover: boolean;
  idempotencyKey: string;
}

export interface SeasonTransitionResult {
  changed: boolean;
  outcome: SeasonTransitionOutcome;
  transitionId: number | null;
  event: SeasonTransitionEvent | null;
}

export interface SeasonStatePointer {
  dynastyId: string;
  leagueId: number | null;
  activeSeasonYear: number;
  activeStageIndex: number;
  activeWeekIndex: number;
  inGameWeekLabel: string;
  phase: SeasonPhase;
  isPlayableWeek: boolean;
  apiPeriodKey: string | null;
  apiPeriodId: number | null;
  apiSeasonText: string | null;
  apiAdvanceDeadline: string | null;
  lastResolved: boolean;
  lastSyncedAt: string;
  lastTransitionId: number | null;
}

export interface SeasonTransitionRecord {
  id: number;
  dynastyId: string;
  leagueId: number | null;
  transitionType: SeasonTransitionDbType;
  status: SeasonTransitionStatus;
  fromSeasonYear: number | null;
  fromStageIndex: number | null;
  fromWeekIndex: number | null;
  toSeasonYear: number;
  toStageIndex: number;
  toWeekIndex: number;
  fromLabel: string | null;
  toLabel: string;
  skippedWeekIndexes: number[];
  source: "api_sync" | "commissioner" | "backfill";
  actorDiscordId: string | null;
  reason: string | null;
  idempotencyKey: string;
  processedSurfaces: Record<string, SurfaceReceipt>;
  detectedAt: string;
}

export interface ParsedPeriodLabel {
  season: number;
  rawText: string;
  normalizedText: string;
  weekIndex: number | undefined;
  inGameLabel: string | undefined;
  resolved: boolean;
}

export interface DynastyCalendarOverrideSnapshot {
  currentWeek: number;
  deadline?: string | null;
  overrideActive: boolean;
  overridePaused: boolean;
  overrideDeadlineSet: boolean;
  apiPeriodKey?: string | null;
}

export interface CloseSeasonPayload {
  championTeamId?: number | null;
  championTeamName?: string | null;
  championCoachName?: string | null;
  finalEloSnapshotJson?: unknown;
  summaryJson?: Record<string, unknown>;
}

export interface AdvanceSeasonOptions {
  forceReset?: boolean;
  actorDiscordId?: string;
  reason?: string;
  closeSeasonPayload?: CloseSeasonPayload | null;
}

export interface SeasonContextService {
  getActiveSeasonContext(dynastyId: string): Promise<ActiveSeasonContext>;
  getSeasonContext(dynastyId: string, seasonYear: number): Promise<SeasonContext | null>;
  listSeasons(dynastyId: string): Promise<SeasonSummary[]>;
  resolveWeekCursor(dynastyId: string, cursor?: WeekCursorInput): Promise<ResolvedWeekCursor>;
  resolveSeasonScope(dynastyId: string, scope: SeasonScope): Promise<ResolvedSeasonScope>;
  advanceSeasonState(
    dynastyId: string,
    incoming: IncomingApiSnapshot,
    options?: AdvanceSeasonOptions,
  ): Promise<SeasonTransitionResult>;
  markSurfaceProcessed(
    transitionId: number,
    surface: SeasonSurface,
    result: SurfaceReceiptStatus,
    detail?: string,
  ): Promise<void>;
}
