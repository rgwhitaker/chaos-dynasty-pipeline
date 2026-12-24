import { SportsbookMatchupCard } from "./SportsbookMatchupCard";
import type { SportsbookGameLine } from "@/lib/website/sportsbookTypes";

export function SportsbookPvpBoard({
  lines,
  edgePills,
}: {
  lines: readonly SportsbookGameLine[];
  edgePills: Record<string, string>;
}) {
  const current = lines.filter((l) => !l.isLookahead);
  const lookahead = lines.filter((l) => l.isLookahead);
  return (
    <section aria-labelledby="sportsbook-pvp-heading" className="flex flex-col gap-4">
      <h2 id="sportsbook-pvp-heading" className="font-display text-2xl font-extrabold uppercase tracking-wide text-[var(--accent-primary)]">
        User vs User PvP Matchup Board
      </h2>
      {current.length > 0 ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {current.map((line) => (
            <SportsbookMatchupCard key={line.gameId} line={line} edgePill={edgePills[line.gameId]} />
          ))}
        </div>
      ) : (
        <p className="cd-card p-5 text-sm text-[var(--text-muted)]">
          {lookahead.length > 0
            ? "No user vs user games on the board this week. Check the lookaheads below."
            : "No upcoming user vs user games scheduled."}
        </p>
      )}
      {lookahead.length > 0 ? (
        <div className="flex flex-col gap-3">
          <h3 className="text-sm font-bold uppercase tracking-wider text-[var(--text-secondary)]">Upcoming Lookaheads</h3>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {lookahead.map((line) => (
              <SportsbookMatchupCard key={line.gameId} line={line} edgePill={edgePills[line.gameId]} />
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}
