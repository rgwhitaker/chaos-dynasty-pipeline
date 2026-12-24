import { RosterProgramCards } from "@/components/RosterProgramCards";
import { RostersClient } from "@/components/RostersClient";
import { SiteNav } from "@/components/SiteNav";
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

        <RosterProgramCards coaches={sortedByOvr} />

        <RostersClient players={players} synced={synced} />
      </main>
    </div>
  );
}
