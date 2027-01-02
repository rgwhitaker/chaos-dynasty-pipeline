"use client";

import Link from "next/link";
import type { CoachPowerRow, MyTeamScheduleGame } from "@/lib/website/dashboardData";
import { StatusPill } from "./StatusPill";
import { TeamMedallion } from "./TeamMedallion";
import { isViewerTeam, useViewerCoach } from "./ViewerCoachProvider";

export interface MyTeamStripProps {
  weekLabel: string;
  coaches: CoachPowerRow[];
  scheduleGames: MyTeamScheduleGame[];
}

export function MyTeamStrip({ weekLabel, coaches, scheduleGames }: MyTeamStripProps) {
  const viewer = useViewerCoach();

  if (!viewer.configured || !viewer.signedIn) {
    return null;
  }

  const matchedCoach = coaches.find((coach) =>
    isViewerTeam(viewer, {
      teamKey: coach.teamKey,
      teamSlug: coach.teamSlug,
      teamName: coach.teamName,
    }),
  );

  if (!viewer.teamKey || !viewer.teamSlug || !matchedCoach) {
    return (
      <section className="cd-card border-l-[3px] border-l-[var(--accent-stroke)] px-4 py-3 text-xs font-medium text-[var(--text-secondary)]">
        Your Discord account is not linked to a coach in this dynasty.
      </section>
    );
  }

  // Only the current week counts, so a bye week shows "Bye" instead of a later opponent.
  const normalizeWeek = (label: string) => label.trim().toLowerCase().replace(/\s+/g, " ");
  const currentWeek = normalizeWeek(weekLabel);
  const teamName = matchedCoach.teamName.toLowerCase();
  const matchup = scheduleGames.find(
    (g) =>
      normalizeWeek(g.weekLabel) === currentWeek &&
      (g.homeTeam.toLowerCase() === teamName || g.awayTeam.toLowerCase() === teamName),
  );

  let matchupText = "Bye";
  if (matchup) {
    const isHome = matchup.homeTeam.toLowerCase() === matchedCoach.teamName.toLowerCase();
    matchupText = isHome ? `vs ${matchup.awayTeam}` : `at ${matchup.homeTeam}`;
  }

  return (
    <section
      aria-label="My Team quick jump"
      className="cd-card flex flex-wrap items-center justify-between gap-4 border-l-[4px] border-l-[var(--accent-stroke)] bg-[var(--accent-tint)]/35 px-4 py-3"
    >
      <div className="flex items-center gap-3">
        <TeamMedallion
          slug={matchedCoach.logoSlug}
          teamName={matchedCoach.teamName}
          size={40}
        />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-extrabold text-[var(--text-primary)]">
              {matchedCoach.teamName}
            </span>
            <span className="text-xs font-semibold text-[var(--text-secondary)]">
              {viewer.displayName ?? matchedCoach.coachName}
            </span>
            <StatusPill status={matchedCoach.readyStatus} />
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
            <span className="font-semibold text-[var(--accent-primary)]">{weekLabel}</span>
            <span>·</span>
            <span>Next matchup: {matchupText}</span>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Link
          href={`/teams/${matchedCoach.teamSlug}`}
          className="rounded-lg border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-3 py-1.5 text-xs font-bold text-[var(--accent-primary)] transition hover:opacity-90"
        >
          My Roster
        </Link>
        <Link
          href="/depth-chart"
          className="rounded-lg border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-3 py-1.5 text-xs font-bold text-[var(--accent-primary)] transition hover:opacity-90"
        >
          My Depth Chart
        </Link>
        <Link
          href="/sportsbook"
          className="rounded-lg border border-[var(--border-main)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-bold text-[var(--text-primary)] transition hover:border-[var(--accent-stroke)]"
        >
          My Line
        </Link>
        <Link
          href="/history"
          className="rounded-lg border border-[var(--border-main)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-bold text-[var(--text-primary)] transition hover:border-[var(--accent-stroke)]"
        >
          My History
        </Link>
      </div>
    </section>
  );
}
