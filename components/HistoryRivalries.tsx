"use client";

import { useMemo, useState } from "react";
import {
  NO_UPCOMING_PVP_COPY,
  type RivalryLogEntry,
  type RivalryMatrix,
} from "@/lib/website/historyHelpers";

export interface UpcomingRivalryView {
  gameKey: string;
  season: number;
  seasonNumber: number;
  weekLabel: string;
  coachAName: string;
  coachBName: string;
  teamA: string;
  teamB: string;
}

export function HistoryRivalries({
  matrix,
  log,
  upcoming,
  compact = false,
}: {
  matrix: RivalryMatrix;
  log: RivalryLogEntry[];
  upcoming: UpcomingRivalryView[];
  compact?: boolean;
}) {
  const [pair, setPair] = useState<[number, number] | null>(null);
  const coaches = matrix.coaches;

  const filtered = useMemo(() => {
    if (!pair) return log;
    return log.filter(
      (e) => (e.coachA === pair[0] && e.coachB === pair[1]) || (e.coachA === pair[1] && e.coachB === pair[0]),
    );
  }, [log, pair]);

  const seasons = useMemo(() => {
    const map = new Map<number, RivalryLogEntry[]>();
    for (const e of filtered) map.set(e.season, [...(map.get(e.season) ?? []), e]);
    return [...map.entries()].sort((a, b) => b[0] - a[0]);
  }, [filtered]);

  const pairLabel = pair
    ? (coaches.find((c) => c.memberUserId === pair[0])?.coachName ?? "") + " vs " +
      (coaches.find((c) => c.memberUserId === pair[1])?.coachName ?? "")
    : "";

  return (
    <section className="cd-card flex flex-col gap-4 p-4 sm:p-5" aria-labelledby="history-rivalries-heading">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h2 id="history-rivalries-heading" className="font-display text-2xl font-extrabold uppercase tracking-wider text-[var(--text-primary)]">
          Head-to-Head Rivalries
        </h2>
        <span className="font-mono-tabular text-xs text-[var(--text-muted)]">{matrix.totalMeetings} completed PvP games</span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] border-collapse text-xs">
          <caption className="sr-only">Row coach record against column coach</caption>
          <thead>
            <tr>
              <th scope="col" className="px-2 py-2 text-left text-[10px] uppercase text-[var(--text-muted)]">Coach</th>
              {coaches.map((c) => (
                <th key={c.memberUserId} scope="col" className="px-2 py-2 text-center font-bold text-[var(--text-secondary)]">
                  {c.coachName}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {coaches.map((row, ri) => (
              <tr key={row.memberUserId} className={"border-t border-[var(--border-main)] " + (ri % 2 === 1 ? "bg-[var(--bg-row-alt)]" : "")}>
                <th scope="row" className="px-2 py-2 text-left font-bold text-[var(--text-primary)]">{row.coachName}</th>
                {coaches.map((col) => {
                  const cell = matrix.cells[String(row.memberUserId)]?.[String(col.memberUserId)];
                  if (!cell || cell.diagonal) {
                    return (
                      <td key={col.memberUserId} className="px-2 py-2 text-center text-[var(--text-muted)]" aria-label="self">
                        <span aria-hidden="true">·</span>
                      </td>
                    );
                  }
                  const selected =
                    pair !== null &&
                    ((pair[0] === row.memberUserId && pair[1] === col.memberUserId) ||
                      (pair[1] === row.memberUserId && pair[0] === col.memberUserId));
                  return (
                    <td key={col.memberUserId} className="px-1 py-1 text-center">
                      <button
                        type="button"
                        aria-pressed={selected}
                        aria-label={row.coachName + " vs " + col.coachName + ": " + cell.record + (cell.scheduledLabel ? ", " + cell.scheduledLabel : "")}
                        onClick={() =>
                          setPair((prev) =>
                            prev && selected ? null : [row.memberUserId, col.memberUserId],
                          )
                        }
                        className={
                          "flex w-full cursor-pointer flex-col items-center rounded-md border px-1 py-1 transition " +
                          (selected
                            ? "border-[var(--accent-primary)] ring-1 ring-[var(--accent-primary)] "
                            : "border-transparent ") +
                          (cell.leader === "row"
                            ? "bg-[var(--accent-tint)] text-[var(--accent-primary)]"
                            : "text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]")
                        }
                      >
                        <span className="font-mono-tabular font-bold">{cell.record}</span>
                        {cell.scheduledLabel ? (
                          <span className="mt-0.5 whitespace-nowrap rounded-full bg-[var(--accent-secondary-bg)] px-1.5 text-[9px] font-bold text-[var(--accent-secondary)]">
                            {cell.scheduledLabel}
                          </span>
                        ) : null}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-[11px] text-[var(--text-muted)]">
        Each cell shows the row coach&apos;s record against the column coach. Select a cell to filter the matchup log.
      </p>

      {!compact ? (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-display text-lg font-extrabold uppercase text-[var(--text-primary)]">Matchup Log</h3>
            {pair ? (
              <button
                type="button"
                onClick={() => setPair(null)}
                className="cursor-pointer rounded-full border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-2.5 py-1 text-xs font-bold text-[var(--accent-primary)]"
              >
                {pairLabel} · Show all
              </button>
            ) : null}
          </div>
          {seasons.length === 0 ? (
            <p className="text-sm text-[var(--text-secondary)]">
              {pair ? "No completed games between " + pairLabel + " yet." : "No completed user-vs-user games yet."}
            </p>
          ) : (
            seasons.map(([season, entries], idx) => (
              <details key={season} open={idx === 0} className="rounded-xl border border-[var(--border-main)]">
                <summary className="cursor-pointer px-3 py-2 text-sm font-bold text-[var(--text-primary)]">
                  Season {entries[0].seasonNumber} ({season}) · <span className="font-mono-tabular">{entries.length}</span> games
                </summary>
                <ul className="flex flex-col divide-y divide-[var(--border-main)]">
                  {entries.map((e) => (
                    <li key={e.gameKey} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                      <span className="text-[var(--text-secondary)]">
                        Season {e.seasonNumber} ({e.season}) · {e.weekLabel}
                      </span>
                      <span className="text-[var(--text-primary)]">
                        <span className={e.winnerId === e.coachA ? "font-bold" : ""}>{e.coachAName}</span> ({e.teamA}){" "}
                        <span className="font-mono-tabular font-bold">
                          {e.scoreA ?? ""} to {e.scoreB ?? ""}
                        </span>{" "}
                        <span className={e.winnerId === e.coachB ? "font-bold" : ""}>{e.coachBName}</span> ({e.teamB})
                      </span>
                      <span className="text-[var(--text-secondary)]">
                        Winner: <span className="font-bold text-[var(--text-primary)]">{e.winnerName}</span>
                        {e.eloSwing ? (
                          <>
                            {" · Elo "}
                            <span className="font-mono-tabular">{e.eloSwing}</span>
                          </>
                        ) : null}
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            ))
          )}
        </div>
      ) : null}

      <div className="flex flex-col gap-2">
        <h3 className="font-display text-lg font-extrabold uppercase text-[var(--text-primary)]">Upcoming Rivalries</h3>
        {upcoming.length === 0 ? (
          <p className="text-sm text-[var(--text-secondary)]">{NO_UPCOMING_PVP_COPY}</p>
        ) : (
          <ul className="grid grid-cols-1 gap-2 md:grid-cols-2">
            {(compact ? upcoming.slice(0, 6) : upcoming).map((u) => (
              <li key={u.gameKey} className="cd-elevated flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs">
                <span className="rounded-full bg-[var(--accent-secondary-bg)] px-2 py-0.5 font-bold text-[var(--accent-secondary)]">
                  {u.weekLabel}
                </span>
                <span className="text-[var(--text-primary)]">
                  <span className="font-bold">{u.coachAName}</span> ({u.teamA}) vs <span className="font-bold">{u.coachBName}</span> ({u.teamB})
                </span>
                <span className="font-mono-tabular text-[var(--text-muted)]">Season {u.seasonNumber} ({u.season})</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
