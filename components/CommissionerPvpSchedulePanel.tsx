"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { CommissionerPvpGame, CommissionerPvpSide } from "@/lib/pvpScheduler/view";
import { DEFAULT_TIME_ZONE, formatTimeInZone, isValidTimeZone } from "@/lib/pvpScheduler/time";

const BUTTON = "min-h-[44px] rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-2 text-sm font-semibold text-[var(--text-primary)] disabled:opacity-60";

const STATUS: Record<CommissionerPvpGame["status"], string> = {
  requested: "Collecting availability",
  scheduled: "Scheduled",
  no_overlap: "No shared time yet",
  closed: "Closed",
};

const CLOSE: Record<string, string> = {
  played: "Game played",
  period_advanced: "Week advanced",
  window_passed: "Window passed",
  no_window: "No time before the deadline",
  commissioner: "Closed by Commissioner",
};

function CoachDetails({ coach, submittedLabel }: { coach: CommissionerPvpSide; submittedLabel: boolean }) {
  return (
    <div className="flex flex-col gap-1 text-sm text-[var(--text-secondary)]">
      <span className="font-semibold text-[var(--text-primary)]">{coach.name} ({coach.team})</span>
      <span>{submittedLabel ? "Availability submitted" : "Availability not submitted"}</span>
      {!coach.linked ? <span className="font-semibold text-[var(--text-primary)]">Not linked to Discord</span> : null}
      {coach.requestDelivery === "failed" ? (
        <span className="font-semibold text-[var(--text-primary)]">Request DM not delivered</span>
      ) : null}
      {coach.resultDelivery === "delivered" ? <span>Result DM delivered</span> : null}
      {coach.resultDelivery === "retrying" ? (
        <span className="font-semibold text-[var(--text-primary)]">
          Result DM retrying ({coach.resultAttempts} of 5 attempts used)
        </span>
      ) : null}
      {coach.resultDelivery === "failed" ? (
        <span className="font-semibold text-[var(--text-primary)]">
          Result DM not delivered ({coach.resultAttempts} {coach.resultAttempts === 1 ? "attempt" : "attempts"})
        </span>
      ) : null}
      {coach.resultDelivery === "pending" ? <span>Result DM pending</span> : null}
      {coach.reminderDelivery === "failed" ? (
        <span className="font-semibold text-[var(--text-primary)]">Reminder DM not delivered</span>
      ) : null}
    </div>
  );
}

export function CommissionerPvpSchedulePanel() {
  const [games, setGames] = useState<CommissionerPvpGame[]>([]);
  const [zone, setZone] = useState(DEFAULT_TIME_ZONE);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ gameKey: number; resend: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/commissioner/pvp-schedule", { cache: "no-store" });
      const data = (await res.json().catch(() => ({}))) as {
        games?: CommissionerPvpGame[];
        viewerTimeZone?: string | null;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || "Could not load PvP schedules.");
      setGames(data.games ?? []);
      let next = data.viewerTimeZone ?? null;
      if (!isValidTimeZone(next)) {
        try {
          next = Intl.DateTimeFormat().resolvedOptions().timeZone;
        } catch {
          next = DEFAULT_TIME_ZONE;
        }
      }
      setZone(isValidTimeZone(next) ? next : DEFAULT_TIME_ZONE);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load PvP schedules.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function reset(gameKey: number, resend: boolean) {
    setBusy(true);
    try {
      const res = await fetch("/api/commissioner/pvp-schedule", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reset", gameKey, resend }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Could not reset this game.");
      setConfirm(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not reset this game.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="cd-card flex flex-col gap-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-xl font-black text-[var(--text-primary)]">PvP Game Scheduler</h2>
        <button type="button" className={BUTTON} onClick={() => void load()} disabled={busy}>Refresh</button>
      </div>
      {error ? <p role="alert" className="text-sm font-semibold text-[var(--text-primary)]">{error}</p> : null}
      {loading ? <p className="text-sm text-[var(--text-secondary)]">Loading...</p> : null}
      {!loading && !error && games.length === 0 ? (
        <p className="text-sm text-[var(--text-secondary)]">No PvP scheduling records yet.</p>
      ) : null}
      <div className="grid gap-3 md:grid-cols-2">
        {games.map((game) => {
          const canReset = game.isCurrent && game.closeReason !== "played" && game.closeReason !== "period_advanced";
          const confirming = confirm?.gameKey === game.gameKey ? confirm : null;
          return (
            <article key={game.gameKey} className="flex flex-col gap-3 rounded-xl border border-[var(--border-main)] bg-[var(--bg-surface)] p-4">
              <div className="flex flex-wrap justify-between gap-2 text-sm">
                <span className="font-bold text-[var(--text-primary)]">
                  {game.weekLabel}: {game.away.name} at {game.home.name}
                </span>
                <span className="text-[var(--text-secondary)]">
                  {game.partial ? "One coach submitted" : STATUS[game.status]}
                  {game.closeReason ? " (" + (CLOSE[game.closeReason] ?? game.closeReason) + ")" : ""}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <CoachDetails coach={game.away} submittedLabel={game.away.submitted} />
                <CoachDetails coach={game.home} submittedLabel={game.home.submitted} />
              </div>
              {game.scheduledAt ? (
                <div className="text-sm text-[var(--text-secondary)]">
                  <p>Scheduled: {formatTimeInZone(game.scheduledAt, zone)}</p>
                  <p>{game.backupAt ? "Backup: " + formatTimeInZone(game.backupAt, zone) : "No backup time"}</p>
                </div>
              ) : null}
              {game.rescheduleCount > 0 || game.previousScheduledAt ? (
                <div className="text-sm text-[var(--text-secondary)]">
                  <p>Time changes: {game.rescheduleCount}</p>
                  {game.previousScheduledAt ? <p>Previously {formatTimeInZone(game.previousScheduledAt, zone)}</p> : null}
                </div>
              ) : null}
              {game.deadlineRisk ? (
                <p className="text-sm font-semibold text-[var(--text-primary)]">Deadline risk: kickoff is after the advance deadline.</p>
              ) : null}
              <Link href={"/pvp-schedule/" + game.gameKey} className="text-sm font-semibold underline text-[var(--accent-primary)]">
                Open availability grid
              </Link>
              {canReset && !confirming ? (
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={BUTTON} onClick={() => setConfirm({ gameKey: game.gameKey, resend: false })}>
                    Reset
                  </button>
                  <button type="button" className={BUTTON} onClick={() => setConfirm({ gameKey: game.gameKey, resend: true })}>
                    Reset and resend request
                  </button>
                </div>
              ) : null}
              {confirming ? (
                <div className="flex flex-col gap-2 rounded-lg bg-[var(--bg-elevated)] p-3">
                  <p className="text-sm text-[var(--text-primary)]">
                    Clear both coaches&apos; availability and the scheduled time?
                    {confirming.resend ? " Both coaches will receive a new request." : ""}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      className="min-h-[44px] rounded-lg bg-[var(--accent-primary)] px-3 py-2 text-sm font-bold text-[var(--accent-ink)] disabled:opacity-60"
                      onClick={() => void reset(game.gameKey, confirming.resend)}
                    >
                      Confirm reset
                    </button>
                    <button type="button" className={BUTTON} disabled={busy} onClick={() => setConfirm(null)}>
                      Cancel
                    </button>
                  </div>
                </div>
              ) : null}
            </article>
          );
        })}
      </div>
    </section>
  );
}
