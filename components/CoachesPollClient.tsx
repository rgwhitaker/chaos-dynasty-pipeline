"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useViewerCoach } from "./ViewerCoachProvider";
import type { CoachesPollPageData } from "@/lib/coachesPoll/service";

const BALLOT_SIZE = 10;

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

function lockText(data: CoachesPollPageData): string {
  const deadline = formatDeadlineEt(data.lockState.lockAtIso);
  switch (data.lockState.reason) {
    case "open":
      return deadline ? `Ballots are open until ${deadline}.` : "Ballots are open.";
    case "reopened":
      return "Ballots were reopened by the Commissioner.";
    case "manual_lock":
      return "Ballots were locked by the Commissioner.";
    case "deadline_passed":
      return "Ballots are locked. The deadline has passed.";
    case "week_passed":
      return "Ballots are locked. This week has passed.";
  }
}

function ChangeBadge({ change, isNew, hasPrevious }: { change: number | null; isNew: boolean; hasPrevious: boolean }) {
  if (!hasPrevious) return <span className="text-[var(--text-muted)]">·</span>;
  if (isNew) return <span className="font-bold text-[var(--accent-primary)]">NEW</span>;
  if (change === null || change === 0) return <span className="text-[var(--text-muted)]">=</span>;
  if (change > 0) return <span className="font-bold text-emerald-500">▲{change}</span>;
  return <span className="font-bold text-rose-500">▼{Math.abs(change)}</span>;
}

