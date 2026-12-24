import type { SyncRun } from "cfb27-dynasty";
import { isPlayableWeek } from "@/lib/pacing/phaseThrottle";
import type { SeasonPhase } from "@/lib/season/types";

export type SyncGateState =
  | "waiting"
  | "open"
  | "released_degraded"
  | "superseded"
  | "released_by_commissioner";

export type SyncGateDetectedBy =
  | "poll"
  | "instant_button"
  | "instant_mention"
  | "commissioner";

export interface ReadinessReport {
  weeklySyncOk: boolean;
  weeklySyncStartedAt: string | null;
  weeklySyncFinishedAt: string | null;
  lastSyncError: string | null;
  snapshotMatchesPeriod: boolean;
  scheduleReady: boolean;
  scheduleSkipped: boolean;
  rostersReady: boolean;
  outdatedRosterTeamKeys: number[];
  missingRosterTeamKeys: number[];
  rosterNotSynced: boolean;
  scheduleNotSynced: boolean;
}

export interface WeekSyncGateRow {
  id: string;
  dynastyId: string;
  periodKey: string;
  transitionId: number | null;
  seasonYear: number;
  weekIndex: number;
  phase: SeasonPhase;
  apiPeriodId: number | null;
  periodFirstSeenAt: string;
  detectedAt: string;
  detectedBy: SyncGateDetectedBy;
  state: SyncGateState;
  deadlineAt: string;
  checkCount: number;
  nextCheckAt: string;
  weeklySyncStartedAt: string | null;
  weeklySyncFinishedAt: string | null;
  readinessReport: ReadinessReport | null;
  lastSyncError: string | null;
  openedAt: string | null;
  degradedAt: string | null;
  commissionerAlertedAt: string | null;
  lobbyCardPostedAt: string | null;
  statusCardUpdatedAt: string | null;
  dropsPlannedAt: string | null;
  fanoutCompletedAt: string | null;
}

export interface GateObservation {
  syncRuns: readonly SyncRun[];
  snapshotPeriodId: number | null;
  scheduleGameCount: number | null;
  scheduleNotSynced?: boolean;
  /** Map of user team_key -> roster period_id (max period_id seen for that team's players). */
  rosterPeriodByTeamKey: ReadonlyMap<number, number>;
  /** Expected active user team_keys from the snapshot. */
  expectedUserTeamKeys: readonly number[];
  rosterNotSynced?: boolean;
}

export interface GateEvaluationResult {
  nextState: SyncGateState;
  ready: boolean;
  hitCeiling: boolean;
  report: ReadinessReport;
  nextCheckAt: Date;
}

export interface WeeklySyncMatch {
  ok: boolean;
  startedAt: string | null;
  finishedAt: string | null;
  lastError: string | null;
}

/**
 * Check whether GET /v1/sync shows a finished weekly sync run with status === "ok"
 * that started at or after period_first_seen_at.
 */
export function evaluateWeeklySyncRuns(
  runs: readonly SyncRun[],
  periodFirstSeenAt: string,
): WeeklySyncMatch {
  const thresholdMs = Date.parse(periodFirstSeenAt);
  let lastError: string | null = null;

  for (const run of runs) {
    if (run.kind !== "weekly") continue;
    const startedMs = Date.parse(run.started_at);
    if (Number.isFinite(thresholdMs) && Number.isFinite(startedMs) && startedMs < thresholdMs) {
      continue;
    }
    if (!run.finished_at) continue;

    if (run.status === "ok") {
      return {
        ok: true,
        startedAt: run.started_at,
        finishedAt: run.finished_at,
        lastError: null,
      };
    }

    if (!lastError) {
      lastError = run.error?.trim() || `weekly sync finished with status "${run.status}"`;
    }
  }

  return {
    ok: false,
    startedAt: null,
    finishedAt: null,
    lastError,
  };
}

/**
 * Backoff cadence while a gate is waiting (DBM-35 Section 2.2 step 6):
 * 15s (or baseTickSeconds) for first 5 minutes, 30s for next 5 minutes, then 60s until ceiling.
 */
