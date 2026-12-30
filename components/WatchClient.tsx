"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { TeamMedallion } from "@/components/TeamMedallion";
import { PvpScheduleBadge } from "@/components/PvpScheduleBadge";
import type { PvpBadgeCollection } from "@/lib/pvpScheduler/view";
import { LiveBadge, WatchStreamPlayer } from "@/components/WatchStreamPlayer";
import type { CoachStreamView, GameCardView, StreamLinkView, WatchPageData } from "@/lib/watchParty/pageData";

const CARD = "rounded-2xl border border-[var(--border-main)] bg-[var(--bg-surface)] p-4 shadow-sm sm:p-5";
const BTN_PRIMARY =
  "inline-flex items-center justify-center rounded-lg bg-[var(--accent-primary)] px-3.5 py-2 text-sm font-bold text-white transition hover:opacity-90 disabled:opacity-50";
const BTN_SECONDARY =
  "inline-flex items-center justify-center rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-2 text-sm font-semibold text-[var(--text-primary)] transition hover:border-[var(--accent-primary)] disabled:opacity-50";
const INPUT =
  "w-full rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent-primary)]";

async function sendJson(url: string, method: string, body: unknown): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    return { ok: res.ok, error: json.error };
  } catch {
    return { ok: false, error: "Network error, try again." };
  }
}

function spreadLabel(game: GameCardView): string | null {
  if (!game.line) return null;
  const s = game.line.spreadHome;
  if (s === 0) return "Pick'em";
  return s < 0
    ? game.home.coach.teamName + " " + s.toFixed(1)
    : game.away.coach.teamName + " " + (-s).toFixed(1);
}

function StreamChips({ streams }: { streams: StreamLinkView[] }) {
  if (streams.length === 0) {
    return <span className="text-xs text-[var(--text-muted)]">No stream linked</span>;
  }
  return (
    <div className="flex flex-wrap gap-1.5">
      {streams.map((s) => (
        <a
          key={s.platform}
          href={s.url}
          target="_blank"
          rel="noopener noreferrer"
          className={
            "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold " +
            (s.live
              ? "border-red-500/50 bg-red-500/10 text-red-500"
              : "border-[var(--border-main)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]")
          }
        >
          {s.live ? <span className="h-1.5 w-1.5 rounded-full bg-red-500" /> : null}
          {s.platformLabel}
        </a>
      ))}
    </div>
  );
}

function SideBlock({ side, streams, align }: { side: GameCardView["home"]; streams: StreamLinkView[]; align: "left" | "right" }) {
  return (
    <div className={"flex min-w-0 flex-1 items-center gap-2.5 " + (align === "right" ? "flex-row-reverse text-right" : "")}>
      <TeamMedallion slug={side.coach.logoSlug} teamName={side.coach.teamName} size={44} />
      <div className="min-w-0">
        <div className="truncate text-sm font-extrabold text-[var(--text-primary)]">
          {side.coach.apRank ? "#" + side.coach.apRank + " " : ""}
          {side.coach.teamName}
        </div>
        <div className="truncate text-xs text-[var(--text-secondary)]">
          {side.coach.coachName} · {side.coach.record}
          {side.coach.elo !== null ? " · Elo " + side.coach.elo : ""}
        </div>
        {side.score !== null ? (
          <div className="font-display text-2xl font-black text-[var(--text-primary)]">{side.score}</div>
        ) : null}
        <div className={"mt-1 flex " + (align === "right" ? "justify-end" : "")}>
          <StreamChips streams={streams} />
        </div>
      </div>
    </div>
  );
}

