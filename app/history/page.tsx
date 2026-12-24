import { HistoryCoachRecords } from "@/components/HistoryCoachRecords";
import { HistoryChampions } from "@/components/HistoryChampions";
import { HistoryEloChart } from "@/components/HistoryEloChart";
import { HistoryOverview } from "@/components/HistoryOverview";
import { HistoryRivalries } from "@/components/HistoryRivalries";
import { HistoryTabs } from "@/components/HistoryTabs";
import { SiteNav } from "@/components/SiteNav";
import { loadHistoryData } from "@/lib/website/historyData";
import {
  DATA_UNAVAILABLE_NOTE,
  DAY_ONE_RECORDS_NOTE,
  type QueryValue,
} from "@/lib/website/historyHelpers";

export const dynamic = "force-dynamic";

export default async function HistoryPage(props: {
  searchParams: Promise<{ tab?: QueryValue; season?: QueryValue }>;
}) {
  const searchParams = await props.searchParams;
  const data = await loadHistoryData({ tab: searchParams.tab, season: searchParams.season });
  const { nav, tab, scope } = data;
  const recordsNote = data.completedGameCount === 0 ? DAY_ONE_RECORDS_NOTE : undefined;

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <SiteNav weekLabel={nav.weekLabel} syncKind={nav.syncKind} />

      <main className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-4 py-6 sm:px-8">
        <div>
          <div className="text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-[var(--accent-primary)]">
            {nav.leagueName} · Season {nav.seasonYear} · {nav.weekLabel}
          </div>
          <h1 className="font-display mt-1 text-4xl font-black uppercase leading-none tracking-wide text-[var(--text-primary)]">
            History &amp; Analytics
          </h1>
        </div>

        <HistoryTabs
          tab={tab}
          scopeParam={scope.scopeParam}
          seasonOptions={data.seasonOptions}
          isAllTime={scope.isAllTime}
        />

        {scope.warning ? (
          <p role="status" className="rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-secondary)]">
            {scope.warning}
          </p>
        ) : null}
        {data.dataUnavailable ? (
          <p role="status" className="rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-muted)]">
            {DATA_UNAVAILABLE_NOTE}
          </p>
        ) : null}

        {tab === "overview" ? (
          <HistoryOverview
            records={data.records}
            eloSeries={data.eloSeries}
            champions={data.champions}
            archivedSeasonCount={data.archivedSeasonCount}
            matrix={data.matrix}
            upcoming={data.upcoming}
            scopeParam={scope.scopeParam}
          />
        ) : null}

        {tab === "records" ? <HistoryCoachRecords rows={data.records} note={recordsNote} /> : null}

        {tab === "elo" ? (
          <section className="cd-card flex flex-col gap-3 p-4 sm:p-5" aria-labelledby="history-elo-heading">
            <h2 id="history-elo-heading" className="font-display text-2xl font-extrabold uppercase tracking-wider text-[var(--text-primary)]">
              Multi-Season Elo Trends
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Ratings carry over unchanged between seasons. Coaches who did not play in a week hold their last rating.
            </p>
            <HistoryEloChart series={data.eloSeries} />
          </section>
        ) : null}

        {tab === "champions" ? (
          <HistoryChampions cards={data.champions} archivedSeasonCount={data.archivedSeasonCount} />
        ) : null}

        {tab === "rivalries" ? (
          <HistoryRivalries matrix={data.matrix} log={data.rivalryLog} upcoming={data.upcoming} />
        ) : null}
      </main>
    </div>
  );
}
