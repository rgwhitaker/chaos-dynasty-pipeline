import Link from "next/link";
import type { SportsbookPageData } from "@/lib/website/sportsbookTypes";

export function SportsbookHeader({ data }: { data: SportsbookPageData }) {
  const subtitle = data.weekLabel
    ? data.seasonYear + " Season, " + data.weekLabel
    : data.seasonYear + " Season";
  return (
    <header className="cd-card flex flex-col gap-4 p-6 sm:flex-row sm:items-center sm:justify-between">
      <div className="space-y-1.5">
        <p className="text-xs font-bold uppercase tracking-widest text-[var(--accent-primary)]">
          Vinny Castellano Presents
        </p>
        <h1 className="font-display text-3xl font-black uppercase tracking-wide text-[var(--text-primary)]">
          Vinny&apos;s Betting Board
        </h1>
        <p className="font-mono-tabular text-sm text-[var(--text-secondary)]">{subtitle}</p>
        {data.scopeNote ? <p className="text-xs text-[var(--text-muted)]">{data.scopeNote}</p> : null}
        {data.scopeWarning ? <p className="text-xs text-[var(--text-muted)]">{data.scopeWarning}</p> : null}
      </div>
      <div className="flex flex-col items-start gap-2 sm:items-end">
        <span className="inline-flex items-center rounded-full border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-3 py-1 text-xs font-bold text-[var(--accent-primary)]">
          {data.sourceBadge}
        </span>
        {data.freshnessLabelEt ? (
          <span className="font-mono-tabular text-xs text-[var(--text-muted)]">
            Board as of {data.freshnessLabelEt}
          </span>
        ) : null}
        <Link
          href="/blitz-room"
          className="text-xs font-semibold text-[var(--accent-secondary)] underline-offset-2 hover:underline"
        >
          Hear Vinny on the Chaos Blitz Room
        </Link>
      </div>
    </header>
  );
}
