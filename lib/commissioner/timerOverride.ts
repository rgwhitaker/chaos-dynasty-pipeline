import {
  resolveEffectiveDeadline,
  type EffectiveDeadline,
} from "@/bot/effectiveDeadline";
import { getDynastyAdvanceStore } from "@/bot/store/dynastyAdvanceStore";
import {
  getReadyStore,
  type CommissionerOverrideInput,
  type CommissionerOverrideResult,
} from "@/bot/store/readyStore";
import type { WeekState } from "@/lib/types";
import { getReadyProcessDiscordClient } from "./botClient";
import { formatEtDateTime } from "./etTime";

const UNICODE_DASH_RE = /[\u2010-\u2015\u2212]/;

export type TimerOverrideKind =
  | "set_deadline"
  | "extend"
  | "pause"
  | "resume"
  | "reset_clock"
  | "clear"
  | "undo";

export interface WebTimerOverrideInput {
  kind: TimerOverrideKind;
  actorDiscordId: string;
  deadlineIso?: string;
  extendHours?: number;
  resetHours?: number;
  auditId?: number;
  reason?: string;
  expectedUpdatedAt?: string | null;
}

export type WebTimerOverrideResult =
  | {
      ok: true;
      status: 200;
      weekState: WeekState;
      effectiveDeadline: EffectiveDeadline;
      deadlineEt: string;
      auditId: number | null;
    }
  | {
      ok: false;
      status: 400 | 409;
      error: string;
    };

export interface WebTimerOverrideDeps {
  getWeekState?: () => Promise<WeekState>;
  applyCommissionerOverride?: (
    input: CommissionerOverrideInput,
  ) => Promise<CommissionerOverrideResult>;
  clearCommissionerOverride?: (actorDiscordId: string) => Promise<WeekState>;
  undoCommissionerOverride?: (
    auditId: number,
    actorDiscordId: string,
    now?: Date,
  ) => Promise<WeekState>;
  getEarlyAdvance?: (
    leagueId: number,
    periodKey: string,
  ) => Promise<{ earlyDeadline?: string; earlyAnnounced?: boolean }>;
  resetDeadlineNotifications?: (
    leagueId: number,
    periodKey: string,
    options?: { includeAllReady?: boolean },
  ) => Promise<void>;
  refreshStatusDashboard?: () => Promise<void>;
  now?: () => Date;
}

export function validateOverrideReason(
  raw: unknown,
): { ok: true; value?: string } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, value: undefined };
  if (typeof raw !== "string") return { ok: false, error: "Reason must be text." };
  const trimmed = raw.trim();
  if (trimmed.length === 0) return { ok: true, value: undefined };
  if (trimmed.length > 200) {
    return { ok: false, error: "Reason must be 200 characters or fewer." };
  }
  if (trimmed.includes("-".repeat(2)) || UNICODE_DASH_RE.test(trimmed)) {
    return { ok: false, error: "Reason cannot contain double hyphens or Unicode dashes." };
  }
  return { ok: true, value: trimmed };
}

