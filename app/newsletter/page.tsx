import { SiteNav } from "@/components/SiteNav";
import { formatEtTimestamp, loadNewsletterArchiveData } from "@/lib/website/dashboardData";

export const dynamic = "force-dynamic";

const SECTION_LABELS: Record<string, string> = {
  results: "Results & Upsets",
  standouts: "Player Standouts",
  elo: "Elo Power Movers",
  recruiting: "Recruiting Trail",
  slate: "Next Week's Slate",
  storylines: "League Storylines",
};

export default async function NewsletterArchivePage() {
  const data = await loadNewsletterArchiveData();
  const { nav, editions } = data;

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <SiteNav weekLabel={nav.weekLabel} syncKind={nav.syncKind} />

      <main className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-8 sm:px-6">
        <header className="cd-card p-6">
          <div className="text-[11px] font-extrabold uppercase tracking-[0.16em] text-[var(--accent-primary)]">
            {nav.leagueName} · Season {nav.seasonYear} · Weekly Dynasty Newspaper
          </div>
          <h1
            style={{ fontFamily: "var(--font-serif), Fraunces, serif" }}
            className="mt-1.5 text-4xl font-bold tracking-tight text-[var(--text-primary)]"
          >
            The Daily Drive
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[var(--text-secondary)]">
            Permanent archive of every weekly Chaos Dynasty newspaper edition, including game
            recaps, upsets, Elo power movers, recruiting news, and next week&apos;s featured slate.
          </p>
        </header>

        {editions.length === 0 ? (
          <section className="cd-card p-8 text-center">
            <div className="mx-auto max-w-lg space-y-3">
              <span className="inline-flex rounded-full bg-[var(--status-discord-bg)] px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[var(--status-discord)]">
                Preseason Notice
              </span>
              <h2
                style={{ fontFamily: "var(--font-serif), Fraunces, serif" }}
                className="text-2xl font-bold text-[var(--text-primary)]"
              >
                Edition 1 Publishes After the First Weekly Advance
              </h2>
              <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
                ChaosTwo is currently in Preseason. As soon as the league advances and the first
                edition of The Daily Drive publishes, the full newspaper and every future issue
                will live here automatically.
              </p>
            </div>
          </section>
        ) : (
          <section className="flex flex-col gap-6">
            {editions.map((edition) => {
              const sectionEntries = Object.entries(edition.sections ?? {}).filter(
                ([, body]) => typeof body === "string" && body.trim().length > 0,
              );
              return (
                <article
                  key={`${edition.leagueId}:${edition.season}:${edition.periodId}`}
                  className="cd-card flex flex-col gap-5 p-6"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-main)] pb-4">
                    <div>
                      <div className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-[var(--accent-secondary)]">
                        Season {edition.season} · {edition.recap?.label ?? edition.periodText}
                      </div>
                      <h2
                        style={{ fontFamily: "var(--font-serif), Fraunces, serif" }}
                        className="mt-1 text-2xl font-bold leading-snug text-[var(--text-primary)]"
                      >
                        {edition.headline ?? `The Daily Drive: ${edition.periodText}`}
                      </h2>
                    </div>
                    {edition.publishedAt ? (
                      <span className="font-mono-tabular text-xs text-[var(--text-muted)]">
                        {formatEtTimestamp(edition.publishedAt)}
                      </span>
                    ) : null}
                  </div>

                  {edition.editorial?.subhead ? (
                    <p className="text-base font-medium leading-relaxed text-[var(--text-secondary)]">
                      {edition.editorial.subhead}
                    </p>
                  ) : null}

                  {sectionEntries.length > 0 ? (
                    <div className="grid grid-cols-1 gap-4">
                      {sectionEntries.map(([secId, body]) => (
                        <div
                          key={secId}
                          className="cd-elevated rounded-xl p-4"
                        >
                          <h3 className="font-display text-lg font-extrabold uppercase tracking-wider text-[var(--accent-primary)]">
                            {SECTION_LABELS[secId] ?? secId}
                          </h3>
                          <div className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-[var(--text-secondary)]">
                            {body}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </article>
              );
            })}
          </section>
        )}
      </main>
    </div>
  );
}
