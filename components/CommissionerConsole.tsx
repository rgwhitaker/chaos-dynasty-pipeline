"use client";

import Link from "next/link";
import { useState } from "react";
import { CommissionerPickemPanel } from "./CommissionerPickemPanel";
import type {
  CommissionerCoachRow,
  CommissionerConsoleState,
} from "@/lib/commissioner/console";
import type { CommissionerSyncSnapshot } from "@/lib/commissioner/freshRead";
import { easternLocalInputToIso } from "@/lib/commissioner/etTime";
import { TeamMedallion } from "./TeamMedallion";

export interface CommissionerConsoleProps {
  initialState: CommissionerConsoleState;
  initialSync: CommissionerSyncSnapshot;
}

const MAX_DISPLAY_NAME_LENGTH = 32;

function previewDisplayName(raw: string): { text: string; count: number; hasDash: boolean } {
  const collapsed = raw.normalize("NFKC").trim().replace(/\s+/g, " ");
  const hasDash = /[-\u2010-\u2015\u2212]/.test(collapsed);
  return {
    text: collapsed,
    count: Array.from(collapsed).length,
    hasDash,
  };
}

export function CommissionerConsole({
  initialState,
  initialSync,
}: CommissionerConsoleProps) {
  const [state, setState] = useState<CommissionerConsoleState>(initialState);
  const [syncState, setSyncState] = useState<CommissionerSyncSnapshot>(initialSync);

  const [readyBusyId, setReadyBusyId] = useState<number | null>(null);
  const [readyFeedback, setReadyFeedback] = useState<string | null>(null);

  const [timerBusy, setTimerBusy] = useState(false);
  const [timerFeedback, setTimerFeedback] = useState<string | null>(null);
  const [deadlineLocal, setDeadlineLocal] = useState("");
  const [extendHours, setExtendHours] = useState("12");
  const [resetHours, setResetHours] = useState("48");
  const [overrideReason, setOverrideReason] = useState("");
  const [undoableAuditId, setUndoableAuditId] = useState<number | null>(null);
  const [auditOpen, setAuditOpen] = useState(false);

  const [syncBusy, setSyncBusy] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<string | null>(null);

  const [nameDrafts, setNameDrafts] = useState<Record<number, string>>(() => {
    const initial: Record<number, string> = {};
    for (const c of initialState.coaches) {
      initial[c.memberUserId] = c.storedDisplayName ?? "";
    }
    return initial;
  });
  const [nameBusyId, setNameBusyId] = useState<number | null>(null);
  const [nameFeedback, setNameFeedback] = useState<Record<number, string>>({});

  async function reloadState() {
    const res = await fetch("/api/commissioner/state", {
      method: "GET",
      cache: "no-store",
      credentials: "same-origin",
    });
    if (res.ok) {
      const next = (await res.json()) as CommissionerConsoleState;
      setState(next);
    }
  }

  async function handleReadyToggle(coach: CommissionerCoachRow) {
    setReadyBusyId(coach.memberUserId);
    setReadyFeedback(null);
    const desired = !coach.declaredInDiscord;
    try {
      const res = await fetch("/api/commissioner/ready", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          memberUserId: coach.memberUserId,
          ready: desired,
        }),
      });
      const data = (await res.json()) as { error?: string; note?: string | null };
      if (!res.ok) {
        setReadyFeedback(data.error ?? "Could not update ready status.");
      } else {
        setReadyFeedback(
          data.note ??
            `Updated ${coach.displayName} (${coach.teamName}) to ${desired ? "Declared Ready" : "Not Declared"}.`,
        );
        await reloadState();
      }
    } catch {
      setReadyFeedback("Network error while updating ready status.");
    } finally {
      setReadyBusyId(null);
    }
  }

  async function runOverride(payload: Record<string, unknown>) {
    setTimerBusy(true);
    setTimerFeedback(null);
    try {
      const res = await fetch("/api/commissioner/override", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          ...payload,
          reason: overrideReason.trim() || undefined,
          expectedUpdatedAt: state.timer.updatedAt,
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        deadlineEt?: string;
        auditId?: number | null;
      };
      if (!res.ok) {
        setTimerFeedback(data.error ?? "Could not apply timer override.");
      } else {
        if (typeof data.auditId === "number") {
          setUndoableAuditId(data.auditId);
        } else if (payload.kind === "undo" || payload.kind === "clear") {
          setUndoableAuditId(null);
        }
        setTimerFeedback(
          `Updated advance timer. Effective deadline: ${data.deadlineEt ?? "updated"}.`,
        );
        setOverrideReason("");
        await reloadState();
      }
    } catch {
      setTimerFeedback("Network error while updating timer.");
    } finally {
      setTimerBusy(false);
    }
  }

  async function handleFreshRead() {
    setSyncBusy(true);
    setSyncFeedback(null);
    try {
      const res = await fetch("/api/commissioner/sync/refresh", {
        method: "POST",
        credentials: "same-origin",
      });
      const data = (await res.json()) as {
        error?: string;
        message?: string;
        checkState?: CommissionerSyncSnapshot["checkState"];
        syncRuns?: CommissionerSyncSnapshot["syncRuns"];
      };
      if (data.syncRuns || data.checkState !== undefined) {
        setSyncState({
          checkState: data.checkState ?? syncState.checkState,
          syncRuns: data.syncRuns ?? syncState.syncRuns,
        });
      }
      if (!res.ok) {
        setSyncFeedback(data.error ?? "Could not run instant Dynasty API check.");
      } else {
        setSyncFeedback(data.message ?? "Check complete.");
        await reloadState();
      }
    } catch {
      setSyncFeedback("Network error while checking the Dynasty API.");
    } finally {
      setSyncBusy(false);
    }
  }

  async function handleSaveDisplayName(coach: CommissionerCoachRow, clear: boolean = false) {
    setNameBusyId(coach.memberUserId);
    setNameFeedback((prev) => ({ ...prev, [coach.memberUserId]: "" }));
    const nextValue = clear ? null : nameDrafts[coach.memberUserId] ?? "";
    try {
      const res = await fetch("/api/commissioner/display-names", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          memberUserId: coach.memberUserId,
          displayName: nextValue,
        }),
      });
      const data = (await res.json()) as { error?: string; displayName?: string | null };
      if (!res.ok) {
        setNameFeedback((prev) => ({
          ...prev,
          [coach.memberUserId]: data.error ?? "Could not save display name.",
        }));
      } else {
        setNameDrafts((prev) => ({
          ...prev,
          [coach.memberUserId]: data.displayName ?? "",
        }));
        setNameFeedback((prev) => ({
          ...prev,
          [coach.memberUserId]: data.displayName
            ? `Saved as ${data.displayName}.`
            : "Cleared preference; using in game name.",
        }));
        await reloadState();
      }
    } catch {
      setNameFeedback((prev) => ({
        ...prev,
        [coach.memberUserId]: "Network error while saving display name.",
      }));
    } finally {
      setNameBusyId(null);
    }
  }

  const deadlineSourceLabel =
    state.timer.effectiveDeadline.kind === "paused"
      ? "Paused"
      : state.timer.effectiveDeadline.kind === "deadline"
        ? state.timer.effectiveDeadline.source.replace("_", " ")
        : "None";

  return (
    <div className="flex flex-col gap-6">
      {/* Panel 1: Coach Ready Status & Advance Timer Override */}
      <section className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <div className="cd-card flex flex-col gap-4 p-5 xl:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="h-[18px] w-[3px] rounded-sm bg-[var(--accent-primary)]" />
              <h2 className="font-display text-xl font-extrabold uppercase tracking-wider text-[var(--text-primary)]">
                Coach Ready Status
              </h2>
            </div>
            <span className="font-mono-tabular text-xs font-semibold text-[var(--text-muted)]">
              {state.coaches.filter((c) => c.ready).length} / {state.coaches.length} Ready
            </span>
          </div>

          {readyFeedback ? (
            <div className="rounded-lg border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-3 py-2 text-xs font-semibold text-[var(--accent-primary)]">
              {readyFeedback}
            </div>
          ) : null}

          <div className="overflow-x-auto">
            <table className="w-full min-w-[540px] border-collapse text-left">
              <thead>
                <tr className="border-y border-[var(--border-main)] text-[10px] font-bold uppercase tracking-[0.1em] text-[var(--text-muted)]">
                  <th className="px-2 py-2">Coach / Team</th>
                  <th className="px-2 py-2 text-center">In Game</th>
                  <th className="px-2 py-2 text-center">Discord / Web</th>
                  <th className="px-2 py-2 text-center">Effective</th>
                  <th className="px-2 py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {state.coaches.map((coach) => (
                  <tr
                    key={coach.memberUserId}
                    className="border-b border-[var(--border-main)] last:border-b-0"
                  >
                    <td className="px-2 py-2.5">
                      <div className="flex items-center gap-2.5">
                        <TeamMedallion
                          slug={coach.logoSlug ?? undefined}
                          teamName={coach.teamName}
                          size={30}
                        />
                        <div className="min-w-0">
                          <div className="truncate text-sm font-bold text-[var(--text-primary)]">
                            {coach.displayName}
                          </div>
                          <div className="truncate text-[11px] text-[var(--text-muted)]">
                            {coach.teamName}
                            {!coach.linked ? " · Unlinked" : ""}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-2 py-2.5 text-center text-xs font-semibold">
                      {coach.readyInGame ? (
                        <span className="text-[var(--status-ready)]">Yes</span>
                      ) : (
                        <span className="text-[var(--text-muted)]">No</span>
                      )}
                    </td>
                    <td className="px-2 py-2.5 text-center text-xs font-semibold">
                      {coach.declaredInDiscord ? (
                        <span className="text-[var(--status-discord)]">Declared</span>
                      ) : (
                        <span className="text-[var(--text-muted)]">No</span>
                      )}
                    </td>
                    <td className="px-2 py-2.5 text-center">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                          coach.ready
                            ? "bg-[var(--status-ready-bg)] text-[var(--status-ready)]"
                            : "bg-[var(--status-not-bg)] text-[var(--status-not)]"
                        }`}
                      >
                        {coach.ready ? "Ready" : "Not Ready"}
                      </span>
                    </td>
                    <td className="px-2 py-2.5 text-right">
                      <button
                        type="button"
                        disabled={!coach.linked || readyBusyId === coach.memberUserId}
                        onClick={() => handleReadyToggle(coach)}
                        className="rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs font-bold text-[var(--text-primary)] transition hover:border-[var(--accent-stroke)] disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {readyBusyId === coach.memberUserId
                          ? "Saving..."
                          : coach.declaredInDiscord
                            ? "Clear Ready"
                            : "Mark Ready"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="cd-card flex flex-col gap-4 p-5 xl:col-span-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="h-[18px] w-[3px] rounded-sm bg-[var(--accent-primary)]" />
              <h2 className="font-display text-xl font-extrabold uppercase tracking-wider text-[var(--text-primary)]">
                Advance Timer Override
              </h2>
            </div>
            <span className="rounded-full border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2.5 py-0.5 text-[11px] font-bold uppercase text-[var(--text-secondary)]">
              {deadlineSourceLabel}
            </span>
          </div>

          <div className="cd-elevated flex flex-col gap-1.5 rounded-xl p-3.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-[var(--text-muted)]">Effective Week</span>
              <span className="font-bold text-[var(--text-primary)]">{state.timer.weekName}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="font-semibold text-[var(--text-muted)]">Effective Deadline</span>
              <span className="font-mono-tabular font-bold text-[var(--accent-primary)]">
                {state.timer.effectiveDeadlineEt}
              </span>
            </div>
            {state.timer.overrideActive ? (
              <div className="mt-1 border-t border-[var(--border-main)] pt-1.5 text-[11px] text-[var(--text-secondary)]">
                Override active
                {state.timer.overrideAtEt ? ` since ${state.timer.overrideAtEt}` : ""}
                {state.timer.overrideReason ? `: ${state.timer.overrideReason}` : ""}
              </div>
            ) : null}
          </div>

          {timerFeedback ? (
            <div className="rounded-lg border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-3 py-2 text-xs font-semibold text-[var(--accent-primary)]">
              {timerFeedback}
            </div>
          ) : null}

          {undoableAuditId !== null ? (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--status-discord)] bg-[var(--status-discord-bg)] px-3 py-2 text-xs">
              <span className="font-semibold text-[var(--status-discord)]">
                Override saved (audit #{undoableAuditId}). Undo available for 15 minutes.
              </span>
              <button
                type="button"
                disabled={timerBusy}
                onClick={() => runOverride({ kind: "undo", auditId: undoableAuditId })}
                className="rounded-md border border-[var(--status-discord)] px-2.5 py-1 text-[11px] font-bold text-[var(--status-discord)] hover:opacity-80"
              >
                Undo
              </button>
            </div>
          ) : null}

          <div className="flex flex-col gap-3">
            <label className="flex flex-col gap-1 text-xs font-semibold text-[var(--text-secondary)]">
              Optional reason (max 200 chars)
              <input
                type="text"
                maxLength={200}
                value={overrideReason}
                onChange={(e) => setOverrideReason(e.target.value)}
                placeholder="Travel delay, user game scheduled tonight"
                className="rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs text-[var(--text-primary)]"
              />
            </label>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  min={1}
                  max={168}
                  value={extendHours}
                  onChange={(e) => setExtendHours(e.target.value)}
                  aria-label="Extend hours"
                  className="w-20 rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono-tabular text-xs text-[var(--text-primary)]"
                />
                <button
                  type="button"
                  disabled={timerBusy}
                  onClick={() => runOverride({ kind: "extend", extendHours: Number(extendHours) })}
                  className="flex-1 rounded-lg border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-3 py-1.5 text-xs font-bold text-[var(--accent-primary)] transition hover:opacity-90 disabled:opacity-50"
                >
                  Extend (hrs)
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  min={1}
                  max={168}
                  value={resetHours}
                  onChange={(e) => setResetHours(e.target.value)}
                  aria-label="Reset clock hours"
                  className="w-20 rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono-tabular text-xs text-[var(--text-primary)]"
                />
                <button
                  type="button"
                  disabled={timerBusy}
                  onClick={() => runOverride({ kind: "reset_clock", resetHours: Number(resetHours) })}
                  className="flex-1 rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-bold text-[var(--text-primary)] transition hover:border-[var(--accent-stroke)] disabled:opacity-50"
                >
                  Reset Clock
                </button>
              </div>
            </div>

            <label className="text-[11px] font-semibold text-[var(--text-secondary)]">
              Exact deadline (Eastern Time, ET)
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="datetime-local"
                value={deadlineLocal}
                onChange={(e) => setDeadlineLocal(e.target.value)}
                aria-label="Exact deadline in Eastern Time"
                className="flex-1 rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono-tabular text-xs text-[var(--text-primary)]"
              />
              <button
                type="button"
                disabled={timerBusy || !deadlineLocal}
                onClick={() => {
                  const iso = easternLocalInputToIso(deadlineLocal);
                  if (!iso) {
                    setTimerFeedback("Enter a valid deadline in Eastern Time.");
                    return;
                  }
                  void runOverride({ kind: "set_deadline", deadlineIso: iso });
                }}
                className="rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-bold text-[var(--text-primary)] transition hover:border-[var(--accent-stroke)] disabled:opacity-50"
              >
                Set Deadline
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {state.timer.overridePaused ? (
                <button
                  type="button"
                  disabled={timerBusy}
                  onClick={() => runOverride({ kind: "resume" })}
                  className="rounded-lg border border-[var(--status-ready)] bg-[var(--status-ready-bg)] px-3 py-1.5 text-xs font-bold text-[var(--status-ready)] transition hover:opacity-90 disabled:opacity-50"
                >
                  Resume Clock
                </button>
              ) : (
                <button
                  type="button"
                  disabled={timerBusy}
                  onClick={() => runOverride({ kind: "pause" })}
                  className="rounded-lg border border-[var(--status-discord)] bg-[var(--status-discord-bg)] px-3 py-1.5 text-xs font-bold text-[var(--status-discord)] transition hover:opacity-90 disabled:opacity-50"
                >
                  Pause Clock
                </button>
              )}

              <button
                type="button"
                disabled={timerBusy || !state.timer.overrideActive}
                onClick={() => runOverride({ kind: "clear" })}
                className="rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-bold text-[var(--text-secondary)] transition hover:border-[var(--accent-stroke)] hover:text-[var(--text-primary)] disabled:opacity-50"
              >
                Clear Override
              </button>

              <button
                type="button"
                onClick={() => setAuditOpen((prev) => !prev)}
                className="ml-auto text-xs font-semibold text-[var(--accent-secondary)] hover:underline"
              >
                {auditOpen ? "Hide Audit Log" : `Recent Audit (${state.recentAudit.length})`}
              </button>
            </div>
          </div>

          {auditOpen ? (
            <div className="border-t border-[var(--border-main)] pt-3">
              {state.recentAudit.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)]">No commissioner overrides recorded yet.</p>
              ) : (
                <ul className="flex flex-col gap-2 text-xs">
                  {state.recentAudit.map((row) => (
                    <li
                      key={row.id}
                      className="cd-elevated flex flex-col gap-0.5 rounded-lg px-3 py-2"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-bold uppercase text-[var(--accent-primary)]">
                          #{row.id} · {row.action}
                        </span>
                        <span className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                          {row.createdAtEt}
                        </span>
                      </div>
                      {row.reason ? (
                        <div className="text-[11px] text-[var(--text-secondary)]">{row.reason}</div>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}
        </div>
      </section>

      {/* Panel 2: Instant Dynasty API Fresh Read */}
      <section className="cd-card flex flex-col gap-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="h-[18px] w-[3px] rounded-sm bg-[var(--accent-primary)]" />
            <h2 className="font-display text-xl font-extrabold uppercase tracking-wider text-[var(--text-primary)]">
              Instant Dynasty API Fresh Read
            </h2>
          </div>
          <button
            type="button"
            disabled={syncBusy}
            onClick={handleFreshRead}
            className="rounded-lg border border-[var(--accent-stroke)] bg-[var(--accent-primary)] px-4 py-2 text-xs font-bold text-[var(--accent-ink)] transition hover:opacity-90 disabled:opacity-50"
          >
            {syncBusy ? "Checking Dynasty API..." : "Check Dynasty API Now"}
          </button>
        </div>

        {syncFeedback ? (
          <div className="rounded-lg border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-3 py-2 text-xs font-semibold text-[var(--accent-primary)]">
            {syncFeedback}
          </div>
        ) : null}

        {syncState.checkState ? (
          <div className="flex flex-wrap gap-4 text-xs text-[var(--text-secondary)]">
            <span>
              Check state: <strong className="text-[var(--text-primary)]">{syncState.checkState.state}</strong>
            </span>
            {syncState.checkState.lastResult ? (
              <span>
                Last result: <strong className="text-[var(--text-primary)]">{syncState.checkState.lastResult}</strong>
              </span>
            ) : null}
            {syncState.checkState.finishedAtEt ? (
              <span>
                Last finished: <strong className="font-mono-tabular text-[var(--text-primary)]">{syncState.checkState.finishedAtEt}</strong>
              </span>
            ) : null}
            {syncState.checkState.cooldownUntilEt ? (
              <span>
                Cooldown until: <strong className="font-mono-tabular text-[var(--text-primary)]">{syncState.checkState.cooldownUntilEt}</strong>
              </span>
            ) : null}
          </div>
        ) : null}

        <div className="overflow-x-auto">
          <table className="w-full min-w-[540px] border-collapse text-left">
            <thead>
              <tr className="border-y border-[var(--border-main)] text-[10px] font-bold uppercase tracking-[0.1em] text-[var(--text-muted)]">
                <th className="px-2 py-2">Kind</th>
                <th className="px-2 py-2">Status</th>
                <th className="px-2 py-2">Trigger</th>
                <th className="px-2 py-2">Started (ET)</th>
                <th className="px-2 py-2">Finished (ET)</th>
              </tr>
            </thead>
            <tbody>
              {syncState.syncRuns.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-2 py-4 text-center text-xs text-[var(--text-muted)]">
                    No recent Dynasty API sync runs reported.
                  </td>
                </tr>
              ) : (
                syncState.syncRuns.map((run, idx) => (
                  <tr
                    key={`${run.startedAt}-${idx}`}
                    className="border-b border-[var(--border-main)] text-xs last:border-b-0"
                  >
                    <td className="px-2 py-2 font-bold text-[var(--text-primary)]">{run.kind}</td>
                    <td className="px-2 py-2 font-semibold text-[var(--text-secondary)]">{run.status}</td>
                    <td className="px-2 py-2 text-[var(--text-muted)]">{run.trigger}</td>
                    <td className="px-2 py-2 font-mono-tabular text-[var(--text-secondary)]">
                      {run.startedAtEt}
                    </td>
                    <td className="px-2 py-2 font-mono-tabular text-[var(--text-secondary)]">
                      {run.finishedAtEt ?? "Running"}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Panel 3: Coach Preferred Display Names */}
      <section className="cd-card flex flex-col gap-4 p-5">
        <div className="flex items-center gap-2.5">
          <span className="h-[18px] w-[3px] rounded-sm bg-[var(--accent-primary)]" />
          <h2 className="font-display text-xl font-extrabold uppercase tracking-wider text-[var(--text-primary)]">
            Coach Preferred Display Names
          </h2>
        </div>

        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {state.coaches.map((coach) => {
            const draft = nameDrafts[coach.memberUserId] ?? "";
            const preview = previewDisplayName(draft);
            const fb = nameFeedback[coach.memberUserId];
            return (
              <div
                key={coach.memberUserId}
                className="cd-elevated flex flex-col gap-2 rounded-xl p-3.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <TeamMedallion
                      slug={coach.logoSlug ?? undefined}
                      teamName={coach.teamName}
                      size={28}
                    />
                    <div>
                      <div className="text-sm font-bold text-[var(--text-primary)]">
                        {coach.teamName}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)]">
                        In game: {coach.userName}
                        {coach.displayNameUpdatedAtEt
                          ? ` · Updated ${coach.displayNameUpdatedAtEt}`
                          : ""}
                      </div>
                    </div>
                  </div>
                  <span className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                    {preview.count} / {MAX_DISPLAY_NAME_LENGTH}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={draft}
                    maxLength={MAX_DISPLAY_NAME_LENGTH}
                    disabled={!coach.linked || nameBusyId === coach.memberUserId}
                    onChange={(e) =>
                      setNameDrafts((prev) => ({
                        ...prev,
                        [coach.memberUserId]: e.target.value,
                      }))
                    }
                    placeholder={coach.userName}
                    className="flex-1 rounded-lg border border-[var(--border-main)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                  />
                  <button
                    type="button"
                    disabled={
                      !coach.linked ||
                      nameBusyId === coach.memberUserId ||
                      preview.hasDash ||
                      preview.count > MAX_DISPLAY_NAME_LENGTH
                    }
                    onClick={() => handleSaveDisplayName(coach, false)}
                    className="rounded-lg border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-3 py-1.5 text-xs font-bold text-[var(--accent-primary)] transition hover:opacity-90 disabled:opacity-50"
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    disabled={!coach.linked || nameBusyId === coach.memberUserId}
                    onClick={() => handleSaveDisplayName(coach, true)}
                    className="rounded-lg border border-[var(--border-main)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-semibold text-[var(--text-secondary)] transition hover:text-[var(--text-primary)] disabled:opacity-50"
                  >
                    Reset
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="text-[var(--text-muted)]">
                    Preview:{" "}
                    <strong className="text-[var(--text-primary)]">
                      {preview.text || coach.userName}
                    </strong>
                  </span>
                  {preview.hasDash ? (
                    <span className="font-semibold text-[var(--status-not)]">
                      Hyphens and dashes are not allowed.
                    </span>
                  ) : null}
                </div>

                {fb ? (
                  <div className="text-[11px] font-semibold text-[var(--accent-primary)]">
                    {fb}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </section>

      {/* Panel 4: Admin Engineering Board Shortcut */}
      <section className="cd-card flex flex-wrap items-center justify-between gap-4 p-5">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="h-[18px] w-[3px] rounded-sm bg-[var(--accent-secondary)]" />
            <h2 className="font-display text-xl font-extrabold uppercase tracking-wider text-[var(--text-primary)]">
              Admin Engineering Board
            </h2>
          </div>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            The Engineering Board opens with your Discord Commissioner sign in.
          </p>
        </div>
        <Link
          href="/admin/board"
          className="rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-4 py-2 text-xs font-bold text-[var(--text-primary)] transition hover:border-[var(--accent-stroke)]"
        >
          Open Engineering Board
        </Link>
      </section>
      <section className="cd-card flex flex-wrap items-center justify-between gap-4 p-5">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="h-[18px] w-[3px] rounded-sm bg-[var(--accent-secondary)]" />
            <h2 className="font-display text-xl font-extrabold uppercase tracking-wider text-[var(--text-primary)]">
              AI Usage
            </h2>
          </div>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            AI Usage shows tracked AI and voice costs to commissioners.
          </p>
        </div>
        <Link
          href="/admin/ai-usage"
          className="rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-4 py-2 text-xs font-bold text-[var(--text-primary)] transition hover:border-[var(--accent-stroke)]"
        >
          Open AI Usage
        </Link>
      </section>
      <CommissionerPickemPanel />
    </div>
  );
}
