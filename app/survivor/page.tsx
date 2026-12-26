import { SiteNav } from "@/components/SiteNav";
import { SurvivorClient } from "@/components/SurvivorClient";
import { getWebSession } from "@/lib/auth/webSession";
import { loadSurvivorPageData } from "@/lib/pickem";

export const dynamic = "force-dynamic";

interface SurvivorPageProps {
  searchParams?: Promise<{ week?: string }>;
}

export default async function SurvivorPage({ searchParams }: SurvivorPageProps) {
  const params = searchParams ? await searchParams : {};
  const requestedWeek =
    params.week && /^\d+$/.test(params.week) ? Number(params.week) : undefined;
  const viewer = await getWebSession();
  const data = await loadSurvivorPageData(viewer.discordUserId, requestedWeek);

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <SiteNav weekLabel={data.nav.weekLabel} syncKind={data.nav.syncKind} />

      <main className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-4 py-6 sm:px-8">
        <div className="flex flex-col gap-1.5">
          <div className="text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-[var(--accent-primary)]">
            {data.nav.leagueName} · Season {data.nav.seasonYear} · {data.nav.weekLabel}
          </div>
          <h1 className="font-display text-4xl font-black uppercase leading-none tracking-wide text-[var(--text-primary)]">
            Chaos Survivor Pool
          </h1>
          <p className="max-w-2xl text-sm text-[var(--text-secondary)]">
            Pick one team to win straight up every week. No reusing a school all season. Survive the chaos or take a strike.
          </p>
        </div>

        <SurvivorClient data={data} />
      </main>
    </div>
  );
}
