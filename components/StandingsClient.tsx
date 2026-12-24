"use client";

import Link from "next/link";
import { useState } from "react";
import type { CoachPowerRow } from "@/lib/website/dashboardHelpers";
import { TeamMedallion } from "./TeamMedallion";
import { isViewerTeam, useViewerCoach, YouBadge } from "./ViewerCoachProvider";

export interface StandingsClientProps {
  coaches: CoachPowerRow[];
  conferences: string[];
}

export function StandingsClient({ coaches, conferences }: StandingsClientProps) {
  const viewer = useViewerCoach();
  const [selectedConf, setSelectedConf] = useState<string>("League");
  const filters = ["League", ...conferences];
  const visible =
    selectedConf === "League"
      ? coaches
      : coaches.filter((c) => c.conference === selectedConf);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="h-4 w-[3px] rounded-sm bg-[var(--accent-primary)]" />
          <h2 className="font-display text-xl font-extrabold uppercase tracking-wider text-[var(--text-primary)]">
            Conference &amp; League Standings
          </h2>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {filters.map((conf) => {
            const active = selectedConf === conf;
            return (
              <button
                key={conf}
                type="button"
                onClick={() => setSelectedConf(conf)}
                className={`cursor-pointer rounded-full border px-3 py-1 text-xs font-bold transition ${
                  active
                    ? "border-[var(--accent-stroke)] bg-[var(--accent-tint)] text-[var(--accent-primary)]"
                    : "border-[var(--border-main)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                {conf}
              </button>
            );
          })}
        </div>
      </div>

      <section className="cd-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] border-collapse text-left">
            <thead>
              <tr className="border-b border-[var(--border-main)] bg-[var(--bg-elevated)] text-[10px] font-bold uppercase tracking-[0.1em] text-[var(--text-muted)]">
                <th className="px-4 py-2.5">Elo #</th>
                <th className="px-3 py-2.5">Coach / Team</th>
                <th className="px-3 py-2.5 text-center">Conference</th>
                <th className="px-3 py-2.5 text-center">Overall W-L</th>
                <th className="px-3 py-2.5 text-center">Conf W-L</th>
                <th className="px-3 py-2.5 text-center">PF / PA</th>
                <th className="px-3 py-2.5 text-center">AP Rank</th>
                <th className="px-3 py-2.5 text-center">OVR</th>
                <th className="px-3 py-2.5 text-center">Elo</th>
                <th className="px-4 py-2.5 text-center">Delta</th>
              </tr>
            </thead>
            <tbody>
              {visible.length === 0 ? (
                <tr>
                  <td
                    colSpan={10}
                    className="px-6 py-10 text-center text-sm text-[var(--text-muted)]"
                  >
                    No coaches found for this conference filter.
                  </td>
                </tr>
              ) : (
                visible.map((coach, idx) => {
                  const isYou = isViewerTeam(viewer, {
                    teamKey: coach.teamKey,
                    teamSlug: coach.teamSlug,
                    teamName: coach.teamName,
                  });
                  return (
                  <tr
                    key={coach.memberUserId}
                    style={{
                      borderLeft: isYou
                        ? "4px solid var(--accent-stroke)"
                        : `3px solid ${coach.accentColor}`,
                    }}
                    className={`border-b border-[var(--border-main)] last:border-b-0 ${
                      isYou
                        ? "bg-[var(--accent-tint)]/40"
                        : idx % 2 === 1
                          ? "bg-[var(--bg-row-alt)]"
                          : ""
                    }`}
                  >
                    <td className="px-4 py-3 font-mono-tabular text-sm font-bold text-[var(--text-secondary)]">
                      {coach.rank}
                    </td>
                    <td className="px-3 py-3">
                      <Link
                        href={`/teams/${coach.teamSlug}`}
                        className="group flex items-center gap-3"
                      >
                        <TeamMedallion slug={coach.logoSlug} teamName={coach.teamName} size={36} />
                        <div>
                          <div className="flex items-center gap-2 text-[15px] font-bold leading-tight text-[var(--text-primary)] group-hover:text-[var(--accent-primary)]">
                            <span>{coach.coachName}</span>
                            {isYou ? <YouBadge /> : null}
                          </div>
                          <div className="mt-0.5 text-xs text-[var(--text-muted)]">
                            {coach.teamName}
                          </div>
                        </div>
                      </Link>
                    </td>
                    <td className="px-3 py-3 text-center text-xs font-semibold text-[var(--text-secondary)]">
                      {coach.conference}
                    </td>
                    <td className="px-3 py-3 text-center font-mono-tabular text-[13px] text-[var(--text-primary)]">
                      {coach.record}
                    </td>
                    <td className="px-3 py-3 text-center font-mono-tabular text-[13px] text-[var(--text-primary)]">
                      {coach.conferenceRecord}
                    </td>
                    <td className="px-3 py-3 text-center font-mono-tabular text-[13px] text-[var(--text-secondary)]">
                      {coach.pointsFor} / {coach.pointsAgainst}
                    </td>
                    <td className="px-3 py-3 text-center font-mono-tabular text-[13px] font-semibold text-[var(--text-primary)]">
                      {coach.apRank ? `#${coach.apRank}` : "NR"}
                    </td>
                    <td className="px-3 py-3 text-center font-mono-tabular text-[13px] font-semibold text-[var(--text-primary)]">
                      {coach.overall ?? "N/A"}
                    </td>
                    <td className="px-3 py-3 text-center font-mono-tabular text-sm font-bold text-[var(--text-primary)]">
                      {coach.elo.toLocaleString("en-US")}
                    </td>
                    <td
                      className="px-4 py-3 text-center font-mono-tabular text-xs font-bold"
                      style={{
                        color:
                          coach.eloDelta > 0
                            ? "var(--status-ready)"
                            : coach.eloDelta < 0
                              ? "var(--status-not)"
                              : "var(--text-muted)",
                      }}
                    >
                      {coach.eloDelta > 0 ? `+${coach.eloDelta}` : coach.eloDelta}
                    </td>
                  </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-main)] px-4 py-2.5 text-[11px] text-[var(--text-muted)]">
          <span>Live data from the Dynasty API and Supabase Elo ledger. Elo ties break by AP rank.</span>
          <span>Deltas update automatically after each rated game</span>
        </div>
      </section>
    </div>
  );
}
