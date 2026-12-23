import { RecordsClient } from "@/components/RecordsClient";
import { SiteNav } from "@/components/SiteNav";
import { loadRecordsData } from "@/lib/website/dashboardData";

export const dynamic = "force-dynamic";

export default async function RecordsPage() {
  const data = await loadRecordsData();
  const { nav, records, recentEvents } = data;

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <SiteNav weekLabel={nav.weekLabel} syncKind={nav.syncKind} />

      <main className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-4 py-6 sm:px-8">
        <div>
          <div className="text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-[var(--accent-primary)]">
            {nav.leagueName} · Season {nav.seasonYear} · {nav.weekLabel}
          </div>
          <h1 className="font-display mt-1 text-4xl font-black uppercase leading-none tracking-wide text-[var(--text-primary)]">
            League Record Book
          </h1>
        </div>

        <RecordsClient records={records} />

        {recentEvents.length > 0 ? (
          <section className="cd-card flex flex-col gap-3 p-5">
            <h2 className="font-display text-xl font-extrabold uppercase tracking-wider text-[var(--text-primary)]">
              Recent Record Activity
            </h2>
            <div className="flex flex-col gap-2">
              {recentEvents.map((ev) => (
                <div
                  key={ev.id}
                  className="cd-elevated flex flex-wrap items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-sm"
                >
                  <div>
                    <span className="font-bold text-[var(--text-primary)]">{ev.recordKey}</span>{" "}
                    <span className="text-[var(--text-secondary)]">
                      {ev.eventKind}: {ev.newDisplayValue} ({ev.holderTeamName ?? ev.holderUserName})
                    </span>
                  </div>
                  <span className="text-xs text-[var(--text-muted)]">
                    Season {ev.season} · {ev.weekLabel}
                  </span>
                </div>
              ))}
            </div>
          </section>
        ) : null}
      </main>
    </div>
  );
}
