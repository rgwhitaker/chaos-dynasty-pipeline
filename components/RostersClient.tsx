"use client";

import { useMemo, useState } from "react";
import type { CompactRosters, RosterPlayerItem } from "@/lib/website/dashboardData";
import { TeamMedallion } from "./TeamMedallion";
import { isViewerTeam, useViewerCoach, YouBadge } from "./ViewerCoachProvider";

export interface RostersClientProps {
  roster: CompactRosters;
  synced: boolean;
  loadFailed?: boolean;
}

export function RostersClient({ roster, synced, loadFailed = false }: RostersClientProps) {
  const players = useMemo<RosterPlayerItem[]>(
    () =>
      roster.players.map(([playerKey, teamIndex, name, jersey, position, archetype, overall, classYear, redshirted, devTrait]) => {
        const team = roster.teams[teamIndex];
        return {
          playerKey,
          teamName: team?.teamName ?? "",
          coachName: team?.coachName ?? "",
          teamLogoSlug: team?.teamLogoSlug,
          name,
          jersey,
          position,
          archetype,
          overall,
          classYear,
          redshirted: redshirted === 1,
          devTrait,
        };
      }),
    [roster],
  );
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

  if (loadFailed) {
    return (
      <section className="cd-card p-8 text-center" role="alert">
        <div className="mx-auto max-w-xl space-y-3">
          <span className="inline-flex rounded-full bg-[var(--bg-elevated)] px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[var(--status-discord)]">
            Load Failed
          </span>
          <h2 className="font-display text-2xl font-extrabold uppercase tracking-wide text-[var(--text-primary)]">
            Roster data could not be loaded, try again
          </h2>
          <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
            The Dynasty API did not answer in time. Refresh this page in a moment.
          </p>
        </div>
      </section>
    );
  }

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
        <div className="rt-team">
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
        <table className="rt-table">
          <thead>
            <tr className="rt-head">
              <th>Player</th>
              <th>Team / Coach</th>
              <th className="rt-c">Pos</th>
              <th>Archetype</th>
              <th className="rt-c">Class</th>
              <th className="rt-c">OVR</th>
              <th className="rt-c">Dev Trait</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((p, idx) => {
              const isYou = isViewerTeam(viewer, { teamName: p.teamName });
              return (
              <tr
                key={p.playerKey}
                className={isYou ? "rt-row rt-you" : idx % 2 === 1 ? "rt-row rt-alt" : "rt-row"}
              >
                <td>
                  <span className="rt-jersey">
                    #{p.jersey}
                  </span>
                  <span className="rt-name">{p.name}</span>
                </td>
                <td>
                  <div className="rt-team">
                    <TeamMedallion slug={p.teamLogoSlug} teamName={p.teamName} size={26} loading="lazy" decoding="async" />
                    <span className="rt-team-name">
                      {p.teamName} ({p.coachName})
                    </span>
                    {isYou ? <YouBadge /> : null}
                  </div>
                </td>
                <td className="rt-pos">
                  {p.position}
                </td>
                <td className="rt-muted">{p.archetype}</td>
                <td className="rt-class">
                  {p.classYear}
                  {p.redshirted ? " (RS)" : ""}
                </td>
                <td className="rt-ovr">
                  {p.overall}
                </td>
                <td className="rt-dev">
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
