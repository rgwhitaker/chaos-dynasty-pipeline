import Link from "next/link";
import { notFound } from "next/navigation";
import { SiteNav } from "@/components/SiteNav";
import { DailyDriveEditionArticle } from "@/components/DailyDriveEdition";
import { getNewsletterEditionStore } from "@/bot/store/newsletterEditionStore";
import { getBlitzRoomStore } from "@/bot/store/blitzRoomStore";
import { loadNewsletterArchiveData } from "@/lib/website/dashboardData";
import { hasSupabaseServiceCredentials } from "@/lib/supabase/service";

export const dynamic = "force-dynamic";

export default async function NewsletterEditionPage({
  params,
}: {
  params: Promise<{ season: string; periodId: string }>;
}) {
  const { season, periodId } = await params;
  const seasonNum = Number(season);
  const periodNum = Number(periodId);
  if (!Number.isInteger(seasonNum) || !Number.isInteger(periodNum)) notFound();

  const data = await loadNewsletterArchiveData();
  const leagueId = data.editions[0]?.leagueId;
  const edition =
    hasSupabaseServiceCredentials() && leagueId !== undefined
      ? await getNewsletterEditionStore().get({ leagueId, season: seasonNum, periodId: periodNum })
      : data.editions.find((e) => e.season === seasonNum && e.periodId === periodNum);
  if (!edition || edition.status !== "published") notFound();

  /* Link to the Blitz Room episode that used this edition as its outline, matched by period. */
  const periodKey = edition.leagueId + ":" + edition.season + ":" + edition.periodId;
  const matchingEpisode = hasSupabaseServiceCredentials()
    ? (
        await getBlitzRoomStore()
          .listDeliveredEpisodeSummaries({ seasonYear: edition.season, limit: 100 })
          .catch(() => [])
      ).find((ep) => ep.periodKey === periodKey && !ep.isDryRun)
    : undefined;

  const index = data.editions.findIndex((e) => e.season === seasonNum && e.periodId === periodNum);
  const newer = index > 0 ? data.editions[index - 1] : undefined;
  const older = index >= 0 ? data.editions[index + 1] : undefined;

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <SiteNav weekLabel={data.nav.weekLabel} syncKind={data.nav.syncKind} />
      <main className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8">
        <nav className="flex flex-wrap items-center justify-between gap-3 text-sm">
          <Link href="/newsletter" className="font-semibold text-[var(--accent-secondary)] hover:underline">
            All editions
          </Link>
          <div className="flex gap-4">
            {older ? (
              <Link href={`/newsletter/${older.season}/${older.periodId}`} className="text-[var(--accent-secondary)] hover:underline">
                Previous edition
              </Link>
            ) : null}
            {newer ? (
              <Link href={`/newsletter/${newer.season}/${newer.periodId}`} className="text-[var(--accent-secondary)] hover:underline">
                Newer edition
              </Link>
            ) : null}
          </div>
        </nav>
        {matchingEpisode ? (
          <p className="text-sm text-[var(--text-secondary)]">
            This edition is the outline for the Blitz Room episode:{" "}
            <Link
              href={"/blitz-room?season=" + matchingEpisode.seasonYear + "#episode-" + matchingEpisode.id}
              className="font-semibold text-[var(--accent-secondary)] hover:underline"
            >
              Listen to {matchingEpisode.weekLabel}
            </Link>
          </p>
        ) : null}
        <DailyDriveEditionArticle edition={edition} />
      </main>
    </div>
  );
}
