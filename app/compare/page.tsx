import { CompareClient } from "@/components/CompareClient";
import { SiteNav } from "@/components/SiteNav";
import { loadCompareData } from "@/lib/website/dashboardData";

export const dynamic = "force-dynamic";

export default async function ComparePage(props: {
  searchParams: Promise<{ a?: string; b?: string }>;
}) {
  const searchParams = await props.searchParams;
  const data = await loadCompareData();

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <SiteNav weekLabel={data.nav.weekLabel} syncKind={data.nav.syncKind} />

      <main className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-4 py-6 sm:px-8">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <div className="text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-[var(--accent-primary)]">
              {data.nav.leagueName} · Season {data.nav.seasonYear} · {data.nav.weekLabel}
            </div>
            <h1 className="font-display mt-1 text-4xl font-black uppercase leading-none tracking-wide text-[var(--text-primary)]">
              Head-to-Head Comparator
            </h1>
          </div>
          <span className="text-xs text-[var(--text-muted)]">
            {data.totalMeetings > 0
              ? `${data.totalMeetings} completed coach-vs-coach games tracked`
              : "Shareable matchup links update in the URL bar"}
          </span>
        </div>

        <CompareClient
          coaches={data.coaches}
          matrix={data.matrix}
          initialA={searchParams.a}
          initialB={searchParams.b}
        />
      </main>
    </div>
  );
}
