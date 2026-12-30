"use client";

import { useState } from "react";
import type { ScheduleGameItem } from "@/lib/website/dashboardData";
import { TeamMedallion } from "./TeamMedallion";
import { PvpScheduleBadge } from "./PvpScheduleBadge";
import type { PvpBadgeCollection } from "@/lib/pvpScheduler/view";

export interface ScheduleClientProps {
  games: ScheduleGameItem[];
  weeks: string[];
  synced: boolean;
  /** Week the tab opens on, resolved on the server. */
  initialWeek?: string;
  pvpSchedules?: PvpBadgeCollection;
}

type FilterKind = "all" | "pvp" | "ranked";

export function ScheduleClient({ games, weeks, synced, initialWeek, pvpSchedules }: ScheduleClientProps) {
  const [selectedWeek, setSelectedWeek] = useState<string>(
    initialWeek && weeks.includes(initialWeek) ? initialWeek : (weeks[0] ?? "Week 0"),
  );
  const [filter, setFilter] = useState<FilterKind>("all");

  if (!synced || games.length === 0) {
    return (
      <section className="cd-card p-8 text-center">
        <div className="mx-auto max-w-xl space-y-3">
          <span className="inline-flex rounded-full bg-[var(--status-discord-bg)] px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[var(--status-discord)]">
            Awaiting First Weekly Deep Sync
          </span>
          <h2 className="font-display text-2xl font-extrabold uppercase tracking-wide text-[var(--text-primary)]">
            Schedule &amp; Matchups Unlock After the First Weekly Advance
          </h2>
          <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
            ChaosTwo is waiting on its first weekly advance and deep sync. As soon as the dynasty advances
            and completes its first weekly deep sync, every game card, User vs User
            spotlight, Elo win probability bar, and stored matchup preview will populate here
            automatically.
          </p>
        </div>
      </section>
    );
  }

  const weekGames = games.filter((g) => g.weekLabel === selectedWeek);
  const filtered = weekGames.filter((g) => {
    if (filter === "pvp") return g.isUserVsUser;
    if (filter === "ranked") return g.isRanked;
    return true;
  });

  const spotlight = filtered.find((g) => g.isUserVsUser) ?? filtered[0];
  const rest = spotlight ? filtered.filter((g) => g.key !== spotlight.key) : filtered;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1 rounded-xl border border-[var(--border-main)] bg-[var(--bg-surface)] p-1">
          {weeks.map((wk) => {
            const active = selectedWeek === wk;
            return (
              <button
                key={wk}
                type="button"
                onClick={() => setSelectedWeek(wk)}
                className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                  active
                    ? "bg-[var(--accent-primary)] text-[var(--accent-ink)]"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                {wk}
              </button>
            );
          })}
        </div>

        <div className="flex gap-1.5">
          {(
            [
              ["all", "All Games"],
              ["pvp", "User vs User"],
              ["ranked", "Ranked"],
            ] as const
          ).map(([id, label]) => {
            const active = filter === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setFilter(id)}
                className={`cursor-pointer rounded-full border px-3 py-1.5 text-xs font-bold transition ${
                  active
                    ? "border-[var(--accent-stroke)] bg-[var(--accent-tint)] text-[var(--accent-primary)]"
                    : "border-[var(--border-main)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>

      {spotlight ? (
        <section
          style={{ borderTop: "3px solid var(--accent-primary)" }}
          className="cd-card p-5"
        >
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <span className="rounded-full bg-[var(--accent-secondary-bg)] px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-widest text-[var(--accent-secondary)]">
              {spotlight.isUserVsUser ? "User vs User Spotlight" : "Featured Matchup"}
            </span>
            <span className="text-xs text-[var(--text-muted)]">
              {spotlight.played ? "Final" : "Upcoming"} · {spotlight.weekLabel}
            </span>
          </div>

          <div className="grid grid-cols-1 items-center gap-6 md:grid-cols-[1fr_auto_1fr]">
            <div className="flex items-center gap-4">
              <TeamMedallion
                slug={spotlight.homeLogoSlug}
                teamName={spotlight.homeTeam}
                size={68}
              />
              <div>
                <div className="text-[10px] font-bold uppercase tracking-widest text-[var(--text-muted)]">
                  Home
                </div>
                <div className="font-display text-3xl font-black uppercase leading-none text-[var(--text-primary)]">
                  {spotlight.homeRank ? `#${spotlight.homeRank} ` : ""}
                  {spotlight.homeTeam}
                </div>
                <div className="mt-1 text-sm font-bold text-[var(--accent-primary)]">
                  {spotlight.homeCoach ?? "CPU"}
                </div>
              </div>
            </div>

            <div className="text-center font-display text-3xl font-black text-[var(--text-muted)]">
              {spotlight.played
                ? `${spotlight.homeScore ?? 0} : ${spotlight.awayScore ?? 0}`
                : "VS"}
            </div>

            <div className="flex items-center justify-end gap-4 text-right">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-widest text-[var(--text-muted)]">
                  Away
                </div>
                <div className="font-display text-3xl font-black uppercase leading-none text-[var(--text-primary)]">
                  {spotlight.awayRank ? `#${spotlight.awayRank} ` : ""}
                  {spotlight.awayTeam}
                </div>
                <div className="mt-1 text-sm font-bold text-[var(--accent-primary)]">
                  {spotlight.awayCoach ?? "CPU"}
                </div>
              </div>
              <TeamMedallion
                slug={spotlight.awayLogoSlug}
                teamName={spotlight.awayTeam}
                size={68}
              />
            </div>
          </div>
          {spotlight.isUserVsUser && pvpSchedules?.badges[String(spotlight.key)] ? (
            <div className="mt-4">
              <PvpScheduleBadge
                status={pvpSchedules.badges[String(spotlight.key)].status}
                scheduledAt={pvpSchedules.badges[String(spotlight.key)].scheduledAt}
                backupAt={pvpSchedules.badges[String(spotlight.key)].backupAt}
                viewerTimeZone={pvpSchedules.viewerTimeZone}
                availabilityHref={pvpSchedules.badges[String(spotlight.key)].link}
                played={spotlight.played}
              />
            </div>
          ) : null}

          {spotlight.preview ? (
            <div className="mt-4 rounded-xl border border-[var(--border-main)] bg-[var(--bg-elevated)] p-3">
              <div className="mb-1.5 flex items-center justify-between text-xs font-bold text-[var(--text-secondary)]">
                <span>
                  {spotlight.homeTeam}{" "}
                  <span className="font-mono-tabular text-[var(--text-primary)]">
                    {Math.round(spotlight.preview.projection.homeWinProbability * 100)}%
                  </span>
                </span>
                <span className="text-[10px] uppercase tracking-widest text-[var(--text-muted)]">
                  Projected Win Probability
                </span>
                <span>
                  {spotlight.awayTeam}{" "}
                  <span className="font-mono-tabular text-[var(--text-primary)]">
                    {Math.round((1 - spotlight.preview.projection.homeWinProbability) * 100)}%
                  </span>
                </span>
              </div>
              <div className="flex h-2.5 overflow-hidden rounded-full bg-[var(--track-bg)]">
                <div
                  style={{
                    width: `${Math.round(spotlight.preview.projection.homeWinProbability * 100)}%`,
                    background: spotlight.homeAccent,
                  }}
                />
                <div
                  style={{
                    width: `${Math.round((1 - spotlight.preview.projection.homeWinProbability) * 100)}%`,
                    background: spotlight.awayAccent,
                  }}
                />
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {rest.map((g) => (
          <article key={g.key} className="cd-card flex flex-col gap-3 p-4">
            <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider">
              <span
                className={
                  g.isUserVsUser ? "text-[var(--accent-secondary)]" : "text-[var(--text-muted)]"
                }
              >
                {g.isUserVsUser ? "User vs User" : "User Game"}
              </span>
              <span className="rounded-full border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[var(--text-secondary)]">
                {g.played ? "Final" : "Upcoming"}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <TeamMedallion slug={g.homeLogoSlug} teamName={g.homeTeam} size={34} />
                <div>
                  <div className="text-sm font-bold text-[var(--text-primary)]">
                    {g.homeRank ? `#${g.homeRank} ` : ""}
                    {g.homeTeam}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    Home · {g.homeCoach ?? "CPU"}
                  </div>
                </div>
              </div>
              {g.played ? (
                <span className="font-mono-tabular text-base font-bold text-[var(--text-primary)]">
                  {g.homeScore}
                </span>
              ) : null}
            </div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <TeamMedallion slug={g.awayLogoSlug} teamName={g.awayTeam} size={34} />
                <div>
                  <div className="text-sm font-bold text-[var(--text-primary)]">
                    {g.awayRank ? `#${g.awayRank} ` : ""}
                    {g.awayTeam}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    Away · {g.awayCoach ?? "CPU"}
                  </div>
                </div>
              </div>
              {g.played ? (
                <span className="font-mono-tabular text-base font-bold text-[var(--text-primary)]">
                  {g.awayScore}
                </span>
              ) : null}
            </div>
            {g.isUserVsUser && pvpSchedules?.badges[String(g.key)] ? (
              <PvpScheduleBadge
                status={pvpSchedules.badges[String(g.key)].status}
                scheduledAt={pvpSchedules.badges[String(g.key)].scheduledAt}
                backupAt={pvpSchedules.badges[String(g.key)].backupAt}
                viewerTimeZone={pvpSchedules.viewerTimeZone}
                availabilityHref={pvpSchedules.badges[String(g.key)].link}
                played={g.played}
              />
            ) : null}
          </article>
        ))}
      </div>
    </div>
  );
}
