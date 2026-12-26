import Link from "next/link";
import { CoachAvatar } from "@/components/CoachAvatar";
import { SiteNav } from "@/components/SiteNav";
import { TeamMedallion } from "@/components/TeamMedallion";
import { getCoachStore } from "@/lib/coaches/store";
import { HOF_CRITERIA_RULES } from "@/lib/hof/criteria";
import { getHallOfFameStore } from "@/lib/hof/store";
import { loadNavMeta } from "@/lib/website/dashboardData";

export const dynamic = "force-dynamic";

export default async function HallOfFamePage() {
  const [nav, approvedInductees, coaches] = await Promise.all([
    loadNavMeta(),
    getHallOfFameStore().listInductees({ status: "approved" }),
    getCoachStore().listCoachesWithTenures(),
  ]);

  const coachById = new Map(coaches.map((c) => [c.id, c]));

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <SiteNav weekLabel={nav.weekLabel} syncKind={nav.syncKind} />

      <main className="mx-auto flex w-full max-w-[1440px] flex-col gap-6 px-4 py-6 sm:px-8">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-[var(--accent-primary)]">
              Permanent Cross-Version Archive · CFB 27 &amp; Beyond
            </div>
            <h1 className="font-display mt-1 text-4xl font-black uppercase leading-none tracking-wide text-[var(--text-primary)]">
              Chaos Hall of Fame
            </h1>
            <p className="mt-1.5 max-w-2xl text-sm text-[var(--text-secondary)]">
              Immortalizing the greatest coaching runs in Chaos Dynasty history. Plaques persist permanently across July dynasty wipes and every future edition of College Football.
            </p>
          </div>
          <Link
            href="/coaches"
            className="inline-flex w-fit items-center gap-1.5 rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3.5 py-2 text-xs font-bold uppercase tracking-wider text-[var(--text-primary)] transition hover:border-[var(--accent-stroke)]"
          >
            Browse Coach Profiles
          </Link>
        </div>

        {approvedInductees.length === 0 ? (
          <section className="cd-card flex flex-col gap-6 p-6 sm:p-8">
            <div className="flex flex-col gap-2 text-center sm:text-left">
              <span className="mx-auto w-fit rounded-full border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-3 py-1 text-[11px] font-extrabold uppercase tracking-[0.14em] text-[var(--accent-primary)] sm:mx-0">
                Inaugural Class Coming Soon
              </span>
              <h2 className="font-display text-3xl font-black uppercase tracking-wide text-[var(--text-primary)]">
                The Wing Awaits Its First Plaques
              </h2>
              <p className="max-w-3xl text-sm leading-relaxed text-[var(--text-secondary)]">
                No coaches have been enshrined yet. At the close of each dynasty season, the Chaos Hall of Fame automatically nominates qualifying runs for Commissioner review, and the Commissioner can also grant a written citation for unforgettable moments. Nothing is forged or auto-published.
              </p>
            </div>

            <div>
              <h3 className="text-xs font-extrabold uppercase tracking-[0.14em] text-[var(--text-muted)]">
                Induction Criteria
              </h3>
              <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
                {HOF_CRITERIA_RULES.map((rule) => (
                  <div
                    key={rule.key}
                    className="cd-elevated flex flex-col gap-1.5 rounded-xl p-4"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-display text-lg font-black uppercase tracking-wide text-[var(--accent-primary)]">
                        {rule.label}
                      </span>
                      <span className="rounded-full border border-[var(--border-main)] bg-[var(--bg-card)] px-2 py-0.5 text-[10px] font-bold uppercase text-[var(--text-muted)]">
                        {rule.automatic ? "Auto Proposal" : "Manual"}
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                      {rule.summary}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </section>
        ) : (
          <section className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
            {approvedInductees.map((plaque) => {
              const coach = coachById.get(plaque.coachId);
              const avatarUrl = coach?.avatarUrl ?? plaque.snapshotAvatarUrl;
              const displayName = coach?.displayName ?? plaque.snapshotDisplayName;
              const slug = coach?.slug;

              return (
                <article
                  key={plaque.id}
                  className="cd-card flex flex-col justify-between gap-4 border-[var(--accent-stroke)] p-6"
                >
                  <div className="flex flex-col gap-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="rounded-full border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-2.5 py-0.5 text-[10.5px] font-extrabold uppercase tracking-wider text-[var(--accent-primary)]">
                        {plaque.gameVersion} · {plaque.yearsLabel}
                      </span>
                      <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                        {plaque.criterionLabel}
                      </span>
                    </div>

                    <div className="flex items-center gap-4">
                      <CoachAvatar name={displayName} avatarUrl={avatarUrl} size={72} />
                      <div className="min-w-0">
                        {slug ? (
                          <Link
                            href={`/coaches/${slug}`}
                            className="font-display block truncate text-2xl font-black uppercase tracking-wide text-[var(--text-primary)] hover:text-[var(--accent-primary)]"
                          >
                            {displayName}
                          </Link>
                        ) : (
                          <h2 className="font-display truncate text-2xl font-black uppercase tracking-wide text-[var(--text-primary)]">
                            {displayName}
                          </h2>
                        )}
                        <div className="mt-1 text-sm font-bold text-[var(--accent-primary)]">
                          {plaque.headline}
                        </div>
                      </div>
                    </div>

                    {plaque.schools.length > 0 ? (
                      <div className="flex flex-wrap items-center gap-2">
                        {plaque.schools.map((school) => (
                          <div
                            key={school.name}
                            className="cd-elevated inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold text-[var(--text-primary)]"
                          >
                            <TeamMedallion
                              slug={school.slug ?? undefined}
                              teamName={school.name}
                              size={20}
                            />
                            <span>{school.name}</span>
                          </div>
                        ))}
                      </div>
                    ) : null}

                    {plaque.achievements.length > 0 ? (
                      <ul className="space-y-1.5 border-t border-[var(--border-main)] pt-3 text-sm text-[var(--text-secondary)]">
                        {plaque.achievements.map((line, i) => (
                          <li key={i} className="flex items-start gap-2">
                            <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent-primary)]" />
                            <span>{line}</span>
                          </li>
                        ))}
                      </ul>
                    ) : null}

                    {plaque.citation ? (
                      <blockquote className="cd-elevated rounded-xl border-l-2 border-[var(--accent-primary)] px-3.5 py-2.5 text-xs italic leading-relaxed text-[var(--text-secondary)]">
                        &ldquo;{plaque.citation}&rdquo;
                      </blockquote>
                    ) : null}
                  </div>
                </article>
              );
            })}
          </section>
        )}
      </main>
    </div>
  );
}
