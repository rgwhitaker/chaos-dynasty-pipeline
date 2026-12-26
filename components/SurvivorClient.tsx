"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useViewerCoach } from "./ViewerCoachProvider";
import type { SurvivorPageData } from "@/lib/pickem";

function formatSpread(spread: number | null): string {
  if (spread === null || !Number.isFinite(spread)) return "";
  if (Math.abs(spread) < 0.05) return "PK";
  return spread > 0 ? `+${spread.toFixed(1)}` : spread.toFixed(1);
}

function formatDeadlineEt(iso: string | null): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(new Date(ms));
}

export function SurvivorClient({ data }: { data: SurvivorPageData }) {
  const router = useRouter();
  const viewer = useViewerCoach();

  const [search, setSearch] = useState("");
  const [onlyRankedOrHuman, setOnlyRankedOrHuman] = useState(false);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [message, setMessage] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const canPick =
    viewer.signedIn &&
    data.viewerAlive &&
    !data.lockState.locked &&
    data.storageReady;

  const deadlineLabel = formatDeadlineEt(data.lockState.lockAtIso);
  const aliveCount = data.board.filter((m) => m.alive).length;

  const filteredTeams = useMemo(() => {
    const q = search.trim().toLowerCase();
    return data.selectableTeams.filter((t) => {
      if (onlyRankedOrHuman && !t.coachName && !t.teamRank) {
        return false;
      }
      if (!q) return true;
      return (
        t.teamName.toLowerCase().includes(q) ||
        t.opponentTeamName.toLowerCase().includes(q) ||
        (t.coachName?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [data.selectableTeams, search, onlyRankedOrHuman]);

  async function handleSelectTeam(gameKey: number, pickedTeamKey: number, teamName: string) {
    if (!canPick) return;
    setSavingKey(`${gameKey}-${pickedTeamKey}`);
    setMessage(null);
    try {
      const res = await fetch("/api/survivor/pick", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          weekIndex: data.activeWeek.weekIndex,
          gameKey,
          pickedTeamKey,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; pickedTeamName?: string; error?: string };
      if (!res.ok) {
        setMessage({ kind: "err", text: json.error ?? "Could not save Survivor pick." });
      } else {
        setMessage({
          kind: "ok",
          text: `Locked in ${json.pickedTeamName ?? teamName} for ${data.activeWeek.weekLabel}.`,
        });
        router.refresh();
      }
    } catch {
      setMessage({ kind: "err", text: "Network error while saving Survivor pick." });
    } finally {
      setSavingKey(null);
    }
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Week bar and rules summary */}
      <section className="cd-card flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          {data.weeks.map((w) => {
            const active = w.weekIndex === data.activeWeek.weekIndex;
            return (
              <Link
                key={w.weekIndex}
                href={`/survivor?week=${w.weekIndex}`}
                className={`rounded-lg border px-3 py-1.5 text-xs font-bold transition ${
                  active
                    ? "border-[var(--accent-stroke)] bg-[var(--accent-tint)] text-[var(--accent-primary)]"
                    : "border-[var(--border-main)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                {w.weekLabel}
              </Link>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          <span className="rounded-full bg-[var(--accent-tint)] px-2.5 py-1 font-bold text-[var(--accent-primary)]">
            {aliveCount} of {data.board.length} Alive
          </span>
          <span className="rounded-full border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2.5 py-1 font-semibold text-[var(--text-secondary)]">
            {data.settings.maxStrikes === 1
              ? "1 Strike Elimination"
              : `${data.settings.maxStrikes} Strikes Allowed`}
          </span>
          {deadlineLabel ? (
            <span className="text-[var(--text-secondary)]">Locks {deadlineLabel}</span>
          ) : null}
          <Link
            href="/pickem"
            className="rounded-lg border border-[var(--border-main)] px-2.5 py-1 font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            Go to Pick&apos;em
          </Link>
        </div>
      </section>

      {/* Sign in banner */}
      {!viewer.signedIn ? (
        <section className="cd-card flex flex-col items-start justify-between gap-3 border-[var(--accent-stroke)] p-4 sm:flex-row sm:items-center">
          <div>
            <div className="text-sm font-bold text-[var(--text-primary)]">
              Ready to lock in your {data.activeWeek.weekLabel} Survivor pick?
            </div>
            <p className="text-xs text-[var(--text-secondary)]">
              Pick one team to win straight up. Once you use a school, you cannot pick them again all season.
            </p>
          </div>
          <Link
            href="/api/auth/discord/login?next=/survivor"
            className="rounded-lg bg-[var(--accent-primary)] px-4 py-2 text-xs font-extrabold uppercase tracking-wider text-[var(--accent-ink)] transition hover:opacity-90"
          >
            Sign in with Discord
          </Link>
        </section>
      ) : null}

      {viewer.signedIn && !data.viewerAlive ? (
        <section className="cd-card border-[var(--status-not)] bg-[var(--status-not-bg)] p-4 text-sm font-bold text-[var(--status-not)]">
          You have reached {data.viewerStrikes} of {data.settings.maxStrikes} strikes and are eliminated from the Season {data.seasonYear} Survivor pool.
        </section>
      ) : null}

      {/* Survivor Board */}
      <section className="cd-card flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-2xl font-black uppercase tracking-wide text-[var(--text-primary)]">
            Survivor Board
          </h2>
          <span className="text-xs text-[var(--text-secondary)]">
            {data.lockState.locked
              ? `All ${data.activeWeek.weekLabel} picks are revealed.`
              : `Other coaches' ${data.activeWeek.weekLabel} picks stay hidden until lock.`}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {data.board.map((member) => (
            <article
              key={member.coachTeamKey}
              className={`flex flex-col gap-2.5 rounded-xl border p-3.5 ${
                member.alive
                  ? "border-[var(--border-main)] bg-[var(--bg-elevated)]"
                  : "border-[var(--status-not)]/40 bg-[var(--bg-row-alt)] opacity-75"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-base font-extrabold text-[var(--text-primary)]">
                    {member.coachDisplayName}
                  </div>
                  <div className="text-xs text-[var(--text-secondary)]">{member.coachTeamName}</div>
                </div>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider ${
                    member.alive
                      ? "bg-[var(--status-ready-bg)] text-[var(--status-ready)]"
                      : "bg-[var(--status-not-bg)] text-[var(--status-not)]"
                  }`}
                >
                  {member.alive ? "Alive" : `Out (${member.eliminatedWeekLabel ?? "Eliminated"})`}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--text-secondary)]">
                <span>
                  Strikes:{" "}
                  <strong className="font-mono-tabular text-[var(--text-primary)]">
                    {member.strikes}/{member.maxStrikes}
                  </strong>
                </span>
                <span>
                  Survived:{" "}
                  <strong className="font-mono-tabular text-[var(--text-primary)]">
                    {member.survivedWeeks} wk{member.survivedWeeks === 1 ? "" : "s"}
                  </strong>
                </span>
              </div>

              <div className="rounded-lg border border-[var(--border-main)] bg-[var(--bg-surface)] px-2.5 py-2 text-xs">
                <span className="text-[var(--text-muted)]">{data.activeWeek.weekLabel}: </span>
                {member.currentWeekPick ? (
                  <strong className="text-[var(--text-primary)]">
                    {member.currentWeekPick.hidden
                      ? "Locked in"
                      : `${member.currentWeekPick.pickedTeamName} vs ${member.currentWeekPick.opponentTeamName}`}
                  </strong>
                ) : (
                  <span className="text-[var(--text-muted)]">No pick yet</span>
                )}
              </div>

              {member.usedTeams.length > 0 ? (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {member.usedTeams.map((u) => (
                    <span
                      key={`${u.weekIndex}-${u.teamKey}`}
                      className={`rounded-md border px-2 py-0.5 text-[10.5px] font-semibold ${
                        u.resultStatus === "survived"
                          ? "border-[var(--status-ready)]/40 bg-[var(--status-ready-bg)] text-[var(--status-ready)]"
                          : u.resultStatus === "eliminated"
                            ? "border-[var(--status-not)]/40 bg-[var(--status-not-bg)] text-[var(--status-not)]"
                            : "border-[var(--border-main)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                      }`}
                    >
                      {u.weekLabel}: {u.teamName}
                    </span>
                  ))}
                </div>
              ) : (
                <div className="text-[11px] text-[var(--text-muted)]">No teams used yet.</div>
              )}
            </article>
          ))}
        </div>
      </section>

      {/* Pick Selector for Signed-In Alive Members */}
      {canPick ? (
        <section className="cd-card flex flex-col gap-4 p-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="font-display text-2xl font-black uppercase tracking-wide text-[var(--text-primary)]">
                Pick Your {data.activeWeek.weekLabel} Survivor Team
              </h2>
              {data.viewerCurrentPick ? (
                <p className="text-xs text-[var(--accent-primary)]">
                  Current pick: <strong>{data.viewerCurrentPick.pickedTeamName}</strong> vs{" "}
                  {data.viewerCurrentPick.opponentTeamName}. You can switch before lock.
                </p>
              ) : (
                <p className="text-xs text-[var(--text-secondary)]">
                  Choose any team playing in {data.activeWeek.weekLabel} to win straight up.
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search school or coach..."
                className="rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs text-[var(--text-primary)]"
              />
              <button
                type="button"
                onClick={() => setOnlyRankedOrHuman((v) => !v)}
                className={`rounded-lg border px-2.5 py-1.5 text-xs font-bold ${
                  onlyRankedOrHuman
                    ? "border-[var(--accent-stroke)] bg-[var(--accent-tint)] text-[var(--accent-primary)]"
                    : "border-[var(--border-main)] text-[var(--text-secondary)]"
                }`}
              >
                Top 25 &amp; Coaches Only
              </button>
            </div>
          </div>

          {message ? (
            <p
              className={`text-xs font-bold ${
                message.kind === "ok"
                  ? "text-[var(--status-ready)]"
                  : "text-[var(--status-not)]"
              }`}
            >
              {message.text}
            </p>
          ) : null}

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {filteredTeams.slice(0, 60).map((t) => {
              const isSelected =
                data.viewerCurrentPick?.pickedTeamKey === t.teamKey &&
                data.viewerCurrentPick?.gameKey === t.gameKey;
              const busy = savingKey === `${t.gameKey}-${t.teamKey}`;
              const disabled = t.alreadyUsed || t.isPlayed || Boolean(savingKey);

              return (
                <button
                  key={`${t.gameKey}-${t.teamKey}`}
                  type="button"
                  disabled={disabled}
                  onClick={() => handleSelectTeam(t.gameKey, t.teamKey, t.teamName)}
                  className={`flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition ${
                    isSelected
                      ? "border-[var(--accent-primary)] bg-[var(--accent-tint)]"
                      : t.alreadyUsed
                        ? "border-[var(--border-main)] bg-[var(--bg-row-alt)] opacity-45"
                        : "border-[var(--border-main)] bg-[var(--bg-elevated)] hover:border-[var(--accent-stroke)]"
                  } disabled:cursor-not-allowed`}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="text-sm font-extrabold text-[var(--text-primary)]">
                      {t.teamRank ? `#${t.teamRank} ` : ""}
                      {t.teamName}
                    </span>
                    {t.spreadForTeam !== null ? (
                      <span className="font-mono-tabular text-xs font-bold text-[var(--accent-primary)]">
                        {formatSpread(t.spreadForTeam)}
                      </span>
                    ) : null}
                  </div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    {t.isHome ? "vs" : "at"} {t.opponentRank ? `#${t.opponentRank} ` : ""}
                    {t.opponentTeamName}
                  </div>
                  <div className="flex w-full items-center justify-between text-[11px] text-[var(--text-muted)]">
                    <span>{t.coachName ? `Coach: ${t.coachName}` : "CPU"}</span>
                    <span>
                      {busy
                        ? "Saving..."
                        : isSelected
                          ? "Selected"
                          : t.alreadyUsed
                            ? "Already Used"
                            : t.isPlayed
                              ? "Played"
                              : "Pick"}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      ) : null}
    </div>
  );
}