export function computeGateBackoffSeconds(
  detectedAt: string | Date,
  now: Date,
  baseTickSeconds = 15,
): number {
  const detectedMs = typeof detectedAt === "string" ? Date.parse(detectedAt) : detectedAt.getTime();
  const elapsedMs = Math.max(0, now.getTime() - (Number.isFinite(detectedMs) ? detectedMs : now.getTime()));
  if (elapsedMs < 5 * 60_000) return baseTickSeconds;
  if (elapsedMs < 10 * 60_000) return Math.max(30, baseTickSeconds);
  return Math.max(60, baseTickSeconds);
}

/**
 * Pure gate reducer: evaluates weekly sync observation and data readiness rules.
 */
export function evaluateGate(
  gate: WeekSyncGateRow,
  observation: GateObservation,
  now: Date,
  options?: { baseTickSeconds?: number; tolerateMissingRosters?: boolean },
): GateEvaluationResult {
  const weekly = evaluateWeeklySyncRuns(observation.syncRuns, gate.periodFirstSeenAt);
  const playable = isPlayableWeek(gate.weekIndex);

  const snapshotMatchesPeriod =
    gate.apiPeriodId === null || observation.snapshotPeriodId === gate.apiPeriodId;

  const scheduleNotSynced = Boolean(observation.scheduleNotSynced);
  const scheduleSkipped = !playable;
  const scheduleReady = scheduleSkipped
    ? true
    : !scheduleNotSynced && (observation.scheduleGameCount ?? 0) > 0;

  const rosterNotSynced = Boolean(observation.rosterNotSynced);
  const outdatedRosterTeamKeys: number[] = [];
  const missingRosterTeamKeys: number[] = [];

  if (!rosterNotSynced) {
    for (const teamKey of observation.expectedUserTeamKeys) {
      const rosterPeriodId = observation.rosterPeriodByTeamKey.get(teamKey);
      if (rosterPeriodId === undefined) {
        missingRosterTeamKeys.push(teamKey);
      } else if (gate.apiPeriodId !== null && rosterPeriodId !== gate.apiPeriodId) {
        outdatedRosterTeamKeys.push(teamKey);
      }
    }
    /* Also check any team present in roster map even if expectedUserTeamKeys was empty */
    if (observation.expectedUserTeamKeys.length === 0 && gate.apiPeriodId !== null) {
      for (const [teamKey, rosterPeriodId] of observation.rosterPeriodByTeamKey.entries()) {
        if (rosterPeriodId !== gate.apiPeriodId) {
          outdatedRosterTeamKeys.push(teamKey);
        }
      }
    }
  }

  const tolerateMissing = Boolean(options?.tolerateMissingRosters) || gate.state === "released_degraded";
  const rostersReady =
    !rosterNotSynced &&
    outdatedRosterTeamKeys.length === 0 &&
    (tolerateMissing || missingRosterTeamKeys.length === 0);

  const report: ReadinessReport = {
    weeklySyncOk: weekly.ok,
    weeklySyncStartedAt: weekly.startedAt,
    weeklySyncFinishedAt: weekly.finishedAt,
    lastSyncError: weekly.lastError,
    snapshotMatchesPeriod,
    scheduleReady,
    scheduleSkipped,
    rostersReady,
    outdatedRosterTeamKeys,
    missingRosterTeamKeys,
    rosterNotSynced,
    scheduleNotSynced,
  };

  const ready = weekly.ok && snapshotMatchesPeriod && scheduleReady && rostersReady;
  const deadlineMs = Date.parse(gate.deadlineAt);
  const hitCeiling =
    gate.state === "waiting" &&
    !ready &&
    Number.isFinite(deadlineMs) &&
    now.getTime() >= deadlineMs;

  let nextState: SyncGateState = gate.state;
  if (gate.state === "waiting") {
    if (ready) {
      nextState = "open";
    } else if (hitCeiling) {
      nextState = "released_degraded";
    }
  } else if (gate.state === "released_degraded" && ready) {
    nextState = "open";
  }

  const backoffSec = computeGateBackoffSeconds(
    gate.detectedAt,
    now,
    options?.baseTickSeconds ?? 15,
  );
  const nextCheckAt = new Date(now.getTime() + backoffSec * 1000);

  return {
    nextState,
    ready,
    hitCeiling,
    report,
    nextCheckAt,
  };
}
