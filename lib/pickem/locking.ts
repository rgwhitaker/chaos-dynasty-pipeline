import type { PickemGameRow, PickemWeekStatus, WeekLockState } from "./types";

export interface EvaluateWeekLockInput {
  weekStatus: PickemWeekStatus;
  lockAtIso: string | null;
  games: Pick<PickemGameRow, "isPlayed">[];
  now?: Date;
}

export function evaluateWeekLock(input: EvaluateWeekLockInput): WeekLockState {
  const nowMs = (input.now ?? new Date()).getTime();

  if (input.weekStatus === "scored") {
    return { locked: true, reason: "scored", lockAtIso: input.lockAtIso };
  }
  if (input.weekStatus === "locked") {
    return { locked: true, reason: "manual_lock", lockAtIso: input.lockAtIso };
  }
  if (input.lockAtIso) {
    const deadlineMs = Date.parse(input.lockAtIso);
    if (Number.isFinite(deadlineMs) && nowMs >= deadlineMs) {
      return { locked: true, reason: "deadline_passed", lockAtIso: input.lockAtIso };
    }
  }
  if (input.games.length > 0 && input.games.every((g) => g.isPlayed)) {
    return { locked: true, reason: "games_started", lockAtIso: input.lockAtIso };
  }
  return { locked: false, reason: "open", lockAtIso: input.lockAtIso };
}

export function isGameLockedForPick(
  weekLock: WeekLockState,
  game: Pick<PickemGameRow, "isPlayed">,
): boolean {
  return weekLock.locked || game.isPlayed;
}
