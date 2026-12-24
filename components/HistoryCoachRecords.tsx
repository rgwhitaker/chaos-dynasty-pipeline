"use client";

import { useMemo, useState } from "react";
import { TeamMedallion } from "@/components/TeamMedallion";
import type { CoachRecordRow } from "@/lib/website/historyHelpers";

type SortKey =
  | "coachName"
  | "wins"
  | "winPctValue"
  | "confWins"
  | "postWins"
  | "currentElo"
  | "peakElo"
  | "nationalTitles"
  | "conferenceTitles";

const COLUMNS: { key: SortKey; label: string; numeric: boolean }[] = [
  { key: "coachName", label: "Coach", numeric: false },
  { key: "wins", label: "All-Time W-L", numeric: true },
  { key: "winPctValue", label: "Win %", numeric: true },
  { key: "confWins", label: "Conference W-L", numeric: true },
  { key: "postWins", label: "Playoff/Bowl W-L", numeric: true },
  { key: "currentElo", label: "Current Elo", numeric: true },
  { key: "peakElo", label: "Peak Elo", numeric: true },
  { key: "nationalTitles", label: "National Titles", numeric: true },
  { key: "conferenceTitles", label: "Conference Titles", numeric: true },
];

export function HistoryCoachRecords({ rows, note }: { rows: CoachRecordRow[]; note?: string }) {
  const [sortKey, setSortKey] = useState<SortKey>("currentElo");
  const [dir, setDir] = useState<"asc" | "desc">("desc");

  const sorted = useMemo(() => {
    const copy = [...rows];
    copy.sort((a, b) => {
      if (sortKey === "currentElo" && dir === "desc") {
        return b.currentElo - a.currentElo || b.wins - a.wins || a.coachName.localeCompare(b.coachName);
      }
      let cmp = sortKey === "coachName" ? a.coachName.localeCompare(b.coachName) : a[sortKey] - b[sortKey];
      if (sortKey !== "coachName") cmp = -cmp;
      if (dir === "asc") cmp = -cmp;
      return cmp || b.wins - a.wins || a.coachName.localeCompare(b.coachName);
    });
    return copy;
  }, [rows, sortKey, dir]);

  const onSort = (key: SortKey) => {
    if (key === sortKey) setDir((d) => (d === "desc" ? "asc" : "desc"));
    else {
      setSortKey(key);
      setDir(key === "coachName" ? "asc" : "desc");
    }
  };

  return (
    <section className="cd-card flex flex-col gap-3 p-4 sm:p-5" aria-labelledby="history-records-heading">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h2 id="history-records-heading" className="font-display text-2xl font-extrabold uppercase tracking-wider text-[var(--text-primary)]">
          Career Coach Records
        </h2>
        <span className="font-mono-tabular text-xs text-[var(--text-muted)]">{rows.length} coaches</span>
      </div>
      {note ? <p className="text-xs text-[var(--text-secondary)]">{note}</p> : null}

      <div className="hidden overflow-x-auto md:block">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b border-[var(--border-main)] text-left text-[10.5px] font-extrabold uppercase tracking-[0.1em] text-[var(--text-muted)]">
              {COLUMNS.map((c) => (
                <th
                  key={c.key}
                  scope="col"
                  aria-sort={sortKey === c.key ? (dir === "desc" ? "descending" : "ascending") : "none"}
                  className={"px-2 py-2 " + (c.numeric ? "text-right" : "")}
                >
                  <button type="button" onClick={() => onSort(c.key)} className="cursor-pointer hover:text-[var(--accent-primary)]">
                    {c.label}
                    {sortKey === c.key ? (dir === "desc" ? " ↓" : " ↑") : ""}
                  </button>
                </th>
              ))}
              <th scope="col" className="px-2 py-2 text-right">Streak</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((r, i) => (
              <tr key={r.memberUserId} className={"border-b border-[var(--border-main)] " + (i % 2 === 1 ? "bg-[var(--bg-row-alt)]" : "")}>
                <td className="px-2 py-2">
                  <div className="flex items-center gap-2.5">
                    <TeamMedallion slug={r.teamSlug} teamName={r.teamName} size={32} />
                    <div>
                      <div className="font-bold text-[var(--text-primary)]">{r.coachName}</div>
                      <div className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                        <span>{r.teamName}</span>
                        <span className="rounded-full border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-1.5 text-[10px] font-bold text-[var(--accent-primary)]">
                          {r.conference}
                        </span>
                      </div>
                    </div>
                  </div>
                </td>
                <td className="px-2 py-2 text-right font-mono-tabular font-bold">{r.record}</td>
                <td className="px-2 py-2 text-right font-mono-tabular">{r.winPct}</td>
                <td className="px-2 py-2 text-right font-mono-tabular">{r.confRecord}</td>
                <td className="px-2 py-2 text-right font-mono-tabular">{r.postRecord}</td>
                <td className="px-2 py-2 text-right font-mono-tabular font-bold text-[var(--accent-primary)]">{r.currentElo}</td>
                <td className="px-2 py-2 text-right font-mono-tabular">{r.peakElo}</td>
                <td className="px-2 py-2 text-right font-mono-tabular">{r.nationalTitles}</td>
                <td className="px-2 py-2 text-right font-mono-tabular">{r.conferenceTitles}</td>
                <td className="px-2 py-2 text-right font-mono-tabular">{r.streak}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="grid grid-cols-1 gap-3 md:hidden">
        {sorted.map((r) => (
          <article key={r.memberUserId} className="cd-elevated flex flex-col gap-2 rounded-xl p-3">
            <div className="flex items-center gap-2.5">
              <TeamMedallion slug={r.teamSlug} teamName={r.teamName} size={36} />
              <div className="flex-1">
                <div className="font-bold text-[var(--text-primary)]">{r.coachName}</div>
                <div className="text-xs text-[var(--text-secondary)]">{r.teamName} · {r.conference}</div>
              </div>
              <div className="text-right">
                <div className="font-mono-tabular text-lg font-bold text-[var(--accent-primary)]">{r.currentElo}</div>
                <div className="text-[10px] uppercase text-[var(--text-muted)]">Elo</div>
              </div>
            </div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs sm:grid-cols-4">
              {[
                ["All-Time", r.record],
                ["Win %", r.winPct],
                ["Streak", r.streak],
                ["Conference", r.confRecord],
                ["Playoff/Bowl", r.postRecord],
                ["Peak Elo", String(r.peakElo)],
                ["Natty Titles", String(r.nationalTitles)],
                ["Conf Titles", String(r.conferenceTitles)],
              ].map(([k, v]) => (
                <div key={k} className="min-w-0">
                  <dt className="whitespace-nowrap text-[10px] uppercase text-[var(--text-muted)]">{k}</dt>
                  <dd className="font-mono-tabular font-bold text-[var(--text-primary)]">{v}</dd>
                </div>
              ))}
            </dl>
          </article>
        ))}
      </div>
    </section>
  );
}

