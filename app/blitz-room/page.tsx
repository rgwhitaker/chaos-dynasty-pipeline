import Link from "next/link";
import { getBlitzRoomStore } from "@/bot/store/blitzRoomStore";
import { AI_DISCLOSURE_TEXT, EA_DISCLAIMER_TEXT } from "@/lib/blitzRoom/disclosure";
import { formatRuntimeLabel } from "@/lib/blitzRoom/showNotes";
import type { BlitzEpisodeRow, BlitzPvpPickRow } from "@/lib/blitzRoom/types";
import { hasSupabaseServiceCredentials } from "@/lib/supabase/service";

export const dynamic = "force-dynamic";

const TYPE_BADGE: Record<BlitzEpisodeRow["episodeType"], string> = {
  preseason_pilot: "Pilot",
  preseason: "Preseason",
  regular: "Regular",
  postseason: "Postseason",
};

export default async function BlitzRoomArchivePage(props: {
  searchParams: Promise<{ season?: string; week?: string }>;
}) {
  const searchParams = await props.searchParams;
  const seasonFilter = searchParams.season ? Number(searchParams.season) : undefined;
  const weekFilter = searchParams.week ? Number(searchParams.week) : undefined;

  const configured = hasSupabaseServiceCredentials();
  let episodes: BlitzEpisodeRow[] = [];
  const picksByEpisode = new Map<string, BlitzPvpPickRow[]>();

  if (configured) {
    const store = getBlitzRoomStore();
    episodes = await store
      .listDeliveredEpisodes({
        seasonYear: Number.isFinite(seasonFilter) ? seasonFilter : undefined,
        weekIndex: Number.isFinite(weekFilter) ? weekFilter : undefined,
        limit: 100,
      })
      .catch(() => []);

    await Promise.all(
      episodes.map(async (ep) => {
        const picks = await store.listEpisodePvpPicks(ep.id).catch(() => []);
        picksByEpisode.set(ep.id, picks);
      }),
    );
  }

  return (
    <main className="min-h-screen bg-[#0b0f17] text-slate-100">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-8 px-6 py-12">
        <header className="flex flex-col gap-4 rounded-2xl border border-amber-500/30 bg-[#151b24] p-6 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-2">
            <p className="text-xs font-bold uppercase tracking-widest text-amber-400">
              Chaos Dynasty Audio Archive
            </p>
            <h1 className="text-3xl font-extrabold tracking-tight text-white">
              The Chaos Blitz Room
            </h1>
            <p className="max-w-2xl text-sm text-slate-300">
              Weekly dynasty audio breakdowns with Big Moe, Ice, Vinny Castellano, and Dev.{" "}
              {AI_DISCLOSURE_TEXT}
            </p>
          </div>
          <Link
            href="/"
            className="inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-900 px-4 py-2 text-sm font-medium text-slate-200 hover:border-amber-500/50 hover:text-amber-300"
          >
            Back to Dashboard
          </Link>
        </header>

        {!configured ? (
          <section className="rounded-2xl border border-slate-800 bg-[#151b24] p-8 text-center">
            <h2 className="text-lg font-semibold text-amber-400">Archive Unavailable</h2>
            <p className="mt-2 text-sm text-slate-400">
              Supabase service credentials are not configured in this environment yet. Once connected, delivered Chaos Blitz Room episodes will appear here automatically.
            </p>
          </section>
        ) : episodes.length === 0 ? (
          <section className="rounded-2xl border border-slate-800 bg-[#151b24] p-8 text-center">
            <h2 className="text-lg font-semibold text-amber-400">No Episodes Published Yet</h2>
            <p className="mt-2 text-sm text-slate-400">
              Delivered weekly episodes and published pilots will appear here with permanent audio playback, show notes, transcripts, and Vinny&apos;s betting board.
            </p>
          </section>
        ) : (
          <section className="flex flex-col gap-6">
            {episodes.map((ep) => {
              const picks = picksByEpisode.get(ep.id) ?? [];
              const notes = (ep.showNotes ?? "")
                .split("\n")
                .map((s) => s.trim())
                .filter(Boolean);
              const pubDate = ep.deliveredAt
                ? new Date(ep.deliveredAt).toLocaleDateString("en-US", {
                    month: "short",
                    day: "numeric",
                    year: "numeric",
                  })
                : "";

              return (
                <article
                  key={ep.id}
                  className="flex flex-col gap-4 rounded-2xl border border-slate-800 bg-[#151b24] p-6 shadow-lg"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full bg-amber-500/20 px-3 py-0.5 text-xs font-bold uppercase tracking-wide text-amber-400">
                        {TYPE_BADGE[ep.episodeType]}
                      </span>
                      <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                        {ep.seasonYear} · {ep.weekLabel}
                      </span>
                    </div>
                    <span className="text-xs text-slate-400">
                      {formatRuntimeLabel(ep.durationSec)}
                      {pubDate ? " · " + pubDate : ""}
                    </span>
                  </div>

                  <div>
                    <h2 className="text-xl font-bold text-white">
                      {ep.title ?? "The Chaos Blitz Room: " + ep.weekLabel}
                    </h2>
                    {ep.summary ? (
                      <p className="mt-1 text-sm text-slate-300">{ep.summary}</p>
                    ) : null}
                    <p className="mt-1 text-xs italic text-slate-400">{AI_DISCLOSURE_TEXT}</p>
                  </div>

                  {ep.audioUrl ? (
                    <audio
                      controls
                      preload="none"
                      src={ep.audioUrl}
                      className="w-full rounded-lg"
                    />
                  ) : null}

                  {notes.length > 0 ? (
                    <div className="space-y-1">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-amber-400">
                        Show Notes
                      </h3>
                      <ul className="list-disc space-y-1 pl-5 text-sm text-slate-300">
                        {notes.map((line, i) => (
                          <li key={i}>{line}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}

                  {picks.length > 0 ? (
                    <div className="space-y-2 overflow-x-auto">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-amber-400">
                        Vinny&apos;s Board
                      </h3>
                      <table className="w-full border-collapse text-left text-xs text-slate-300">
                        <thead>
                          <tr className="border-b border-slate-700 text-slate-400">
                            <th className="py-1.5 pr-3">Matchup</th>
                            <th className="py-1.5 pr-3">Spread</th>
                            <th className="py-1.5 pr-3">O/U</th>
                            <th className="py-1.5 pr-3">Pick</th>
                            <th className="py-1.5">Result</th>
                          </tr>
                        </thead>
                        <tbody>
                          {picks.map((p) => (
                            <tr key={p.id} className="border-b border-slate-800/80">
                              <td className="py-1.5 pr-3 font-medium text-white">
                                {p.homeTeamName} vs {p.awayTeamName}
                                {p.isBestBet ? " (Lock)" : ""}
                              </td>
                              <td className="py-1.5 pr-3">{p.spreadHome.toFixed(1)}</td>
                              <td className="py-1.5 pr-3">{p.overUnder.toFixed(1)}</td>
                              <td className="py-1.5 pr-3">
                                {p.pickedSide === "home" ? p.homeTeamName : p.awayTeamName} / {p.pickedOu.toUpperCase()}
                              </td>
                              <td className="py-1.5 uppercase text-amber-300">
                                ATS: {p.atsResult} · O/U: {p.ouResult}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : null}

                  {ep.transcriptText ? (
                    <details className="rounded-lg border border-slate-800 bg-[#0b0f17] p-4">
                      <summary className="cursor-pointer text-xs font-bold uppercase tracking-wider text-amber-400">
                        Read Transcript
                      </summary>
                      <div className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-slate-300">
                        {ep.transcriptText}
                      </div>
                    </details>
                  ) : null}
                </article>
              );
            })}
          </section>
        )}

        <footer className="border-t border-slate-800 pt-6 text-center text-xs text-slate-500">
          <p>{EA_DISCLAIMER_TEXT}</p>
        </footer>
      </div>
    </main>
  );
}
