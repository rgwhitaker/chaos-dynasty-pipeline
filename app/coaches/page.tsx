import Link from "next/link";
import { CoachAvatar } from "@/components/CoachAvatar";
import { SiteNav } from "@/components/SiteNav";
import { TeamMedallion } from "@/components/TeamMedallion";
import { loadCoachesIndexData } from "@/lib/coaches/profileData";

export const dynamic = "force-dynamic";

export default async function CoachesPage() {
  const { nav, coaches } = await loadCoachesIndexData();

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <SiteNav weekLabel={nav.weekLabel} syncKind={nav.syncKind} />

      <main className="mx-auto flex w-full max-w-[1440px] flex-col gap-6 px-4 py-6 sm:px-8">
        <div className="flex flex-col gap-1.5 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-[var(--accent-primary)]">
              {nav.leagueName} · Season {nav.seasonYear} · {nav.weekLabel}
            </div>
            <h1 className="font-display mt-1 text-4xl font-black uppercase leading-none tracking-wide text-[var(--text-primary)]">
              Coach Profiles
            </h1>
            <p className="mt-1 max-w-2xl text-sm text-[var(--text-secondary)]">
              Persistent coach identities across schools, dynasties, and CFB versions. Tap any coach for career Elo, head-to-head splits, Record Book plaques, and AI coach avatars.
            </p>
          </div>
          <Link
            href="/hall-of-fame"
            className="inline-flex w-fit items-center gap-1.5 rounded-lg border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-3.5 py-2 text-xs font-bold uppercase tracking-wider text-[var(--accent-primary)] transition hover:opacity-90"
          >
            View Chaos Hall of Fame
          </Link>
        </div>

        <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {coaches.map((coach, idx) => (
            <Link
              key={coach.id}
              href={`/coaches/${coach.slug}`}
              className="cd-card group flex flex-col justify-between gap-4 p-5 transition hover:border-[var(--accent-stroke)]"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <CoachAvatar name={coach.displayName} avatarUrl={coach.avatarUrl} size={60} />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <h2 className="font-display truncate text-2xl font-black uppercase leading-none tracking-wide text-[var(--text-primary)] group-hover:text-[var(--accent-primary)]">
                        {coach.displayName}
                      </h2>
                      {coach.hofCount > 0 ? (
                        <span className="rounded-full border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-1.5 py-0.5 text-[9px] font-extrabold uppercase text-[var(--accent-primary)]">
                          HOF
                        </span>
                      ) : null}
                    </div>
                    {coach.gamertag ? (
                      <div className="mt-1 truncate text-xs text-[var(--text-muted)]">
                        {coach.gamertag}
                      </div>
                    ) : null}
                  </div>
                </div>
                <span className="font-mono-tabular rounded-md border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] font-bold text-[var(--text-secondary)]">
                  #{idx + 1}
                </span>
              </div>

              <div className="cd-elevated flex items-center justify-between gap-2 rounded-xl px-3 py-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <TeamMedallion
                    slug={coach.schoolSlug ?? undefined}
                    teamName={coach.schoolName}
                    size={32}
                  />
                  <div className="min-w-0">
                    <div className="truncate text-sm font-bold text-[var(--text-primary)]">
                      {coach.schoolName}
                    </div>
                    <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      {coach.gameVersion}
                    </div>
                  </div>
                </div>
                <div className="text-right">
                  <div className="font-mono-tabular text-sm font-extrabold text-[var(--accent-primary)]">
                    {coach.currentElo !== null ? coach.currentElo : "1500"}
                  </div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                    Elo
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 border-t border-[var(--border-main)] pt-3 text-center">
                <div>
                  <div className="font-mono-tabular text-sm font-bold text-[var(--text-primary)]">
                    {coach.careerWins}-{coach.careerLosses}
                    {coach.careerTies > 0 ? `-${coach.careerTies}` : ""}
                  </div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                    Career
                  </div>
                </div>
                <div>
                  <div className="font-mono-tabular text-sm font-bold text-[var(--text-primary)]">
                    {coach.seasonWins}-{coach.seasonLosses}
                    {coach.seasonTies > 0 ? `-${coach.seasonTies}` : ""}
                  </div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                    Season
                  </div>
                </div>
                <div>
                  <div className="font-mono-tabular text-sm font-bold text-[var(--text-primary)]">
                    {coach.recordCount}
                  </div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                    Records
                  </div>
                </div>
              </div>
            </Link>
          ))}
        </section>
      </main>
    </div>
  );
}
