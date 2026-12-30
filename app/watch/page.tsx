import { SiteNav } from "@/components/SiteNav";
import { WatchClient } from "@/components/WatchClient";
import { loadWatchPageData } from "@/lib/watchParty/pageData";
import { loadPvpScheduleBadges } from "@/lib/pvpScheduler/view";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Watch | Chaos Dynasty",
};

export default async function WatchPage() {
  const data = await loadWatchPageData();
  const pvpSchedules = await loadPvpScheduleBadges(
    [...data.slate, ...data.upcoming, ...data.recentResults].map((game) => game.gameKey),
    data.viewer.discordUserId,
  );

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <SiteNav weekLabel={data.nav.weekLabel} syncKind={data.nav.syncKind} />
      <main className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-4 py-6 sm:px-8">
        <div className="flex flex-col gap-1.5">
          <div className="text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-[var(--accent-primary)]">
            {data.nav.leagueName} · Season {data.nav.seasonYear} · {data.nav.weekLabel}
          </div>
          <h1 className="font-display text-4xl font-black uppercase leading-none tracking-wide text-[var(--text-primary)]">
            Watch PvP Streams
          </h1>
          <p className="max-w-2xl text-sm text-[var(--text-secondary)]">
            Watch coach versus coach games right here. See who is live, check this week&apos;s PvP slate, and open a Watch Party for any game.
          </p>
        </div>
        <WatchClient data={data} pvpSchedules={pvpSchedules} />
      </main>
    </div>
  );
}
