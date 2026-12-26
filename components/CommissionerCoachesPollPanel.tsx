"use client";

import { useEffect, useState } from "react";

interface PollWeek {
  weekIndex: number;
  weekLabel: string;
  locked: boolean;
  reason: string;
  commissionerOverride: "locked" | "open" | null;
  ballotCount: number;
}

interface PanelState {
  currentWeekIndex: number;
  weeks: PollWeek[];
}

export function CommissionerCoachesPollPanel() {
  const [state, setState] = useState<PanelState | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  async function load() {
    const res = await fetch("/api/commissioner/coaches-poll", { cache: "no-store", credentials: "same-origin" });
    if (!res.ok) return;
    setState((await res.json()) as PanelState);
  }

  useEffect(() => {
    void load();
  }, []);

  async function act(weekIndex: number, action: "lock" | "reopen" | "auto") {
    setBusy(weekIndex);
    setFeedback(null);
    try {
      const res = await fetch("/api/commissioner/coaches-poll", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ weekIndex, action }),
      });
      const data = (await res.json()) as PanelState & { error?: string };
      if (res.ok) {
        setState({ currentWeekIndex: data.currentWeekIndex, weeks: data.weeks });
        setFeedback(action === "lock" ? "Week locked." : action === "reopen" ? "Week reopened." : "Week returned to the normal deadline.");
      } else {
        setFeedback(data.error ?? "Could not update.");
      }
    } finally {
      setBusy(null);
    }
  }

  const btn = "rounded-lg border border-[var(--border-main)] px-3 py-1.5 text-xs font-bold text-[var(--text-primary)] disabled:opacity-50";

  return (
    <section className="cd-card flex flex-col gap-3 p-4">
      <div>
        <h2 className="font-display text-xl font-extrabold uppercase tracking-wider text-[var(--text-primary)]">Coaches Poll</h2>
        <p className="text-xs text-[var(--text-muted)]">Lock or reopen Coaches Poll ballots for any week.</p>
      </div>
      <div className="flex flex-col gap-2">
        {(state?.weeks ?? []).map((w) => (
          <div key={w.weekIndex} className="flex flex-col gap-2 rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] p-3 sm:flex-row sm:items-center">
            <div className="flex-1 text-sm">
              <span className="font-bold text-[var(--text-primary)]">{w.weekLabel}</span>
              <span className="ml-2 text-xs text-[var(--text-secondary)]">
                {w.locked ? "Locked" : "Open"} · {w.ballotCount} ballot{w.ballotCount === 1 ? "" : "s"}
                {w.commissionerOverride ? " · Commissioner set" : ""}
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={btn} disabled={busy !== null || w.locked} onClick={() => void act(w.weekIndex, "lock")}>Lock</button>
              <button type="button" className={btn} disabled={busy !== null || !w.locked} onClick={() => void act(w.weekIndex, "reopen")}>Reopen</button>
              {w.commissionerOverride ? (
                <button type="button" className={btn} disabled={busy !== null} onClick={() => void act(w.weekIndex, "auto")}>Use deadline</button>
              ) : null}
            </div>
          </div>
        ))}
      </div>
      {feedback ? <p className="text-xs font-bold text-[var(--text-secondary)]">{feedback}</p> : null}
    </section>
  );
}
