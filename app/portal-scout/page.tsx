import type { Metadata } from "next";
import { SiteNav } from "@/components/SiteNav";
import { PortalScoutClient } from "@/components/portalScout/PortalScoutClient";
import { getWebSession } from "@/lib/auth/webSession";
import { isEligibleMemberCoach, loadPortalScoutBoard } from "@/lib/portalScout";
import { loadNavMeta } from "@/lib/website/dashboardData";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Portal Scout | Chaos Dynasty",
  description:
    "Search transfer portal targets, compare players side by side, check NIL value and school fit, and get Grok AI scouting picks.",
};

export default async function PortalScoutPage() {
  const [nav, viewer] = await Promise.all([loadNavMeta(), getWebSession()]);
  const isMemberCoach = isEligibleMemberCoach(viewer);

  const initialBoard = await loadPortalScoutBoard({
    upsideWeight: 50,
    viewer: {
      signedIn: viewer.signedIn,
      isMemberCoach,
      coach:
        isMemberCoach && viewer.discordUserId && viewer.teamKey
          ? {
              discordUserId: viewer.discordUserId,
              teamKey: viewer.teamKey,
              displayName: viewer.displayName ?? "Coach",
              teamName: viewer.teamName ?? `Team ${viewer.teamKey}`,
              teamSlug: viewer.teamSlug,
              logoSlug: viewer.logoSlug,
            }
          : null,
    },
  });

  return (
    <div className="min-h-screen overflow-x-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <SiteNav weekLabel={nav.weekLabel} syncKind={nav.syncKind} />
      <main className="mx-auto flex w-full max-w-[1440px] flex-col gap-6 px-4 py-6 sm:px-8">
        <PortalScoutClient initialBoard={initialBoard} />
      </main>
    </div>
  );
}
