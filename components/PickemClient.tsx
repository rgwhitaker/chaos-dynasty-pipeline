"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useViewerCoach } from "./ViewerCoachProvider";
import type {
  PickemGameCategory,
  PickemPageData,
  PickemPickMode,
  PickemPickSide,
} from "@/lib/pickem";

interface DraftPick {
  pickedSide: PickemPickSide;
  pickMode: PickemPickMode;
}

function categoryBadge(category: PickemGameCategory): { label: string; className: string } {
  switch (category) {
    case "pvp":
      return {
        label: "Member vs Member",
        className:
          "border border-[var(--accent-stroke)] bg-[var(--accent-tint)] text-[var(--accent-primary)]",
      };
    case "member_vs_ranked":
      return {
        label: "Member vs Top 25",
        className:
          "border border-[var(--accent-secondary)]/40 bg-[var(--accent-secondary-bg)] text-[var(--accent-secondary)]",
      };
    case "top25":
      return {
        label: "Top 25 Matchup",
        className:
          "border border-[var(--border-main)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]",
      };
    case "member_game":
      return {
        label: "Member Game",
        className:
          "border border-[var(--border-main)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]",
      };
  }
}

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

export function PickemClient({ data }: { data: PickemPageData }) {
  const router = useRouter();
  const viewer = useViewerCoach();

  const initialDraft = useMemo(() => {
    const map: Record<number, DraftPick> = {};
    for (const p of data.viewerPicks) {
      map[p.gameKey] = { pickedSide: p.pickedSide, pickMode: p.pickMode };
    }
    return map;
  }, [data.viewerPicks]);

  const [drafts, setDrafts] = useState<Record<number, DraftPick>>(initialDraft);
  const [tiebreakerInput, setTiebreakerInput] = useState<string>(
    data.viewerTiebreaker ? String(data.viewerTiebreaker.predictedTotal) : "",
  );
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const canPick = viewer.signedIn && !data.lockState.locked && data.storageReady;
  const deadlineLabel = formatDeadlineEt(data.lockState.lockAtIso);
  const tiebreakerGame = data.games.find((g) => g.isTiebreaker) ?? data.games[0] ?? null;

  const pickedCount = Object.keys(drafts).length;

  function selectSide(gameKey: number, side: PickemPickSide, hasSpread: boolean) {
    if (!canPick) return;
    setDrafts((prev) => {
      const current = prev[gameKey];
      return {
        ...prev,
        [gameKey]: {
          pickedSide: side,
          pickMode: current?.pickMode && hasSpread ? current.pickMode : "straight",
        },
      };
    });
  }

  function setMode(gameKey: number, mode: PickemPickMode) {
    if (!canPick) return;
    setDrafts((prev) => {
      const current = prev[gameKey];
      if (!current) return prev;
      return {
        ...prev,
        [gameKey]: { ...current, pickMode: mode },
      };
    });
  }

  async function handleSavePicks() {
    const entries = Object.entries(drafts).map(([gameKey, val]) => ({
      gameKey: Number(gameKey),
      pickedSide: val.pickedSide,
      pickMode: val.pickMode,
    }));
    if (entries.length === 0) {
      setMessage({ kind: "err", text: "Pick at least one game before saving." });
      return;
    }

    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch("/api/pickem/picks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          weekIndex: data.activeWeek.weekIndex,
          picks: entries,
          tiebreakerTotal: tiebreakerInput.trim() !== "" ? Number(tiebreakerInput) : null,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; savedCount?: number; error?: string };
      if (!res.ok) {
        setMessage({ kind: "err", text: json.error ?? "Could not save picks." });
      } else {
        setMessage({
          kind: "ok",
          text: `Saved ${json.savedCount ?? entries.length} picks for ${data.activeWeek.weekLabel}.`,
        });
        router.refresh();
      }
    } catch {
      setMessage({ kind: "err", text: "Network error while saving picks." });
    } finally {
      setSaving(false);
    }
  }

  const revealedByGame = useMemo(() => {
    const map = new Map<number, PickemPageData["revealedPicks"]>();
    for (const p of data.revealedPicks) {
      const list = map.get(p.gameKey) ?? [];
      list.push(p);
      map.set(p.gameKey, list);
    }
    return map;
  }, [data.revealedPicks]);

  return (
    <div className="flex flex-col gap-5">
      {/* Week selector and status bar */}
      <section className="cd-card flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          {data.weeks.map((w) => {
            const active = w.weekIndex === data.activeWeek.weekIndex;
            return (
              <Link
                key={w.weekIndex}
                href={`/pickem?week=${w.weekIndex}`}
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
          <span
            className={`rounded-full px-2.5 py-1 font-bold uppercase tracking-wider ${
              data.lockState.locked
                ? "bg-[var(--status-not-bg)] text-[var(--status-not)]"
                : "bg-[var(--status-ready-bg)] text-[var(--status-ready)]"
            }`}
          >
            {data.activeWeek.status === "scored"
              ? "Scored"
              : data.lockState.locked
                ? "Picks Locked"
                : "Open for Picks"}
          </span>
          {deadlineLabel ? (
            <span className="text-[var(--text-secondary)]">Locks {deadlineLabel}</span>
          ) : null}
          <Link
            href="/survivor"
            className="rounded-lg border border-[var(--border-main)] px-2.5 py-1 font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            Go to Survivor Pool
          </Link>
        </div>
      </section>

      {/* Sign in banner for anonymous visitors */}
      {!viewer.signedIn ? (
        <section className="cd-card flex flex-col items-start justify-between gap-3 border-[var(--accent-stroke)] p-4 sm:flex-row sm:items-center">
          <div>
            <div className="text-sm font-bold text-[var(--text-primary)]">
              Want to submit picks for {data.activeWeek.weekLabel}?
            </div>
            <p className="text-xs text-[var(--text-secondary)]">
              Sign in with Discord to lock in your winners, optional ATS plays, and tiebreaker total.
            </p>
          </div>
          <Link
            href="/api/auth/discord/login?next=/pickem"
            className="rounded-lg bg-[var(--accent-primary)] px-4 py-2 text-xs font-extrabold uppercase tracking-wider text-[var(--accent-ink)] transition hover:opacity-90"
          >
            Sign in with Discord
          </Link>
        </section>
      ) : null}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Main Game Slate */}
        <div className="flex flex-col gap-4 lg:col-span-8">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-2xl font-black uppercase tracking-wide text-[var(--text-primary)]">
              {data.activeWeek.weekLabel} Slate ({data.games.length} Games)
            </h2>
            {canPick ? (
              <span className="text-xs font-semibold text-[var(--text-secondary)]">
                {pickedCount} of {data.games.length} picked
              </span>
            ) : null}
          </div>

          {data.games.length === 0 ? (
            <section className="cd-card p-6 text-center text-sm text-[var(--text-secondary)]">
              No notable games are scheduled for {data.activeWeek.weekLabel} yet. Check back after the next sync.
            </section>
          ) : (
            <div className="flex flex-col gap-3">
              {data.games.map((game) => {
                const badge = categoryBadge(game.category);
                const draft = drafts[game.gameKey];
                const gameLocked = data.lockState.locked || game.isPlayed;
                const hasSpread = game.spreadHome !== null;
                const awaySpread = hasSpread ? Number((-game.spreadHome!).toFixed(1)) : null;
                const gameRevealed = revealedByGame.get(game.gameKey) ?? [];
                const myScoredPick = data.viewerPicks.find((p) => p.gameKey === game.gameKey);

                return (
                  <article key={game.gameKey} className="cd-card flex flex-col gap-3 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`rounded-md px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider ${badge.className}`}>
                          {badge.label}
                        </span>
                        {game.isTiebreaker ? (
                          <span className="rounded-md border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-[var(--accent-primary)]">
                            Tiebreaker Game
                          </span>
                        ) : null}
                        {game.overUnder !== null ? (
                          <span className="text-[11px] font-semibold text-[var(--text-muted)]">
                            O/U {game.overUnder.toFixed(1)}
                          </span>
                        ) : null}
                      </div>

                      <div className="flex items-center gap-2 text-xs">
                        {game.isPlayed ? (
                          <span className="rounded bg-[var(--bg-elevated)] px-2 py-0.5 font-mono-tabular font-bold text-[var(--text-primary)]">
                            Final {game.awayScore} to {game.homeScore}
                          </span>
                        ) : null}
                        {myScoredPick && myScoredPick.resultStatus !== "pending" ? (
                          <span
                            className={`rounded px-2 py-0.5 text-[11px] font-extrabold uppercase ${
                              myScoredPick.resultStatus === "win"
                                ? "bg-[var(--status-ready-bg)] text-[var(--status-ready)]"
                                : myScoredPick.resultStatus === "push"
                                  ? "bg-[var(--status-discord-bg)] text-[var(--status-discord)]"
                                  : "bg-[var(--status-not-bg)] text-[var(--status-not)]"
                            }`}
                          >
                            {myScoredPick.resultStatus} (+{myScoredPick.pointsAwarded})
                          </span>
                        ) : null}
                      </div>
                    </div>

                    {/* Side selector buttons */}
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      {/* Away team */}
                      <button
                        type="button"
                        disabled={!canPick || gameLocked}
                        onClick={() => selectSide(game.gameKey, "away", hasSpread)}
                        className={`flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition ${
                          draft?.pickedSide === "away"
                            ? "border-[var(--accent-primary)] bg-[var(--accent-tint)]"
                            : "border-[var(--border-main)] bg-[var(--bg-elevated)] hover:border-[var(--accent-stroke)]"
                        } disabled:cursor-default`}
                      >
                        <div className="flex w-full items-center justify-between gap-2">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                            Away
                          </span>
                          {awaySpread !== null ? (
                            <span className="font-mono-tabular text-xs font-bold text-[var(--accent-primary)]">
                              {formatSpread(awaySpread)}
                            </span>
                          ) : null}
                        </div>
                        <div className="text-base font-extrabold text-[var(--text-primary)]">
                          {game.awayRank ? `#${game.awayRank} ` : ""}
                          {game.awayTeamName}
                        </div>
                        <div className="text-xs text-[var(--text-secondary)]">
                          {game.awayCoachName ? `Coach: ${game.awayCoachName}` : "CPU"}
                        </div>
                      </button>

                      {/* Home team */}
                      <button
                        type="button"
                        disabled={!canPick || gameLocked}
                        onClick={() => selectSide(game.gameKey, "home", hasSpread)}
                        className={`flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition ${
                          draft?.pickedSide === "home"
                            ? "border-[var(--accent-primary)] bg-[var(--accent-tint)]"
                            : "border-[var(--border-main)] bg-[var(--bg-elevated)] hover:border-[var(--accent-stroke)]"
                        } disabled:cursor-default`}
                      >
                        <div className="flex w-full items-center justify-between gap-2">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                            Home
                          </span>
                          {hasSpread ? (
                            <span className="font-mono-tabular text-xs font-bold text-[var(--accent-primary)]">
                              {formatSpread(game.spreadHome)}
                            </span>
                          ) : null}
                        </div>
                        <div className="text-base font-extrabold text-[var(--text-primary)]">
                          {game.homeRank ? `#${game.homeRank} ` : ""}
                          {game.homeTeamName}
                        </div>
                        <div className="text-xs text-[var(--text-secondary)]">
                          {game.homeCoachName ? `Coach: ${game.homeCoachName}` : "CPU"}
                        </div>
                      </button>
                    </div>

                    {/* Optional ATS toggle */}
                    {hasSpread && draft && canPick && !gameLocked ? (
                      <div className="flex items-center gap-2 text-xs">
                        <span className="text-[var(--text-muted)]">Pick mode:</span>
                        <button
                          type="button"
                          onClick={() => setMode(game.gameKey, "straight")}
                          className={`rounded-md border px-2.5 py-1 font-bold ${
                            draft.pickMode === "straight"
                              ? "border-[var(--accent-stroke)] bg-[var(--accent-tint)] text-[var(--accent-primary)]"
                              : "border-[var(--border-main)] text-[var(--text-secondary)]"
                          }`}
                        >
                          Straight Up
                        </button>
                        <button
                          type="button"
                          onClick={() => setMode(game.gameKey, "ats")}
                          className={`rounded-md border px-2.5 py-1 font-bold ${
                            draft.pickMode === "ats"
                              ? "border-[var(--accent-stroke)] bg-[var(--accent-tint)] text-[var(--accent-primary)]"
                              : "border-[var(--border-main)] text-[var(--text-secondary)]"
                          }`}
                        >
                          Against the Spread
                        </button>
                      </div>
                    ) : null}

                    {/* Revealed picks after lock */}
                    {data.lockState.locked && gameRevealed.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5 border-t border-[var(--border-main)] pt-2.5 text-[11px]">
                        {gameRevealed.map((p) => {
                          const team = p.pickedSide === "home" ? game.homeTeamName : game.awayTeamName;
                          return (
                            <span
                              key={`${p.gameKey}-${p.discordUserId}`}
                              className="rounded-md border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[var(--text-secondary)]"
                            >
                              <strong className="text-[var(--text-primary)]">{p.coachDisplayName}:</strong>{" "}
                              {team}
                              {p.pickMode === "ats" ? " (ATS)" : ""}
                            </span>
                          );
                        })}
                      </div>
                    ) : null}
                  </article>
                );
              })}
            </div>
          )}

          {/* Tiebreaker and Submit bar */}
          {canPick && data.games.length > 0 ? (
            <section className="cd-card flex flex-col gap-3 p-4 sm:flex-row sm:items-end sm:justify-between">
              <label className="flex flex-col gap-1 text-xs font-semibold text-[var(--text-secondary)]">
                <span>
                  Tiebreaker total points
                  {tiebreakerGame
                    ? ` (${tiebreakerGame.awayTeamName} at ${tiebreakerGame.homeTeamName})`
                    : ""}
                </span>
                <input
                  type="number"
                  min={0}
                  max={250}
                  value={tiebreakerInput}
                  onChange={(e) => setTiebreakerInput(e.target.value)}
                  placeholder="e.g. 54"
                  className="w-36 rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-2 font-mono-tabular text-sm text-[var(--text-primary)]"
                />
              </label>

              <div className="flex flex-col items-stretch gap-2 sm:items-end">
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleSavePicks}
                  className="rounded-lg bg-[var(--accent-primary)] px-5 py-2.5 text-xs font-extrabold uppercase tracking-wider text-[var(--accent-ink)] transition hover:opacity-90 disabled:opacity-50"
                >
                  {saving ? "Saving..." : `Save ${data.activeWeek.weekLabel} Picks`}
                </button>
                {message ? (
                  <p
                    className={`text-xs font-semibold ${
                      message.kind === "ok"
                        ? "text-[var(--status-ready)]"
                        : "text-[var(--status-not)]"
                    }`}
                  >
                    {message.text}
                  </p>
                ) : null}
              </div>
            </section>
          ) : null}
        </div>

        {/* Leaderboards sidebar */}
        <aside className="flex flex-col gap-5 lg:col-span-4">
          <section className="cd-card flex flex-col gap-3 p-4">
            <h3 className="font-display text-xl font-black uppercase tracking-wide text-[var(--text-primary)]">
              {data.activeWeek.weekLabel} Standings
            </h3>
            {data.weeklyLeaderboard.length === 0 ? (
              <p className="text-xs text-[var(--text-secondary)]">
                No picks submitted for {data.activeWeek.weekLabel} yet.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[var(--border-main)] text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                      <th className="py-1.5 pr-2">#</th>
                      <th className="py-1.5 pr-2">Coach</th>
                      <th className="py-1.5 pr-2 text-right">Pts</th>
                      <th className="py-1.5 text-right">W-L</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.weeklyLeaderboard.map((row) => (
                      <tr
                        key={row.discordUserId}
                        className="border-b border-[var(--border-main)]/50 last:border-b-0"
                      >
                        <td className="py-2 pr-2 font-mono-tabular font-bold text-[var(--text-muted)]">
                          {row.rank}
                        </td>
                        <td className="py-2 pr-2 font-bold text-[var(--text-primary)]">
                          {row.coachDisplayName}
                          {row.isWinner ? (
                            <span className="ml-1.5 rounded bg-[var(--accent-tint)] px-1.5 py-0.5 text-[9px] font-extrabold uppercase text-[var(--accent-primary)]">
                              Winner
                            </span>
                          ) : null}
                        </td>
                        <td className="py-2 pr-2 text-right font-mono-tabular font-bold text-[var(--accent-primary)]">
                          {row.points}
                        </td>
                        <td className="py-2 text-right font-mono-tabular text-[var(--text-secondary)]">
                          {row.wins}-{row.losses}
                          {row.pushes > 0 ? `-${row.pushes}` : ""}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="cd-card flex flex-col gap-3 p-4">
            <h3 className="font-display text-xl font-black uppercase tracking-wide text-[var(--text-primary)]">
              Season {data.seasonYear} Leaderboard
            </h3>
            {data.seasonLeaderboard.length === 0 ? (
              <p className="text-xs text-[var(--text-secondary)]">
                Season standings will appear once coaches lock in their first week of picks.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[var(--border-main)] text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                      <th className="py-1.5 pr-2">#</th>
                      <th className="py-1.5 pr-2">Coach</th>
                      <th className="py-1.5 pr-2 text-right">Pts</th>
                      <th className="py-1.5 pr-2 text-right">Record</th>
                      <th className="py-1.5 text-right">Wk W</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.seasonLeaderboard.map((row) => (
                      <tr
                        key={row.discordUserId}
                        className="border-b border-[var(--border-main)]/50 last:border-b-0"
                      >
                        <td className="py-2 pr-2 font-mono-tabular font-bold text-[var(--text-muted)]">
                          {row.rank}
                        </td>
                        <td className="py-2 pr-2 font-bold text-[var(--text-primary)]">
                          {row.coachDisplayName}
                        </td>
                        <td className="py-2 pr-2 text-right font-mono-tabular font-bold text-[var(--accent-primary)]">
                          {row.totalPoints}
                        </td>
                        <td className="py-2 pr-2 text-right font-mono-tabular text-[var(--text-secondary)]">
                          {row.wins}-{row.losses}
                          {row.pushes > 0 ? `-${row.pushes}` : ""}
                        </td>
                        <td className="py-2 text-right font-mono-tabular text-[var(--text-secondary)]">
                          {row.weeklyWins}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