function parseLeagueIdFromPeriodKey(periodKey?: string): number | undefined {
  if (!periodKey) return undefined;
  const first = periodKey.split(":")[0];
  const parsed = Number(first);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

async function defaultRefreshDashboard(): Promise<void> {
  const client = getReadyProcessDiscordClient();
  if (!client) return;
  try {
    const { updateStatusDashboard } = await import("@/bot/statusDashboard");
    await updateStatusDashboard(client);
  } catch (error) {
    console.error("Failed to refresh #week-advances after web override", error);
  }
}

export async function applyWebTimerOverride(
  input: WebTimerOverrideInput,
  deps: WebTimerOverrideDeps = {},
): Promise<WebTimerOverrideResult> {
  const reasonCheck = validateOverrideReason(input.reason);
  if (!reasonCheck.ok) {
    return { ok: false, status: 400, error: reasonCheck.error };
  }
  const reason = reasonCheck.value;
  const now = (deps.now ?? (() => new Date()))();
  const nowMs = now.getTime();

  const readyStore = getReadyStore();
  const advanceStore = getDynastyAdvanceStore();

  const getWeekState = deps.getWeekState ?? (() => readyStore.getWeekState());
  const applyOverride =
    deps.applyCommissionerOverride ?? ((args) => readyStore.applyCommissionerOverride(args));
  const clearOverride =
    deps.clearCommissionerOverride ?? ((actor) => readyStore.clearCommissionerOverride(actor));
  const undoOverride =
    deps.undoCommissionerOverride ??
    ((auditId, actor, ts) => readyStore.undoCommissionerOverride(auditId, actor, ts));
  const getEarlyAdvance =
    deps.getEarlyAdvance ??
    (async (leagueId: number, periodKey: string) => {
      const [earlyDeadline, earlyAnnounced] = await Promise.all([
        advanceStore.getDeadline(leagueId, periodKey).catch(() => undefined),
        advanceStore.notificationSent(leagueId, periodKey, "all_ready").catch(() => false),
      ]);
      return { earlyDeadline, earlyAnnounced };
    });
  const resetNotifications =
    deps.resetDeadlineNotifications ??
    (async (leagueId, periodKey, opts) => {
      if (advanceStore.resetDeadlineNotifications) {
        await advanceStore.resetDeadlineNotifications(leagueId, periodKey, opts);
      }
    });
  const refreshDashboard = deps.refreshStatusDashboard ?? defaultRefreshDashboard;

  const currentWeek = await getWeekState();
  if (!currentWeek.apiPeriodKey) {
    return {
      ok: false,
      status: 409,
      error: "The calendar hasn't synced with the Dynasty API yet.",
    };
  }

  if (input.expectedUpdatedAt !== undefined) {
    const currentUpdatedAt = currentWeek.overrideAt ?? currentWeek.deadline ?? null;
    if (currentUpdatedAt !== input.expectedUpdatedAt) {
      return {
        ok: false,
        status: 409,
        error: "Timer state changed since you loaded the page. Refresh and try again.",
      };
    }
  }

  const leagueId = parseLeagueIdFromPeriodKey(currentWeek.apiPeriodKey);
  const earlyBefore =
    leagueId !== undefined
      ? await getEarlyAdvance(leagueId, currentWeek.apiPeriodKey)
      : {};

  let beforeState: WeekState = currentWeek;
  let afterState: WeekState;
  let auditId: number | null = null;

  try {
    switch (input.kind) {
      case "set_deadline": {
        if (!input.deadlineIso) {
          return { ok: false, status: 400, error: "A valid future deadline ISO timestamp is required." };
        }
        const parsedMs = Date.parse(input.deadlineIso);
        if (!Number.isFinite(parsedMs) || parsedMs <= nowMs) {
          return { ok: false, status: 400, error: "Deadline must be a valid future timestamp." };
        }
        const res = await applyOverride({
          actorDiscordId: input.actorDiscordId,
          deadline: new Date(parsedMs).toISOString(),
          reason,
          now,
        });
        beforeState = res.before;
        afterState = res.after;
        auditId = res.auditId;
        break;
      }

      case "extend": {
        if (
          typeof input.extendHours !== "number" ||
          !Number.isInteger(input.extendHours) ||
          input.extendHours < 1 ||
          input.extendHours > 168
        ) {
          return {
            ok: false,
            status: 400,
            error: "Extend hours must be a whole number from 1 to 168.",
          };
        }
        const effectiveBefore = resolveEffectiveDeadline({
          week: currentWeek,
          earlyDeadline: earlyBefore.earlyDeadline,
          earlyAnnounced: earlyBefore.earlyAnnounced,
        });
        if (effectiveBefore.kind !== "deadline") {
          return {
            ok: false,
            status: 409,
            error: "Cannot extend while the clock is paused or has no active deadline.",
          };
        }
        const extendedIso = new Date(
          Date.parse(effectiveBefore.iso) + input.extendHours * 3600 * 1000,
        ).toISOString();
        const res = await applyOverride({
          actorDiscordId: input.actorDiscordId,
          deadline: extendedIso,
          reason,
          now,
        });
        beforeState = res.before;
        afterState = res.after;
        auditId = res.auditId;
        break;
      }

      case "pause": {
        if (currentWeek.overridePaused) {
          return { ok: false, status: 409, error: "The advance clock is already paused." };
        }
        const res = await applyOverride({
          actorDiscordId: input.actorDiscordId,
          pause: true,
          reason,
          now,
        });
        beforeState = res.before;
        afterState = res.after;
        auditId = res.auditId;
        break;
      }

      case "resume": {
        if (!currentWeek.overridePaused) {
          return { ok: false, status: 409, error: "The advance clock is not paused." };
        }
        const storedMs = currentWeek.deadline ? Date.parse(currentWeek.deadline) : Number.NaN;
        const resetClock =
          Number.isFinite(storedMs) && storedMs > nowMs
            ? { deadline: new Date(storedMs).toISOString() }
            : {};
        const res = await applyOverride({
          actorDiscordId: input.actorDiscordId,
          resetClock,
          reason,
          now,
        });
        beforeState = res.before;
        afterState = res.after;
        auditId = res.auditId;
        break;
      }

      case "reset_clock": {
        let resetClock: { hours?: number; deadline?: string } = {};
        if (input.deadlineIso) {
          const parsedMs = Date.parse(input.deadlineIso);
          if (!Number.isFinite(parsedMs) || parsedMs <= nowMs) {
            return { ok: false, status: 400, error: "Reset deadline must be a valid future timestamp." };
          }
          resetClock = { deadline: new Date(parsedMs).toISOString() };
        } else if (input.resetHours !== undefined) {
          if (
            typeof input.resetHours !== "number" ||
            !Number.isInteger(input.resetHours) ||
            input.resetHours < 1 ||
            input.resetHours > 168
          ) {
            return {
              ok: false,
              status: 400,
              error: "Reset hours must be a whole number from 1 to 168.",
            };
          }
          resetClock = { hours: input.resetHours };
        }
        const res = await applyOverride({
          actorDiscordId: input.actorDiscordId,
          resetClock,
          reason,
          now,
        });
        beforeState = res.before;
        afterState = res.after;
        auditId = res.auditId;
        break;
      }

      case "clear": {
        if (!currentWeek.overrideActive) {
          return { ok: false, status: 409, error: "There is no active commissioner override to clear." };
        }
        afterState = await clearOverride(input.actorDiscordId);
        break;
      }

      case "undo": {
        if (
          typeof input.auditId !== "number" ||
          !Number.isInteger(input.auditId) ||
          input.auditId <= 0
        ) {
          return { ok: false, status: 400, error: "A valid auditId is required to undo." };
        }
        afterState = await undoOverride(input.auditId, input.actorDiscordId, now);
        break;
      }

      default:
        return { ok: false, status: 400, error: "Unsupported override action." };
    }
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Could not save the commissioner override.";
    return { ok: false, status: 409, error: message };
  }

  const afterLeagueId = parseLeagueIdFromPeriodKey(afterState.apiPeriodKey);
  if (afterLeagueId !== undefined && afterState.apiPeriodKey) {
    const weekChanged = afterState.weekNumber !== beforeState.weekNumber;
    const beforeMs = beforeState.deadline ? Date.parse(beforeState.deadline) : Number.NaN;
    const afterMs = afterState.deadline ? Date.parse(afterState.deadline) : Number.NaN;
    const unpausedOrReset =
      input.kind === "reset_clock" ||
      input.kind === "resume" ||
      (Boolean(beforeState.overridePaused) && !afterState.overridePaused);
    const movedLater =
      Number.isFinite(afterMs) && (!Number.isFinite(beforeMs) || afterMs > beforeMs);

    if (unpausedOrReset || movedLater || weekChanged) {
      await resetNotifications(afterLeagueId, afterState.apiPeriodKey, {
        includeAllReady: weekChanged,
      }).catch((err) => console.error("Failed to reset deadline notifications", err));
    }
  }

  await refreshDashboard().catch(() => {});

  const effectiveAfter = resolveEffectiveDeadline({
    week: afterState,
    earlyDeadline: earlyBefore.earlyDeadline,
    earlyAnnounced: earlyBefore.earlyAnnounced,
  });

  const deadlineEt =
    effectiveAfter.kind === "paused"
      ? "Paused by commissioner"
      : effectiveAfter.kind === "deadline"
        ? formatEtDateTime(effectiveAfter.iso)
        : "Not set";

  return {
    ok: true,
    status: 200,
    weekState: afterState,
    effectiveDeadline: effectiveAfter,
    deadlineEt,
    auditId,
  };
}
