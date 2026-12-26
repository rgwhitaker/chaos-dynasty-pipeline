"use client";

import { useMemo, useState } from "react";
import { TeamMedallion } from "@/components/TeamMedallion";
import {
  filterHeadToHead,
  headToHeadTally,
  type RecruitingBattle,
} from "@/lib/recruitingBattles/compute";
import type { BattleCoachView } from "@/lib/recruitingBattles/load";

interface Props {
  battles: RecruitingBattle[];
  coaches: BattleCoachView[];
  hasPreviousWeek: boolean;
  battleOfTheWeek: { recruitKey: number; blurb: string } | null;
}

type ViewMode = "all" | "h2h";

function signed(n: number): string {
  return n > 0 ? "+" + n : String(n);
}

function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  if (names.length === 2) return names[0] + " and " + names[1];
  return names.slice(0, -1).join(", ") + " and " + names[names.length - 1];
}

function Stars({ count }: { count: number }) {
  const n = Math.max(0, Math.min(5, count));
  return (
    <span className="text-[13px] tracking-tight text-amber-500" aria-label={n + " star"}>
      {"\u2605".repeat(n)}
      <span className="opacity-30">{"\u2605".repeat(5 - n)}</span>
    </span>
  );
}

function movementText(b: RecruitingBattle, hasPreviousWeek: boolean): string {
  const parts: string[] = [];
  if (b.gainedCoachNames.length > 0 && b.gainedAmount > 0) {
    parts.push(joinNames(b.gainedCoachNames) + " gained the most ground, up " + b.gainedAmount);
  }
  if (hasPreviousWeek && b.lostCoachNames.length > 0) {
    parts.push(joinNames(b.lostCoachNames) + " lost ground");
  }
  if (parts.length === 0) return "No movement between coaches this week.";
  return parts.join(". ") + ".";
}

