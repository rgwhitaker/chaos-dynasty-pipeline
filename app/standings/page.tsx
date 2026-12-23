import { SiteNav } from "@/components/SiteNav";
import { StandingsClient } from "@/components/StandingsClient";
import { TeamMedallion } from "@/components/TeamMedallion";
import { loadStandingsData } from "@/lib/website/dashboardData";

export const dynamic = "force-dynamic";

export default async function StandingsPage() {
  const data = await loadStandingsData();
  const { nav, coaches, conferences, topElo, highestApCoach, biggestRiser, avgOverall, highestOvrCoach, hasPlayedGames } = data;

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <SiteNav weekLabel={nav.weekLabel} syncKind={nav.syncKind} />

      <main className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-4 py-6 sm:px-8">
        <div>
          <div className="text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-[var(--accent-primary)]">
            {nav.leagueName} · Season {nav.seasonYear} · {nav.weekLabel}
          </div>
          <h1 className="font-display mt-1 text-4xl font-black uppercase leading-none tracking-wide text-[var(--text-primary)]">
            Standings &amp; Elo Power Rankings
          </h1>
        </div>

        {/* KPI Cards + Elo Trajectory Chart */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <div className="cd-card flex items-center gap-3 p-4">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[9px] border border-[var(--border-main)] bg-[var(--bg-elevated)] font-mono-tabular font-bold text-[var(--accent-primary)]">
              #1
            </div>
            <div className="min-w-0">
              <div className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-[var(--text-muted)]">
                Top Elo
              </div>
              <div className="font-display text-2xl font-extrabold leading-tight text-[var(--text-primary)]">
                {topElo.toLocaleString("en-US")}
              </div>
              <div className="truncate text-[11px] text-[var(--text-secondary)]">
                {hasPlayedGames ? "Current league leader" : "All 7 coaches tied at baseline"}
              </div>
            </div>
          </div>

          <div className="cd-card flex items-center gap-3 p-4">
            <TeamMedallion
              slug={highestApCoach?.logoSlug}
              teamName={highestApCoach?.teamName ?? "AP"}
              size={40}
            />
            <div className="min-w-0">
              <div className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-[var(--text-muted)]">
                Highest AP Rank
              </div>
              <div className="font-display text-2xl font-extrabold leading-tight text-[var(--text-primary)]">
                {highestApCoach?.apRank ? `AP #${highestApCoach.apRank}` : "Pending"}
              </div>
              <div className="truncate text-[11px] text-[var(--text-secondary)]">
                {highestApCoach ? `${highestApCoach.coachName} · ${highestApCoach.teamName}` : "Unranked"}
              </div>
            </div>
          </div>

          <div className="cd-card flex items-center gap-3 p-4">
            {biggestRiser ? (
              <TeamMedallion
                slug={biggestRiser.logoSlug}
                teamName={biggestRiser.teamName}
                size={40}
              />
            ) : (
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[9px] border border-[var(--border-main)] bg-[var(--bg-elevated)] font-mono-tabular font-bold text-[var(--accent-primary)]">
                +
              </div>
            )}
            <div className="min-w-0">
              <div className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-[var(--text-muted)]">
                Biggest Riser
              </div>
              <div className="font-display text-2xl font-extrabold leading-tight text-[var(--text-primary)]">
                {biggestRiser ? `+${biggestRiser.delta}` : "Pending"}
              </div>
              <div className="truncate text-[11px] text-[var(--text-secondary)]">
                {biggestRiser
                  ? `${biggestRiser.coachName} · ${biggestRiser.teamName}`
                  : "Tracks after Week 1 results"}
              </div>
            </div>
          </div>

          <div className="cd-card flex items-center gap-3 p-4">
            <TeamMedallion
              slug={highestOvrCoach?.logoSlug}
              teamName={highestOvrCoach?.teamName ?? "OVR"}
              size={40}
            />
            <div className="min-w-0">
              <div className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-[var(--text-muted)]">
                League Avg OVR
              </div>
              <div className="font-display text-2xl font-extrabold leading-tight text-[var(--text-primary)]">
                {avgOverall > 0 ? avgOverall.toFixed(1) : "N/A"}
              </div>
              <div className="truncate text-[11px] text-[var(--text-secondary)]">
                {highestOvrCoach
                  ? `High: ${highestOvrCoach.coachName} (${highestOvrCoach.overall})`
                  : "Standings OVR"}
              </div>
            </div>
          </div>

          <div className="cd-card flex flex-col justify-between gap-2 p-4 sm:col-span-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-display text-lg font-extrabold uppercase tracking-wider text-[var(--text-primary)]">
                Elo Trajectory
              </span>
              <span className="rounded-full bg-[var(--status-discord-bg)] px-2 py-0.5 text-[9.5px] font-extrabold uppercase tracking-wider text-[var(--status-discord)]">
                {hasPlayedGames ? "Live Ledger" : "Preseason Baseline"}
              </span>
            </div>
            <svg viewBox="0 0 360 92" className="h-[92px] w-full" aria-label="Elo baseline chart">
              <line x1="36" x2="348" y1="20" y2="20" stroke="var(--border-main)" strokeDasharray="3 4" />
              <line x1="36" x2="348" y1="48" y2="48" stroke="var(--border-main)" />
              <line x1="36" x2="348" y1="76" y2="76" stroke="var(--border-main)" strokeDasharray="3 4" />
              <text x="30" y="23" textAnchor="end" fontSize="9" fill="var(--text-muted)">1,550</text>
              <text x="30" y="51" textAnchor="end" fontSize="9" fill="var(--text-muted)">1,500</text>
              <text x="30" y="79" textAnchor="end" fontSize="9" fill="var(--text-muted)">1,450</text>
              <circle cx="52" cy="48" r="5" fill="var(--accent-primary)" />
              <text x="64" y="42" fontSize="10" fontWeight="700" fill="var(--accent-primary)">
                All {coaches.length || 7} coaches start at 1,500
              </text>
              <text x="64" y="58" fontSize="9.5" fill="var(--text-muted)">
                Live week by week curves plot automatically once Week 1 games finish
              </text>
            </svg>
          </div>
        </div>

        <StandingsClient coaches={coaches} conferences={conferences} />
      </main>
    </div>
  );
}
