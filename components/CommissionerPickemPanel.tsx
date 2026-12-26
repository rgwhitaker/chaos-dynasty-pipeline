"use client";

import { useEffect, useState } from "react";
import type { CommissionerPickemState } from "@/lib/pickem";

export function CommissionerPickemPanel() {
  const [state, setState] = useState<CommissionerPickemState | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [selectedWeek, setSelectedWeek] = useState<number | null>(null);
  const [maxStrikes, setMaxStrikes] = useState(1);
  const [allowReuse, setAllowReuse] = useState(false);

  const [resultGameKey, setResultGameKey] = useState("");
  const [resultHomeScore, setResultHomeScore] = useState("");
  const [resultAwayScore, setResultAwayScore] = useState("");

  const [pickCoachId, setPickCoachId] = useState("");
  const [pickGameKey, setPickGameKey] = useState("");
  const [pickSide, setPickSide] = useState<"home" | "away">("home");
  const [pickMode, setPickMode] = useState<"straight" | "ats">("straight");

  const [survCoachId, setSurvCoachId] = useState("");
  const [survStatus, setSurvStatus] = useState<"survived" | "eliminated" | "void" | "pending">("survived");
  const [survStrikes, setSurvStrikes] = useState(0);

  async function load(week?: number) {
    setLoading(true);
    try {
      const qs = week !== undefined ? `?week=${week}` : "";
      const res = await fetch(`/api/commissioner/pickem${qs}`, {
        cache: "no-store",
        credentials: "same-origin",
      });
      if (!res.ok) return;
      const data = (await res.json()) as CommissionerPickemState;
      setState(data);
      setSelectedWeek(data.currentWeekIndex);
      setMaxStrikes(data.survivorSettings.maxStrikes);
      setAllowReuse(data.survivorSettings.allowTeamReuse);
      if (!resultGameKey && data.games[0]) {
        setResultGameKey(String(data.games[0].gameKey));
        setPickGameKey(String(data.games[0].gameKey));
      }
      if (!pickCoachId && data.coaches[0]?.discordUserId) {
        setPickCoachId(data.coaches[0].discordUserId);
        setSurvCoachId(data.coaches[0].discordUserId);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function runAction(body: Record<string, unknown>, successText: string) {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/commissioner/pickem", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(body),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) {
        setFeedback(`Error: ${json.error ?? "Action failed"}`);
      } else {
        setFeedback(successText);
        await load(selectedWeek ?? undefined);
      }
    } catch {
      setFeedback("Network error running commissioner action.");
    } finally {
      setBusy(false);
    }
  }

  if (loading && !state) {
    return (
      <section className="cd-card p-5 text-xs text-[var(--text-secondary)]">
        Loading Pick&apos;em &amp; Survivor controls...
      </section>
    );
  }

  if (!state) return null;

  const weekIndex = selectedWeek ?? state.currentWeekIndex;
  const activeWeekObj = state.weeks.find((w) => w.weekIndex === weekIndex);

  return (
    <section className="cd-card flex flex-col gap-5 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl font-black uppercase tracking-wide text-[var(--text-primary)]">
            Pick&apos;em &amp; Survivor Controls
          </h2>
          <p className="text-xs text-[var(--text-secondary)]">
            Fix game scores or member picks, adjust Survivor strikes, or lock and reset a week.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Select Pick'em week"
            value={weekIndex}
            onChange={(e) => {
              const w = Number(e.target.value);
              setSelectedWeek(w);
              void load(w);
            }}
            className="rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs font-bold text-[var(--text-primary)]"
          >
            {state.weeks.map((w) => (
              <option key={w.weekIndex} value={w.weekIndex}>
                {w.weekLabel} ({w.status})
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={busy}
            onClick={() =>
              runAction(
                {
                  action: "set_week_status",
                  weekIndex,
                  status: activeWeekObj?.status === "locked" ? "open" : "locked",
                },
                activeWeekObj?.status === "locked" ? "Week reopened." : "Week locked.",
              )
            }
            className="rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-bold text-[var(--text-primary)] hover:border-[var(--accent-stroke)]"
          >
            {activeWeekObj?.status === "locked" ? "Reopen Week" : "Lock Week"}
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() =>
              runAction({ action: "reset_week", weekIndex }, "Week reset and resynced.")
            }
            className="rounded-lg border border-[var(--status-not)]/50 bg-[var(--status-not-bg)] px-3 py-1.5 text-xs font-bold text-[var(--status-not)]"
          >
            Reset Week
          </button>
        </div>
      </div>

      {feedback ? (
        <div className="rounded-lg border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-3 py-2 text-xs font-bold text-[var(--accent-primary)]">
          {feedback}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Survivor Settings */}
        <div className="flex flex-col gap-3 rounded-xl border border-[var(--border-main)] bg-[var(--bg-elevated)] p-4">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-[var(--accent-primary)]">
            Survivor Rules (Season {state.seasonYear})
          </h3>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <label className="flex items-center gap-2">
              <span className="text-[var(--text-secondary)]">Strikes to eliminate:</span>
              <input
                type="number"
                min={1}
                max={5}
                value={maxStrikes}
                onChange={(e) => setMaxStrikes(Number(e.target.value))}
                className="w-16 rounded-lg border border-[var(--border-main)] bg-[var(--bg-surface)] px-2 py-1 font-mono-tabular text-[var(--text-primary)]"
              />
            </label>
            <label className="flex items-center gap-1.5 text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={allowReuse}
                onChange={(e) => setAllowReuse(e.target.checked)}
              />
              Allow team reuse
            </label>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                runAction(
                  { action: "set_survivor_strikes", maxStrikes, allowTeamReuse: allowReuse },
                  `Updated Survivor rules to ${maxStrikes} strike(s).`,
                )
              }
              className="rounded-lg bg-[var(--accent-primary)] px-3 py-1.5 font-extrabold text-[var(--accent-ink)]"
            >
              Save Rules
            </button>
          </div>
        </div>

        {/* Override Game Result */}
        <div className="flex flex-col gap-3 rounded-xl border border-[var(--border-main)] bg-[var(--bg-elevated)] p-4">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-[var(--accent-primary)]">
            Fix Game Result
          </h3>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              value={resultGameKey}
              onChange={(e) => setResultGameKey(e.target.value)}
              className="min-w-[180px] flex-1 rounded-lg border border-[var(--border-main)] bg-[var(--bg-surface)] px-2 py-1.5 text-[var(--text-primary)]"
            >
              {state.games.map((g) => (
                <option key={g.gameKey} value={g.gameKey}>
                  {g.awayTeamName} at {g.homeTeamName}
                </option>
              ))}
            </select>
            <input
              type="number"
              min={0}
              placeholder="Away"
              value={resultAwayScore}
              onChange={(e) => setResultAwayScore(e.target.value)}
              className="w-16 rounded-lg border border-[var(--border-main)] bg-[var(--bg-surface)] px-2 py-1.5 font-mono-tabular text-[var(--text-primary)]"
            />
            <input
              type="number"
              min={0}
              placeholder="Home"
              value={resultHomeScore}
              onChange={(e) => setResultHomeScore(e.target.value)}
              className="w-16 rounded-lg border border-[var(--border-main)] bg-[var(--bg-surface)] px-2 py-1.5 font-mono-tabular text-[var(--text-primary)]"
            />
            <button
              type="button"
              disabled={busy || !resultGameKey || resultHomeScore === "" || resultAwayScore === ""}
              onClick={() =>
                runAction(
                  {
                    action: "override_game_result",
                    weekIndex,
                    gameKey: Number(resultGameKey),
                    homeScore: Number(resultHomeScore),
                    awayScore: Number(resultAwayScore),
                  },
                  "Game score overridden and picks rescored.",
                )
              }
              className="rounded-lg bg-[var(--accent-primary)] px-3 py-1.5 font-extrabold text-[var(--accent-ink)]"
            >
              Apply Score
            </button>
          </div>
        </div>

        {/* Override Pick'em Pick */}
        <div className="flex flex-col gap-3 rounded-xl border border-[var(--border-main)] bg-[var(--bg-elevated)] p-4">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-[var(--accent-primary)]">
            Fix Member Pick&apos;em Pick
          </h3>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              value={pickCoachId}
              onChange={(e) => setPickCoachId(e.target.value)}
              className="rounded-lg border border-[var(--border-main)] bg-[var(--bg-surface)] px-2 py-1.5 text-[var(--text-primary)]"
            >
              {state.coaches
                .filter((c) => c.discordUserId)
                .map((c) => (
                  <option key={c.discordUserId!} value={c.discordUserId!}>
                    {c.displayName}
                  </option>
                ))}
            </select>
            <select
              value={pickGameKey}
              onChange={(e) => setPickGameKey(e.target.value)}
              className="min-w-[160px] flex-1 rounded-lg border border-[var(--border-main)] bg-[var(--bg-surface)] px-2 py-1.5 text-[var(--text-primary)]"
            >
              {state.games.map((g) => (
                <option key={g.gameKey} value={g.gameKey}>
                  {g.awayTeamName} at {g.homeTeamName}
                </option>
              ))}
            </select>
            <select
              value={pickSide}
              onChange={(e) => setPickSide(e.target.value as "home" | "away")}
              className="rounded-lg border border-[var(--border-main)] bg-[var(--bg-surface)] px-2 py-1.5 text-[var(--text-primary)]"
            >
              <option value="away">Away</option>
              <option value="home">Home</option>
            </select>
            <select
              value={pickMode}
              onChange={(e) => setPickMode(e.target.value as "straight" | "ats")}
              className="rounded-lg border border-[var(--border-main)] bg-[var(--bg-surface)] px-2 py-1.5 text-[var(--text-primary)]"
            >
              <option value="straight">Straight</option>
              <option value="ats">ATS</option>
            </select>
            <button
              type="button"
              disabled={busy || !pickCoachId || !pickGameKey}
              onClick={() =>
                runAction(
                  {
                    action: "override_pick",
                    weekIndex,
                    gameKey: Number(pickGameKey),
                    discordUserId: pickCoachId,
                    pickedSide: pickSide,
                    pickMode,
                  },
                  "Member Pick'em pick updated.",
                )
              }
              className="rounded-lg bg-[var(--accent-primary)] px-3 py-1.5 font-extrabold text-[var(--accent-ink)]"
            >
              Save Pick
            </button>
          </div>
        </div>

        {/* Override Survivor Pick Status */}
        <div className="flex flex-col gap-3 rounded-xl border border-[var(--border-main)] bg-[var(--bg-elevated)] p-4">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-[var(--accent-primary)]">
            Fix Survivor Pick Result
          </h3>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              value={survCoachId}
              onChange={(e) => setSurvCoachId(e.target.value)}
              className="rounded-lg border border-[var(--border-main)] bg-[var(--bg-surface)] px-2 py-1.5 text-[var(--text-primary)]"
            >
              {state.coaches
                .filter((c) => c.discordUserId)
                .map((c) => (
                  <option key={c.discordUserId!} value={c.discordUserId!}>
                    {c.displayName}
                  </option>
                ))}
            </select>
            <select
              value={survStatus}
              onChange={(e) => {
                const next = e.target.value as "survived" | "eliminated" | "void" | "pending";
                setSurvStatus(next);
                setSurvStrikes(next === "eliminated" ? 1 : 0);
              }}
              className="rounded-lg border border-[var(--border-main)] bg-[var(--bg-surface)] px-2 py-1.5 text-[var(--text-primary)]"
            >
              <option value="survived">Survived (0 strikes)</option>
              <option value="eliminated">Eliminated (1 strike)</option>
              <option value="void">Void (0 strikes)</option>
              <option value="pending">Pending (0 strikes)</option>
            </select>
            <button
              type="button"
              disabled={busy || !survCoachId}
              onClick={() =>
                runAction(
                  {
                    action: "override_survivor_pick",
                    weekIndex,
                    discordUserId: survCoachId,
                    resultStatus: survStatus,
                    strikesAdded: survStrikes,
                  },
                  "Survivor pick result updated.",
                )
              }
              className="rounded-lg bg-[var(--accent-primary)] px-3 py-1.5 font-extrabold text-[var(--accent-ink)]"
            >
              Update Survivor
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
