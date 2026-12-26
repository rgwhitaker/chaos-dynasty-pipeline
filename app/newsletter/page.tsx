import Link from "next/link";
import { SiteNav } from "@/components/SiteNav";
import {
  DailyDriveEditionArticle,
  dailyDriveEditionLabel,
  dailyDriveEditionPath,
} from "@/components/DailyDriveEdition";
import { formatEtTimestamp, loadNewsletterArchiveData } from "@/lib/website/dashboardData";

export const dynamic = "force-dynamic";

export default async function NewsletterArchivePage() {
  const data = await loadNewsletterArchiveData();
  const { nav, editions } = data;
  const [latest, ...older] = editions;

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <SiteNav weekLabel={nav.weekLabel} syncKind={nav.syncKind} />

      <main className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8">
        <header className="cd-card p-5 sm:p-6">
          <div className="text-[11px] font-extrabold uppercase tracking-[0.16em] text-[var(--accent-primary)]">
            {nav.leagueName} · Season {nav.seasonYear} · Weekly Written Recap
          </div>
          <h1
            style={{ fontFamily: "var(--font-serif), Fraunces, serif" }}
            className="mt-1.5 text-3xl font-bold tracking-tight text-[var(--text-primary)] sm:text-4xl"
          >
            The Daily Drive
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[var(--text-secondary)]">
            The weekly Chaos Dynasty recap, published after each advance: results and upsets, player
            standouts, Elo movers, recruiting, Rumor Mill highlights, new Record Book marks, and the
            next slate.
          </p>
        </header>

        {!latest ? (
          <section className="cd-card p-8 text-center">
            <div className="mx-auto max-w-lg space-y-3">
              <span className="inline-flex rounded-full bg-[var(--status-discord-bg)] px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[var(--status-discord)]">
                No Editions Yet
              </span>
              <h2
                style={{ fontFamily: "var(--font-serif), Fraunces, serif" }}
                className="text-2xl font-bold text-[var(--text-primary)]"
              >
                The Next Edition Publishes After the Next Advance
              </h2>
            </div>
          </section>
        ) : (
          <>
            <DailyDriveEditionArticle edition={latest} linkHeadline />

            <section className="cd-card p-4 sm:p-6">
              <h2 className="font-display text-lg font-extrabold uppercase tracking-wider text-[var(--accent-primary)]">
                Archive by Week
              </h2>
              <ul className="mt-3 divide-y divide-[var(--border-main)]">
                {[latest, ...older].map((edition) => (
                  <li key={`${edition.leagueId}:${edition.season}:${edition.periodId}`}>
                    <Link
                      href={dailyDriveEditionPath(edition)}
                      className="flex flex-col gap-1 py-3 hover:underline sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                    >
                      <span className="min-w-0">
                        <span className="block text-[11px] font-extrabold uppercase tracking-[0.12em] text-[var(--accent-secondary)]">
                          Season {edition.season} · {dailyDriveEditionLabel(edition)}
                          {edition.editionKind === "season_preview" ? " · Season Preview" : ""}
                        </span>
                        <span className="block break-words text-sm font-semibold text-[var(--text-primary)]">
                          {edition.headline ?? `The Daily Drive: ${dailyDriveEditionLabel(edition)}`}
                        </span>
                      </span>
                      {edition.publishedAt ? (
                        <span className="shrink-0 font-mono-tabular text-xs text-[var(--text-muted)]">
                          {formatEtTimestamp(edition.publishedAt)}
                        </span>
                      ) : null}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