export function CoachesPollClient({ data }: { data: CoachesPollPageData }) {
  const router = useRouter();
  const viewer = useViewerCoach();
  const teamsByKey = useMemo(() => new Map(data.teams.map((t) => [t.teamKey, t])), [data.teams]);

  const [ballot, setBallot] = useState<number[]>(() => (data.viewerBallot ?? []).map((r) => r.teamKey));
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const canVote = viewer.signedIn && data.viewerIsMember && !data.lockState.locked && data.storageReady;

  const pool = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q) return data.teams.filter((t) => t.teamName.toLowerCase().includes(q) || t.conference.toLowerCase().includes(q));
    if (showAll) return data.teams;
    const defaults = data.defaultTeamKeys.map((k) => teamsByKey.get(k)).filter((t): t is NonNullable<typeof t> => Boolean(t));
    return defaults.length > 0 ? defaults : data.teams;
  }, [query, showAll, data.teams, data.defaultTeamKeys, teamsByKey]);

  function addTeam(teamKey: number) {
    if (!canVote) return;
    setMessage(null);
    setBallot((prev) => (prev.includes(teamKey) || prev.length >= BALLOT_SIZE ? prev : [...prev, teamKey]));
  }

  function removeTeam(index: number) {
    if (!canVote) return;
    setBallot((prev) => prev.filter((_, i) => i !== index));
  }

  function move(index: number, delta: number) {
    if (!canVote) return;
    setBallot((prev) => {
      const next = [...prev];
      const target = index + delta;
      if (target < 0 || target >= next.length) return prev;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  async function save() {
    if (ballot.length !== BALLOT_SIZE) {
      setMessage({ kind: "err", text: "Rank exactly 10 teams before saving." });
      return;
    }
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch("/api/coaches-poll/ballot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ weekIndex: data.activeWeekIndex, teamKeys: ballot }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setMessage({ kind: "err", text: body.error ?? "Could not save your ballot." });
      } else {
        setMessage({ kind: "ok", text: "Ballot saved. You can edit it until ballots lock." });
        router.refresh();
      }
    } catch {
      setMessage({ kind: "err", text: "Could not save your ballot." });
    } finally {
      setSaving(false);
    }
  }

  const votedCount = data.voters.filter((v) => v.voted).length;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2">
        {data.weeks.map((w) => (
          <Link
            key={w.weekIndex}
            href={`/coaches-poll?week=${w.weekIndex}`}
            className={`rounded-full border px-3 py-1 text-xs font-bold ${
              w.weekIndex === data.activeWeekIndex
                ? "border-[var(--accent-stroke)] bg-[var(--accent-primary)] text-[var(--accent-ink)]"
                : "border-[var(--border-main)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
            }`}
          >
            {w.weekLabel}
          </Link>
        ))}
        <span
          className={`ml-auto rounded-full border px-3 py-1 text-xs font-bold ${
            data.lockState.locked
              ? "border-[var(--border-main)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
              : "border-[var(--accent-stroke)] bg-[var(--accent-tint)] text-[var(--accent-primary)]"
          }`}
        >
          {data.lockState.locked ? "Locked" : "Open"}
        </span>
      </div>
      <p className="text-sm text-[var(--text-secondary)]">{lockText(data)}</p>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <section className="cd-card flex flex-col gap-3 p-4">
          <div className="flex items-baseline justify-between">
            <h2 className="font-display text-xl font-extrabold uppercase tracking-wider">Your Top 10 Ballot</h2>
            <span className="text-xs font-bold text-[var(--text-muted)]">{ballot.length} of 10</span>
          </div>

          {!viewer.signedIn ? (
            <a
              href="/api/auth/discord/login?returnTo=%2Fcoaches-poll"
              className="inline-flex w-fit items-center rounded-lg border border-[var(--accent-stroke)] bg-[var(--accent-primary)] px-4 py-2 text-sm font-bold text-[var(--accent-ink)]"
            >
              Sign in with Discord to vote
            </a>
          ) : !data.viewerIsMember ? (
            <p className="text-sm text-[var(--text-secondary)]">Only league member coaches can vote.</p>
          ) : null}

          {ballot.length === 0 ? (
            <p className="text-sm text-[var(--text-muted)]">
              {data.viewerBallot ? "" : "No ballot yet. "}Tap teams below to add them in order, then use the arrows to reorder.
            </p>
          ) : null}

          <ol className="flex flex-col gap-1.5">
            {ballot.map((key, i) => {
              const team = teamsByKey.get(key);
              return (
                <li
                  key={key}
                  className="flex items-center gap-2 rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2 py-1.5"
                >
                  <span className="w-6 text-center text-sm font-black text-[var(--accent-primary)]">{i + 1}</span>
                  <span className="flex-1 truncate text-sm font-bold">{team?.teamName ?? "Unknown team"}</span>
                  <span className="hidden text-xs text-[var(--text-muted)] sm:inline">{BALLOT_SIZE - i} pts</span>
                  {canVote ? (
                    <span className="flex gap-1">
                      <button type="button" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)} className="h-8 w-8 rounded-md border border-[var(--border-main)] text-sm disabled:opacity-30">▲</button>
                      <button type="button" aria-label="Move down" disabled={i === ballot.length - 1} onClick={() => move(i, 1)} className="h-8 w-8 rounded-md border border-[var(--border-main)] text-sm disabled:opacity-30">▼</button>
                      <button type="button" aria-label="Remove" onClick={() => removeTeam(i)} className="h-8 w-8 rounded-md border border-[var(--border-main)] text-sm">✕</button>
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ol>

          {canVote ? (
            <>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search any FBS team"
                  className="w-full rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-2 text-sm"
                />
                <button
                  type="button"
                  onClick={() => setShowAll((v) => !v)}
                  className="rounded-lg border border-[var(--border-main)] px-3 py-2 text-xs font-bold text-[var(--text-secondary)]"
                >
                  {showAll ? "Top 25 and members" : "All FBS teams"}
                </button>
              </div>
              <div className="grid max-h-80 grid-cols-2 gap-1.5 overflow-y-auto sm:grid-cols-3">
                {pool.map((t) => {
                  const picked = ballot.includes(t.teamKey);
                  return (
                    <button
                      key={t.teamKey}
                      type="button"
                      disabled={picked || ballot.length >= BALLOT_SIZE}
                      onClick={() => addTeam(t.teamKey)}
                      className={`flex items-center gap-1.5 rounded-lg border px-2 py-2 text-left text-xs font-bold disabled:opacity-40 ${
                        picked
                          ? "border-[var(--accent-stroke)] bg-[var(--accent-tint)] text-[var(--accent-primary)]"
                          : "border-[var(--border-main)] bg-[var(--bg-elevated)] text-[var(--text-primary)]"
                      }`}
                    >
                      {t.apRank !== null ? <span className="text-[var(--text-muted)]">{t.apRank}</span> : null}
                      <span className="truncate">{t.teamName}</span>
                      {t.isMemberTeam ? <span className="ml-auto text-[10px] text-[var(--accent-primary)]">{t.memberName}</span> : null}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                disabled={saving || ballot.length !== BALLOT_SIZE}
                onClick={() => void save()}
                className="rounded-lg border border-[var(--accent-stroke)] bg-[var(--accent-primary)] px-4 py-2 text-sm font-bold text-[var(--accent-ink)] disabled:opacity-50"
              >
                {saving ? "Saving" : data.viewerBallot ? "Update ballot" : "Submit ballot"}
              </button>
            </>
          ) : null}
          {message ? (
            <p className={`text-sm font-bold ${message.kind === "ok" ? "text-emerald-500" : "text-rose-500"}`}>{message.text}</p>
          ) : null}
        </section>

        <div className="flex flex-col gap-5">
          <section className="cd-card flex flex-col gap-3 p-4">
            <div className="flex items-baseline justify-between">
              <h2 className="font-display text-xl font-extrabold uppercase tracking-wider">Consensus Poll</h2>
              <span className="text-xs font-bold text-[var(--text-muted)]">{data.ballotCount} ballot{data.ballotCount === 1 ? "" : "s"}</span>
            </div>
            {data.consensus.length === 0 ? (
              <p className="text-sm text-[var(--text-muted)]">No ballots yet for {data.activeWeekLabel}. The consensus poll appears once coaches vote.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-[10.5px] font-extrabold uppercase tracking-wider text-[var(--text-muted)]">
                      <th className="py-1 pr-2">#</th>
                      <th className="py-1 pr-2">Team</th>
                      <th className="py-1 pr-2 text-right">Pts</th>
                      <th className="py-1 pr-2 text-right">1st</th>
                      <th className="py-1 pr-2 text-center">Chg</th>
                      <th className="py-1 text-right">AP</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.consensus.map((row) => (
                      <tr key={row.teamKey} className="border-t border-[var(--border-main)]">
                        <td className="py-1.5 pr-2 font-black text-[var(--accent-primary)]">{row.rank}</td>
                        <td className="py-1.5 pr-2 font-bold">{row.teamName}</td>
                        <td className="py-1.5 pr-2 text-right">{row.points}</td>
                        <td className="py-1.5 pr-2 text-right">{row.firstPlaceVotes}</td>
                        <td className="py-1.5 pr-2 text-center text-xs">
                          <ChangeBadge change={row.change} isNew={row.isNew} hasPrevious={data.hasPreviousPoll} />
                        </td>
                        <td className="py-1.5 text-right text-[var(--text-secondary)]">{row.apRank ?? "NR"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {data.apMissing.length > 0 && data.consensus.length > 0 ? (
              <p className="text-xs text-[var(--text-muted)]">
                In the AP poll but not ranked by our coaches: {data.apMissing.map((t) => `${t.apRank}. ${t.teamName}`).join(", ")}
              </p>
            ) : null}
          </section>

          <section className="cd-card flex flex-col gap-3 p-4">
            <h2 className="font-display text-xl font-extrabold uppercase tracking-wider">Who Voted</h2>
            <p className="text-xs text-[var(--text-muted)]">
              {votedCount} of {data.voters.length} coaches have voted.
              {data.lockState.locked ? " Individual ballots are shown below." : " Individual ballots stay hidden until ballots lock."}
            </p>
            <div className="flex flex-wrap gap-2">
              {data.voters.map((v) => (
                <span
                  key={v.displayName}
                  className={`rounded-full border px-3 py-1 text-xs font-bold ${
                    v.voted
                      ? "border-[var(--accent-stroke)] bg-[var(--accent-tint)] text-[var(--accent-primary)]"
                      : "border-[var(--border-main)] bg-[var(--bg-elevated)] text-[var(--text-muted)]"
                  }`}
                >
                  {v.voted ? "✓ " : ""}{v.displayName} · {v.teamName}
                </span>
              ))}
            </div>
          </section>

          {data.revealedBallots ? (
            <section className="cd-card flex flex-col gap-3 p-4">
              <h2 className="font-display text-xl font-extrabold uppercase tracking-wider">Individual Ballots</h2>
              {data.revealedBallots.length === 0 ? (
                <p className="text-sm text-[var(--text-muted)]">No ballots were submitted this week.</p>
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {data.revealedBallots.map((b) => (
                    <div key={b.coachDisplayName} className="rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] p-3">
                      <div className="mb-1 text-sm font-black">{b.coachDisplayName}</div>
                      <ol className="text-xs text-[var(--text-secondary)]">
                        {b.rankings.map((r) => (
                          <li key={r.rank}>{r.rank}. {r.teamName}</li>
                        ))}
                      </ol>
                    </div>
                  ))}
                </div>
              )}
            </section>
          ) : null}
        </div>
      </div>
    </div>
  );
}
