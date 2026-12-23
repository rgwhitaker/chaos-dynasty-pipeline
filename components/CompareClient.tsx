"use client";

import Link from "next/link";
import { useState } from "react";
import {
  computeEloWinProbability,
  resolveSelectedPair,
  type H2hCell,
} from "@/lib/website/compareHelpers";
import type { CoachPowerRow } from "@/lib/website/dashboardHelpers";
import { StatusPill } from "./StatusPill";
import { TeamMedallion } from "./TeamMedallion";

export interface CompareClientProps {
  coaches: CoachPowerRow[];
  matrix: Record<string, Record<string, H2hCell>>;
  initialA?: string;
  initialB?: string;
}

function TapeBar({
  label,
  valA,
  valB,
  colorA,
  colorB,
  maxScale = 100,
  minScale = 60,
}: {
  label: string;
  valA?: number;
  valB?: number;
  colorA: string;
  colorB: string;
  maxScale?: number;
  minScale?: number;
}) {
  const numA = valA ?? 0;
  const numB = valB ?? 0;
  const span = Math.max(1, maxScale - minScale);
  const pctA = valA !== undefined ? Math.max(8, Math.min(100, Math.round(((numA - minScale) / span) * 100))) : 0;
  const pctB = valB !== undefined ? Math.max(8, Math.min(100, Math.round(((numB - minScale) / span) * 100))) : 0;
  const aWins = valA !== undefined && valB !== undefined && numA > numB;
  const bWins = valA !== undefined && valB !== undefined && numB > numA;

  return (
    <div className="grid grid-cols-[1fr_92px_1fr] items-center gap-3">
      <div className="flex items-center gap-2.5">
        <span
          className={`font-mono-tabular w-12 text-right text-sm font-bold ${
            aWins ? "text-[var(--accent-primary)]" : "text-[var(--text-primary)]"
          }`}
        >
          {valA !== undefined ? valA.toLocaleString("en-US") : "N/A"}
        </span>
        <div className="flex h-2.5 flex-1 justify-end overflow-hidden rounded-full bg-[var(--track-bg)]">
          <div style={{ width: `${pctA}%`, background: colorA }} className="h-full rounded-full" />
        </div>
      </div>

      <div className="text-center text-[10.5px] font-extrabold uppercase tracking-[0.12em] text-[var(--text-muted)]">
        {label}
      </div>

      <div className="flex items-center gap-2.5">
        <div className="flex h-2.5 flex-1 overflow-hidden rounded-full bg-[var(--track-bg)]">
          <div style={{ width: `${pctB}%`, background: colorB }} className="h-full rounded-full" />
        </div>
        <span
          className={`font-mono-tabular w-12 text-left text-sm font-bold ${
            bWins ? "text-[var(--accent-primary)]" : "text-[var(--text-primary)]"
          }`}
        >
          {valB !== undefined ? valB.toLocaleString("en-US") : "N/A"}
        </span>
      </div>
    </div>
  );
}

