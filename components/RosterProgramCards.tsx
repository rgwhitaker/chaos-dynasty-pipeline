"use client";

import Link from "next/link";
import type { CoachPowerRow } from "@/lib/website/dashboardData";
import { TeamMedallion } from "./TeamMedallion";
import { isViewerTeam, useViewerCoach, YouBadge } from "./ViewerCoachProvider";

export function RosterProgramCards({ coaches }: { coaches: CoachPowerRow[] }) {
  const viewer = useViewerCoach();

  return (
    <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
      {coaches.map((coach) => {
        const isYou = isViewerTeam(viewer, {
          teamKey: coach.teamKey,
          teamSlug: coach.teamSlug,
          teamName: coach.teamName,
        });
        return (
          <Link
            key={coach.memberUserId}
            href={`/teams/${coach.teamSlug}`}
            style={{
              borderTop: `3px solid ${coach.accentColor}`,
              borderLeft: isYou ? "4px solid var(--accent-stroke)" : undefined,
            }}
            className={`cd-card flex flex-col gap-3 p-4 transition hover:border-[var(--accent-stroke)] ${
              isYou ? "bg-[var(--accent-tint)]/35" : ""
            }`}
          >
            <div className="flex items-center gap-2.5">
              <TeamMedallion slug={coach.logoSlug} teamName={coach.teamName} size={36} />
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-sm font-bold text-[var(--text-primary)]">
                    {coach.coachName}
                  </span>
                  {isYou ? <YouBadge /> : null}
                </div>
                <div className="truncate text-[11px] text-[var(--text-muted)]">
                  {coach.teamName}
                </div>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-1.5 text-center">
              <div className="cd-elevated rounded-lg py-1.5">
                <div className="text-[9.5px] font-bold uppercase text-[var(--text-muted)]">OVR</div>
                <div className="font-mono-tabular text-sm font-bold text-[var(--accent-primary)]">
                  {coach.overall ?? "N/A"}
                </div>
              </div>
              <div className="cd-elevated rounded-lg py-1.5">
                <div className="text-[9.5px] font-bold uppercase text-[var(--text-muted)]">OFF</div>
                <div className="font-mono-tabular text-sm font-bold text-[var(--text-primary)]">
                  {coach.offense ?? "N/A"}
                </div>
              </div>
              <div className="cd-elevated rounded-lg py-1.5">
                <div className="text-[9.5px] font-bold uppercase text-[var(--text-muted)]">DEF</div>
                <div className="font-mono-tabular text-sm font-bold text-[var(--text-primary)]">
                  {coach.defense ?? "N/A"}
                </div>
              </div>
            </div>
          </Link>
        );
      })}
    </section>
  );
}
