"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { TeamMedallion } from "@/components/TeamMedallion";
import { LiveBadge, WatchStreamPlayer } from "@/components/WatchStreamPlayer";
import type { StreamLinkView, WatchRoomData } from "@/lib/watchParty/pageData";
import type { ReactionKey } from "@/lib/watchParty/rules";

const CARD = "rounded-2xl border border-[var(--border-main)] bg-[var(--bg-surface)] p-4 shadow-sm sm:p-5";
const BTN_PRIMARY =
  "inline-flex items-center justify-center rounded-lg bg-[var(--accent-primary)] px-3.5 py-2 text-sm font-bold text-white transition hover:opacity-90 disabled:opacity-50";
const BTN_SECONDARY =
  "inline-flex items-center justify-center rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-2 text-sm font-semibold text-[var(--text-primary)] transition hover:border-[var(--accent-primary)] disabled:opacity-50";
const INPUT =
  "w-full rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent-primary)]";

const REACTION_LABELS: Record<ReactionKey, string> = {
  fire: "🔥 Fire",
  eyes: "👀 Watching",
  shock: "😱 No way",
  clap: "👏 Big play",
};

async function postJson(url: string, body: unknown): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  try {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: { error: "Network error, try again." } };
  }
}

function CoachColumn({ side, label }: { side: WatchRoomData["game"]["home"]; label: string }) {
  return (
    <div className="flex flex-1 flex-col items-center gap-1.5 text-center">
      <TeamMedallion slug={side.coach.logoSlug} teamName={side.coach.teamName} size={64} />
      <div className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--text-muted)]">{label}</div>
      <div className="text-base font-extrabold leading-tight">
        {side.coach.apRank ? "#" + side.coach.apRank + " " : ""}
        {side.coach.teamName}
      </div>
      <div className="text-xs text-[var(--text-secondary)]">
        {side.coach.coachName} · {side.coach.record}
      </div>
      {side.coach.elo !== null ? <div className="text-xs font-semibold text-[var(--accent-primary)]">Elo {side.coach.elo}</div> : null}
      {side.score !== null ? <div className="font-display text-4xl font-black">{side.score}</div> : null}
    </div>
  );
}

function StreamPanel({ streams, coachName, teamName }: { streams: StreamLinkView[]; coachName: string; teamName: string }) {
  const ordered = [...streams].sort((a, b) => Number(b.live) - Number(a.live));
  const [selected, setSelected] = useState(0);
  const stream = ordered[Math.min(selected, Math.max(0, ordered.length - 1))];
  return (
    <div className={CARD + " flex flex-col gap-2"}>
      <div className="flex items-center justify-between gap-2">
        <div className="text-sm font-extrabold">
          {coachName}&apos;s stream <span className="font-medium text-[var(--text-secondary)]">· {teamName}</span>
        </div>
        {stream?.live ? <LiveBadge /> : null}
      </div>
      {!stream ? (
        <div className="flex aspect-video w-full items-center justify-center rounded-xl border border-dashed border-[var(--border-main)] bg-[var(--bg-elevated)] p-4 text-center text-sm text-[var(--text-secondary)]">
          {coachName} has not linked a stream yet.
        </div>
      ) : (
        <>
          {ordered.length > 1 ? (
            <div className="flex gap-1.5">
              {ordered.map((s, i) => (
                <button
                  key={s.platform}
                  type="button"
                  onClick={() => setSelected(i)}
                  className={
                    "rounded-full border px-2.5 py-0.5 text-xs font-semibold " +
                    (i === selected
                      ? "border-[var(--accent-primary)] bg-[var(--accent-tint)] text-[var(--accent-primary)]"
                      : "border-[var(--border-main)] text-[var(--text-secondary)]")
                  }
                >
                  {s.platformLabel}
                </button>
              ))}
            </div>
          ) : null}
          <WatchStreamPlayer
            embedUrl={stream.embedUrl}
            title={coachName + " on " + stream.platformLabel}
            fallbackUrl={stream.url}
            platformLabel={stream.platformLabel}
          />
          <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
            <span>{stream.live ? "Live now" : "Offline until " + coachName + " goes live"}</span>
            <a href={stream.url} target="_blank" rel="noopener noreferrer" className="font-semibold text-[var(--accent-primary)]">
              Open on {stream.platformLabel}
            </a>
          </div>
        </>
      )}
    </div>
  );
}

