"use client";

import Link from "next/link";
import {
  HISTORY_TABS,
  HISTORY_TAB_LABELS,
  buildHistoryHref,
  type HistoryTab,
} from "@/lib/website/historyHelpers";

export interface HistoryTabsProps {
  tab: HistoryTab;
  scopeParam: string;
  seasonOptions: { seasonYear: number; seasonNumber: number; label: string }[];
  isAllTime: boolean;
}

export function HistoryTabs({ tab, scopeParam, seasonOptions, isAllTime }: HistoryTabsProps) {
  return (
    <div className="cd-card flex flex-col gap-3 p-3 sm:flex-row sm:items-center sm:justify-between">
      <div role="tablist" aria-label="History sections" className="flex items-center gap-1 overflow-x-auto">
        {HISTORY_TABS.map((t) => {
          const active = t === tab;
          return (
            <Link
              key={t}
              role="tab"
              aria-selected={active}
              aria-current={active ? "page" : undefined}
              href={buildHistoryHref(t, scopeParam)}
              className={
                "whitespace-nowrap rounded-lg px-3 py-1.5 text-[13px] transition " +
                (active
                  ? "bg-[var(--accent-tint)] font-bold text-[var(--accent-primary)] shadow-[inset_0_-2px_0_var(--accent-primary)]"
                  : "font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]")
              }
            >
              {HISTORY_TAB_LABELS[t]}
            </Link>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-1.5" aria-label="Season scope">
        <span className="text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-[var(--text-muted)]">
          Scope
        </span>
        <Link
          href={buildHistoryHref(tab, "all")}
          aria-current={isAllTime ? "true" : undefined}
          className={
            "rounded-full border px-2.5 py-1 text-xs font-bold transition " +
            (isAllTime
              ? "border-[var(--accent-stroke)] bg-[var(--accent-tint)] text-[var(--accent-primary)]"
              : "border-[var(--border-main)] bg-[var(--bg-surface)] text-[var(--text-secondary)]")
          }
        >
          All-Time
        </Link>
        {seasonOptions.map((s) => {
          const active = !isAllTime && scopeParam === String(s.seasonYear);
          return (
            <Link
              key={s.seasonYear}
              href={buildHistoryHref(tab, String(s.seasonYear))}
              aria-current={active ? "true" : undefined}
              className={
                "rounded-full border px-2.5 py-1 font-mono-tabular text-xs font-bold transition " +
                (active
                  ? "border-[var(--accent-stroke)] bg-[var(--accent-tint)] text-[var(--accent-primary)]"
                  : "border-[var(--border-main)] bg-[var(--bg-surface)] text-[var(--text-secondary)]")
              }
            >
              {s.label}
            </Link>
          );
        })}
      </div>
    </div>
  );
}