function BattleCard({
  b,
  coachByName,
  hasPreviousWeek,
  featured,
}: {
  b: RecruitingBattle;
  coachByName: Map<string, BattleCoachView>;
  hasPreviousWeek: boolean;
  featured: boolean;
}) {
  const leader = joinNames(b.leaderCoachNames);
  return (
    <article
      className={
        "cd-card flex flex-col gap-3 p-4 " +
        (b.isFlip ? "border-red-500/50 " : b.isNewBattle ? "border-emerald-500/50 " : "")
      }
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Stars count={b.stars} />
            <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[11px] font-bold uppercase text-[var(--text-secondary)]">
              {b.position}
            </span>
            {b.transfer ? (
              <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[11px] font-bold uppercase text-[var(--text-secondary)]">
                Transfer
              </span>
            ) : null}
          </div>
          <h3 className="font-display mt-1 text-xl font-black uppercase leading-tight tracking-wide text-[var(--text-primary)]">
            {b.name}
          </h3>
        </div>
        <div className="flex flex-wrap justify-end gap-1.5">
          {featured ? (
            <span className="rounded-full bg-[var(--accent-primary)]/15 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-[var(--accent-primary)]">
              Battle of the Week
            </span>
          ) : null}
          {b.isFlip ? (
            <span className="rounded-full border border-red-500/40 bg-red-500/15 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-red-600 dark:text-red-400">
              Flip
            </span>
          ) : null}
          {b.isNewBattle ? (
            <span className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
              New battle
            </span>
          ) : null}
          <span className="rounded-full border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
            {b.stage}
          </span>
        </div>
      </div>

      <ul className="flex flex-col gap-2">
        {b.schools.map((s) => {
          const coach = coachByName.get(s.coachName);
          const move = hasPreviousWeek ? s.delta : s.influenceThisWeek;
          return (
            <li key={s.coachName} className="flex items-center gap-2.5">
              <TeamMedallion slug={coach?.logoSlug || undefined} teamName={s.teamName} size={30} />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="truncate font-semibold text-[var(--text-primary)]">
                    {s.coachName}
                    <span className="ml-1.5 text-xs font-normal text-[var(--text-muted)]">{s.teamName}</span>
                    {s.isLeader ? (
                      <span className="ml-1.5 text-[10px] font-bold uppercase tracking-wider text-[var(--accent-primary)]">
                        {b.leaderTied ? "Tied" : "Leader"}
                      </span>
                    ) : null}
                  </span>
                  <span className="shrink-0 font-mono-tabular text-xs text-[var(--text-secondary)]">
                    <span className="font-bold text-[var(--text-primary)]">{s.influence}</span>
                    {move !== null && move !== 0 ? (
                      <span
                        className={
                          "ml-1.5 " +
                          (move > 0
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-red-600 dark:text-red-400")
                        }
                      >
                        {signed(move)}
                      </span>
                    ) : null}
                    {s.enteredThisWeek ? <span className="ml-1.5 text-[var(--text-muted)]">new</span> : null}
                  </span>
                </div>
                <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-[var(--bg-elevated)]">
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: s.barPct + "%",
                      backgroundColor: coach?.accent ?? "var(--accent-primary)",
                      opacity: s.isLeader ? 1 : 0.7,
                    }}
                  />
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      <div className="flex flex-col gap-1 border-t border-[var(--border-main)] pt-2 text-xs text-[var(--text-secondary)]">
        <div>
          <span className="font-bold uppercase tracking-wider text-[var(--text-muted)]">Leader: </span>
          {b.committed && b.committedTo
            ? (b.committedTo.coachName ?? b.committedTo.teamName) + " (" + b.stage + ")"
            : b.leaderTied
              ? leader + " are tied"
              : leader}
          {b.cpuLeader ? (
            <span className="text-[var(--text-muted)]">
              {" "}
              but {b.cpuLeader.teamName} is ahead of every Chaos coach at {b.cpuLeader.influence}
            </span>
          ) : null}
        </div>
        {b.isFlip && b.flipFromCoachName && b.flipToCoachName ? (
          <div className="font-semibold text-red-600 dark:text-red-400">
            {b.flipToCoachName} took the lead from {b.flipFromCoachName} this week.
          </div>
        ) : null}
        <div>
          <span className="font-bold uppercase tracking-wider text-[var(--text-muted)]">This week: </span>
          {movementText(b, hasPreviousWeek)}
        </div>
      </div>
    </article>
  );
}

export function RecruitingBattlesClient({ battles, coaches, hasPreviousWeek, battleOfTheWeek }: Props) {
  const [mode, setMode] = useState<ViewMode>("all");
  const [coach, setCoach] = useState<string>("all");
  const [position, setPosition] = useState<string>("all");
  const [coachA, setCoachA] = useState<string>(coaches[0]?.coachName ?? "");
  const [coachB, setCoachB] = useState<string>(coaches[1]?.coachName ?? "");
  const [showAll, setShowAll] = useState(false);

  const coachByName = useMemo(() => new Map(coaches.map((c) => [c.coachName, c])), [coaches]);
  const positions = useMemo(() => [...new Set(battles.map((b) => b.position))].sort(), [battles]);

  const base = useMemo(() => {
    if (mode === "h2h") return filterHeadToHead(battles, coachA, coachB);
    if (coach === "all") return battles;
    return battles.filter(
      (b) => b.schools.some((s) => s.coachName === coach) || b.committedTo?.coachName === coach,
    );
  }, [battles, mode, coach, coachA, coachB]);

  const visible = useMemo(
    () => (position === "all" ? base : base.filter((b) => b.position === position)),
    [base, position],
  );

  const tally = mode === "h2h" ? headToHeadTally(battles, coachA, coachB) : null;
  const limit = 30;
  const shown = showAll || mode === "h2h" ? visible : visible.slice(0, limit);

  const selectClass =
    "w-full rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-2 text-sm text-[var(--text-primary)]";

  return (
    <div className="flex flex-col gap-4">
      {battleOfTheWeek ? (
        <section className="cd-card border-l-4 border-l-[var(--accent-primary)] p-4">
          <p className="text-sm leading-relaxed text-[var(--text-primary)]">{battleOfTheWeek.blurb}</p>
        </section>
      ) : null}

      <div className="flex gap-2">
        {(["all", "h2h"] as ViewMode[]).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => setMode(m)}
            className={
              "rounded-full border px-3.5 py-1.5 text-xs font-bold uppercase tracking-wider transition " +
              (mode === m
                ? "border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]"
                : "border-[var(--border-main)] text-[var(--text-secondary)]")
            }
          >
            {m === "all" ? "All battles" : "Head to head"}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {mode === "all" ? (
          <label className="flex flex-col gap-1 text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
            Coach
            <select className={selectClass} value={coach} onChange={(e) => setCoach(e.target.value)}>
              <option value="all">All coaches</option>
              {coaches.map((c) => (
                <option key={c.coachName} value={c.coachName}>
                  {c.coachName} ({c.teamName})
                </option>
              ))}
            </select>
          </label>
        ) : (
          <>
            <label className="flex flex-col gap-1 text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Coach
              <select className={selectClass} value={coachA} onChange={(e) => setCoachA(e.target.value)}>
                {coaches.map((c) => (
                  <option key={c.coachName} value={c.coachName}>
                    {c.coachName} ({c.teamName})
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Versus
              <select className={selectClass} value={coachB} onChange={(e) => setCoachB(e.target.value)}>
                {coaches.map((c) => (
                  <option key={c.coachName} value={c.coachName}>
                    {c.coachName} ({c.teamName})
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        <label className="flex flex-col gap-1 text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
          Position
          <select className={selectClass} value={position} onChange={(e) => setPosition(e.target.value)}>
            <option value="all">All positions</option>
            {positions.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </label>
      </div>

      {tally ? (
        <div className="cd-card flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
          {coachA === coachB ? (
            <span className="text-[var(--text-secondary)]">Pick two different coaches to compare.</span>
          ) : (
            <>
              <span className="font-bold text-[var(--text-primary)]">
                {coachA} leads {tally.aLeads}
              </span>
              <span className="text-[var(--text-muted)]">{tally.tied} tied</span>
              <span className="font-bold text-[var(--text-primary)]">
                {coachB} leads {tally.bLeads}
              </span>
            </>
          )}
        </div>
      ) : null}

      <div className="text-xs text-[var(--text-muted)]">
        {visible.length} {visible.length === 1 ? "battle" : "battles"}
        {hasPreviousWeek ? "" : ". Week over week flips and new battles appear after the next advance."}
      </div>

      {shown.length === 0 ? (
        <div className="cd-card p-6 text-center text-sm text-[var(--text-secondary)]">
          No recruiting battles match these filters.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {shown.map((b) => (
            <BattleCard
              key={b.recruitKey}
              b={b}
              coachByName={coachByName}
              hasPreviousWeek={hasPreviousWeek}
              featured={battleOfTheWeek?.recruitKey === b.recruitKey}
            />
          ))}
        </div>
      )}

      {!showAll && mode !== "h2h" && visible.length > limit ? (
        <button
          type="button"
          onClick={() => setShowAll(true)}
          className="mx-auto rounded-full border border-[var(--border-main)] px-4 py-2 text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]"
        >
          Show all {visible.length} battles
        </button>
      ) : null}
    </div>
  );
}
