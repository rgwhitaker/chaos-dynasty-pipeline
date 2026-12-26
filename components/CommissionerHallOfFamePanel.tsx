"use client";

import { useEffect, useState } from "react";
import type { HallOfFameInductee } from "@/lib/hof/types";

interface CoachOption {
  id: string;
  slug: string;
  displayName: string;
  avatarUrl: string | null;
  schoolName: string;
  schoolSlug: string | null;
  gameVersion: string;
}

export function CommissionerHallOfFamePanel() {
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState<HallOfFameInductee[]>([]);
  const [approved, setApproved] = useState<HallOfFameInductee[]>([]);
  const [coaches, setCoaches] = useState<CoachOption[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  /* Manual induction form state */
  const [coachId, setCoachId] = useState("");
  const [gameVersion, setGameVersion] = useState("CFB 27");
  const [yearsLabel, setYearsLabel] = useState("2026");
  const [headline, setHeadline] = useState("");
  const [achievementsText, setAchievementsText] = useState("");
  const [citation, setCitation] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function refresh() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/commissioner/hall-of-fame", { cache: "no-store" });
      const json = (await res.json()) as {
        error?: string;
        pending?: HallOfFameInductee[];
        approved?: HallOfFameInductee[];
        coaches?: CoachOption[];
      };
      if (!res.ok) {
        setError(json.error ?? "Could not load Hall of Fame queue.");
        return;
      }
      setPending(json.pending ?? []);
      setApproved(json.approved ?? []);
      const list = json.coaches ?? [];
      setCoaches(list);
      if (!coachId && list.length > 0) {
        setCoachId(list[0].id);
      }
    } catch {
      setError("Network error while loading Hall of Fame queue.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleReview(id: string, decision: "approved" | "rejected") {
    setBusyId(id);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/commissioner/hall-of-fame", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, decision }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(json.error ?? "Review action failed.");
        return;
      }
      setNotice(
        decision === "approved"
          ? "Proposal approved and published to the Chaos Hall of Fame."
          : "Proposal rejected.",
      );
      await refresh();
    } catch {
      setError("Network error while reviewing proposal.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleManualSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const achievements = achievementsText
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
      const res = await fetch("/api/commissioner/hall-of-fame", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          coachId,
          gameVersion,
          yearsLabel,
          headline,
          achievements,
          citation,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(json.error ?? "Manual induction failed.");
        return;
      }
      setHeadline("");
      setAchievementsText("");
      setCitation("");
      setNotice("Manual Hall of Fame plaque published.");
      await refresh();
    } catch {
      setError("Network error while creating manual induction.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="cd-card flex flex-col gap-5 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-[var(--accent-primary)]">
            Cross-Version Immortality
          </div>
          <h2 className="font-display text-2xl font-black uppercase tracking-wide text-[var(--text-primary)]">
            Chaos Hall of Fame Queue
          </h2>
          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
            Season close auto-proposals wait here for Commissioner approval. Nothing auto-publishes.
          </p>
        </div>
        <span className="rounded-full border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-1 text-xs font-bold text-[var(--text-secondary)]">
          {pending.length} Pending · {approved.length} Enshrined
        </span>
      </div>

      {error ? (
        <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-400">
          {error}
        </div>
      ) : null}
      {notice ? (
        <div className="rounded-lg border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-3 py-2 text-xs text-[var(--accent-primary)]">
          {notice}
        </div>
      ) : null}

      <div>
        <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
          Pending Season-Close Proposals
        </h3>
        {loading ? (
          <p className="mt-2 text-xs text-[var(--text-muted)]">Loading proposals...</p>
        ) : pending.length === 0 ? (
          <div className="cd-elevated mt-2 rounded-xl px-4 py-4 text-xs text-[var(--text-muted)]">
            No pending Hall of Fame proposals right now. Automatic proposals are queued at season close rollover.
          </div>
        ) : (
          <div className="mt-2 flex flex-col gap-3">
            {pending.map((item) => (
              <div
                key={item.id}
                className="cd-elevated flex flex-col gap-2 rounded-xl p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-display text-base font-black uppercase text-[var(--text-primary)]">
                      {item.snapshotDisplayName}
                    </span>
                    <span className="rounded-full border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-2 py-0.5 text-[10px] font-bold uppercase text-[var(--accent-primary)]">
                      {item.criterionLabel}
                    </span>
                    <span className="text-xs text-[var(--text-muted)]">
                      {item.gameVersion} · {item.yearsLabel}
                    </span>
                  </div>
                  <div className="text-sm font-semibold text-[var(--text-primary)]">
                    {item.headline}
                  </div>
                  {item.achievements.length > 0 ? (
                    <ul className="list-disc pl-4 text-xs text-[var(--text-secondary)]">
                      {item.achievements.map((line, i) => (
                        <li key={i}>{line}</li>
                      ))}
                    </ul>
                  ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    disabled={busyId === item.id}
                    onClick={() => handleReview(item.id, "approved")}
                    className="rounded-lg bg-[var(--accent-primary)] px-3 py-1.5 text-xs font-bold uppercase text-black disabled:opacity-50"
                  >
                    Approve
                  </button>
                  <button
                    type="button"
                    disabled={busyId === item.id}
                    onClick={() => handleReview(item.id, "rejected")}
                    className="rounded-lg border border-[var(--border-main)] bg-[var(--bg-card)] px-3 py-1.5 text-xs font-semibold text-[var(--text-secondary)] disabled:opacity-50"
                  >
                    Reject
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <form onSubmit={handleManualSubmit} className="cd-elevated flex flex-col gap-3 rounded-xl p-4">
        <h3 className="font-display text-base font-extrabold uppercase tracking-wide text-[var(--text-primary)]">
          Manual Commissioner Induction
        </h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className="flex flex-col gap-1 text-xs font-semibold text-[var(--text-secondary)]">
            Coach
            <select
              value={coachId}
              onChange={(e) => setCoachId(e.target.value)}
              className="rounded-lg border border-[var(--border-main)] bg-[var(--bg-card)] px-3 py-2 text-sm text-[var(--text-primary)]"
              required
            >
              {coaches.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.displayName} ({c.schoolName})
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs font-semibold text-[var(--text-secondary)]">
            Game Version
            <input
              type="text"
              value={gameVersion}
              onChange={(e) => setGameVersion(e.target.value)}
              placeholder="CFB 27"
              className="rounded-lg border border-[var(--border-main)] bg-[var(--bg-card)] px-3 py-2 text-sm text-[var(--text-primary)]"
              required
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-semibold text-[var(--text-secondary)]">
            Years / Seasons
            <input
              type="text"
              value={yearsLabel}
              onChange={(e) => setYearsLabel(e.target.value)}
              placeholder="2026"
              className="rounded-lg border border-[var(--border-main)] bg-[var(--bg-card)] px-3 py-2 text-sm text-[var(--text-primary)]"
              required
            />
          </label>
        </div>

        <label className="flex flex-col gap-1 text-xs font-semibold text-[var(--text-secondary)]">
          Plaque Headline
          <input
            type="text"
            value={headline}
            onChange={(e) => setHeadline(e.target.value)}
            placeholder="e.g. Inaugural Dynasty Architect"
            className="rounded-lg border border-[var(--border-main)] bg-[var(--bg-card)] px-3 py-2 text-sm text-[var(--text-primary)]"
            required
          />
        </label>

        <label className="flex flex-col gap-1 text-xs font-semibold text-[var(--text-secondary)]">
          Achievement Lines (one per line)
          <textarea
            rows={2}
            value={achievementsText}
            onChange={(e) => setAchievementsText(e.target.value)}
            placeholder="Undefeated regular season&#10;3-0 vs rival coaches"
            className="rounded-lg border border-[var(--border-main)] bg-[var(--bg-card)] px-3 py-2 text-sm text-[var(--text-primary)]"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs font-semibold text-[var(--text-secondary)]">
          Written Citation (required, min 10 characters)
          <textarea
            rows={3}
            value={citation}
            onChange={(e) => setCitation(e.target.value)}
            placeholder="Write the official Commissioner Hall of Fame citation..."
            className="rounded-lg border border-[var(--border-main)] bg-[var(--bg-card)] px-3 py-2 text-sm text-[var(--text-primary)]"
            required
            minLength={10}
          />
        </label>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={submitting || !coachId}
            className="rounded-lg bg-[var(--accent-primary)] px-4 py-2 text-xs font-bold uppercase tracking-wider text-black disabled:opacity-50"
          >
            {submitting ? "Publishing Plaque..." : "Induct Into Hall of Fame"}
          </button>
        </div>
      </form>
    </section>
  );
}
