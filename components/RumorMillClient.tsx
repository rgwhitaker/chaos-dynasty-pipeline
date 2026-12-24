"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { RumorArchivePeriod, RumorSeverityTier } from "@/lib/rumorMill";
import type { RumorMillCardItem } from "@/lib/website/rumorMillData";

interface RumorMillClientProps {
  periods: RumorArchivePeriod[];
  activePeriodKey: string | null;
  rumors: RumorMillCardItem[];
}

const TIER_STYLES: Record<
  RumorSeverityTier,
  { badge: string; barActive: string; dot: string }
> = {
  crash_out: {
    badge: "border-red-500/40 bg-red-500/15 text-red-500 dark:text-red-400",
    barActive: "bg-red-500",
    dot: "bg-red-500",
  },
  frustrated: {
    badge: "border-amber-500/40 bg-amber-500/15 text-amber-600 dark:text-amber-400",
    barActive: "bg-amber-500",
    dot: "bg-amber-500",
  },
  uneasy: {
    badge: "border-sky-500/40 bg-sky-500/15 text-sky-600 dark:text-sky-400",
    barActive: "bg-sky-500",
    dot: "bg-sky-500",
  },
  calm: {
    badge: "border-[var(--border-main)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]",
    barActive: "bg-[var(--text-muted)]",
    dot: "bg-[var(--text-muted)]",
  },
};

function HeatMeter({ level, tier, label }: { level: number; tier: RumorSeverityTier; label: string }) {
  const style = TIER_STYLES[tier];
  return (
    <div className="flex items-center gap-2">
      <div className="flex items-center gap-1" aria-label={"Heat level " + level + " of 4"}>
        {[1, 2, 3, 4].map((step) => (
          <span
            key={step}
            className={
              "h-2.5 w-2 rounded-sm transition " +
              (step <= level ? style.barActive : "bg-[var(--border-main)] opacity-45")
            }
          />
        ))}
      </div>
      <span
        className={
          "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider " +
          style.badge
        }
      >
        <span className={"h-1.5 w-1.5 rounded-full " + style.dot} />
        {label}
      </span>
    </div>
  );
}

