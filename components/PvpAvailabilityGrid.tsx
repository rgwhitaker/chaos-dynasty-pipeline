"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  COMMON_TIME_ZONES,
  DEFAULT_TIME_ZONE,
  formatDayHeading,
  formatTimeInZone,
  getCalendarDayInTimeZone,
  isValidTimeZone,
  MS_PER_HOUR,
} from "@/lib/pvpScheduler/time";
import { gapText } from "@/lib/pvpScheduler/messages";
import type { PvpGridView } from "@/lib/pvpScheduler/view";

const FIELD = "min-h-[44px] w-full rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-2 text-sm text-[var(--text-primary)]";

function zoneLabel(zone: string): string {
  return COMMON_TIME_ZONES.find((z) => z.value === zone)?.label ?? zone.replace(/_/g, " ");
}

export function PvpAvailabilityGrid({ initial }: { initial: PvpGridView }) {
  const [view, setView] = useState(initial);
  const [zone, setZone] = useState(initial.savedTimeZone ?? DEFAULT_TIME_ZONE);
  const [browserZone, setBrowserZone] = useState<string | null>(null);
  const [needsZone, setNeedsZone] = useState(false);
  const [editingZone, setEditingZone] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [selected, setSelected] = useState<string[]>(initial.selectedBlocks);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const initialized = useRef(false);

  async function saveZone(next: string) {
    if (!isValidTimeZone(next)) {
      setError("Pick a valid time zone.");
      return;
    }
    setZone(next);
    setError(null);
    try {
      const res = await fetch("/api/pvp-schedule/timezone", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ timeZone: next }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Could not save your time zone.");
      setNeedsZone(false);
      setEditingZone(false);
      setView((v) => ({ ...v, savedTimeZone: next }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save your time zone.");
    }
  }

  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;
    let detected: string | undefined;
    try {
      detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      detected = undefined;
    }
    if (isValidTimeZone(detected)) setBrowserZone(detected);
    if (!initial.savedTimeZone) {
      if (isValidTimeZone(detected)) {
        setZone(detected);
        if (initial.isParticipant && initial.enabled) void saveZone(detected);
      } else {
        setZone(DEFAULT_TIME_ZONE);
        setNeedsZone(initial.isParticipant);
        setEditingZone(initial.isParticipant);
      }
    }
    setSelected((s) => s.filter((t) => initial.blocks.includes(t)));
  }, [initial]);

  const groups = useMemo(() => {
    const map = new Map<string, { heading: string; blocks: string[] }>();
    for (const block of view.blocks) {
      const day = getCalendarDayInTimeZone(block, zone);
      let group = map.get(day);
      if (!group) {
        group = { heading: formatDayHeading(block, zone), blocks: [] };
        map.set(day, group);
      }
      group.blocks.push(block);
    }
    return [...map.entries()];
  }, [view.blocks, zone]);

  const zoneOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const z of COMMON_TIME_ZONES) map.set(z.value, z.label);
    for (const z of [zone, browserZone, view.savedTimeZone]) {
      if (z && !map.has(z)) map.set(z, zoneLabel(z));
    }
    if (showAll && typeof Intl.supportedValuesOf === "function") {
      for (const z of Intl.supportedValuesOf("timeZone")) {
        if (!map.has(z)) map.set(z, z.replace(/_/g, " "));
      }
    }
    return [...map.entries()];
  }, [zone, browserZone, view.savedTimeZone, showAll]);

  async function refresh() {
    try {
      const res = await fetch("/api/pvp-schedule/" + view.gameKey, { cache: "no-store" });
      if (!res.ok) return;
      const next = (await res.json()) as PvpGridView;
      setView(next);
      setSelected((s) => s.filter((t) => next.blocks.includes(t)));
    } catch {
      /* Leave the current view in place. */
    }
  }

  async function submit() {
    if (needsZone) {
      setError("Pick a valid time zone before submitting.");
      setEditingZone(true);
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/pvp-schedule/" + view.gameKey, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ blocks: selected, timeZone: zone }),
      });
      const data = (await res.json().catch(() => ({}))) as PvpGridView & { error?: string };
      if (!res.ok) {
        setError(data.error || "Could not save availability.");
        if (res.status === 400 || res.status === 409) await refresh();
        return;
      }
      setView(data);
      setSelected(data.selectedBlocks);
      setNotice("Your availability was saved.");
    } catch {
      setError("Network error, try again.");
    } finally {
      setSaving(false);
    }
  }

  const header =
    view.weekLabel + ": " + view.awayCoachName + " (" + view.awayTeamName + ") at " +
    view.homeCoachName + " (" + view.homeTeamName + ")";

  let status = "Pick the hours you can play.";
  if (view.status === "scheduled") status = "Kickoff is scheduled.";
  else if (view.status === "closed") status = "Scheduling for this game is closed.";
  else if (view.status === "no_overlap") status = "No shared time yet. Update your availability to try again.";
  else if (view.submitted) status = "Waiting for your opponent.";

  const time = (iso: string) => formatTimeInZone(iso, zone);
  const scheduledEditable = view.status === "scheduled" && view.editable;
  const open = view.status === "requested" || view.status === "no_overlap" || scheduledEditable;

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 pb-24">
      <section className="cd-card flex flex-col gap-2 p-4 sm:p-5">
        <h1 className="font-display text-2xl font-black text-[var(--text-primary)] sm:text-3xl">{header}</h1>
        <p className="text-sm font-semibold text-[var(--accent-primary)]">{status}</p>
        <p className="text-sm text-[var(--text-secondary)]">
          {view.deadlineSource === "paused_48h"
            ? "The advance clock is paused by the Commissioner. Choose a time before " + time(view.windowEndAt) + "."
            : view.deadlineSource === "deadline" && view.deadlineAt
              ? "Advance deadline: " + time(view.deadlineAt) + "."
              : "Scheduling window ends: " + time(view.windowEndAt) + "."}
        </p>
      </section>

      <section className="cd-card flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm text-[var(--text-secondary)]">
            Times shown in <b className="text-[var(--text-primary)]">{zoneLabel(zone)}</b>
          </span>
          {view.isParticipant && view.enabled ? (
            <button
              type="button"
              className="min-h-[44px] rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-4 text-sm font-semibold text-[var(--text-primary)]"
              onClick={() => setEditingZone((v) => !v)}
            >
              Change
            </button>
          ) : null}
        </div>
        {editingZone && view.isParticipant ? (
          <div className="flex flex-col gap-2">
            <label htmlFor="pvp-time-zone" className="text-sm font-semibold text-[var(--text-primary)]">
              Your time zone
            </label>
            <select
              id="pvp-time-zone"
              className={FIELD}
              value={needsZone ? "" : zone}
              onChange={(e) => void saveZone(e.target.value)}
            >
              {needsZone ? <option value="">Choose a time zone</option> : null}
              {zoneOptions.map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
            {!showAll ? (
              <button
                type="button"
                className="min-h-[44px] self-start text-sm font-semibold underline text-[var(--accent-primary)]"
                onClick={() => setShowAll(true)}
              >
                More zones
              </button>
            ) : null}
          </div>
        ) : null}
      </section>

      {error ? <p role="alert" className="cd-card p-3 text-sm font-semibold text-[var(--text-primary)]">{error}</p> : null}
      {notice ? <p role="status" className="text-sm text-[var(--text-secondary)]">{notice}</p> : null}

      {view.scheduledAt && (view.status === "scheduled" || view.status === "closed") ? (
        <section className="cd-card flex flex-col gap-2 p-4 sm:p-5">
          <p className="text-lg font-bold text-[var(--text-primary)]">Scheduled: {time(view.scheduledAt)}</p>
          <p className="text-sm text-[var(--text-secondary)]">
            {view.backupAt ? "Backup: " + time(view.backupAt) : "No backup time was found on the next day."}
          </p>
          {view.deadlineRisk ? (
            <p className="text-sm font-semibold text-[var(--text-primary)]">
              This kickoff is now after the advance deadline. The Commissioner has been notified.
            </p>
          ) : null}
          {view.status === "scheduled" && view.isParticipant ? (
            <p className="text-sm text-[var(--text-secondary)]">{scheduledEditable
                ? "Need a different time? Update your blocks and I will re-match and let " + view.opponentName + " know."
                : "Kickoff time has arrived, so times can no longer change. Ask the Commissioner if something came up."}</p>
          ) : null}
          <Link
            href={"/watch/" + view.gameKey}
            className="mt-1 inline-flex min-h-[44px] items-center justify-center self-start rounded-lg bg-[var(--accent-primary)] px-4 text-sm font-bold text-[var(--accent-ink)]"
          >
            Open Watch Party
          </Link>
        </section>
      ) : null}

      {!view.isParticipant ? (
        <section className="cd-card flex flex-col gap-3 p-4">
          {!view.scheduledAt && view.status !== "closed" ? (
            <p className="text-sm text-[var(--text-secondary)]">Not scheduled yet</p>
          ) : null}
          {!view.signedIn ? (
            <a
              href={"/api/auth/discord/login?returnTo=" + encodeURIComponent("/pvp-schedule/" + view.gameKey)}
              className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-[var(--accent-primary)] px-4 text-sm font-bold text-[var(--accent-ink)]"
            >
              Sign in with Discord
            </a>
          ) : (
            <p className="text-sm text-[var(--text-secondary)]">Only the two coaches in this game can submit availability.</p>
          )}
        </section>
      ) : null}

      {view.isParticipant && view.status === "no_overlap" && view.nearMisses.length > 0 ? (
        <section className="cd-card flex flex-col gap-2 p-4">
          <h2 className="text-base font-bold text-[var(--text-primary)]">Closest options</h2>
          <ol className="flex list-inside list-decimal flex-col gap-2 text-sm text-[var(--text-secondary)]">
            {view.nearMisses.map((m) => {
              const mine = view.side === "home" ? m.home : m.away;
              const theirs = view.side === "home" ? m.away : m.home;
              const later = Date.parse(m.home) >= Date.parse(m.away) ? m.home : m.away;
              return (
                <li key={m.home + "|" + m.away}>
                  You picked {time(mine)}, {view.opponentName} picked {time(theirs)}, {gapText(m.gapMinutes)} apart.
                  {" "}You could meet at {time(later)}.
                </li>
              );
            })}
          </ol>
        </section>
      ) : null}

      {view.isParticipant && open && !view.enabled ? (
        <section className="cd-card p-4 text-sm text-[var(--text-secondary)]">PvP scheduling is not open yet.</section>
      ) : null}

      {view.isParticipant && open && view.enabled ? (
        <>
          <p className="text-sm text-[var(--text-secondary)]">
            {view.opponentSubmitted ? view.opponentName + " has submitted" : "Waiting on " + view.opponentName}
          </p>
          {groups.length === 0 ? (
            <p className="cd-card p-4 text-sm text-[var(--text-secondary)]">No open 1 hour blocks remain before the advance deadline.</p>
          ) : (
            groups.map(([day, group]) => (
              <section key={day} className="cd-card flex flex-col gap-3 p-3 sm:p-4">
                <h2 className="text-base font-bold text-[var(--text-primary)]">{group.heading}</h2>
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                  {group.blocks.map((block) => {
                    const active = selected.includes(block);
                    const end = new Date(Date.parse(block) + MS_PER_HOUR).toISOString();
                    return (
                      <button
                        key={block}
                        type="button"
                        aria-pressed={active}
                        aria-label={formatDayHeading(block, zone) + ", " + formatTimeInZone(block, zone, false) + " to " + formatTimeInZone(end, zone, false)}
                        disabled={saving}
                        onClick={() =>
                          setSelected((s) => (s.includes(block) ? s.filter((x) => x !== block) : [...s, block].sort()))
                        }
                        className={
                          "min-h-[44px] rounded-lg border px-1 py-2 text-xs font-semibold transition disabled:opacity-60 " +
                          (active
                            ? "border-[var(--accent-primary)] bg-[var(--accent-primary)] text-[var(--accent-ink)]"
                            : "border-[var(--border-main)] bg-[var(--bg-elevated)] text-[var(--text-primary)]")
                        }
                      >
                        {formatTimeInZone(block, zone, false)}
                      </button>
                    );
                  })}
                </div>
              </section>
            ))
          )}
          <div className="sticky bottom-0 z-10 border-t border-[var(--border-main)] bg-[var(--bg-surface)] p-3">
            <button
              type="button"
              disabled={saving}
              onClick={() => void submit()}
              className="min-h-[48px] w-full rounded-lg bg-[var(--accent-primary)] px-4 text-sm font-bold text-[var(--accent-ink)] disabled:opacity-60"
            >
              {saving ? "Saving..." : view.submitted ? "Update availability" : "Submit availability"}
            </button>
          </div>
        </>
      ) : null}
    </div>
  );
}