export function CompareClient({ coaches, matrix, initialA, initialB }: CompareClientProps) {
  const initial = resolveSelectedPair(coaches, initialA, initialB);
  const [slugA, setSlugA] = useState<string>(initial.slugA);
  const [slugB, setSlugB] = useState<string>(initial.slugB);

  function selectPair(nextA: string, nextB: string) {
    const resolved = resolveSelectedPair(coaches, nextA, nextB);
    setSlugA(resolved.slugA);
    setSlugB(resolved.slugB);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("a", resolved.slugA);
      url.searchParams.set("b", resolved.slugB);
      window.history.replaceState({}, "", url.pathname + "?" + url.searchParams.toString());
    }
  }

  const coachA = coaches.find((c) => c.teamSlug === slugA) ?? coaches[0];
  const coachB = coaches.find((c) => c.teamSlug === slugB) ?? coaches[1] ?? coaches[0];

  if (!coachA || !coachB) {
    return (
      <section className="cd-card p-8 text-center text-sm text-[var(--text-muted)]">
        Live coach data is temporarily unavailable. Refresh shortly.
      </section>
    );
  }

  const winProb = computeEloWinProbability(coachA.elo, coachB.elo);
  const h2h = matrix[coachA.teamSlug]?.[coachB.teamSlug] ?? {
    wins: 0,
    losses: 0,
    ties: 0,
    meetings: [],
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Selector Bar */}
      <section className="cd-card flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex flex-1 flex-wrap items-center gap-3">
          <label className="flex min-w-[200px] flex-1 flex-col gap-1">
            <span className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-[var(--text-muted)]">
              Program A
            </span>
            <select
              aria-label="Select Program A"
              value={coachA.teamSlug}
              onChange={(e) => selectPair(e.target.value, coachB.teamSlug)}
              className="rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-2 text-sm font-bold text-[var(--text-primary)]"
            >
              {coaches.map((c) => (
                <option key={c.teamSlug} value={c.teamSlug}>
                  {c.coachName} ({c.teamName})
                </option>
              ))}
            </select>
          </label>

          <button
            type="button"
            onClick={() => selectPair(coachB.teamSlug, coachA.teamSlug)}
            className="mt-4 cursor-pointer rounded-full border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-3.5 py-2 text-xs font-extrabold uppercase tracking-wider text-[var(--accent-primary)] transition hover:opacity-90"
          >
            Swap
          </button>

          <label className="flex min-w-[200px] flex-1 flex-col gap-1">
            <span className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-[var(--text-muted)]">
              Program B
            </span>
            <select
              aria-label="Select Program B"
              value={coachB.teamSlug}
              onChange={(e) => selectPair(coachA.teamSlug, e.target.value)}
              className="rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-2 text-sm font-bold text-[var(--text-primary)]"
            >
              {coaches.map((c) => (
                <option key={c.teamSlug} value={c.teamSlug}>
                  {c.coachName} ({c.teamName})
                </option>
              ))}
            </select>
          </label>
        </div>
      </section>

      {/* Tale of the Tape */}
      <section
        style={{ borderTop: "3px solid var(--accent-primary)" }}
        className="cd-card flex flex-col gap-6 p-6"
      >
        <div className="grid grid-cols-1 items-center gap-6 md:grid-cols-[1fr_auto_1fr]">
          {/* Side A */}
          <div className="flex items-center gap-4">
            <TeamMedallion slug={coachA.logoSlug} teamName={coachA.teamName} size={74} />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[10.5px] font-extrabold uppercase tracking-[0.12em] text-[var(--text-muted)]">
                  {coachA.conference} · Elo #{coachA.rank}
                </span>
                <StatusPill status={coachA.readyStatus} />
              </div>
              <Link
                href={`/teams/${coachA.teamSlug}`}
                className="font-display mt-1 block text-3xl font-black uppercase leading-none text-[var(--text-primary)] hover:text-[var(--accent-primary)]"
              >
                {coachA.apRank ? `#${coachA.apRank} ` : ""}
                {coachA.teamName}
              </Link>
              <div className="mt-1 text-sm font-bold text-[var(--accent-primary)]">
                {coachA.coachName} · {coachA.record} (Conf {coachA.conferenceRecord})
              </div>
            </div>
          </div>

          {/* Center VS + Series */}
          <div className="flex flex-col items-center gap-1 text-center">
            <div className="font-display text-3xl font-black text-[var(--text-muted)]">VS</div>
            <span className="font-mono-tabular rounded-full border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-0.5 text-xs font-bold text-[var(--text-primary)]">
              Series: {h2h.wins}-{h2h.losses}
              {h2h.ties > 0 ? `-${h2h.ties}` : ""}
            </span>
          </div>

          {/* Side B */}
          <div className="flex items-center justify-end gap-4 text-right">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center justify-end gap-2">
                <StatusPill status={coachB.readyStatus} />
                <span className="text-[10.5px] font-extrabold uppercase tracking-[0.12em] text-[var(--text-muted)]">
                  {coachB.conference} · Elo #{coachB.rank}
                </span>
              </div>
              <Link
                href={`/teams/${coachB.teamSlug}`}
                className="font-display mt-1 block text-3xl font-black uppercase leading-none text-[var(--text-primary)] hover:text-[var(--accent-primary)]"
              >
                {coachB.apRank ? `#${coachB.apRank} ` : ""}
                {coachB.teamName}
              </Link>
              <div className="mt-1 text-sm font-bold text-[var(--accent-primary)]">
                {coachB.coachName} · {coachB.record} (Conf {coachB.conferenceRecord})
              </div>
            </div>
            <TeamMedallion slug={coachB.logoSlug} teamName={coachB.teamName} size={74} />
          </div>
        </div>

        {/* Elo Win Probability Meter */}
        <div className="cd-elevated rounded-xl p-4">
          <div className="mb-2 flex items-center justify-between text-xs font-bold text-[var(--text-secondary)]">
            <span>
              {coachA.coachName} ({coachA.teamName}){" "}
              <span className="font-mono-tabular text-sm text-[var(--text-primary)]">
                {winProb.probA}%
              </span>
            </span>
            <span className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-[var(--text-muted)]">
              Elo Win Probability
            </span>
            <span>
              <span className="font-mono-tabular text-sm text-[var(--text-primary)]">
                {winProb.probB}%
              </span>{" "}
              {coachB.coachName} ({coachB.teamName})
            </span>
          </div>
          <div className="flex h-3 overflow-hidden rounded-full bg-[var(--track-bg)]">
            <div style={{ width: `${winProb.probA}%`, background: coachA.accentColor }} />
            <div style={{ width: `${winProb.probB}%`, background: coachB.accentColor }} />
          </div>
        </div>

        {/* Tale of the Tape Bars */}
        <div className="flex flex-col gap-3">
          <TapeBar
            label="Overall"
            valA={coachA.overall}
            valB={coachB.overall}
            colorA={coachA.accentColor}
            colorB={coachB.accentColor}
            minScale={70}
            maxScale={99}
          />
          <TapeBar
            label="Offense"
            valA={coachA.offense}
            valB={coachB.offense}
            colorA={coachA.accentColor}
            colorB={coachB.accentColor}
            minScale={70}
            maxScale={99}
          />
          <TapeBar
            label="Defense"
            valA={coachA.defense}
            valB={coachB.defense}
            colorA={coachA.accentColor}
            colorB={coachB.accentColor}
            minScale={70}
            maxScale={99}
          />
          <TapeBar
            label="Live Elo"
            valA={coachA.elo}
            valB={coachB.elo}
            colorA={coachA.accentColor}
            colorB={coachB.accentColor}
            minScale={1300}
            maxScale={1750}
          />
        </div>
      </section>

      {/* Head-to-Head Matchup History */}
      <section className="cd-card flex flex-col gap-3 p-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="h-4 w-[3px] rounded-sm bg-[var(--accent-primary)]" />
            <h2 className="font-display text-xl font-extrabold uppercase tracking-wider text-[var(--text-primary)]">
              Head-to-Head Matchup History
            </h2>
          </div>
          <span className="font-mono-tabular text-xs text-[var(--text-muted)]">
            {h2h.meetings.length} {h2h.meetings.length === 1 ? "meeting" : "meetings"}
          </span>
        </div>

        {h2h.meetings.length === 0 ? (
          <div className="cd-elevated rounded-xl p-5 text-center">
            <div className="text-sm font-bold text-[var(--text-primary)]">
              First meeting of this dynasty pending
            </div>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              {coachA.coachName} ({coachA.teamName}) and {coachB.coachName} ({coachB.teamName}) have
              not met yet in Season 2026. Completed scores and Elo swings will appear here
              automatically.
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {h2h.meetings.map((m) => (
              <div
                key={m.gameKey}
                className="cd-elevated flex flex-wrap items-center justify-between gap-2 rounded-xl px-4 py-2.5 text-sm"
              >
                <div>
                  <span className="font-mono-tabular mr-2 text-xs text-[var(--text-muted)]">
                    {m.season} · {m.weekLabel}
                  </span>
                  <span className="font-bold text-[var(--text-primary)]">
                    {coachA.teamName} {m.scoreA ?? 0} : {m.scoreB ?? 0} {coachB.teamName}
                  </span>
                </div>
                {m.eloSwingA !== undefined ? (
                  <span className="font-mono-tabular text-xs font-bold text-[var(--accent-primary)]">
                    {coachA.coachName} Elo {m.eloSwingA > 0 ? `+${m.eloSwingA}` : m.eloSwingA}
                  </span>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* All-Time 7x7 Coach-vs-Coach Matrix */}
      <section className="cd-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-main)] px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="h-4 w-[3px] rounded-sm bg-[var(--accent-primary)]" />
            <h2 className="font-display text-xl font-extrabold uppercase tracking-wider text-[var(--text-primary)]">
              All-Time Coach Matchup Matrix
            </h2>
          </div>
          <span className="text-xs text-[var(--text-muted)]">
            Click any cell to compare those two programs
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[740px] border-collapse text-center">
            <thead>
              <tr className="border-b border-[var(--border-main)] bg-[var(--bg-elevated)] text-[10.5px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                <th className="px-3 py-2.5 text-left">Coach / Team</th>
                {coaches.map((col) => (
                  <th key={col.teamSlug} className="px-2 py-2.5">
                    <div className="flex flex-col items-center gap-1">
                      <TeamMedallion slug={col.logoSlug} teamName={col.teamName} size={26} />
                      <span>{col.coachName}</span>
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {coaches.map((row) => (
                <tr
                  key={row.teamSlug}
                  className="border-b border-[var(--border-main)] last:border-b-0"
                >
                  <td
                    style={{ borderLeft: `3px solid ${row.accentColor}` }}
                    className="px-3 py-2.5 text-left"
                  >
                    <div className="flex items-center gap-2">
                      <TeamMedallion slug={row.logoSlug} teamName={row.teamName} size={28} />
                      <div>
                        <div className="text-xs font-bold text-[var(--text-primary)]">
                          {row.coachName}
                        </div>
                        <div className="text-[10.5px] text-[var(--text-muted)]">
                          {row.teamName}
                        </div>
                      </div>
                    </div>
                  </td>
                  {coaches.map((col) => {
                    if (row.teamSlug === col.teamSlug) {
                      return (
                        <td
                          key={col.teamSlug}
                          className="bg-[var(--bg-elevated)] px-2 py-2.5 font-mono-tabular text-xs text-[var(--text-muted)]"
                        >
                          ·
                        </td>
                      );
                    }
                    const cell = matrix[row.teamSlug]?.[col.teamSlug] ?? {
                      wins: 0,
                      losses: 0,
                      ties: 0,
                      meetings: [],
                    };
                    const isSelected =
                      (row.teamSlug === coachA.teamSlug && col.teamSlug === coachB.teamSlug) ||
                      (row.teamSlug === coachB.teamSlug && col.teamSlug === coachA.teamSlug);
                    const hasGames = cell.wins + cell.losses + cell.ties > 0;
                    return (
                      <td key={col.teamSlug} className="p-1.5">
                        <button
                          type="button"
                          onClick={() => selectPair(row.teamSlug, col.teamSlug)}
                          className={`font-mono-tabular w-full cursor-pointer rounded-lg border px-2 py-1.5 text-xs font-bold transition ${
                            isSelected
                              ? "border-[var(--accent-stroke)] bg-[var(--accent-tint)] text-[var(--accent-primary)]"
                              : hasGames
                                ? "border-[var(--border-main)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:border-[var(--accent-stroke)]"
                                : "border-transparent text-[var(--text-muted)] hover:border-[var(--border-main)] hover:bg-[var(--bg-elevated)]"
                          }`}
                        >
                          {cell.wins}-{cell.losses}
                          {cell.ties > 0 ? `-${cell.ties}` : ""}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
