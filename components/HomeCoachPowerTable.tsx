"use client";

import Link from "next/link";
import type { CoachPowerRow } from "@/lib/website/dashboardData";
import { StatusPill } from "./StatusPill";
import { TeamMedallion } from "./TeamMedallion";
import { isViewerTeam, useViewerCoach, YouBadge } from "./ViewerCoachProvider";

export function HomeCoachPowerTable({ coaches }: { coaches: CoachPowerRow[] }) {
  const viewer = useViewerCoach();

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[620px] border-collapse text-left">
        <thead>
          <tr className="border-y border-[var(--border-main)] text-[10px] font-bold uppercase tracking-[0.1em] text-[var(--text-muted)]">
            <th className="w-10 px-3 py-2">#</th>
            <th className="px-3 py-2">Coach / Team</th>
            <th className="px-2 py-2 text-center">AP</th>
            <th className="px-2 py-2 text-center">OVR</th>
            <th className="px-2 py-2 text-right">Elo</th>
            <th className="px-2 py-2 text-right">Delta</th>
            <th className="px-2 py-2 text-center">W-L</th>
            <th className="px-3 py-2 text-right">Status</th>
          </tr>
        </thead>
        <tbody>
          {coaches.length === 0 ? (
            <tr>
              <td
                colSpan={8}
                className="px-6 py-10 text-center text-sm text-[var(--text-muted)]"
              >
                Live Dynasty member data is temporarily unavailable. Refresh shortly.
              </td>
            </tr>
          ) : (
            coaches.map((coach, idx) => {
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
                      : idx === 0
                        ? "bg-[var(--bg-elevated)]"
                        : ""
                  }`}
                >
                  <td
                    className="px-3 py-3 font-mono-tabular text-[13px] font-bold"
                    style={{
                      color: idx === 0 || isYou ? "var(--accent-primary)" : "var(--text-muted)",
                    }}
                  >
                    {coach.rank}
                  </td>
                  <td className="px-3 py-2.5">
                    <Link
                      href={`/teams/${coach.teamSlug}`}
                      className="group flex items-center gap-3"
                    >
                      <TeamMedallion
                        slug={coach.logoSlug}
                        teamName={coach.teamName}
                        size={38}
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-[15px] font-bold leading-tight text-[var(--text-primary)] group-hover:text-[var(--accent-primary)]">
                          <span>{coach.coachName}</span>
                          {isYou ? <YouBadge /> : null}
                        </div>
                        <div className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">
                          {coach.teamName} · {coach.conference}
                        </div>
                      </div>
                    </Link>
                  </td>
                  <td className="px-2 py-2.5 text-center font-mono-tabular text-[12.5px] font-semibold text-[var(--text-primary)]">
                    {coach.apRank ? `#${coach.apRank}` : "NR"}
                  </td>
                  <td className="px-2 py-2.5 text-center font-mono-tabular text-[12.5px] font-semibold text-[var(--text-primary)]">
                    {coach.overall ?? "N/A"}
                  </td>
                  <td className="px-2 py-2.5 text-right font-mono-tabular text-sm font-bold text-[var(--text-primary)]">
                    {coach.elo.toLocaleString("en-US")}
                  </td>
                  <td
                    className="px-2 py-2.5 text-right font-mono-tabular text-xs font-semibold"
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
                  <td className="px-2 py-2.5 text-center font-mono-tabular text-[12.5px] text-[var(--text-secondary)]">
                    {coach.record}
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    <StatusPill status={coach.readyStatus} />
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}
