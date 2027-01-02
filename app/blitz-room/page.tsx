/* eslint-disable @next/next/no-img-element */
import { cachedDisplayRead } from "@/lib/cache/displayCache";
import { blitzAudioDisplayUrl } from "@/lib/blitzRoom/audioUrl";
import { getLeagueConfig } from "@/bot/config";
import { getSeasonContextService } from "@/bot/seasonContext";
import { getBlitzRoomStore } from "@/bot/store/blitzRoomStore";
import { getNewsletterEditionStore } from "@/bot/store/newsletterEditionStore";
import { parseSeasonScopeParam } from "@/lib/season/scope";
import { SiteNav } from "@/components/SiteNav";
import { AI_DISCLOSURE_TEXT, EA_DISCLAIMER_TEXT } from "@/lib/blitzRoom/disclosure";
import { formatRuntimeLabel } from "@/lib/blitzRoom/showNotes";
import type { BlitzEpisodeRow, BlitzPvpPickRow } from "@/lib/blitzRoom/types";
import { hasSupabaseServiceCredentials } from "@/lib/supabase/service";
import { BLITZ_COVER_URL, loadNavMeta } from "@/lib/website/dashboardData";
import { formatGranularWeekLabelFromRaw } from "@/lib/season/labels";

export const dynamic = "force-dynamic";

/* Episode type ids stay internal. The badge shows the show format for the pilot, otherwise the granular week label. */
function episodeBadgeLabel(ep: Pick<BlitzEpisodeRow, "episodeType" | "weekLabel">): string {
  if (ep.episodeType === "preseason_pilot") return "Pilot";
  return formatGranularWeekLabelFromRaw(ep.weekLabel);
}

