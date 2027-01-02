import type { ProjectedDeadline } from "@/lib/deadlineProjection";
import { formatShortEastern } from "@/lib/holidays";

function formatDate(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  const date = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(new Date(ms));
  return date + ", " + formatShortEastern(iso).split(" ").slice(1).join(" ");
}

export function UpcomingDeadlines({ rows }: { rows: readonly ProjectedDeadline[] }) {
  if (rows.length === 0) return null;
  return (
    <section className="cd-card p-5" aria-labelledby="upcoming-deadlines-heading">
      <h2
        id="upcoming-deadlines-heading"
        className="font-display text-xl font-black uppercase tracking-wide text-[var(--text-primary)]"
      >
        Upcoming deadlines (estimated)
      </h2>
      <p className="mt-1 text-xs text-[var(--text-muted)]">
        Assumes each advance happens at its deadline. The clock pauses on league holidays.
      </p>
      <ul className="mt-3 divide-y divide-[var(--border-main)]">
        {rows.map((row) => {
          const holiday = row.holidays.length > 0;
          return (
            <li
              key={row.weekIndex}
              className={
                "flex flex-wrap items-center justify-between gap-2 px-2 py-2 text-sm " +
                (holiday ? "rounded-md bg-[var(--accent-tint)]" : "")
              }
            >
              <span className="font-semibold text-[var(--text-primary)]">{row.label}</span>
              <span className="text-[var(--text-secondary)]">
                {formatDate(row.deadlineIso)}
                {holiday ? " · Paused for " + row.holidays.join(", ") : ""}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
