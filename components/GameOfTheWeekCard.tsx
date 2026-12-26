import Link from "next/link";
import { TeamMedallion } from "@/components/TeamMedallion";
import type { GotwGameView, GotwSideView } from "@/lib/gameOfTheWeek/service";

function Side({ side, align }: { side: GotwSideView; align: "left" | "right" }) {
  return (
    <div className={"flex min-w-0 flex-1 items-center gap-2.5 " + (align === "right" ? "flex-row-reverse text-right" : "")}>
      <TeamMedallion slug={side.logoSlug} teamName={side.teamName} size={44} />
      <div className="min-w-0">
        <div className="truncate text-sm font-extrabold text-[var(--text-primary)]">
          {side.rank ? <span className="text-[var(--accent-secondary)]">No. {side.rank} </span> : null}
          {side.teamName}
        </div>
        <div className="truncate text-[11px] text-[var(--text-muted)]">
          {side.coachName ?? "CPU"}
          {side.record ? " · " + side.record : ""}
        </div>
      </div>
      {side.score !== null ? (
        <div className="font-mono-tabular text-2xl font-black text-[var(--text-primary)]">{side.score}</div>
      ) : null}
    </div>
  );
}

export function GameOfTheWeekCard({ game, compact = false }: { game: GotwGameView; compact?: boolean }) {
  return (
    <section className="cd-card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-main)] px-4 py-3">
        <div className="flex items-center gap-2.5">
          <span className="h-[18px] w-[3px] rounded-sm bg-[var(--accent-primary)]" />
          <h2 className="font-display text-[21px] font-extrabold uppercase tracking-wider text-[var(--text-primary)]">
            Game of the Week
          </h2>
          <span className="rounded-full border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[var(--accent-primary)]">
            {game.weekLabel}
          </span>
        </div>
        <span className="text-[11px] font-semibold uppercase text-[var(--text-muted)]">
          {game.played ? "Final" : "Preview"}
        </span>
      </div>
      <div className="flex flex-col gap-3 px-4 py-4">
        <div className="flex items-center gap-3">
          <Side side={game.away} align="left" />
          <span className="text-xs font-bold uppercase text-[var(--text-muted)]">{game.played ? "Final" : "at"}</span>
          <Side side={game.home} align="right" />
        </div>
        {game.played && game.recap ? (
          <p className="text-sm text-[var(--text-secondary)]">{game.recap.winnerText}</p>
        ) : (
          <p className="text-sm text-[var(--text-secondary)]">{game.reason}</p>
        )}
        {!compact && game.line && !game.played ? (
          <p className="text-xs text-[var(--text-muted)]">
            Line: {game.line.favoriteText}
            {game.line.overUnder !== null ? " · Total " + game.line.overUnder : ""}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Link
            href="/game-of-the-week"
            className="inline-flex items-center rounded-lg border border-[var(--accent-stroke)] bg-[var(--accent-primary)] px-3 py-1.5 text-xs font-bold text-[var(--accent-ink)] transition hover:opacity-90"
          >
            {game.played ? "See the recap" : "Full preview"}
          </Link>
          {!game.played && game.watchPartyHref ? (
            <Link
              href={game.watchPartyHref}
              className="inline-flex items-center rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-bold text-[var(--text-primary)] transition hover:border-[var(--accent-stroke)]"
            >
              Watch Party
            </Link>
          ) : null}
          {!game.played && game.pickemFeatured ? (
            <Link
              href="/pickem"
              className="inline-flex items-center rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-bold text-[var(--text-primary)] transition hover:border-[var(--accent-stroke)]"
            >
              Make your Pick&apos;em picks
            </Link>
          ) : null}
        </div>
      </div>
    </section>
  );
}
