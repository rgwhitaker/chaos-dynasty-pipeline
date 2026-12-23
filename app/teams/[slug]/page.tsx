import Link from "next/link";
import { notFound } from "next/navigation";
import { SiteNav } from "@/components/SiteNav";
import { StatusPill } from "@/components/StatusPill";
import { TeamMedallion } from "@/components/TeamMedallion";
import { RECORD_CATEGORY_LABELS } from "@/lib/records/types";
import { loadTeamDetailData } from "@/lib/website/dashboardData";

export const dynamic = "force-dynamic";

export default async function TeamDetailPage(props: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await props.params;
  const data = await loadTeamDetailData(slug);
  if (!data) {
    notFound();
  }

  const {
    nav,
    coach,
    games,
    scheduleSynced,
    players,
    rosterSynced,
    recruitingClass,
    recruits,
    recruitingSynced,
    records,
    h2hOpponents,
  } = data;
  const topOpponent = h2hOpponents[0]?.other;

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <SiteNav weekLabel={nav.weekLabel} syncKind={nav.syncKind} />

      <main className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-4 py-6 sm:px-8">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Link
            href="/"
            className="text-xs font-semibold text-[var(--accent-secondary)] hover:underline"
          >
            ← Back to Dashboard
          </Link>
          {topOpponent ? (
            <Link
              href={`/compare?a=${coach.teamSlug}&b=${topOpponent.teamSlug}`}
              className="rounded-full border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-3.5 py-1.5 text-xs font-bold text-[var(--accent-primary)] transition hover:opacity-90"
            >
              Compare Program →
            </Link>
          ) : null}
        </div>

        {/* Team Hero Banner */}
        <section
          style={{ borderLeft: `4px solid ${coach.accentColor}` }}
          className="cd-card flex flex-col justify-between gap-5 p-6 lg:flex-row lg:items-center"
        >
          <div className="flex items-center gap-4">
            <TeamMedallion slug={coach.logoSlug} teamName={coach.teamName} size={74} />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-[var(--accent-primary)]">
                  {coach.conference} · Elo #{coach.rank}
                </span>
                <StatusPill status={coach.readyStatus} />
              </div>
              <h1 className="font-display mt-1 text-4xl font-black uppercase leading-none tracking-wide text-[var(--text-primary)]">
                {coach.apRank ? `#${coach.apRank} ` : ""}
                {coach.teamName}
              </h1>
              <div className="mt-1.5 text-sm font-semibold text-[var(--text-secondary)]">
                Head Coach: <span className="text-[var(--text-primary)]">{coach.coachName}</span> ·
                Record <span className="font-mono-tabular text-[var(--text-primary)]">{coach.record}</span>{" "}
                (Conf {coach.conferenceRecord})
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="cd-elevated rounded-xl px-4 py-2.5 text-center">
              <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                Live Elo
              </div>
              <div className="font-mono-tabular text-xl font-bold text-[var(--accent-primary)]">
                {coach.elo.toLocaleString("en-US")}
              </div>
              <div className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                Delta {coach.eloDelta > 0 ? `+${coach.eloDelta}` : coach.eloDelta}
              </div>
            </div>
            <div className="cd-elevated rounded-xl px-4 py-2.5 text-center">
              <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                OVR
              </div>
              <div className="font-mono-tabular text-xl font-bold text-[var(--text-primary)]">
                {coach.overall ?? "N/A"}
              </div>
              <div className="text-[11px] text-[var(--text-muted)]">Program</div>
            </div>
            <div className="cd-elevated rounded-xl px-4 py-2.5 text-center">
              <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                OFF
              </div>
              <div className="font-mono-tabular text-xl font-bold text-[var(--text-primary)]">
                {coach.offense ?? "N/A"}
              </div>
              <div className="text-[11px] text-[var(--text-muted)]">Offense</div>
            </div>
            <div className="cd-elevated rounded-xl px-4 py-2.5 text-center">
              <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                DEF
              </div>
              <div className="font-mono-tabular text-xl font-bold text-[var(--text-primary)]">
                {coach.defense ?? "N/A"}
              </div>
              <div className="text-[11px] text-[var(--text-muted)]">Defense</div>
            </div>
          </div>
        </section>

        {/* 2-Column Detail Grid */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {/* Team Schedule */}
          <section className="cd-card flex flex-col gap-3 p-5">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-xl font-extrabold uppercase tracking-wider text-[var(--text-primary)]">
                Season Schedule
              </h2>
              <Link
                href="/schedule"
                className="text-xs font-semibold text-[var(--accent-secondary)] hover:underline"
              >
                Full Schedule →
              </Link>
            </div>
            {!scheduleSynced || games.length === 0 ? (
              <p className="rounded-xl border border-[var(--border-main)] bg-[var(--bg-elevated)] p-4 text-sm text-[var(--text-secondary)]">
                Schedule populates automatically after the first weekly deep sync following
                Preseason.
              </p>
            ) : (
              <div className="flex flex-col gap-2">
                {games.map((g) => (
                  <div
                    key={g.key}
                    className="cd-elevated flex items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-sm"
                  >
                    <div>
                      <span className="font-mono-tabular mr-2 text-xs text-[var(--text-muted)]">
                        {g.weekLabel}
                      </span>
                      <span className="font-bold text-[var(--text-primary)]">
                        {g.homeTeam} vs {g.awayTeam}
                      </span>
                    </div>
                    <span className="font-mono-tabular text-xs font-bold text-[var(--accent-primary)]">
                      {g.played ? `${g.homeScore} : ${g.awayScore}` : "Upcoming"}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Team Roster Preview */}
          <section className="cd-card flex flex-col gap-3 p-5">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-xl font-extrabold uppercase tracking-wider text-[var(--text-primary)]">
                Top Roster Talent
              </h2>
              <Link
                href="/rosters"
                className="text-xs font-semibold text-[var(--accent-secondary)] hover:underline"
              >
                All Rosters →
              </Link>
            </div>
            {!rosterSynced || players.length === 0 ? (
              <p className="rounded-xl border border-[var(--border-main)] bg-[var(--bg-elevated)] p-4 text-sm text-[var(--text-secondary)]">
                Program ratings ({coach.overall ?? "N/A"} OVR, {coach.offense ?? "N/A"} OFF,{" "}
                {coach.defense ?? "N/A"} DEF) are live. Individual players populate after the first
                weekly deep sync.
              </p>
            ) : (
              <div className="flex flex-col gap-2">
                {players.slice(0, 8).map((p) => (
                  <div
                    key={p.playerKey}
                    className="cd-elevated flex items-center justify-between gap-3 rounded-xl px-3.5 py-2 text-sm"
                  >
                    <div>
                      <span className="font-mono-tabular mr-2 text-xs font-bold text-[var(--accent-secondary)]">
                        {p.position}
                      </span>
                      <span className="font-bold text-[var(--text-primary)]">{p.name}</span>
                      <span className="ml-2 text-xs text-[var(--text-muted)]">{p.classYear}</span>
                    </div>
                    <span className="font-mono-tabular font-bold text-[var(--accent-primary)]">
                      {p.overall} OVR
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Recruiting Snapshot */}
          <section className="cd-card flex flex-col gap-3 p-5">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-xl font-extrabold uppercase tracking-wider text-[var(--text-primary)]">
                Recruiting Snapshot
              </h2>
              <Link
                href="/recruiting"
                className="text-xs font-semibold text-[var(--accent-secondary)] hover:underline"
              >
                Recruiting Board →
              </Link>
            </div>
            {!recruitingSynced || !recruitingClass ? (
              <p className="rounded-xl border border-[var(--border-main)] bg-[var(--bg-elevated)] p-4 text-sm text-[var(--text-secondary)]">
                Recruiting class rank and committed prospects populate once the first weekly deep
                sync runs after Preseason.
              </p>
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="cd-elevated rounded-xl py-2">
                    <div className="text-[10px] font-bold uppercase text-[var(--text-muted)]">
                      Natl Rank
                    </div>
                    <div className="font-mono-tabular text-lg font-bold text-[var(--accent-primary)]">
                      #{recruitingClass.rank}
                    </div>
                  </div>
                  <div className="cd-elevated rounded-xl py-2">
                    <div className="text-[10px] font-bold uppercase text-[var(--text-muted)]">
                      Commits
                    </div>
                    <div className="font-mono-tabular text-lg font-bold text-[var(--text-primary)]">
                      {recruitingClass.totalCommits}
                    </div>
                  </div>
                  <div className="cd-elevated rounded-xl py-2">
                    <div className="text-[10px] font-bold uppercase text-[var(--text-muted)]">
                      5★ / 4★
                    </div>
                    <div className="font-mono-tabular text-lg font-bold text-[var(--text-primary)]">
                      {recruitingClass.fiveStars} / {recruitingClass.fourStars}
                    </div>
                  </div>
                </div>
                {recruits.length > 0 ? (
                  <div className="space-y-1.5">
                    {recruits.slice(0, 5).map((r) => (
                      <div
                        key={r.prospectKey}
                        className="cd-elevated flex items-center justify-between rounded-lg px-3 py-1.5 text-xs"
                      >
                        <span className="font-semibold text-[var(--text-primary)]">
                          {r.name} ({r.position})
                        </span>
                        <span className="font-mono-tabular text-[var(--accent-primary)]">
                          {r.stars}★ · #{r.nationalRank}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            )}
          </section>

          {/* Program Record Book Entries */}
          <section className="cd-card flex flex-col gap-3 p-5">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-xl font-extrabold uppercase tracking-wider text-[var(--text-primary)]">
                Record Book Marks
              </h2>
              <Link
                href="/records"
                className="text-xs font-semibold text-[var(--accent-secondary)] hover:underline"
              >
                Full Record Book →
              </Link>
            </div>
            {records.length === 0 ? (
              <p className="rounded-xl border border-[var(--border-main)] bg-[var(--bg-elevated)] p-4 text-sm text-[var(--text-secondary)]">
                No league records held by {coach.teamName} yet this dynasty. Single-game,
                single-season, streak, and championship marks will appear here once games are
                played.
              </p>
            ) : (
              <div className="flex flex-col gap-2">
                {records.map((rec) => (
                  <div
                    key={rec.recordKey}
                    className="cd-elevated flex items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-sm"
                  >
                    <div>
                      <div className="text-[10px] font-bold uppercase text-[var(--accent-secondary)]">
                        {RECORD_CATEGORY_LABELS[rec.category]}
                      </div>
                      <div className="font-bold text-[var(--text-primary)]">{rec.displayLabel}</div>
                    </div>
                    <span className="font-mono-tabular font-bold text-[var(--accent-primary)]">
                      {rec.displayValue}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Head-to-Head vs Active Coaches */}
        <section className="cd-card flex flex-col gap-3 p-5">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-xl font-extrabold uppercase tracking-wider text-[var(--text-primary)]">
              Head-to-Head vs Active Coaches
            </h2>
            <Link
              href={`/compare?a=${coach.teamSlug}`}
              className="text-xs font-semibold text-[var(--accent-secondary)] hover:underline"
            >
              Open Full Matrix →
            </Link>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {h2hOpponents.map(({ other, wins, losses, ties }) => (
              <Link
                key={other.teamSlug}
                href={`/compare?a=${coach.teamSlug}&b=${other.teamSlug}`}
                style={{ borderLeft: `3px solid ${other.accentColor}` }}
                className="cd-elevated flex items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 transition hover:border-[var(--accent-stroke)]"
              >
                <div className="flex items-center gap-2.5">
                  <TeamMedallion slug={other.logoSlug} teamName={other.teamName} size={30} />
                  <div>
                    <div className="text-sm font-bold text-[var(--text-primary)]">
                      {other.coachName}
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)]">
                      {other.teamName} · Elo {other.elo.toLocaleString("en-US")}
                    </div>
                  </div>
                </div>
                <span className="font-mono-tabular text-xs font-bold text-[var(--accent-primary)]">
                  {wins}-{losses}
                  {ties > 0 ? `-${ties}` : ""}
                </span>
              </Link>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}
