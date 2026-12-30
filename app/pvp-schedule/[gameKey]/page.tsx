import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PvpAvailabilityGrid } from "@/components/PvpAvailabilityGrid";
import { SiteNav } from "@/components/SiteNav";
import { getWebSession } from "@/lib/auth/webSession";
import { getPvpContext } from "@/lib/pvpScheduler/context";
import { isSyncViewer, parsePvpGameKey } from "@/lib/pvpScheduler/http";
import { buildGridView } from "@/lib/pvpScheduler/view";
import { loadNavMeta } from "@/lib/website/dashboardData";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "PvP Schedule | Chaos Dynasty",
  robots: { index: false, follow: false },
};

export default async function PvpSchedulePage({ params }: { params: Promise<{ gameKey: string }> }) {
  const { gameKey: raw } = await params;
  const gameKey = parsePvpGameKey(raw);
  if (!gameKey) notFound();
  const ctx = getPvpContext();
  const row = await ctx.store.get(gameKey);
  if (!row || row.dynasty_id !== ctx.dynastyId()) notFound();
  const [viewer, nav] = await Promise.all([getWebSession(), loadNavMeta()]);
  let viewerId = viewer.signedIn ? viewer.discordUserId : null;
  if (viewerId && (await isSyncViewer(viewer))) viewerId = null;
  const view = await buildGridView(ctx, row, viewerId);

  return (
    <div className="min-h-screen overflow-x-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <SiteNav weekLabel={nav.weekLabel} syncKind={nav.syncKind} />
      <main className="mx-auto w-full max-w-[1440px] px-4 py-6 sm:px-8">
        <PvpAvailabilityGrid initial={view} />
      </main>
    </div>
  );
}
