import Link from "next/link";
import { notFound } from "next/navigation";
import { CoachAvatar } from "@/components/CoachAvatar";
import { CoachAvatarStudio } from "@/components/CoachAvatarStudio";
import { CoachEloSparkChart } from "@/components/CoachEloSparkChart";
import { SiteNav } from "@/components/SiteNav";
import { TeamMedallion } from "@/components/TeamMedallion";
import { loadCoachProfileData } from "@/lib/coaches/profileData";

export const dynamic = "force-dynamic";

interface CoachProfilePageProps {
  params: Promise<{ slug: string }>;
}

function fmtPct(pct: number): string {
  const str = pct.toFixed(3);
  return pct >= 1 ? "1.000" : str.replace(/^0/, "");
}

export default async function CoachProfilePage({ params }: CoachProfilePageProps) {
  const { slug } = await params;
  const data = await loadCoachProfileData(slug);
  if (!data) {
    notFound();
  }

  const {
    nav,
    coach,
    currentSchoolName,
    currentSchoolSlug,
    careerRecord,
    seasonRecord,
    elo,
    headToHead,
    recordBookEntries,
    recruitingClasses,
    titlesAndAwards,
    mentions,
    canEditAvatar,
    avatarRateLimit,
    latestGeneration,
  } = data;

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <SiteNav weekLabel={nav.weekLabel} syncKind={nav.syncKind} />

      <main className="mx-auto flex w-full max-w-[1440px] flex-col gap-6 px-4 py-6 sm:px-8">
        <div>
          <Link
            href="/coaches"
            className="text-xs font-bold uppercase tracking-wider text-[var(--accent-primary)] hover:underline"
          >
            Back to All Coaches
          </Link>
        </div>

        <section className="cd-card flex flex-col gap-5 p-6">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
              <CoachAvatar name={coach.displayName} avatarUrl={coach.avatarUrl} size={96} />
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="font-display text-4xl font-black uppercase leading-none tracking-wide text-[var(--text-primary)]">
                    {coach.displayName}
                  </h1>
                  {elo.rank !== null ? (
                    <span className="rounded-full border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-2.5 py-0.5 text-xs font-bold text-[var(--accent-primary)]">
                      #{elo.rank} Elo
                    </span>
                  ) : null}
                </div>
                {coach.gamertag ? (
                  <div className="mt-1 text-sm font-medium text-[var(--text-secondary)]">
                    Gamertag: <span className="font-mono-tabular text-[var(--text-primary)]">{coach.gamertag}</span>
                  </div>
                ) : null}
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <div className="cd-elevated inline-flex items-center gap-2 rounded-lg px-3 py-1.5">
                    <TeamMedallion
                      slug={currentSchoolSlug ?? undefined}
                      teamName={currentSchoolName}
                      size={26}
                    />
                    <span className="text-sm font-bold text-[var(--text-primary)]">
                      {currentSchoolName}
                    </span>
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      {coach.activeTenure?.gameVersion ?? "CFB 27"}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {canEditAvatar ? (
            <div className="border-t border-[var(--border-main)] pt-4">
              <CoachAvatarStudio
                coachSlug={coach.slug}
                coachName={coach.displayName}
                schoolName={currentSchoolName}
                currentAvatarUrl={coach.avatarUrl}
                initialRateLimit={avatarRateLimit}
                initialGeneration={latestGeneration}
              />
            </div>
          ) : null}
        </section>

        <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <div className="cd-card p-4">
            <div className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Career Record
            </div>
            <div className="font-mono-tabular mt-1 text-2xl font-black text-[var(--text-primary)]">
              {careerRecord.wins}-{careerRecord.losses}
              {careerRecord.ties > 0 ? `-${careerRecord.ties}` : ""}
            </div>
            <div className="text-xs text-[var(--text-secondary)]">
              Win pct {fmtPct(careerRecord.winPct)}
            </div>
          </div>

          <div className="cd-card p-4">
            <div className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Season {seasonRecord.seasonYear}
            </div>
            <div className="font-mono-tabular mt-1 text-2xl font-black text-[var(--text-primary)]">
              {seasonRecord.wins}-{seasonRecord.losses}
              {seasonRecord.ties > 0 ? `-${seasonRecord.ties}` : ""}
            </div>
            <div className="text-xs text-[var(--text-secondary)]">
              Win pct {fmtPct(seasonRecord.winPct)}
            </div>
          </div>

          <div className="cd-card p-4">
            <div className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Elo Now
            </div>
            <div className="font-mono-tabular mt-1 text-2xl font-black text-[var(--accent-primary)]">
              {elo.current !== null ? elo.current : "1500"}
            </div>
            <div className="text-xs text-[var(--text-secondary)]">
              {elo.rank !== null ? `League rank #${elo.rank}` : "Baseline"}
            </div>
          </div>

          <div className="cd-card p-4">
            <div className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Elo Peak
            </div>
            <div className="font-mono-tabular mt-1 text-2xl font-black text-[var(--text-primary)]">
              {elo.peak !== null ? elo.peak : "1500"}
            </div>
            <div className="text-xs text-[var(--text-secondary)]">All-time high</div>
          </div>

          <div className="cd-card p-4">
            <div className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Record Book
            </div>
            <div className="font-mono-tabular mt-1 text-2xl font-black text-[var(--text-primary)]">
              {recordBookEntries.length}
            </div>
            <div className="text-xs text-[var(--text-secondary)]">Active records held</div>
          </div>

          <div className="cd-card p-4">
            <div className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Titles &amp; Honors
            </div>
            <div className="font-mono-tabular mt-1 text-2xl font-black text-[var(--text-primary)]">
              {titlesAndAwards.length}
            </div>
            <div className="text-xs text-[var(--text-secondary)]">Championships &amp; HOF</div>
          </div>
        </section>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <section className="cd-card flex flex-col gap-3 p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-xl font-black uppercase tracking-wide text-[var(--text-primary)]">
                Elo Trajectory
              </h2>
              <span className="text-xs font-semibold text-[var(--text-muted)]">
                {elo.points.length} data points
              </span>
            </div>
            <CoachEloSparkChart points={elo.points} coachName={coach.displayName} />
          </section>

          <section className="cd-card flex flex-col gap-3 p-5">
            <h2 className="font-display text-xl font-black uppercase tracking-wide text-[var(--text-primary)]">
              Head-to-Head vs League
            </h2>
            <Link
              href={`/rivalries?coach=${coach.slug}`}
              className="text-xs font-bold uppercase tracking-wider text-[var(--accent-primary)] hover:underline"
            >
              View rivalries and trophies
            </Link>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--border-main)] text-[10.5px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                    <th className="py-2 pr-3">Opponent</th>
                    <th className="px-2 py-2 text-center">Record</th>
                    <th className="pl-2 py-2 text-right">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {headToHead.map((row) => {
                    const played = row.wins + row.losses + row.ties;
                    return (
                      <tr
                        key={row.opponentSlug}
                        className="border-b border-[var(--border-main)] last:border-b-0"
                      >
                        <td className="py-2.5 pr-3">
                          <Link
                            href={`/coaches/${row.opponentSlug}`}
                            className="flex items-center gap-2.5 hover:text-[var(--accent-primary)]"
                          >
                            <CoachAvatar
                              name={row.opponentName}
                              avatarUrl={row.opponentAvatarUrl}
                              size={30}
                              ring={false}
                            />
                            <div>
                              <div className="font-bold text-[var(--text-primary)]">
                                {row.opponentName}
                              </div>
                              <div className="text-xs text-[var(--text-muted)]">
                                {row.opponentSchoolName}
                              </div>
                            </div>
                          </Link>
                        </td>
                        <td className="font-mono-tabular px-2 py-2.5 text-center font-bold">
                          {played > 0 ? `${row.wins}-${row.losses}${row.ties > 0 ? `-${row.ties}` : ""}` : "0-0"}
                        </td>
                        <td className="font-mono-tabular pl-2 py-2.5 text-right text-xs text-[var(--text-secondary)]">
                          {played > 0 ? (row.wins > row.losses ? "Leads" : row.losses > row.wins ? "Trails" : "Even") : "No games yet"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </div>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <section className="cd-card flex flex-col gap-3 p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-xl font-black uppercase tracking-wide text-[var(--text-primary)]">
                Record Book Entries
              </h2>
              <Link
                href="/records"
                className="text-xs font-bold text-[var(--accent-primary)] hover:underline"
              >
                Full Record Book
              </Link>
            </div>
            {recordBookEntries.length === 0 ? (
              <div className="cd-elevated rounded-xl px-4 py-6 text-center text-sm text-[var(--text-muted)]">
                No active League Record Book entries held by {coach.displayName} yet.
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                {recordBookEntries.map((entry) => (
                  <div
                    key={entry.recordKey}
                    className="cd-elevated flex items-center justify-between gap-3 rounded-xl px-3.5 py-2.5"
                  >
                    <div>
                      <div className="text-sm font-bold text-[var(--text-primary)]">
                        {entry.label}
                      </div>
                      <div className="text-xs text-[var(--text-muted)]">
                        {entry.category}
                        {entry.season ? ` · Season ${entry.season}` : ""}
                        {entry.weekLabel ? ` · ${entry.weekLabel}` : ""}
                      </div>
                    </div>
                    <div className="font-mono-tabular text-base font-black text-[var(--accent-primary)]">
                      {entry.displayValue}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="cd-card flex flex-col gap-3 p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-xl font-black uppercase tracking-wide text-[var(--text-primary)]">
                Recruiting Classes
              </h2>
              <Link
                href="/recruiting"
                className="text-xs font-bold text-[var(--accent-primary)] hover:underline"
              >
                Recruiting Board
              </Link>
            </div>
            {recruitingClasses.length === 0 ? (
              <div className="cd-elevated rounded-xl px-4 py-6 text-center text-sm text-[var(--text-muted)]">
                No recruiting class rankings synced for {currentSchoolName} yet.
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                {recruitingClasses.map((rc) => (
                  <div
                    key={`${rc.seasonYear}-${rc.schoolName}`}
                    className="cd-elevated flex flex-wrap items-center justify-between gap-2 rounded-xl px-3.5 py-3"
                  >
                    <div>
                      <div className="text-sm font-bold text-[var(--text-primary)]">
                        {rc.seasonYear} Class · {rc.schoolName}
                      </div>
                      <div className="text-xs text-[var(--text-secondary)]">
                        {rc.totalCommits} commits ({rc.fiveStars} 5-star, {rc.fourStars} 4-star, {rc.threeStars} 3-star)
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-mono-tabular text-lg font-black text-[var(--accent-primary)]">
                        {rc.rank !== null ? `#${rc.rank}` : "Unranked"}
                      </div>
                      {rc.points !== null ? (
                        <div className="text-[11px] text-[var(--text-muted)]">{rc.points} pts</div>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <section className="cd-card flex flex-col gap-3 p-5">
            <h2 className="font-display text-xl font-black uppercase tracking-wide text-[var(--text-primary)]">
              Titles &amp; Awards
            </h2>
            {titlesAndAwards.length === 0 ? (
              <div className="cd-elevated rounded-xl px-4 py-6 text-center text-sm text-[var(--text-muted)]">
                No championships or Hall of Fame plaques earned yet. Titles and awards will appear here as seasons conclude.
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                {titlesAndAwards.map((award, idx) => (
                  <div
                    key={`${award.kind}-${idx}`}
                    className="cd-elevated flex items-center justify-between gap-3 rounded-xl px-3.5 py-3"
                  >
                    <div>
                      <div className="text-sm font-bold text-[var(--accent-primary)]">
                        {award.title}
                      </div>
                      <div className="text-xs text-[var(--text-secondary)]">{award.detail}</div>
                    </div>
                    <span className="rounded-full border border-[var(--border-main)] bg-[var(--bg-card)] px-2.5 py-0.5 text-[10.5px] font-bold uppercase text-[var(--text-muted)]">
                      {award.gameVersion}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="cd-card flex flex-col gap-3 p-5">
            <h2 className="font-display text-xl font-black uppercase tracking-wide text-[var(--text-primary)]">
              Coaching Tenure History
            </h2>
            <div className="flex flex-col gap-2.5">
              {coach.tenures.map((tenure) => (
                <div
                  key={tenure.id}
                  className="cd-elevated flex items-center justify-between gap-3 rounded-xl px-3.5 py-3"
                >
                  <div className="flex items-center gap-3">
                    <TeamMedallion
                      slug={tenure.schoolSlug ?? undefined}
                      teamName={tenure.schoolName}
                      size={36}
                    />
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-[var(--text-primary)]">
                          {tenure.schoolName}
                        </span>
                        {tenure.isActive ? (
                          <span className="rounded-full border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-2 py-0.5 text-[10px] font-bold uppercase text-[var(--accent-primary)]">
                            Active
                          </span>
                        ) : null}
                      </div>
                      <div className="text-xs text-[var(--text-muted)]">
                        {tenure.gameVersion} · Dynasty {tenure.dynastyId}
                      </div>
                    </div>
                  </div>
                  <div className="font-mono-tabular text-xs font-bold text-[var(--text-secondary)]">
                    {tenure.startSeasonYear} to {tenure.endSeasonYear ?? "Present"}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>

        <section className="cd-card flex flex-col gap-3 p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-xl font-black uppercase tracking-wide text-[var(--text-primary)]">
              Recent Rumor Mill Buzz
            </h2>
            <Link
              href="/rumor-mill"
              className="text-xs font-bold text-[var(--accent-primary)] hover:underline"
            >
              Open Rumor Mill
            </Link>
          </div>
          {mentions.length === 0 ? (
            <div className="cd-elevated rounded-xl px-4 py-5 text-center text-sm text-[var(--text-muted)]">
              No Rumor Mill mentions recorded for {coach.displayName} or {currentSchoolName} yet.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {mentions.map((m) => (
                <article key={m.id} className="cd-elevated rounded-xl p-4">
                  <div className="flex items-center justify-between gap-2 text-[11px] font-bold uppercase tracking-wider text-[var(--accent-primary)]">
                    <span>{m.personaName}</span>
                    <span className="text-[var(--text-muted)]">{m.periodLabel}</span>
                  </div>
                  <h3 className="mt-1 text-sm font-bold text-[var(--text-primary)]">{m.headline}</h3>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                    {m.body}
                  </p>
                </article>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