export function RumorMillClient({
  periods,
  activePeriodKey,
  rumors,
}: RumorMillClientProps) {
  const [selectedCoach, setSelectedCoach] = useState<string>("all");
  const [selectedTier, setSelectedTier] = useState<string>("all");

  const coaches = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of rumors) {
      map.set(r.subjectCoachName, r.subjectTeamName);
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [rumors]);

  const filtered = useMemo(() => {
    return rumors.filter((r) => {
      if (selectedCoach !== "all" && r.subjectCoachName !== selectedCoach) return false;
      if (selectedTier !== "all" && r.severityTier !== selectedTier) return false;
      return true;
    });
  }, [rumors, selectedCoach, selectedTier]);

  const crashOutCount = rumors.filter((r) => r.severityTier === "crash_out").length;
  const frustratedCount = rumors.filter((r) => r.severityTier === "frustrated").length;

  return (
    <div className="flex flex-col gap-5">
      {periods.length > 0 ? (
        <section
          aria-label="Week archive"
          className="cd-card flex flex-wrap items-center justify-between gap-3 p-4"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-[var(--text-muted)]">
              Archive:
            </span>
            {periods.map((p) => {
              const active = p.periodKey === activePeriodKey;
              return (
                <Link
                  key={p.periodKey}
                  href={"/rumor-mill?period=" + encodeURIComponent(p.periodKey)}
                  className={
                    "rounded-lg border px-3 py-1.5 text-xs font-bold transition " +
                    (active
                      ? "border-[var(--accent-primary)] bg-[var(--accent-tint)] text-[var(--accent-primary)]"
                      : "border-[var(--border-main)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]")
                  }
                >
                  S{p.seasonYear} · {p.weekLabel} ({p.count})
                </Link>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)]">
            <span className="rounded-full border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2.5 py-1 font-semibold">
              {rumors.length} total whispers
            </span>
            {crashOutCount > 0 ? (
              <span className="rounded-full border border-red-500/40 bg-red-500/15 px-2.5 py-1 font-bold text-red-500 dark:text-red-400">
                {crashOutCount} crash out
              </span>
            ) : null}
            {frustratedCount > 0 ? (
              <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 font-bold text-amber-600 dark:text-amber-400">
                {frustratedCount} frustrated
              </span>
            ) : null}
          </div>
        </section>
      ) : null}

      {rumors.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSelectedCoach("all")}
            className={
              "rounded-lg border px-3 py-1.5 text-xs font-bold transition " +
              (selectedCoach === "all"
                ? "border-[var(--accent-primary)] bg-[var(--accent-tint)] text-[var(--accent-primary)]"
                : "border-[var(--border-main)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]")
            }
          >
            All Coaches
          </button>
          {coaches.map(([coachName, teamName]) => (
            <button
              key={coachName}
              type="button"
              onClick={() => setSelectedCoach(coachName)}
              className={
                "rounded-lg border px-3 py-1.5 text-xs font-bold transition " +
                (selectedCoach === coachName
                  ? "border-[var(--accent-primary)] bg-[var(--accent-tint)] text-[var(--accent-primary)]"
                  : "border-[var(--border-main)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]")
              }
            >
              {coachName} · {teamName}
            </button>
          ))}

          <div className="ml-auto flex items-center gap-1.5">
            {(
              [
                ["all", "All Heat"],
                ["crash_out", "Crash Out"],
                ["frustrated", "Frustrated"],
                ["uneasy", "Uneasy"],
              ] as const
            ).map(([tierKey, tierLabel]) => (
              <button
                key={tierKey}
                type="button"
                onClick={() => setSelectedTier(tierKey)}
                className={
                  "rounded-lg border px-2.5 py-1 text-[11px] font-bold transition " +
                  (selectedTier === tierKey
                    ? "border-[var(--accent-primary)] bg-[var(--accent-tint)] text-[var(--accent-primary)]"
                    : "border-[var(--border-main)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]")
                }
              >
                {tierLabel}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {filtered.length === 0 ? (
        <section className="cd-card flex flex-col items-center justify-center gap-2 p-10 text-center">
          <div className="font-display text-2xl font-extrabold uppercase tracking-wide text-[var(--text-primary)]">
            Quiet on the Recruiting Trail
          </div>
          <p className="max-w-md text-sm text-[var(--text-secondary)]">
            No recruiting whispers match this view yet. New rumors roll in automatically after each weekly sync.
          </p>
        </section>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {filtered.map((item) => (
            <article
              key={item.id}
              className="cd-card flex flex-col justify-between gap-4 p-5"
              style={{ borderTop: "3px solid " + item.subjectAccent }}
            >
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border-2 border-[var(--accent-primary)] bg-[var(--bg-elevated)] font-display text-sm font-black text-[var(--text-primary)]">
                      {item.personaMonogram}
                    </div>
                    <div className="leading-tight">
                      <div className="text-sm font-bold text-[var(--text-primary)]">
                        {item.personaName}
                      </div>
                      <div className="text-xs text-[var(--text-muted)]">
                        {item.personaHandle} · {item.personaNetwork}
                      </div>
                    </div>
                  </div>
                  <HeatMeter
                    level={item.heatLevel}
                    tier={item.severityTier}
                    label={item.heatLabel}
                  />
                </div>

                <h2 className="font-display text-xl font-extrabold uppercase tracking-wide text-[var(--text-primary)]">
                  {item.headline}
                </h2>

                <p className="text-[15px] leading-relaxed text-[var(--text-primary)]">
                  {item.rumorText}
                </p>
              </div>

              <div className="cd-elevated flex flex-wrap items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-extrabold text-[var(--text-primary)]">
                    {item.recruitStars}-star {item.recruitPosition} {item.recruitName}
                  </span>
                  <span className="rounded bg-[var(--bg-card)] px-1.5 py-0.5 font-semibold text-[var(--text-secondary)]">
                    {item.recruitStage}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-bold text-[var(--accent-primary)]">
                    {item.subjectTeamName} ({item.subjectCoachName})
                  </span>
                  {item.rivalTeamName ? (
                    <span className="text-[var(--text-muted)]">
                      Rival: {item.rivalTeamName}
                    </span>
                  ) : null}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
