"use client";

import { useEffect, useState } from "react";

interface PanelState {
  weekIndex: number;
  weekLabel: string;
  featured: { gameKey: number; matchup: string; reason: string; commissionerOverride: boolean } | null;
  candidates: Array<{ gameKey: number; matchup: string; tier: string | null }>;
}

export function CommissionerGameOfTheWeekPanel() {
  const [state, setState] = useState<PanelState | null>(null);
  const [choice, setChoice] = useState("");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  async function load() {
    const res = await fetch("/api/commissioner/game-of-the-week", { cache: "no-store", credentials: "same-origin" });
    if (!res.ok) return;
    const data = (await res.json()) as PanelState;
    setState(data);
    setChoice(data.featured ? String(data.featured.gameKey) : "");
  }

  useEffect(() => {
    void load();
  }, []);

  async function save(gameKey: number | null) {
    if (!state) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/commissioner/game-of-the-week", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ weekIndex: state.weekIndex, gameKey }),
      });
      const data = (await res.json()) as { error?: string };
      setFeedback(res.ok ? (gameKey === null ? "Automatic pick restored." : "Game of the Week updated.") : data.error ?? "Could not save.");
      if (res.ok) await load();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="cd-card flex flex-col gap-3 p-4">
      <div>
        <h2 className="font-display text-xl font-extrabold uppercase tracking-wider text-[var(--text-primary)]">Game of the Week</h2>
        <p className="text-xs text-[var(--text-muted)]">
          {state ? state.weekLabel : "Loading"} pick. Override it with any league member game from this week.
        </p>
      </div>
      {state?.featured ? (
        <p className="text-sm text-[var(--text-secondary)]">
          Current: <span className="font-bold text-[var(--text-primary)]">{state.featured.matchup}</span>
          {state.featured.commissionerOverride ? " (Commissioner pick)" : " (automatic pick)"}
        </p>
      ) : null}
      <div className="flex flex-col gap-2 sm:flex-row">
        <select
          value={choice}
          onChange={(e) => setChoice(e.target.value)}
          className="w-full rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-2 text-sm text-[var(--text-primary)] sm:max-w-md"
        >
          {(state?.candidates ?? []).map((c) => (
            <option key={c.gameKey} value={String(c.gameKey)}>
              {c.matchup}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={busy || !choice}
          onClick={() => void save(Number(choice))}
          className="rounded-lg border border-[var(--accent-stroke)] bg-[var(--accent-primary)] px-3 py-2 text-sm font-bold text-[var(--accent-ink)] disabled:opacity-50"
        >
          Set pick
        </button>
        <button
          type="button"
          disabled={busy || !state?.featured?.commissionerOverride}
          onClick={() => void save(null)}
          className="rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-2 text-sm font-bold text-[var(--text-primary)] disabled:opacity-50"
        >
          Restore automatic
        </button>
      </div>
      {feedback ? <p className="text-xs text-[var(--text-secondary)]">{feedback}</p> : null}
    </section>
  );
}
