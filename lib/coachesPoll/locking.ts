/* Weekly Chaos Coaches Poll lock rules. Pure functions, no I/O. */

export type PollOverride = "locked" | "open" | null;
export type PollLockReason = "open" | "reopened" | "manual_lock" | "deadline_passed" | "week_passed";

export interface PollLockState {
  locked: boolean;
  reason: PollLockReason;
  lockAtIso: string | null;
}

export interface EvaluatePollLockInput {
  weekIndex: number;
  currentWeekIndex: number;
  lockAtIso: string | null;
  commissionerOverride: PollOverride;
  now?: Date;
}

export function evaluatePollLock(input: EvaluatePollLockInput): PollLockState {
  const lockAtIso = input.lockAtIso;
  if (input.commissionerOverride === "locked") {
    return { locked: true, reason: "manual_lock", lockAtIso };
  }
  if (input.commissionerOverride === "open") {
    return { locked: false, reason: "reopened", lockAtIso };
  }
  if (input.weekIndex < input.currentWeekIndex) {
    return { locked: true, reason: "week_passed", lockAtIso };
  }
  if (lockAtIso && input.weekIndex === input.currentWeekIndex) {
    const deadlineMs = Date.parse(lockAtIso);
    const nowMs = (input.now ?? new Date()).getTime();
    if (Number.isFinite(deadlineMs) && nowMs >= deadlineMs) {
      return { locked: true, reason: "deadline_passed", lockAtIso };
    }
  }
  return { locked: false, reason: "open", lockAtIso };
}
