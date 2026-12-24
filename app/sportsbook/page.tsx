import { SiteNav } from "@/components/SiteNav";
import { SportsbookDisclaimer } from "@/components/SportsbookDisclaimer";
import { SportsbookFutures } from "@/components/SportsbookFutures";
import { SportsbookHeader } from "@/components/SportsbookHeader";
import { SportsbookLockFade } from "@/components/SportsbookLockFade";
import { SportsbookPvpBoard } from "@/components/SportsbookPvpBoard";
import { SportsbookSeasonOutlook } from "@/components/SportsbookSeasonOutlook";
import { loadNavMeta } from "@/lib/website/dashboardData";
import { loadSportsbookPageData } from "@/lib/website/sportsbookSources";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Vinny's Betting Board | Chaos Dynasty",
  robots: { index: true },
};

export default async function SportsbookPage(props: {
  searchParams: Promise<{ season?: string | string[] }>;
}) {
  const searchParams = await props.searchParams;
  const [nav, data] = await Promise.all([loadNavMeta(), loadSportsbookPageData(searchParams.season)]);
  const board = data.board;

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <SiteNav weekLabel={nav.weekLabel} syncKind={nav.syncKind} />
      <main className="mx-auto flex w-full max-w-6xl flex-col gap-8 px-4 py-8 sm:px-6">
        <SportsbookHeader data={data} />
        {board ? (
          <>
            <SportsbookPvpBoard lines={board.pvpHeadlineBoard} edgePills={data.edgePills} />
            <SportsbookLockFade board={board} record={data.record} ledger={data.ledger} seasonYear={data.seasonYear} />
            <SportsbookFutures conferences={board.conferenceTitleFutures} national={board.nationalTitleFutures} />
            <SportsbookSeasonOutlook board={board} propsActive={data.propsActive} />
          </>
        ) : (
          <>
            <section className="cd-card p-8 text-center">
              <h2 className="text-lg font-semibold text-[var(--accent-primary)]">
                {data.source === "archive_missing" ? "No Archived Board" : "Board Unavailable"}
              </h2>
              <p className="mt-2 text-sm text-[var(--text-muted)]">
                {data.archiveMessage ?? data.unavailableMessage ?? "Vinny's board is temporarily unavailable"}
              </p>
            </section>
            <SportsbookLockFade
              board={{
                pvpHeadlineBoard: [],
                weeklyLines: [],
                lookaheadLines: [],
                pvpTeamTotals: null,
                playerProps: null,
                nationalTitleFutures: [],
                conferenceTitleFutures: [],
                winTotals: [],
                cfpOutlook: [],
                heismanFutures: [],
                lockOfTheWeek: null,
                fade: null,
                gradedReceipts: [],
                seasonRecord: { ats: data.record.ats, ou: data.record.ou },
              }}
              record={data.record}
              ledger={data.ledger}
              seasonYear={data.seasonYear}
            />
          </>
        )}
        <SportsbookDisclaimer />
      </main>
    </div>
  );
}