export function WatchRoomClient({ data }: { data: WatchRoomData }) {
  const router = useRouter();
  const { game, viewer } = data;
  const [poll, setPoll] = useState(data.poll);
  const [reactions, setReactions] = useState(data.reactions);
  const [notice, setNotice] = useState<string | null>(null);
  const [vodUrl, setVodUrl] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setPoll(data.poll);
    setReactions(data.reactions);
  }, [data]);

  useEffect(() => {
    if (game.played) return;
    const timer = setInterval(() => router.refresh(), 60_000);
    return () => clearInterval(timer);
  }, [game.played, router]);

  const vote = async (pick: "home" | "away") => {
    setBusy(true);
    setNotice(null);
    const res = await postJson("/api/watch/poll", { gameKey: game.gameKey, pick });
    setBusy(false);
    if (!res.ok) {
      setNotice(typeof res.data.error === "string" ? res.data.error : "Could not save your pick.");
      if (res.status === 409) router.refresh();
      return;
    }
    setPoll((p) => ({
      ...p,
      myPick: pick,
      homeVotes: Number(res.data.homeVotes ?? p.homeVotes),
      awayVotes: Number(res.data.awayVotes ?? p.awayVotes),
      total: Number(res.data.total ?? p.total),
    }));
  };

  const react = async (reaction: ReactionKey) => {
    const res = await postJson("/api/watch/reactions", { gameKey: game.gameKey, reaction });
    if (!res.ok) {
      setNotice(typeof res.data.error === "string" ? res.data.error : "Could not save your reaction.");
      return;
    }
    if (Array.isArray(res.data.reactions)) {
      setReactions(res.data.reactions as WatchRoomData["reactions"]);
    }
  };

  const homePct = poll.total > 0 ? Math.round((poll.homeVotes / poll.total) * 100) : 50;
  const canVote = viewer.isMember && !poll.locked;
  const proj = game.preview?.projection;
  const line = game.line;

  return (
    <div className="flex flex-col gap-5">
      <div className="grid gap-4 lg:grid-cols-2">
        <StreamPanel streams={data.awayStreams} coachName={game.away.coach.coachName} teamName={game.away.coach.teamName} />
        <StreamPanel streams={data.homeStreams} coachName={game.home.coach.coachName} teamName={game.home.coach.teamName} />
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
        <section className={CARD + " flex flex-col gap-4"}>
          <div className="flex items-center justify-between">
            <h2 className="font-display text-xl font-black uppercase tracking-wide">{game.played ? "Final" : "Pregame Card"}</h2>
            {data.liveStreams.length > 0 ? <LiveBadge /> : null}
          </div>
          <div className="flex items-start gap-3">
            <CoachColumn side={game.away} label="Away" />
            <div className="pt-8 text-sm font-black uppercase text-[var(--text-muted)]">at</div>
            <CoachColumn side={game.home} label="Home" />
          </div>
          <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
            {line ? (
              <div className="rounded-lg bg-[var(--bg-elevated)] p-2.5">
                <dt className="text-[10.5px] font-bold uppercase text-[var(--text-muted)]">Betting line</dt>
                <dd className="font-bold">
                  {line.spreadHome === 0
                    ? "Pick'em"
                    : line.spreadHome < 0
                      ? game.home.coach.teamName + " " + line.spreadHome.toFixed(1)
                      : game.away.coach.teamName + " " + (-line.spreadHome).toFixed(1)}
                  {line.overUnder ? " · O/U " + line.overUnder.toFixed(1) : ""}
                </dd>
              </div>
            ) : null}
            {line?.moneylineHome || line?.moneylineAway ? (
              <div className="rounded-lg bg-[var(--bg-elevated)] p-2.5">
                <dt className="text-[10.5px] font-bold uppercase text-[var(--text-muted)]">Moneyline</dt>
                <dd className="font-bold">
                  {game.away.coach.teamName} {line.moneylineAway ?? "n/a"} · {game.home.coach.teamName} {line.moneylineHome ?? "n/a"}
                </dd>
              </div>
            ) : null}
            {proj ? (
              <div className="rounded-lg bg-[var(--bg-elevated)] p-2.5">
                <dt className="text-[10.5px] font-bold uppercase text-[var(--text-muted)]">Preview projection</dt>
                <dd className="font-bold">
                  {Math.round(proj.awayScore)} to {Math.round(proj.homeScore)} · {Math.round(proj.homeWinProbability * 100)}% {game.home.coach.teamName}
                </dd>
              </div>
            ) : null}
            {game.headToHead ? (
              <div className="rounded-lg bg-[var(--bg-elevated)] p-2.5">
                <dt className="text-[10.5px] font-bold uppercase text-[var(--text-muted)]">Head to head</dt>
                <dd className="font-bold">
                  {game.headToHead.awayWins + game.headToHead.homeWins + game.headToHead.ties === 0
                    ? "First meeting"
                    : game.away.coach.coachName + " " + game.headToHead.awayWins + ", " + game.home.coach.coachName + " " + game.headToHead.homeWins + (game.headToHead.ties ? ", " + game.headToHead.ties + " tie" : "")}
                </dd>
              </div>
            ) : null}
          </dl>
          {game.recordStakes.length > 0 ? (
            <div>
              <div className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--text-muted)]">Record Book stakes</div>
              <ul className="mt-1 list-disc pl-5 text-sm text-[var(--text-secondary)]">
                {game.recordStakes.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {game.pregameNote ? (
            <blockquote className="rounded-lg border-l-4 border-[var(--accent-primary)] bg-[var(--bg-elevated)] p-3 text-sm">
              <div className="text-xs font-bold text-[var(--accent-primary)]">
                {game.pregameNote.personaName} <span className="font-medium text-[var(--text-muted)]">{game.pregameNote.personaHandle}</span>
              </div>
              <p className="mt-1 text-[var(--text-secondary)]">{game.pregameNote.text}</p>
            </blockquote>
          ) : null}
          {game.played ? (
            <div className="flex flex-wrap gap-2">
              <Link href="/schedule" className={BTN_SECONDARY}>
                {game.hasBoxScore ? "Box score on the Schedule" : "See the Schedule"}
              </Link>
              <Link href="/records" className={BTN_SECONDARY}>
                Record Book
              </Link>
            </div>
          ) : null}
        </section>

        <div className="flex flex-col gap-4">
          <section className={CARD + " flex flex-col gap-3"}>
            <div className="flex items-center justify-between">
              <h2 className="font-display text-xl font-black uppercase tracking-wide">Who wins?</h2>
              <span className="text-xs font-semibold text-[var(--text-secondary)]">
                {poll.locked ? (poll.lockReason === "final" ? "Locked, final" : "Locked") : "Open"} · {poll.total} {poll.total === 1 ? "pick" : "picks"}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {(["away", "home"] as const).map((side) => {
                const coach = side === "home" ? game.home.coach : game.away.coach;
                const count = side === "home" ? poll.homeVotes : poll.awayVotes;
                const pct = poll.total > 0 ? Math.round((count / poll.total) * 100) : 0;
                const mine = poll.myPick === side;
                const correct = poll.correctPick === side;
                return (
                  <button
                    key={side}
                    type="button"
                    disabled={!canVote || busy}
                    onClick={() => vote(side)}
                    className={
                      "flex flex-col items-center gap-1 rounded-xl border p-3 transition disabled:cursor-default " +
                      (mine
                        ? "border-[var(--accent-primary)] bg-[var(--accent-tint)]"
                        : "border-[var(--border-main)] bg-[var(--bg-elevated)]") +
                      (correct ? " ring-2 ring-emerald-500" : "")
                    }
                  >
                    <TeamMedallion slug={coach.logoSlug} teamName={coach.teamName} size={36} />
                    <span className="text-sm font-extrabold">{coach.coachName}</span>
                    <span className="text-xs text-[var(--text-secondary)]">
                      {count} · {pct}%{correct ? " · Winner" : ""}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="flex h-2 overflow-hidden rounded-full bg-[var(--bg-elevated)]" aria-hidden="true">
              <div className="bg-[var(--accent-secondary)]" style={{ width: 100 - homePct + "%" }} />
              <div className="bg-[var(--accent-primary)]" style={{ width: homePct + "%" }} />
            </div>
            {!viewer.signedIn && viewer.loginConfigured ? (
              <a href={"/api/auth/discord/login?returnTo=%2Fwatch%2F" + game.gameKey} className={BTN_PRIMARY}>
                Sign in to pick a winner
              </a>
            ) : !viewer.isMember && viewer.signedIn ? (
              <p className="text-xs text-[var(--text-secondary)]">Only league members can vote.</p>
            ) : null}
            {poll.locked && poll.correctPick ? (
              <p className="text-sm text-[var(--text-secondary)]">
                {poll.correctPick === "tie"
                  ? "The game ended in a tie."
                  : "Winner: " + (poll.correctPick === "home" ? game.home.coach.coachName : game.away.coach.coachName) + ". Correct picks are outlined in green."}
              </p>
            ) : null}
          </section>

          <section className={CARD + " flex flex-col gap-3"}>
            <h2 className="font-display text-xl font-black uppercase tracking-wide">Reactions</h2>
            <div className="grid grid-cols-2 gap-2">
              {reactions.map((r) => (
                <button
                  key={r.key}
                  type="button"
                  disabled={!viewer.isMember}
                  onClick={() => react(r.key)}
                  className={
                    "flex items-center justify-between rounded-lg border px-3 py-2 text-sm font-semibold transition disabled:opacity-60 " +
                    (r.mine
                      ? "border-[var(--accent-primary)] bg-[var(--accent-tint)] text-[var(--accent-primary)]"
                      : "border-[var(--border-main)] bg-[var(--bg-elevated)]")
                  }
                >
                  <span>{REACTION_LABELS[r.key]}</span>
                  <span>{r.count}</span>
                </button>
              ))}
            </div>
            <p className="text-xs text-[var(--text-secondary)]">Chat stays in Discord. Use #lobby to talk through the game.</p>
          </section>
          {notice ? <p className="text-sm text-red-500">{notice}</p> : null}
        </div>
      </div>

      <section className={CARD + " flex flex-col gap-3"}>
        <h2 className="font-display text-xl font-black uppercase tracking-wide">Recordings</h2>
        {data.vods.length === 0 ? (
          <p className="text-sm text-[var(--text-secondary)]">No recordings added for this game yet.</p>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {data.vods.map((v) => (
              <div key={v.id} className="flex flex-col gap-2">
                {v.embedUrl ? (
                  <WatchStreamPlayer embedUrl={v.embedUrl} title={v.title ?? "Recording"} fallbackUrl={v.url} platformLabel={v.platformLabel} />
                ) : null}
                <a href={v.url} target="_blank" rel="noopener noreferrer" className="text-sm font-semibold text-[var(--accent-primary)]">
                  {v.title ?? "Watch on " + v.platformLabel}
                </a>
              </div>
            ))}
          </div>
        )}
        {data.canAddVod ? (
          <form
            className="flex flex-col gap-2 sm:flex-row"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!vodUrl.trim()) return;
              setBusy(true);
              const res = await postJson("/api/watch/vods", { gameKey: game.gameKey, url: vodUrl });
              setBusy(false);
              if (!res.ok) {
                setNotice(typeof res.data.error === "string" ? res.data.error : "Could not save the recording.");
                return;
              }
              setVodUrl("");
              setNotice(null);
              router.refresh();
            }}
          >
            <input className={INPUT} value={vodUrl} onChange={(e) => setVodUrl(e.target.value)} placeholder="Paste a Twitch, YouTube or Kick replay link" aria-label="Replay link" />
            <button type="submit" disabled={busy} className={BTN_PRIMARY + " shrink-0"}>
              Add Recording
            </button>
          </form>
        ) : null}
      </section>
    </div>
  );
}
