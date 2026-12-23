"use client";

import { useState } from "react";
import {
  RECORD_CATEGORIES,
  RECORD_CATEGORY_LABELS,
  type LeagueRecordRow,
  type RecordCategory,
} from "@/lib/records/types";

export interface RecordsClientProps {
  records: LeagueRecordRow[];
}

export function RecordsClient({ records }: RecordsClientProps) {
  const [selected, setSelected] = useState<"all" | RecordCategory>("all");

  if (records.length === 0) {
    return (
      <section className="cd-card p-8 text-center">
        <div className="mx-auto max-w-xl space-y-3">
          <span className="inline-flex rounded-full bg-[var(--status-discord-bg)] px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[var(--status-discord)]">
            Preseason Baseline
          </span>
          <h2 className="font-display text-2xl font-extrabold uppercase tracking-wide text-[var(--text-primary)]">
            No League Records Set Yet
          </h2>
          <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
            Once Week 1 games finish, single-game performances, single-season totals, streaks,
            head-to-head marks, peak Elo highs, recruiting classes, and championships will be
            tracked here automatically from Supabase.
          </p>
        </div>
      </section>
    );
  }

  const visible =
    selected === "all" ? records : records.filter((r) => r.category === selected);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          onClick={() => setSelected("all")}
          className={`cursor-pointer rounded-full border px-3 py-1 text-xs font-bold transition ${
            selected === "all"
              ? "border-[var(--accent-stroke)] bg-[var(--accent-tint)] text-[var(--accent-primary)]"
              : "border-[var(--border-main)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
          }`}
        >
          All ({records.length})
        </button>
        {RECORD_CATEGORIES.map((cat) => {
          const count = records.filter((r) => r.category === cat).length;
          if (count === 0) return null;
          const active = selected === cat;
          return (
            <button
              key={cat}
              type="button"
              onClick={() => setSelected(cat)}
              className={`cursor-pointer rounded-full border px-3 py-1 text-xs font-bold transition ${
                active
                  ? "border-[var(--accent-stroke)] bg-[var(--accent-tint)] text-[var(--accent-primary)]"
                  : "border-[var(--border-main)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
              }`}
            >
              {RECORD_CATEGORY_LABELS[cat]} ({count})
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
        {visible.map((rec) => (
          <article key={rec.recordKey} className="cd-card flex flex-col justify-between gap-3 p-4">
            <div>
              <div className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-[var(--accent-secondary)]">
                {RECORD_CATEGORY_LABELS[rec.category]}
              </div>
              <h3 className="mt-1 font-display text-xl font-extrabold uppercase leading-tight text-[var(--text-primary)]">
                {rec.displayLabel}
              </h3>
              <div className="mt-2 font-mono-tabular text-2xl font-bold text-[var(--accent-primary)]">
                {rec.displayValue}
              </div>
            </div>
            <div className="border-t border-[var(--border-main)] pt-2.5 text-xs text-[var(--text-secondary)]">
              <div className="font-semibold text-[var(--text-primary)]">
                {rec.holderPlayerName ? `${rec.holderPlayerName} · ` : ""}
                {rec.holderTeamName ?? rec.holderUserName ?? "League Holder"}
              </div>
              <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                Season {rec.season} · {rec.weekLabel}
              </div>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
