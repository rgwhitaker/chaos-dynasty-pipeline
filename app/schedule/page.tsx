import { deriveHolidayName } from "@/lib/holidays";
import { ScheduleClient } from "@/components/ScheduleClient";
import { SiteNav } from "@/components/SiteNav";
import { loadScheduleData } from "@/lib/website/dashboardData";
import { getWebSession } from "@/lib/auth/webSession";
import { loadPvpScheduleBadges } from "@/lib/pvpScheduler/view";
import { resolveScheduleDefaultWeek } from "@/lib/website/scheduleWeekDefault";
import { UpcomingDeadlines } from "@/components/UpcomingDeadlines";
import { projectDeadlines, type ProjectedDeadline } from "@/lib/deadlineProjection";
import { getReadyStore } from "@/bot/store/readyStore";
import { hasSupabaseServiceCredentials } from "@/lib/supabase/service";

export const dynamic = "force-dynamic";

interface SchedulePageProps {
  searchParams?: Promise<{ week?: string | string[] }>;
}

export default async function SchedulePage({ searchParams }: SchedulePageProps) {
  const params = searchParams ? await searchParams : {};
  const data = await loadScheduleData();
  const keys = data.games.filter((game) => game.isUserVsUser).map((game) => game.key);
  const viewer = keys.length ? await getWebSession() : null;
  const pvpSchedules = await loadPvpScheduleBadges(keys, viewer?.discordUserId);
  const { nav, games, weeks, synced } = data;
  let upcoming: ProjectedDeadline[] = [];
  if (hasSupabaseServiceCredentials()) {
    try {
      const weekState = await getReadyStore().getWeekState();
      upcoming = projectDeadlines({
        fromWeekIndex: weekState.weekNumber,
        currentStartIso: weekState.advancedAt,
        currentDeadlineIso: weekState.deadline,
        currentHolidays: deriveHolidayName(weekState)?.split(", ") ?? [],
      });
    } catch {
      upcoming = [];
    }
  }

  const initialWeek = resolveScheduleDefaultWeek({
    weeks,
    currentWeekLabel: nav.weekLabel,
    requestedWeek: params.week,
  });

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <SiteNav weekLabel={nav.weekLabel} syncKind={nav.syncKind} />

      <main className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-4 py-6 sm:px-8">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <div className="text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-[var(--accent-primary)]">
              {nav.leagueName} · Season {nav.seasonYear} · {nav.weekLabel}
            </div>
            <h1 className="font-display mt-1 text-4xl font-black uppercase leading-none tracking-wide text-[var(--text-primary)]">
              Schedule &amp; Matchups
            </h1>
          </div>
          <span className="text-xs text-[var(--text-muted)]">
            {synced
              ? `${games.length} coach games loaded`
              : "Schedule feed: awaiting first weekly deep sync after the first weekly advance"}
          </span>
        </div>

        <UpcomingDeadlines rows={upcoming} />

        <ScheduleClient games={games} weeks={weeks} synced={synced} initialWeek={initialWeek} pvpSchedules={pvpSchedules} />
      </main>
    </div>
  );
}
