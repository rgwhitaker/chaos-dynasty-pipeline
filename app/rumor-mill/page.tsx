import { RumorMillClient } from "@/components/RumorMillClient";
import { SiteNav } from "@/components/SiteNav";
import { loadRumorMillData } from "@/lib/website/rumorMillData";

export const dynamic = "force-dynamic";

interface RumorMillPageProps {
  searchParams?: Promise<{ period?: string }>;
}

export default async function RumorMillPage({ searchParams }: RumorMillPageProps) {
  const params = searchParams ? await searchParams : {};
  const data = await loadRumorMillData(params.period);

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <SiteNav weekLabel={data.nav.weekLabel} syncKind={data.nav.syncKind} />

      <main className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-4 py-6 sm:px-8">
        <div className="flex flex-col gap-1.5">
          <div className="text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-[var(--accent-primary)]">
            {data.nav.leagueName} · Season {data.nav.seasonYear} · {data.nav.weekLabel}
          </div>
          <h1 className="font-display text-4xl font-black uppercase leading-none tracking-wide text-[var(--text-primary)]">
            Chaos Rumor Mill
          </h1>
          <p className="max-w-2xl text-sm text-[var(--text-secondary)]">
            Recruiting trail whispers, uneasy camps, and rising tension around the league&apos;s seven programs.
          </p>
        </div>

        <RumorMillClient
          periods={data.periods}
          activePeriodKey={data.activePeriodKey}
          rumors={data.rumors}
        />
      </main>
    </div>
  );
}
