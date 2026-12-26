import Link from "next/link";
import { SiteNav } from "@/components/SiteNav";
import { loadRivalriesPageData } from "@/lib/rivalries/service";
import type { RivalryView } from "@/lib/rivalries/compute";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Rivalries | Chaos Dynasty",
};

function CoachLine({ rivalry }: { rivalry: RivalryView }) {
  const [a, b] = rivalry.coaches;
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-[var(--text-secondary)]">
      <Link href={"/coaches/" + a.slug} className="font-bold text-[var(--text-primary)] hover:text-[var(--accent-primary)]">
        {a.displayName}
      </Link>
      <span className="text-xs text-[var(--text-muted)]">{a.teamName}</span>
      <span className="text-xs font-bold uppercase text-[var(--text-muted)]">vs</span>
      <Link href={"/coaches/" + b.slug} className="font-bold text-[var(--text-primary)] hover:text-[var(--accent-primary)]">
        {b.displayName}
      </Link>
      <span className="text-xs text-[var(--text-muted)]">{b.teamName}</span>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-2">
      <dt className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">{label}</dt>
      <dd className="mt-0.5 text-sm font-bold text-[var(--text-primary)]">{value}</dd>
    </div>
  );
}

function RivalryCard({ rivalry }: { rivalry: RivalryView }) {
  const [a, b] = rivalry.coaches;
  const played = rivalry.meetings > 0;
  return (
    <article id={rivalry.key.replace(":", "-")} className="cd-card flex flex-col gap-3 p-4">
      <div className="flex flex-col gap-1">
        <h2 className="font-display text-2xl font-black uppercase leading-tight tracking-wide text-[var(--text-primary)]">
          {rivalry.rivalryName}
        </h2>
        <CoachLine rivalry={rivalry} />
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-3 py-2">
        <span aria-hidden="true" className="text-lg">🏆</span>
        <div className="min-w-0">
          <div className="text-sm font-extrabold text-[var(--accent-primary)]">{rivalry.trophyName}</div>
          <div className="text-xs text-[var(--text-secondary)]">
            {rivalry.trophyHolderName ? "Held by " + rivalry.trophyHolderName + ". " : ""}
            {rivalry.trophyNote}
          </div>
        </div>
      </div>

      {rivalry.nextMeeting ? (
        <div className="rounded-lg border border-[var(--border-main)] px-3 py-2 text-sm text-[var(--text-primary)]">
          <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--accent-secondary)]">Next meeting </span>
          <span className="font-bold">{rivalry.nextMeeting.weekLabel}</span>
          <span className="text-[var(--text-secondary)]">: {rivalry.nextMeeting.matchup}</span>
        </div>
      ) : null}

      {played ? (
        <dl className="grid grid-cols-2 gap-2">
          <Stat label={"Series (" + a.displayName + " first)"} value={rivalry.seriesRecord} />
          <Stat label="Streak" value={rivalry.streakText} />
          <Stat
            label="Last meeting"
            value={
              rivalry.lastMeeting
                ? rivalry.lastMeeting.scoreLine + " (" + rivalry.lastMeeting.weekLabel + ")"
                : "None yet"
            }
          />
          <Stat
            label="Biggest win"
            value={
              rivalry.biggestWin
                ? rivalry.biggestWin.winnerName + " by " + rivalry.biggestWin.margin + " (" + rivalry.biggestWin.scoreLine + ")"
                : "None yet"
            }
          />
        </dl>
      ) : (
        <p className="text-sm text-[var(--text-muted)]">
          {a.displayName} and {b.displayName} have not met yet.
          {rivalry.nextMeeting ? " Their first meeting is set for " + rivalry.nextMeeting.weekLabel + "." : " No meeting is scheduled yet."}
        </p>
      )}
    </article>
  );
}

export default async function RivalriesPage({
  searchParams,
}: {
  searchParams: Promise<{ coach?: string | string[] }>;
}) {
  const params = await searchParams;
  const data = await loadRivalriesPageData();
  const rawCoach = Array.isArray(params.coach) ? params.coach[0] : params.coach;
  const coachSlug = rawCoach?.trim().toLowerCase() ?? "";
  const selected = data.coaches.find((c) => c.slug.toLowerCase() === coachSlug);
  const rivalries = selected
    ? data.rivalries.filter((r) => r.coaches.some((c) => c.slug.toLowerCase() === coachSlug))
    : data.rivalries;
  const playedCount = data.rivalries.filter((r) => r.meetings > 0).length;

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <SiteNav weekLabel={data.nav.weekLabel} syncKind={data.nav.syncKind} />
      <main className="mx-auto flex w-full max-w-[1200px] flex-col gap-5 px-4 py-6 sm:px-8">
        <div className="flex flex-col gap-1.5">
          <div className="text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-[var(--accent-primary)]">
            {data.nav.leagueName} · {data.nav.weekLabel}
          </div>
          <h1 className="font-display text-4xl font-black uppercase leading-none tracking-wide text-[var(--text-primary)]">
            Rivalries
          </h1>
          <p className="max-w-2xl text-sm text-[var(--text-secondary)]">
            Every pair of coaches is a rivalry with its own trophy. The winner of the latest meeting holds the trophy
            until the next one. {playedCount} of {data.rivalries.length} rivalries have been played.
          </p>
        </div>

        <nav aria-label="Filter by coach" className="flex gap-1.5 overflow-x-auto pb-1">
          <Link
            href="/rivalries"
            className={
              "whitespace-nowrap rounded-full border px-3 py-1 text-xs font-bold " +
              (!selected
                ? "border-[var(--accent-stroke)] bg-[var(--accent-tint)] text-[var(--accent-primary)]"
                : "border-[var(--border-main)] text-[var(--text-secondary)]")
            }
          >
            All coaches
          </Link>
          {data.coaches.map((c) => (
            <Link
              key={c.slug}
              href={"/rivalries?coach=" + encodeURIComponent(c.slug)}
              className={
                "whitespace-nowrap rounded-full border px-3 py-1 text-xs font-bold " +
                (selected?.slug === c.slug
                  ? "border-[var(--accent-stroke)] bg-[var(--accent-tint)] text-[var(--accent-primary)]"
                  : "border-[var(--border-main)] text-[var(--text-secondary)]")
              }
            >
              {c.displayName}
            </Link>
          ))}
        </nav>

        {rivalries.length === 0 ? (
          <section className="cd-card p-6 text-center text-sm text-[var(--text-muted)]">No rivalries to show yet.</section>
        ) : (
          <section className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {rivalries.map((r) => (
              <RivalryCard key={r.key} rivalry={r} />
            ))}
          </section>
        )}
      </main>
    </div>
  );
}
