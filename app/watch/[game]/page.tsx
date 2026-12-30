import Link from "next/link";
import { notFound } from "next/navigation";
import { SiteNav } from "@/components/SiteNav";
import { WatchRoomClient } from "@/components/WatchRoomClient";
import { loadWatchRoomData } from "@/lib/watchParty/pageData";
import { loadPvpScheduleBadges } from "@/lib/pvpScheduler/view";
import { PvpScheduleBadge } from "@/components/PvpScheduleBadge";

export const dynamic = "force-dynamic";

interface WatchRoomPageProps {
  params: Promise<{ game: string }>;
}

export default async function WatchRoomPage({ params }: WatchRoomPageProps) {
  const { game } = await params;
  if (!/^\d{1,15}$/.test(game)) notFound();
  const data = await loadWatchRoomData(Number(game));
  if (!data) notFound();
  const pvpSchedules = await loadPvpScheduleBadges([data.game.gameKey], data.viewer.discordUserId);
  const pvpSchedule = pvpSchedules.badges[String(data.game.gameKey)];

  const title = data.game.away.coach.coachName + " vs " + data.game.home.coach.coachName;

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <SiteNav weekLabel={data.nav.weekLabel} syncKind={data.nav.syncKind} />
      <main className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-4 py-6 sm:px-8">
        <div className="flex flex-col gap-1.5">
          <Link href="/watch" className="text-xs font-bold uppercase tracking-[0.12em] text-[var(--accent-primary)]">
            Back to Watch
          </Link>
          <div className="text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-[var(--accent-primary)]">
            Watch Party · {data.game.weekLabel} · {data.game.date}
          </div>
          {pvpSchedule ? (
            <PvpScheduleBadge
              status={pvpSchedule.status}
              scheduledAt={pvpSchedule.scheduledAt}
              backupAt={pvpSchedule.backupAt}
              viewerTimeZone={pvpSchedules.viewerTimeZone}
              availabilityHref={pvpSchedule.link}
              played={data.game.played}
            />
          ) : null}
          <h1 className="font-display text-4xl font-black uppercase leading-none tracking-wide text-[var(--text-primary)]">
            {title}
          </h1>
          <p className="max-w-2xl text-sm text-[var(--text-secondary)]">
            {data.game.away.coach.teamName} at {data.game.home.coach.teamName}. Streams, the pregame card, picks and reactions are here. Chat stays in Discord.
          </p>
        </div>
        <WatchRoomClient data={data} />
      </main>
    </div>
  );
}
