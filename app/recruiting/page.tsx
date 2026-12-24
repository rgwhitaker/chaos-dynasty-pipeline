import { SiteNav } from "@/components/SiteNav";
import { TeamMedallion } from "@/components/TeamMedallion";
import { loadRecruitingData } from "@/lib/website/dashboardData";

export const dynamic = "force-dynamic";

export default async function RecruitingPage() {
  const data = await loadRecruitingData();
  const { nav, classes, recruits, newsState, synced } = data;

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <SiteNav weekLabel={nav.weekLabel} syncKind={nav.syncKind} />

      <main className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-4 py-6 sm:px-8">
        <div>
          <div className="text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-[var(--accent-primary)]">
            {nav.leagueName} · Season {nav.seasonYear} · {nav.weekLabel}
          </div>
          <h1 className="font-display mt-1 text-4xl font-black uppercase leading-none tracking-wide text-[var(--text-primary)]">
            Recruiting Board &amp; Commit Wire
          </h1>
        </div>

        {!synced ? (
          <section className="cd-card p-8 text-center">
            <div className="mx-auto max-w-xl space-y-3">
              <span className="inline-flex rounded-full bg-[var(--status-discord-bg)] px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[var(--status-discord)]">
                Awaiting First Weekly Deep Sync
              </span>
              <h2 className="font-display text-2xl font-extrabold uppercase tracking-wide text-[var(--text-primary)]">
                Recruiting Classes Open After the First Weekly Advance
              </h2>
              <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
                National class rankings, blue-chip commit counts, and the live Recruiting News
                commit and flip wire will populate automatically once the first weekly deep sync
                runs.
              </p>
              {newsState ? (
                <p className="text-xs text-[var(--text-muted)]">
                  Recruiting News tracker initialized for Season {newsState.season} (
                  {newsState.seenEventKeys.length} events recorded).
                </p>
              ) : null}
            </div>
          </section>
        ) : (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1.2fr_1fr]">
            <section className="cd-card overflow-hidden">
              <div className="border-b border-[var(--border-main)] px-4 py-3">
                <h2 className="font-display text-xl font-extrabold uppercase tracking-wider text-[var(--text-primary)]">
                  User Recruiting Classes
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left">
                  <thead>
                    <tr className="border-b border-[var(--border-main)] bg-[var(--bg-elevated)] text-[10px] font-bold uppercase tracking-[0.1em] text-[var(--text-muted)]">
                      <th className="px-4 py-2.5">Natl #</th>
                      <th className="px-3 py-2.5">Program</th>
                      <th className="px-3 py-2.5 text-center">Commits</th>
                      <th className="px-3 py-2.5 text-center">5★</th>
                      <th className="px-3 py-2.5 text-center">4★</th>
                      <th className="px-4 py-2.5 text-right">Points</th>
                    </tr>
                  </thead>
                  <tbody>
                    {classes.map((rc) => (
                      <tr
                        key={rc.teamKey}
                        style={{ borderLeft: `3px solid ${rc.accentColor}` }}
                        className="border-b border-[var(--border-main)] last:border-b-0"
                      >
                        <td className="px-4 py-3 font-mono-tabular text-sm font-bold text-[var(--accent-primary)]">
                          #{rc.rank}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex items-center gap-2.5">
                            <TeamMedallion slug={rc.logoSlug} teamName={rc.teamName} size={32} />
                            <div>
                              <div className="text-sm font-bold text-[var(--text-primary)]">
                                {rc.coachName ?? rc.teamName}
                              </div>
                              <div className="text-[11px] text-[var(--text-muted)]">
                                {rc.teamName} · {rc.conference}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-center font-mono-tabular text-sm font-bold">
                          {rc.totalCommits}
                        </td>
                        <td className="px-3 py-2.5 text-center font-mono-tabular text-sm font-bold text-[var(--accent-primary)]">
                          {rc.fiveStars}
                        </td>
                        <td className="px-3 py-2.5 text-center font-mono-tabular text-sm">
                          {rc.fourStars}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono-tabular text-sm font-bold">
                          {rc.points.toFixed(1)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="cd-card flex flex-col gap-3 p-4">
              <h2 className="font-display text-xl font-extrabold uppercase tracking-wider text-[var(--text-primary)]">
                Latest User Commits
              </h2>
              {recruits.length === 0 ? (
                <p className="text-sm text-[var(--text-muted)]">
                  No user-team commits recorded yet this season.
                </p>
              ) : (
                <div className="flex flex-col gap-2">
                  {recruits.map((r) => (
                    <div
                      key={r.prospectKey}
                      className="cd-elevated flex items-center justify-between gap-3 rounded-xl px-3 py-2.5"
                    >
                      <div className="flex items-center gap-2.5">
                        <TeamMedallion
                          slug={r.schoolLogoSlug}
                          teamName={r.schoolName ?? "Team"}
                          size={30}
                        />
                        <div>
                          <div className="text-sm font-bold text-[var(--text-primary)]">
                            {r.name}
                          </div>
                          <div className="text-[11px] text-[var(--text-muted)]">
                            {r.position} · {r.stars}★ · Natl #{r.nationalRank}
                            {r.transfer ? " · Transfer" : ""}
                          </div>
                        </div>
                      </div>
                      <span className="rounded-full bg-[var(--status-ready-bg)] px-2.5 py-0.5 text-[10.5px] font-bold text-[var(--status-ready)]">
                        {r.stage}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
