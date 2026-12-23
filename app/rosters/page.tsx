import Link from "next/link";
import { RostersClient } from "@/components/RostersClient";
import { SiteNav } from "@/components/SiteNav";
import { TeamMedallion } from "@/components/TeamMedallion";
import { loadRostersData } from "@/lib/website/dashboardData";

export const dynamic = "force-dynamic";

export default async function RostersPage() {
  const data = await loadRostersData();
  const { nav, coaches, players, synced } = data;

  const sortedByOvr = [...coaches].sort((a, b) => (b.overall ?? 0) - (a.overall ?? 0));

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <SiteNav weekLabel={nav.weekLabel} syncKind={nav.syncKind} />

      <main className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-4 py-6 sm:px-8">
        <div>
          <div className="text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-[var(--accent-primary)]">
            {nav.leagueName} · Season {nav.seasonYear} · {nav.weekLabel}
          </div>
          <h1 className="font-display mt-1 text-4xl font-black uppercase leading-none tracking-wide text-[var(--text-primary)]">
            Rosters &amp; Program Talent
          </h1>
        </div>

        {/* 7-Program OVR / OFF / DEF Comparison Cards */}
        <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
          {sortedByOvr.map((coach) => (
            <Link
              key={coach.memberUserId}
              href={`/teams/${coach.teamSlug}`}
              style={{ borderTop: `3px solid ${coach.accentColor}` }}
              className="cd-card flex flex-col gap-3 p-4 transition hover:border-[var(--accent-stroke)]"
            >
              <div className="flex items-center gap-2.5">
                <TeamMedallion slug={coach.logoSlug} teamName={coach.teamName} size={36} />
                <div className="min-w-0">
                  <div className="truncate text-sm font-bold text-[var(--text-primary)]">
                    {coach.coachName}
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
          ))}
        </section>

        <RostersClient players={players} synced={synced} />
      </main>
    </div>
  );
}