export default async function BlitzRoomArchivePage(props: {
  searchParams: Promise<{ season?: string; week?: string }>;
}) {
  const searchParams = await props.searchParams;
  const weekFilter = searchParams.week ? Number(searchParams.week) : undefined;

  const configured = hasSupabaseServiceCredentials();
  const [nav, seasons] = await Promise.all([
    loadNavMeta(),
    configured
      ? getSeasonContextService()
          .listSeasons(getLeagueConfig().dynastyId)
          .catch(() => [])
      : Promise.resolve([]),
  ]);

  const parsedScope = parseSeasonScopeParam(searchParams.season, seasons);
  const seasonYearFilter =
    parsedScope.scope.mode === "season"
      ? parsedScope.scope.seasonYear
      : parsedScope.scope.mode === "all_time"
        ? undefined
        : searchParams.season && /^\d{4}$/.test(searchParams.season.trim()) && seasons.length === 0
          ? Number(searchParams.season.trim())
          : undefined;

  const episodes = configured
    ? await getBlitzRoomStore()
        .listDeliveredEpisodeSummaries({
          includeTranscript: true,
          seasonYear: seasonYearFilter,
          weekIndex: Number.isFinite(weekFilter) ? weekFilter : undefined,
          limit: 100,
        })
        .catch(() => [])
    : [];

  /* Link each episode to the Daily Drive edition for the same period, when that edition is published. */
  const dailyDriveByEpisode = new Map<string, { season: number; periodId: number; label: string }>();
  if (configured && episodes.length > 0) {
    const editionStore = getNewsletterEditionStore();
    await Promise.all(
      episodes.map(async (ep) => {
        const match = (ep.periodKey ?? "").match(/^(\d+):(\d+):(\d+)$/);
        if (!match) return;
        const key = { leagueId: Number(match[1]), season: Number(match[2]), periodId: Number(match[3]) };
        const edition = await cachedDisplayRead("blitzNewsletterLink", key, () => editionStore.getLinkMetadata(key)).catch(() => undefined);
        if (edition?.status !== "published") return;
        dailyDriveByEpisode.set(ep.id, {
          season: key.season,
          periodId: key.periodId,
          label: edition.editionLabel ?? edition.periodText,
        });
      }),
    );
  }

  const picksByEpisode = new Map<string, BlitzPvpPickRow[]>();
  if (configured && episodes.length > 0) {
    const store = getBlitzRoomStore();
    await Promise.all(
      episodes.map(async (ep) => {
        const picks = await store.listEpisodePvpPicks(ep.id).catch(() => []);
        picksByEpisode.set(ep.id, picks);
      }),
    );
  }

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <SiteNav weekLabel={nav.weekLabel} syncKind={nav.syncKind} />

      <main className="mx-auto flex w-full max-w-5xl flex-col gap-8 px-4 py-8 sm:px-6">
        <header className="cd-card flex flex-col gap-4 p-6 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-4">
            <img
              src={BLITZ_COVER_URL}
              alt="The Chaos Blitz Room"
              width={84}
              height={84}
              className="h-[84px] w-[84px] shrink-0 rounded-xl border border-[var(--accent-stroke)] object-cover"
            />
            <div className="space-y-1.5">
              <p className="text-xs font-bold uppercase tracking-widest text-[var(--accent-primary)]">
                Chaos Dynasty Audio Archive
              </p>
              <h1 className="font-display text-3xl font-black uppercase tracking-wide text-[var(--text-primary)]">
                The Chaos Blitz Room
              </h1>
              <p className="max-w-2xl text-sm text-[var(--text-secondary)]">
                Weekly dynasty audio breakdowns with Big Moe, Ice, Vinny Castellano, and Dev.{" "}
                {AI_DISCLOSURE_TEXT}
              </p>
            </div>
          </div>
        </header>

        {!configured ? (
          <section className="cd-card p-8 text-center">
            <h2 className="text-lg font-semibold text-[var(--accent-primary)]">
              Archive Unavailable
            </h2>
            <p className="mt-2 text-sm text-[var(--text-muted)]">
              Supabase service credentials are not configured in this environment yet. Once
              connected, delivered Chaos Blitz Room episodes will appear here automatically.
            </p>
          </section>
        ) : episodes.length === 0 ? (
          <section className="cd-card p-8 text-center">
            <h2 className="text-lg font-semibold text-[var(--accent-primary)]">
              No Episodes Published Yet
            </h2>
            <p className="mt-2 text-sm text-[var(--text-muted)]">
              Delivered weekly episodes and published pilots will appear here with permanent audio
              playback, show notes, transcripts, and Vinny&apos;s betting board.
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
                    timeZone: "America/New_York",
                    month: "short",
                    day: "numeric",
                    year: "numeric",
                  })
                : "";

              return (
                <article key={ep.id} id={"episode-" + ep.id} className="cd-card flex flex-col gap-4 p-6">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full bg-[var(--accent-tint)] px-3 py-0.5 text-xs font-bold uppercase tracking-wide text-[var(--accent-primary)]">
                        {episodeBadgeLabel(ep)}
                      </span>
                      <span className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                        {ep.seasonYear} · {ep.weekLabel}
                      </span>
                    </div>
                    <span className="font-mono-tabular text-xs text-[var(--text-muted)]">
                      {formatRuntimeLabel(ep.durationSec)}
                      {pubDate ? " · " + pubDate : ""}
                    </span>
                  </div>

                  <div>
                    <h2 className="font-display text-2xl font-extrabold uppercase tracking-wide text-[var(--text-primary)]">
                      {ep.title ?? "The Chaos Blitz Room: " + ep.weekLabel}
                    </h2>
                    {ep.summary ? (
                      <p className="mt-1 text-sm text-[var(--text-secondary)]">{ep.summary}</p>
                    ) : null}
                    <p className="mt-1 text-xs italic text-[var(--text-muted)]">
                      {AI_DISCLOSURE_TEXT}
                    </p>
                  </div>

                  {dailyDriveByEpisode.has(ep.id) ? (
                    <p className="text-sm text-[var(--text-secondary)]">
                      Built from this week&apos;s Daily Drive:{" "}
                      <a
                        href={
                          "/newsletter/" +
                          dailyDriveByEpisode.get(ep.id)!.season +
                          "/" +
                          dailyDriveByEpisode.get(ep.id)!.periodId
                        }
                        className="font-semibold text-[var(--accent-secondary)] hover:underline"
                      >
                        Read the {dailyDriveByEpisode.get(ep.id)!.label} edition
                      </a>
                    </p>
                  ) : null}

                  {ep.audioUrl ? (
                    <audio
                      controls
                      preload="none"
                      src={blitzAudioDisplayUrl(ep) ?? undefined}
                      className="w-full rounded-lg"
                    />
                  ) : null}

                  {notes.length > 0 ? (
                    <div className="space-y-1">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--accent-primary)]">
                        Show Notes
                      </h3>
                      <ul className="space-y-1 text-sm text-[var(--text-secondary)]">
                        {notes.map((line, i) => (
                          <li key={i}>{line}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}

                  {picks.length > 0 ? (
                    <div className="cd-elevated overflow-x-auto rounded-lg p-4">
                      <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-[var(--accent-primary)]">
                        Vinny&apos;s Board
                      </h3>
                      <table className="w-full text-left text-xs text-[var(--text-secondary)]">
                        <thead>
                          <tr className="border-b border-[var(--border-main)] text-[var(--text-muted)]">
                            <th className="py-1.5 pr-3">Matchup</th>
                            <th className="py-1.5 pr-3">Spread</th>
                            <th className="py-1.5 pr-3">O/U</th>
                            <th className="py-1.5 pr-3">Pick</th>
                            <th className="py-1.5">Result</th>
                          </tr>
                        </thead>
                        <tbody>
                          {picks.map((p) => (
                            <tr key={p.id} className="border-b border-[var(--border-main)]/60">
                              <td className="py-1.5 pr-3 font-medium text-[var(--text-primary)]">
                                {p.homeTeamName} vs {p.awayTeamName}
                                {p.isBestBet ? " (Lock)" : ""}
                              </td>
                              <td className="font-mono-tabular py-1.5 pr-3">
                                {p.spreadHome.toFixed(1)}
                              </td>
                              <td className="font-mono-tabular py-1.5 pr-3">
                                {p.overUnder !== null ? p.overUnder.toFixed(1) : "N/A"}
                              </td>
                              <td className="py-1.5 pr-3">
                                {p.pickedSide === "home" ? p.homeTeamName : p.awayTeamName}{p.pickedOu ? " / " + p.pickedOu.toUpperCase() : ""}
                              </td>
                              <td className="py-1.5 uppercase text-[var(--accent-primary)]">
                                ATS: {p.atsResult} · O/U: {p.ouResult}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : null}

                  {ep.transcriptText ? (
                    <details className="cd-elevated rounded-lg p-4">
                      <summary className="cursor-pointer text-xs font-bold uppercase tracking-wider text-[var(--accent-primary)]">
                        Read Transcript
                      </summary>
                      <div className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-[var(--text-secondary)]">
                        {ep.transcriptText}
                      </div>
                    </details>
                  ) : null}
                </article>
              );
            })}
          </section>
        )}

        <footer className="border-t border-[var(--border-main)] pt-6 text-center text-xs text-[var(--text-muted)]">
          <p>{EA_DISCLAIMER_TEXT}</p>
        </footer>
      </main>
    </div>
  );
}
