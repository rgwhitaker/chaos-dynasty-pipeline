"use client";

import { useEffect, useState } from "react";

interface Row {
  key: string;
  label: string;
  rivalryName: string;
  trophyName: string;
  defaultRivalryName: string;
  defaultTrophyName: string;
  renamed: boolean;
}

export function CommissionerRivalriesPanel() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [key, setKey] = useState("");
  const [rivalryName, setRivalryName] = useState("");
  const [trophyName, setTrophyName] = useState("");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  async function load(keepKey?: string) {
    const res = await fetch("/api/commissioner/rivalries", { cache: "no-store", credentials: "same-origin" });
    if (!res.ok) return;
    const data = (await res.json()) as { rivalries: Row[] };
    setRows(data.rivalries);
    const current = data.rivalries.find((r) => r.key === (keepKey ?? key)) ?? data.rivalries[0];
    if (current) {
      setKey(current.key);
      setRivalryName(current.renamed ? current.rivalryName : "");
      setTrophyName(current.renamed ? current.trophyName : "");
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function pick(nextKey: string) {
    const row = rows?.find((r) => r.key === nextKey);
    setKey(nextKey);
    setRivalryName(row?.renamed ? row.rivalryName : "");
    setTrophyName(row?.renamed ? row.trophyName : "");
    setFeedback(null);
  }

  async function save(reset: boolean) {
    if (!key) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/commissioner/rivalries", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key, rivalryName: reset ? "" : rivalryName, trophyName: reset ? "" : trophyName }),
      });
      const data = (await res.json()) as { error?: string };
      setFeedback(res.ok ? (reset ? "Default names restored." : "Rivalry names saved.") : data.error ?? "Could not save.");
      if (res.ok) await load(key);
    } finally {
      setBusy(false);
    }
  }

  const current = rows?.find((r) => r.key === key);

  return (
    <section className="cd-card flex flex-col gap-3 p-4">
      <div>
        <h2 className="font-display text-xl font-extrabold uppercase tracking-wider text-[var(--text-primary)]">Rivalry Names</h2>
        <p className="text-xs text-[var(--text-muted)]">Rename a rivalry or its trophy. Leave a box blank to keep the generated name.</p>
      </div>
      <select
        value={key}
        onChange={(e) => pick(e.target.value)}
        className="w-full rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-2 text-sm text-[var(--text-primary)] sm:max-w-md"
      >
        {(rows ?? []).map((r) => (
          <option key={r.key} value={r.key}>
            {r.label}: {r.rivalryName}
          </option>
        ))}
      </select>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          value={rivalryName}
          onChange={(e) => setRivalryName(e.target.value)}
          placeholder={current ? current.defaultRivalryName : "Rivalry name"}
          maxLength={80}
          className="w-full rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-2 text-sm text-[var(--text-primary)]"
        />
        <input
          value={trophyName}
          onChange={(e) => setTrophyName(e.target.value)}
          placeholder={current ? current.defaultTrophyName : "Trophy name"}
          maxLength={80}
          className="w-full rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-2 text-sm text-[var(--text-primary)]"
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy || !key}
          onClick={() => void save(false)}
          className="rounded-lg border border-[var(--accent-stroke)] bg-[var(--accent-primary)] px-3 py-2 text-sm font-bold text-[var(--accent-ink)] disabled:opacity-50"
        >
          Save names
        </button>
        <button
          type="button"
          disabled={busy || !current?.renamed}
          onClick={() => void save(true)}
          className="rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-2 text-sm font-bold text-[var(--text-primary)] disabled:opacity-50"
        >
          Restore defaults
        </button>
      </div>
      {feedback ? <p className="text-xs text-[var(--text-secondary)]">{feedback}</p> : null}
    </section>
  );
}
