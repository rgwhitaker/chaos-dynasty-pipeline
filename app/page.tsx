/* eslint-disable @next/next/no-img-element */
import Link from "next/link";
import { SiteNav } from "@/components/SiteNav";
import { StatusPill } from "@/components/StatusPill";
import { TeamMedallion } from "@/components/TeamMedallion";
import { XpostFeed } from "@/components/XpostFeed";
import {
  BLITZ_COVER_URL,
  formatDurationSeconds,
  formatEtTimestamp,
  loadDashboardData,
  resolveSeasonPhase,
  SEASON_PHASES,
} from "@/lib/website/dashboardData";

export const dynamic = "force-dynamic";

export default async function DashboardPage(props: {
  searchParams: Promise<{ season?: string }>;
}) {
  const searchParams = await props.searchParams;
  const data = await loadDashboardData({ seasonParam: searchParams.season });
  const { nav, clock, coaches, latestEpisode, latestNewsletter, recentRecords, feeds } = data;

  const currentPhase = resolveSeasonPhase(clock.weekLabel);
  const currentPhaseIdx = SEASON_PHASES.findIndex((p) => p.id === currentPhase);
  const unlockModules = [
    { label: "Rosters", href: "/rosters", live: feeds.find((f) => f.name === "Rosters")?.live ?? false },
    { label: "Schedule", href: "/schedule", live: feeds.find((f) => f.name === "Schedule")?.live ?? false },
    { label: "Recruiting", href: "/recruiting", live: feeds.find((f) => f.name === "Recruits")?.live ?? false },
    { label: "Daily Drive", href: "/newsletter", live: Boolean(latestNewsletter) },
    { label: "Record Book", href: "/records", live: feeds.find((f) => f.name === "Record Book")?.live ?? false },
  ];

  const readyPct =
    clock.totalCoaches > 0 ? Math.round((clock.readyCount / clock.totalCoaches) * 100) : 0;

  const notReadyNote =
    clock.totalCoaches === 0
      ? "Waiting for live member status from the Dynasty API."
      : clock.notReadyNames.length === 0
        ? "All coaches are ready to advance."
        : clock.notReadyNames.length === 1
          ? `${clock.readyCount} of ${clock.totalCoaches} Coaches Ready · ${clock.notReadyNames[0]} still needs to ready up`
          : `${clock.readyCount} of ${clock.totalCoaches} Coaches Ready · Waiting on ${clock.notReadyNames.join(", ")}`;

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <SiteNav weekLabel={nav.weekLabel} syncKind={nav.syncKind} />

      <main className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-4 py-5 sm:px-8">
        {/* Hero Advance Clock Banner */}
        <section className="cd-card grid grid-cols-1 overflow-hidden lg:grid-cols-[1.15fr_1fr_1.1fr]">
          <div className="flex flex-col justify-center gap-1.5 px-6 py-5">
            <div className="text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-[var(--accent-primary)]">
              League Status
            </div>
            <h1 className="font-display text-4xl font-black uppercase leading-none tracking-wide text-[var(--text-primary)]">
              {clock.weekLabel}
            </h1>
            <div className="text-[13px] text-[var(--text-secondary)]">
              {clock.leagueName} · Season {clock.seasonYear} ·{" "}
              {clock.deadlinePaused ? (
                <span className="font-semibold text-[var(--status-discord)]">
                  Commissioner Hold Active
                </span>
              ) : (
                <span className="font-semibold text-[var(--status-ready)]">
                  Commissioner: clock running
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center border-y border-[var(--border-main)] px-6 py-4 lg:border-x lg:border-y-0">
            <div className="w-full rounded-[10px] border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-4 py-3">
              <div className="text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-[var(--accent-primary)]">
                Advance Deadline
              </div>
              <div className="font-display mt-1 text-[26px] font-extrabold leading-tight text-[var(--text-primary)]">
                {clock.deadlinePaused
                  ? "Deadline Paused"
                  : clock.deadlineText ?? "Awaiting Schedule"}
              </div>
              <div className="mt-0.5 text-[11.5px] text-[var(--text-secondary)]">
                {clock.deadlinePaused
                  ? "Paused by commissioner override"
                  : `Advances to ${clock.nextWeekLabel}`}
              </div>
            </div>
          </div>

          <div className="flex flex-col justify-center gap-2 px-6 py-5">
            <div className="flex items-baseline justify-between">
              <span className="text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-[var(--text-muted)]">
                Ready to Advance
              </span>
              <span className="font-mono-tabular text-sm font-bold text-[var(--text-primary)]">
                {clock.readyCount} / {clock.totalCoaches} Ready
              </span>
            </div>
            <div className="h-2.5 overflow-hidden rounded-full bg-[var(--track-bg)]">
              <div
                style={{ width: `${readyPct}%`, background: "var(--status-ready)" }}
                className="h-full rounded-full transition-all"
              />
            </div>
            <div className="text-[11.5px] text-[var(--text-secondary)]">{notReadyNote}</div>
          </div>
        </section>

        {/* Season Phase Stepper & Unlock Tracker */}
        <section className="cd-card flex flex-col gap-3 px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-col gap-2">
            <div className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-[var(--text-muted)]">
              Season {clock.seasonYear} Lifecycle · {clock.readyCount}/{clock.totalCoaches} Ready
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {SEASON_PHASES.map((phase, idx) => {
                const isCurrent = phase.id === currentPhase;
                const isDone = idx < currentPhaseIdx;
                return (
                  <div key={phase.id} className="flex items-center gap-1.5">
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold ${
                        isCurrent
                          ? "border-[var(--accent-stroke)] bg-[var(--accent-tint)] text-[var(--accent-primary)]"
                          : isDone
                            ? "border-[var(--border-main)] bg-[var(--status-ready-bg)] text-[var(--status-ready)]"
                            : "border-[var(--border-main)] bg-[var(--bg-elevated)] text-[var(--text-muted)]"
                      }`}
                    >
                      <span
                        className="h-1.5 w-1.5 rounded-full"
                        style={{
                          background: isCurrent
                            ? "var(--accent-primary)"
                            : isDone
                              ? "var(--status-ready)"
                              : "var(--text-muted)",
                        }}
                      />
                      {phase.label}
                    </span>
                    {idx < SEASON_PHASES.length - 1 ? (
                      <span className="text-[10px] text-[var(--text-muted)]">›</span>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col gap-1.5 lg:items-end">
            <div className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-[var(--text-muted)]">
              {currentPhase === "preseason"
                ? "Unlocks on First Weekly Deep Sync"
                : "Deep Sync Modules"}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {unlockModules.map((m) => (
                <Link
                  key={m.label}
                  href={m.href}
                  className="inline-flex items-center gap-1 rounded-full border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--text-secondary)] transition hover:border-[var(--accent-stroke)] hover:text-[var(--text-primary)]"
                >
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{
                      background: m.live ? "var(--status-ready)" : "var(--status-discord)",
                    }}
                  />
                  {m.label}
                </Link>
              ))}
            </div>
          </div>
        </section>

        {/* Main 2-Column Layout */}
        <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[62fr_38fr]">
          {/* Left: Coach Power Table */}
          <section className="cd-card overflow-hidden">
            <div className="flex items-center justify-between gap-3 px-4 pb-3 pt-4">
              <div className="flex items-center gap-2.5">
                <span className="h-[18px] w-[3px] rounded-sm bg-[var(--accent-primary)]" />
                <h2 className="font-display text-[21px] font-extrabold uppercase tracking-wider text-[var(--text-primary)]">
                  Coach Power Table
                </h2>
              </div>
              <span className="font-mono-tabular text-[11px] font-semibold uppercase text-[var(--accent-secondary)]">
                Live Elo · {coaches.length} Coaches
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[620px] border-collapse text-left">
                <thead>
                  <tr className="border-y border-[var(--border-main)] text-[10px] font-bold uppercase tracking-[0.1em] text-[var(--text-muted)]">
                    <th className="w-10 px-3 py-2">#</th>
                    <th className="px-3 py-2">Coach / Team</th>
                    <th className="px-2 py-2 text-center">AP</th>
                    <th className="px-2 py-2 text-center">OVR</th>
                    <th className="px-2 py-2 text-right">Elo</th>
                    <th className="px-2 py-2 text-right">Delta</th>
                    <th className="px-2 py-2 text-center">W-L</th>
                    <th className="px-3 py-2 text-right">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {coaches.length === 0 ? (
                    <tr>
                      <td
                        colSpan={8}
                        className="px-6 py-10 text-center text-sm text-[var(--text-muted)]"
                      >
                        Live Dynasty member data is temporarily unavailable. Refresh shortly.
                      </td>
                    </tr>
                  ) : (
                    coaches.map((coach, idx) => (
                      <tr
                        key={coach.memberUserId}
                        style={{ borderLeft: `3px solid ${coach.accentColor}` }}
                        className={`border-b border-[var(--border-main)] last:border-b-0 ${
                          idx === 0 ? "bg-[var(--bg-elevated)]" : ""
                        }`}
                      >
                        <td
                          className="px-3 py-3 font-mono-tabular text-[13px] font-bold"
                          style={{
                            color: idx === 0 ? "var(--accent-primary)" : "var(--text-muted)",
                          }}
                        >
                          {coach.rank}
                        </td>
                        <td className="px-3 py-2.5">
                          <Link
                            href={`/teams/${coach.teamSlug}`}
                            className="group flex items-center gap-3"
                          >
                            <TeamMedallion
                              slug={coach.logoSlug}
                              teamName={coach.teamName}
                              size={38}
                            />
                            <div className="min-w-0">
                              <div className="text-[15px] font-bold leading-tight text-[var(--text-primary)] group-hover:text-[var(--accent-primary)]">
                                {coach.coachName}
                              </div>
                              <div className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">
                                {coach.teamName} · {coach.conference}
                              </div>
                            </div>
                          </Link>
                        </td>
                        <td className="px-2 py-2.5 text-center font-mono-tabular text-[12.5px] font-semibold text-[var(--text-primary)]">
                          {coach.apRank ? `#${coach.apRank}` : "NR"}
                        </td>
                        <td className="px-2 py-2.5 text-center font-mono-tabular text-[12.5px] font-semibold text-[var(--text-primary)]">
                          {coach.overall ?? "N/A"}
                        </td>
                        <td className="px-2 py-2.5 text-right font-mono-tabular text-sm font-bold text-[var(--text-primary)]">
                          {coach.elo.toLocaleString("en-US")}
                        </td>
                        <td
                          className="px-2 py-2.5 text-right font-mono-tabular text-xs font-semibold"
                          style={{
                            color:
                              coach.eloDelta > 0
                                ? "var(--status-ready)"
                                : coach.eloDelta < 0
                                  ? "var(--status-not)"
                                  : "var(--text-muted)",
                          }}
                        >
                          {coach.eloDelta > 0 ? `+${coach.eloDelta}` : coach.eloDelta}
                        </td>
                        <td className="px-2 py-2.5 text-center font-mono-tabular text-[12.5px] text-[var(--text-secondary)]">
                          {coach.record}
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <StatusPill status={coach.readyStatus} />
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-main)] px-4 py-2.5 text-[11px] text-[var(--text-muted)]">
              <span>Sorted by Elo, then AP rank while tied at the 1,500 Preseason baseline</span>
              <div className="flex flex-wrap items-center gap-2">
                <StatusPill status="ready" />
                <StatusPill status="discord" />
                <StatusPill status="not" />
              </div>
            </div>
          </section>

          {/* Right: League Pulse Stack */}
          <div className="flex flex-col gap-4">
            {/* Chaos Blitz Room Card */}
            <section className="cd-card flex flex-col gap-3 p-4">
              <div className="flex gap-3">
                <img
                  src={BLITZ_COVER_URL}
                  alt="The Chaos Blitz Room"
                  width={88}
                  height={88}
                  className="h-[88px] w-[88px] shrink-0 rounded-[10px] border border-[var(--border-main)] object-cover"
                />
                <div className="flex min-w-0 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded-full bg-[var(--accent-secondary-bg)] px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-[var(--accent-secondary)]">
                      Chaos Blitz Room
                    </span>
                    <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                      {latestEpisode ? `${latestEpisode.weekLabel} · ${formatDurationSeconds(latestEpisode.durationSec)}` : "Audio Archive"}
                    </span>
                  </div>
                  <h3 className="font-display text-lg font-extrabold leading-tight text-[var(--text-primary)]">
                    {latestEpisode?.title ?? "Latest episode will appear here once delivered"}
                  </h3>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    {latestEpisode?.deliveredAt
                      ? formatEtTimestamp(latestEpisode.deliveredAt)
                      : "Weekly dynasty audio show"}
                  </div>
                </div>
              </div>

              {latestEpisode?.audioUrl ? (
                <audio
                  controls
                  preload="none"
                  src={latestEpisode.audioUrl}
                  className="h-9 w-full rounded-lg"
                />
              ) : null}

              <div className="flex items-center justify-between text-xs font-semibold">
                <Link
                  href="/blitz-room"
                  className="text-[var(--accent-secondary)] hover:underline"
                >
                  Read Transcript &amp; Notes
                </Link>
                <Link
                  href="/blitz-room"
                  className="text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  Open Blitz Room Archive →
                </Link>
              </div>
            </section>

            {/* Daily Drive + Record Book Card */}
            <section className="cd-card grid grid-cols-1 gap-3 p-4 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5 sm:border-r sm:border-[var(--border-main)] sm:pr-3">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-extrabold uppercase tracking-[0.1em] text-[var(--accent-primary)]">
                    The Daily Drive
                  </span>
                  <Link
                    href="/newsletter"
                    className="text-[11px] font-semibold text-[var(--accent-secondary)] hover:underline"
                  >
                    Archive
                  </Link>
                </div>
                <div className="text-[13.5px] font-bold leading-snug text-[var(--text-primary)]">
                  {latestNewsletter?.headline ?? "First edition coming after the Preseason advance"}
                </div>
                <div className="text-[11.5px] leading-relaxed text-[var(--text-muted)]">
                  {latestNewsletter?.publishedAt
                    ? `Published ${formatEtTimestamp(latestNewsletter.publishedAt)}`
                    : "The weekly newsletter posts once Week 1 data is in."}
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-extrabold uppercase tracking-[0.1em] text-[var(--accent-primary)]">
                    Record Book
                  </span>
                  <Link
                    href="/records"
                    className="text-[11px] font-semibold text-[var(--accent-secondary)] hover:underline"
                  >
                    View all
                  </Link>
                </div>
                {recentRecords.length > 0 ? (
                  <div className="space-y-1">
                    {recentRecords.slice(0, 2).map((rec) => (
                      <div key={rec.recordKey} className="text-xs text-[var(--text-secondary)]">
                        <span className="font-bold text-[var(--text-primary)]">
                          {rec.displayLabel}:
                        </span>{" "}
                        {rec.displayValue}
                      </div>
                    ))}
                  </div>
                ) : (
                  <>
                    <div className="text-[13.5px] font-bold leading-snug text-[var(--text-primary)]">
                      No records set yet this dynasty
                    </div>
                    <div className="text-[11.5px] leading-relaxed text-[var(--text-muted)]">
                      Streaks, upsets, and titles appear after Week 1 games.
                    </div>
                  </>
                )}
              </div>
            </section>

            {/* Dynasty Data Sync Status Panel */}
            <section className="cd-card flex flex-col gap-2.5 p-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="h-4 w-[3px] rounded-sm bg-[var(--accent-primary)]" />
                  <h2 className="font-display text-lg font-extrabold uppercase tracking-wider text-[var(--text-primary)]">
                    Dynasty Data Sync
                  </h2>
                </div>
                <span className="text-[11px] text-[var(--text-muted)]">
                  {data.syncKind} sync
                </span>
              </div>

              <div className="text-[11.5px] text-[var(--text-secondary)]">
                Last Dynasty API sync:{" "}
                <span className="font-mono-tabular text-[var(--text-primary)]">
                  {data.lastSyncAtText ?? "Unavailable"}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                {feeds.map((feed) => (
                  <div
                    key={feed.name}
                    className="cd-elevated flex items-center justify-between gap-1.5 rounded-lg px-2 py-1.5"
                  >
                    <span className="truncate text-[11.5px] font-semibold text-[var(--text-primary)]">
                      {feed.name}
                    </span>
                    <span
                      style={{
                        background: feed.live
                          ? "var(--status-ready-bg)"
                          : "var(--status-discord-bg)",
                        color: feed.live ? "var(--status-ready)" : "var(--status-discord)",
                      }}
                      className="shrink-0 rounded-full px-1.5 py-0.5 text-[9.5px] font-bold"
                    >
                      {feed.live ? "Live" : "Awaiting"}
                    </span>
                  </div>
                ))}
              </div>

              <div className="text-[11px] text-[var(--text-muted)]">
                Awaiting feeds fill in automatically after the first weekly deep sync following
                Preseason.
              </div>
            </section>
          </div>
        </div>
        {/* Chaos Dynasty X-Post Feed */}
        <XpostFeed feed={data.xpostFeed} />
      </main>
    </div>
  );
}
