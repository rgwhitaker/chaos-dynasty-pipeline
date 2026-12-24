"use client";

import { useMemo, useState } from "react";
import type { RosterPlayerItem } from "@/lib/website/dashboardData";
import { TeamMedallion } from "./TeamMedallion";
import { isViewerTeam, useViewerCoach, YouBadge } from "./ViewerCoachProvider";

export interface RostersClientProps {
  players: RosterPlayerItem[];
  synced: boolean;
}

export function RostersClient({ players, synced }: RostersClientProps) {
  const viewer = useViewerCoach();
  const [teamFilter, setTeamFilter] = useState<string>("All Teams");
  const [posFilter, setPosFilter] = useState<string>("All Positions");

  const teams = useMemo(
    () => ["All Teams", ...Array.from(new Set(players.map((p) => p.teamName))).sort()],
    [players],
  );
  const positions = useMemo(
    () => ["All Positions", ...Array.from(new Set(players.map((p) => p.position))).sort()],
    [players],
  );

  if (!synced || players.length === 0) {
    return (
      <section className="cd-card p-8 text-center">
        <div className="mx-auto max-w-xl space-y-3">
          <span className="inline-flex rounded-full bg-[var(--status-discord-bg)] px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[var(--status-discord)]">
            Awaiting First Weekly Deep Sync
          </span>
          <h2 className="font-display text-2xl font-extrabold uppercase tracking-wide text-[var(--text-primary)]">
            Player Rosters Populate After the First Weekly Advance
          </h2>
          <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
            Program OVR, OFF, and DEF ratings above are live right now from standings. Individual
            player rows, archetypes, class years, and dev traits will appear automatically once the
            first weekly deep sync runs after the first weekly advance.
          </p>
        </div>
      </section>
    );
  }

  const visible = players
    .filter((p) => teamFilter === "All Teams" || p.teamName === teamFilter)
    .filter((p) => posFilter === "All Positions" || p.position === posFilter)
    .slice(0, 150);

  return (
    <section className="cd-card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-main)] px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="h-4 w-[3px] rounded-sm bg-[var(--accent-primary)]" />
          <h2 className="font-display text-xl font-extrabold uppercase tracking-wider text-[var(--text-primary)]">
            Player Roster Table ({visible.length})
          </h2>
        </div>
        <div className="flex flex-wrap gap-2">
          <select
            aria-label="Filter by team"
            value={teamFilter}
            onChange={(e) => setTeamFilter(e.target.value)}
            className="rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)]"
          >
            {teams.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter by position"
            value={posFilter}
            onChange={(e) => setPosFilter(e.target.value)}
            className="rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)]"
          >
            {positions.map((pos) => (
              <option key={pos} value={pos}>
                {pos}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] border-collapse text-left">
          <thead>
            <tr className="border-b border-[var(--border-main)] bg-[var(--bg-elevated)] text-[10px] font-bold uppercase tracking-[0.1em] text-[var(--text-muted)]">
              <th className="px-4 py-2.5">Player</th>
              <th className="px-3 py-2.5">Team / Coach</th>
              <th className="px-3 py-2.5 text-center">Pos</th>
              <th className="px-3 py-2.5">Archetype</th>
              <th className="px-3 py-2.5 text-center">Class</th>
              <th className="px-3 py-2.5 text-center">OVR</th>
              <th className="px-4 py-2.5 text-center">Dev Trait</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((p, idx) => {
              const isYou = isViewerTeam(viewer, { teamName: p.teamName });
              return (
              <tr
                key={p.playerKey}
                style={isYou ? { borderLeft: "4px solid var(--accent-stroke)" } : undefined}
                className={`border-b border-[var(--border-main)] last:border-b-0 ${
                  isYou
                    ? "bg-[var(--accent-tint)]/35"
                    : idx % 2 === 1
                      ? "bg-[var(--bg-row-alt)]"
                      : ""
                }`}
              >
                <td className="px-4 py-2.5">
                  <span className="font-mono-tabular mr-2 text-xs text-[var(--text-muted)]">
                    #{p.jersey}
                  </span>
                  <span className="text-sm font-bold text-[var(--text-primary)]">{p.name}</span>
                </td>
                <td className="px-3 py-2.5">
                  <div className="flex items-center gap-2">
                    <TeamMedallion slug={p.teamLogoSlug} teamName={p.teamName} size={26} />
                    <span className="text-xs font-semibold text-[var(--text-secondary)]">
                      {p.teamName} ({p.coachName})
                    </span>
                    {isYou ? <YouBadge /> : null}
                  </div>
                </td>
                <td className="px-3 py-2.5 text-center font-mono-tabular text-xs font-bold text-[var(--accent-secondary)]">
                  {p.position}
                </td>
                <td className="px-3 py-2.5 text-xs text-[var(--text-secondary)]">{p.archetype}</td>
                <td className="px-3 py-2.5 text-center font-mono-tabular text-xs text-[var(--text-secondary)]">
                  {p.classYear}
                  {p.redshirted ? " (RS)" : ""}
                </td>
                <td className="px-3 py-2.5 text-center font-mono-tabular text-sm font-bold text-[var(--text-primary)]">
                  {p.overall}
                </td>
                <td className="px-4 py-2.5 text-center text-xs font-semibold text-[var(--accent-primary)]">
                  {p.devTrait}
                </td>
              </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