export function PvpGameCard({ game, pvpSchedules }: { game: GameCardView; pvpSchedules?: PvpBadgeCollection }) {
  const pvpSchedule = pvpSchedules?.badges[String(game.gameKey)];
  const spread = spreadLabel(game);
  const proj = game.preview?.projection;
  return (
    <div className={CARD + " flex flex-col gap-3"}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-[var(--accent-primary)]">
          {game.weekLabel} · {game.date}
        </span>
        {game.live ? <LiveBadge label="Streaming" /> : game.played ? (
          <span className="rounded-full border border-[var(--border-main)] px-2 py-0.5 text-[10.5px] font-bold uppercase text-[var(--text-secondary)]">Final</span>
        ) : (
          <span className="rounded-full border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-2 py-0.5 text-[10.5px] font-bold uppercase text-[var(--accent-primary)]">PvP</span>
        )}
      </div>
      {pvpSchedule ? (
        <PvpScheduleBadge
          status={pvpSchedule.status}
          scheduledAt={pvpSchedule.scheduledAt}
          backupAt={pvpSchedule.backupAt}
          viewerTimeZone={pvpSchedules?.viewerTimeZone}
          availabilityHref={pvpSchedule.link}
          played={game.played}
        />
      ) : null}
      <div className="flex items-center gap-2">
        <SideBlock side={game.away} streams={game.awayStreams} align="left" />
        <span className="shrink-0 text-xs font-black uppercase text-[var(--text-muted)]">at</span>
        <SideBlock side={game.home} streams={game.homeStreams} align="right" />
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--text-secondary)]">
        {spread ? <span>Line: <b className="text-[var(--text-primary)]">{spread}</b></span> : null}
        {game.line?.overUnder ? <span>O/U <b className="text-[var(--text-primary)]">{game.line.overUnder.toFixed(1)}</b></span> : null}
        {proj ? (
          <span>
            Preview: {game.away.coach.teamName} {Math.round(proj.awayScore)}, {game.home.coach.teamName} {Math.round(proj.homeScore)}
          </span>
        ) : null}
        {game.headToHead && game.headToHead.homeWins + game.headToHead.awayWins + game.headToHead.ties > 0 ? (
          <span>
            Head to head: {game.away.coach.coachName} {game.headToHead.awayWins}, {game.home.coach.coachName} {game.headToHead.homeWins}
            {game.headToHead.ties ? ", " + game.headToHead.ties + " tie" : ""}
          </span>
        ) : null}
      </div>
      <Link href={"/watch/" + game.gameKey} className={BTN_PRIMARY + " w-full sm:w-auto sm:self-start"}>
        {game.played ? "Watch Room and Results" : "Watch Party"}
      </Link>
    </div>
  );
}

