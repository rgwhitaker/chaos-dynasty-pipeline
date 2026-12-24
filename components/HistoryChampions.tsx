import {
  SEASON_ARCHIVE_BANNER,
  TO_BE_CROWNED,
  type ChampionSlot,
  type SeasonChampionCard,
} from "@/lib/website/historyHelpers";

function Slot({ slot }: { slot: ChampionSlot }) {
  return (
    <div className="cd-elevated flex flex-col gap-1 rounded-xl p-3">
      <div className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-[var(--accent-secondary)]">{slot.label}</div>
      {slot.crowned ? (
        <>
          <div className="font-display text-lg font-extrabold uppercase leading-tight text-[var(--text-primary)]">{slot.teamName}</div>
          <div className="text-xs text-[var(--text-secondary)]">
            {slot.coachName ? "Coach " + slot.coachName : "CPU champion"}
            {slot.opponentName ? " · def. " + slot.opponentName : ""}
            {slot.result ? " " : ""}
            {slot.result ? <span className="font-mono-tabular">{slot.result}</span> : null}
          </div>
        </>
      ) : (
        <div className="font-display text-lg font-extrabold uppercase leading-tight text-[var(--text-muted)]">{TO_BE_CROWNED}</div>
      )}
    </div>
  );
}

export function HistoryChampions({
  cards,
  archivedSeasonCount,
  compact = false,
}: {
  cards: SeasonChampionCard[];
  archivedSeasonCount: number;
  compact?: boolean;
}) {
  const shown = compact ? cards.slice(0, 1) : cards;
  return (
    <section className="cd-card flex flex-col gap-4 p-4 sm:p-5" aria-labelledby="history-champions-heading">
      <h2 id="history-champions-heading" className="font-display text-2xl font-extrabold uppercase tracking-wider text-[var(--text-primary)]">
        Championship &amp; Award History
      </h2>
      {archivedSeasonCount === 0 ? (
        <p className="rounded-lg border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-3 py-2 text-xs text-[var(--text-secondary)]">
          {SEASON_ARCHIVE_BANNER}
        </p>
      ) : null}
      {shown.length === 0 ? (
        <p className="text-sm text-[var(--text-secondary)]">No seasons recorded for this scope yet.</p>
      ) : null}
      {shown.map((card) => (
        <article key={card.seasonYear} className="flex flex-col gap-3 rounded-xl border border-[var(--border-main)] p-3 sm:p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-display text-xl font-extrabold uppercase text-[var(--text-primary)]">
              Season <span className="font-mono-tabular">{card.seasonNumber}</span> (
              <span className="font-mono-tabular">{card.seasonYear}</span>): {card.statusLabel}
            </h3>
            <span className="rounded-full border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] font-bold text-[var(--text-secondary)]">
              {card.statusLabel}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <Slot slot={card.nationalChampion} />
            {card.conferenceChampions.map((c) => (
              <Slot key={c.label} slot={c} />
            ))}
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="cd-elevated rounded-xl p-3">
              <div className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-[var(--accent-secondary)]">Heisman Trophy</div>
              {card.heisman.name ? (
                <div className="mt-1 text-sm text-[var(--text-primary)]">
                  <span className="font-bold">{card.heisman.name}</span>
                  {card.heisman.position ? " · " + card.heisman.position : ""}
                  {card.heisman.teamName ? " · " + card.heisman.teamName : ""}
                  {card.heisman.coachName ? " · Coach " + card.heisman.coachName : ""}
                </div>
              ) : (
                <div className="mt-1 font-display text-lg font-extrabold uppercase text-[var(--text-muted)]">{TO_BE_CROWNED}</div>
              )}
              {card.awards.length > 0 ? (
                <ul className="mt-2 flex flex-col gap-1 text-xs text-[var(--text-secondary)]">
                  {card.awards.map((a, i) => (
                    <li key={a.title + i}>
                      <span className="font-bold text-[var(--text-primary)]">{a.title}:</span> {a.name ?? "Winner pending"}
                      {a.position ? " · " + a.position : ""}
                      {a.teamName ? " · " + a.teamName : ""}
                      {a.coachName ? " · Coach " + a.coachName : ""}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
            <div className="cd-elevated rounded-xl p-3">
              <div className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-[var(--accent-secondary)]">CFP &amp; Bowl Appearances</div>
              {card.postseason.length > 0 ? (
                <ul className="mt-1 flex flex-col gap-1 text-xs text-[var(--text-secondary)]">
                  {card.postseason.map((p) => (
                    <li key={p.coachName + p.teamName}>
                      <span className="font-bold text-[var(--text-primary)]">{p.coachName}</span> ({p.teamName}) ·{" "}
                      {p.isBowl ? "Bowl: " : "CFP: "}
                      {p.furthestRound}
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="mt-1 text-xs text-[var(--text-muted)]">No league coach has reached the postseason yet.</div>
              )}
            </div>
          </div>
        </article>
      ))}
    </section>
  );
}
