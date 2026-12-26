import { CoachesPollClient } from "@/components/CoachesPollClient";
import { SiteNav } from "@/components/SiteNav";
import { getWebSession } from "@/lib/auth/webSession";
import { loadCoachesPollPageData } from "@/lib/coachesPoll/service";

export const dynamic = "force-dynamic";

interface CoachesPollPageProps {
  searchParams?: Promise<{ week?: string }>;
}

export default async function CoachesPollPage({ searchParams }: CoachesPollPageProps) {
  const params = searchParams ? await searchParams : {};
  const requestedWeek =
    params.week && /^\d+$/.test(params.week) ? Number(params.week) : undefined;
  const viewer = await getWebSession();
  const data = await loadCoachesPollPageData(viewer.discordUserId, requestedWeek);

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <SiteNav weekLabel={data.nav.weekLabel} syncKind={data.nav.syncKind} />

      <main className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-4 py-6 sm:px-8">
        <div className="flex flex-col gap-1.5">
          <div className="text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-[var(--accent-primary)]">
            {data.nav.leagueName} · Season {data.nav.seasonYear} · {data.activeWeekLabel}
          </div>
          <h1 className="font-display text-4xl font-black uppercase leading-none tracking-wide text-[var(--text-primary)]">
            Chaos Coaches Poll
          </h1>
          <p className="max-w-2xl text-sm text-[var(--text-secondary)]">
            Every week our coaches rank their top 10. First place earns 10 points down to 1 point for tenth, and the combined ballots make the consensus poll.
          </p>
        </div>

        <CoachesPollClient data={data} />
      </main>
    </div>
  );
}