function StreamManager({ data }: { data: WatchPageData }) {
  const router = useRouter();
  const viewer = data.viewer;
  const ownCoach = data.coaches.find((c) => c.discordUserId && c.discordUserId === viewer.discordUserId);
  const [target, setTarget] = useState<string>(ownCoach?.discordUserId ?? data.coaches.find((c) => c.discordUserId)?.discordUserId ?? "");
  const [platform, setPlatform] = useState("twitch");
  const [channel, setChannel] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  if (!viewer.loginConfigured) return null;

  if (!viewer.signedIn) {
    return (
      <section className={CARD}>
        <h2 className="font-display text-xl font-black uppercase tracking-wide">Link your stream</h2>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">
          Coaches can sign in with Discord to link a Twitch, YouTube or Kick channel and go live for PvP games.
        </p>
        <a href="/api/auth/discord/login?returnTo=%2Fwatch" className={BTN_PRIMARY + " mt-3"}>
          Sign in with Discord
        </a>
      </section>
    );
  }

  if (!viewer.isCoach && !viewer.isCommissioner) {
    return (
      <section className={CARD}>
        <h2 className="font-display text-xl font-black uppercase tracking-wide">Link your stream</h2>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">Your Discord account is not linked to a league coach yet.</p>
      </section>
    );
  }

  const selectedId = viewer.isCommissioner ? target : (viewer.discordUserId ?? "");
  const selected: CoachStreamView | undefined = data.coaches.find((c) => c.discordUserId === selectedId);

  const run = async (fn: () => Promise<{ ok: boolean; error?: string }>, success: string) => {
    setBusy(true);
    setMessage(null);
    const result = await fn();
    setBusy(false);
    setMessage(result.ok ? success : (result.error ?? "Something went wrong."));
    if (result.ok) router.refresh();
  };

  return (
    <section className={CARD + " flex flex-col gap-3"}>
      <div>
        <h2 className="font-display text-xl font-black uppercase tracking-wide">
          {viewer.isCommissioner ? "Manage coach streams" : "Your stream"}
        </h2>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">
          Link a Twitch, YouTube or Kick channel. When you start streaming a PvP game, tap Go Live so the league can watch here.
        </p>
      </div>

      {viewer.isCommissioner ? (
        <label className="flex flex-col gap-1 text-xs font-semibold text-[var(--text-secondary)]">
          Coach
          <select className={INPUT} value={selectedId} onChange={(e) => setTarget(e.target.value)}>
            {data.coaches
              .filter((c) => c.discordUserId)
              .map((c) => (
                <option key={c.discordUserId!} value={c.discordUserId!}>
                  {c.coachName} ({c.teamName})
                </option>
              ))}
          </select>
        </label>
      ) : null}

      {selected ? (
        <div className="flex flex-col gap-2">
          {selected.streams.length === 0 ? (
            <p className="text-sm text-[var(--text-muted)]">No channels linked yet.</p>
          ) : (
            selected.streams.map((s) => (
              <div key={s.platform} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-2">
                <div className="flex items-center gap-2 text-sm">
                  {s.live ? <LiveBadge /> : null}
                  <span className="font-bold">{s.platformLabel}</span>
                  <a href={s.url} target="_blank" rel="noopener noreferrer" className="text-[var(--accent-primary)] underline-offset-2 hover:underline">
                    {s.handle}
                  </a>
                </div>
                <div className="flex gap-2">
                  {s.live ? (
                    <button
                      type="button"
                      disabled={busy}
                      className={BTN_SECONDARY}
                      onClick={() => run(() => sendJson("/api/watch/live", "POST", { coachDiscordUserId: selectedId, platform: s.platform, live: false }), "Stream ended.")}
                    >
                      End Stream
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      className={BTN_PRIMARY}
                      onClick={() => run(() => sendJson("/api/watch/live", "POST", { coachDiscordUserId: selectedId, platform: s.platform, live: true }), "You are live. The league can watch on this page.")}
                    >
                      Go Live
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy}
                    className={BTN_SECONDARY}
                    onClick={() => run(() => sendJson("/api/watch/channels", "DELETE", { coachDiscordUserId: selectedId, platform: s.platform }), "Channel removed.")}
                  >
                    Remove
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      ) : null}

      <form
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          if (!channel.trim()) return;
          void run(
            () => sendJson("/api/watch/channels", "POST", { coachDiscordUserId: selectedId, platform, channel }),
            "Channel linked.",
          ).then(() => setChannel(""));
        }}
      >
        <select className={INPUT + " sm:w-36"} value={platform} onChange={(e) => setPlatform(e.target.value)} aria-label="Platform">
          <option value="twitch">Twitch</option>
          <option value="youtube">YouTube</option>
          <option value="kick">Kick</option>
        </select>
        <input
          className={INPUT}
          value={channel}
          onChange={(e) => setChannel(e.target.value)}
          placeholder="Channel link or name"
          aria-label="Channel link or name"
        />
        <button type="submit" disabled={busy} className={BTN_PRIMARY + " shrink-0"}>
          Save Channel
        </button>
      </form>
      {message ? <p className="text-sm text-[var(--text-secondary)]">{message}</p> : null}
    </section>
  );
}

export function WatchClient({ data, pvpSchedules }: { data: WatchPageData; pvpSchedules?: PvpBadgeCollection }) {
  const livePlayers = data.liveNow.flatMap((coach) =>
    coach.streams.filter((s) => s.live).map((s) => ({ coach, stream: s })),
  );

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-3">
        <div className="flex items-center gap-2">
          <h2 className="font-display text-2xl font-black uppercase tracking-wide">Live Now</h2>
          {livePlayers.length > 0 ? <LiveBadge label={livePlayers.length + " live"} /> : null}
        </div>
        {livePlayers.length === 0 ? (
          <div className={CARD + " text-sm text-[var(--text-secondary)]"}>
            No coaches are streaming right now. When a coach goes live for a PvP game, their stream shows up here.
          </div>
        ) : (
          <div className={"grid gap-4 " + (livePlayers.length > 1 ? "lg:grid-cols-2" : "")}>
            {livePlayers.map(({ coach, stream }) => (
              <div key={coach.discordUserId + stream.platform} className={CARD + " flex flex-col gap-3"}>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <TeamMedallion slug={coach.logoSlug} teamName={coach.teamName} size={36} />
                    <div>
                      <div className="text-sm font-extrabold">{coach.coachName}</div>
                      <div className="text-xs text-[var(--text-secondary)]">
                        {coach.teamName} on {stream.platformLabel}
                        {coach.gameLabel ? " · " + coach.gameLabel : ""}
                      </div>
                    </div>
                  </div>
                  <LiveBadge />
                </div>
                <WatchStreamPlayer
                  embedUrl={stream.embedUrl}
                  title={coach.coachName + " live on " + stream.platformLabel}
                  fallbackUrl={stream.url}
                  platformLabel={stream.platformLabel}
                />
                {coach.gameKey ? (
                  <Link href={"/watch/" + coach.gameKey} className={BTN_PRIMARY + " self-start"}>
                    Open Watch Party
                  </Link>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="font-display text-2xl font-black uppercase tracking-wide">
          {data.slateIsCurrentWeek ? "This Week's PvP Slate" : "Next PvP Slate"} · {data.slateLabel}
        </h2>
        {data.slate.length === 0 ? (
          <div className={CARD + " text-sm text-[var(--text-secondary)]"}>No coach versus coach games are scheduled for this week.</div>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {data.slate.map((g) => (
              <PvpGameCard key={g.gameKey} game={g} pvpSchedules={pvpSchedules} />
            ))}
          </div>
        )}
      </section>

      {data.upcoming.length > 0 ? (
        <section className="flex flex-col gap-3">
          <h2 className="font-display text-2xl font-black uppercase tracking-wide">Upcoming PvP Games</h2>
          <div className="grid gap-4 lg:grid-cols-2">
            {data.upcoming.map((g) => (
              <PvpGameCard key={g.gameKey} game={g} pvpSchedules={pvpSchedules} />
            ))}
          </div>
        </section>
      ) : null}

      <StreamManager data={data} />

      <section className="flex flex-col gap-3">
        <h2 className="font-display text-2xl font-black uppercase tracking-wide">Recent Recordings</h2>
        {data.vods.length === 0 ? (
          <div className={CARD + " text-sm text-[var(--text-secondary)]"}>
            No recordings yet. After a PvP game, the coaches in that game can add the replay link from its Watch Party room.
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {data.vods.map((v) => (
              <div key={v.id} className={CARD + " flex flex-col gap-2"}>
                {v.embedUrl ? (
                  <WatchStreamPlayer embedUrl={v.embedUrl} title={v.title ?? "Recording"} fallbackUrl={v.url} platformLabel={v.platformLabel} />
                ) : null}
                <div className="text-sm font-bold">{v.title ?? (v.gameLabel ? v.gameLabel + " replay" : "Replay")}</div>
                <div className="text-xs text-[var(--text-secondary)]">
                  {[v.weekLabel, v.platformLabel, v.coachName ? "added by " + v.coachName : null].filter(Boolean).join(" · ")}
                </div>
                <div className="flex gap-3 text-sm">
                  <a href={v.url} target="_blank" rel="noopener noreferrer" className="font-semibold text-[var(--accent-primary)]">
                    Watch on {v.platformLabel}
                  </a>
                  <Link href={"/watch/" + v.gameKey} className="font-semibold text-[var(--text-secondary)]">
                    Watch Party
                  </Link>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {data.recentResults.length > 0 ? (
        <section className="flex flex-col gap-3">
          <h2 className="font-display text-2xl font-black uppercase tracking-wide">Recent PvP Results</h2>
          <div className="grid gap-4 lg:grid-cols-2">
            {data.recentResults.map((g) => (
              <PvpGameCard key={g.gameKey} game={g} pvpSchedules={pvpSchedules} />
            ))}
          </div>
        </section>
      ) : null}

      <section className={CARD}>
        <h2 className="font-display text-xl font-black uppercase tracking-wide">Coach Channels</h2>
        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {data.coaches.map((c) => (
            <div key={c.teamName} className="flex items-center gap-2.5 rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-2">
              <TeamMedallion slug={c.logoSlug} teamName={c.teamName} size={34} />
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-sm font-bold">
                  {c.coachName}
                  {c.live ? <LiveBadge /> : null}
                </div>
                <StreamChips streams={c.streams} />
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
