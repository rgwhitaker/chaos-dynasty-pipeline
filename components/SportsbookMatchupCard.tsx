import { totalBasisLabel } from "@/lib/website/sportsbookLines";
import { formatMoneyline, formatSpread, teamWithCoach } from "@/lib/website/sportsbookFormat";
import type { SportsbookGameLine } from "@/lib/website/sportsbookTypes";

function SideRow(props: {
  team: string;
  coach: string | null;
  spread: number;
  moneyline: string | null;
}) {
  const favorite = props.spread < 0;
  return (
    <div className="flex items-center justify-between gap-3 py-1">
      <span
        className={
          "text-sm " +
          (favorite ? "font-bold text-[var(--accent-primary)]" : "font-medium text-[var(--text-secondary)]")
        }
      >
        {teamWithCoach(props.team, props.coach)}
        <span className="sr-only">{favorite ? " (favorite)" : " (underdog)"}</span>
      </span>
      <span className="flex items-center gap-3 font-mono-tabular text-sm">
        <span className={favorite ? "font-bold text-[var(--accent-primary)]" : "text-[var(--text-secondary)]"}>
          {formatSpread(props.spread)}
        </span>
        <span className="w-14 text-right text-[var(--text-secondary)]">{formatMoneyline(props.moneyline)}</span>
      </span>
    </div>
  );
}

export function SportsbookMatchupCard({ line, edgePill }: { line: SportsbookGameLine; edgePill?: string }) {
  const label = teamWithCoach(line.awayTeamName, line.awayCoachName) + " at " + teamWithCoach(line.homeTeamName, line.homeCoachName);
  return (
    <article aria-label={line.awayTeamName + " at " + line.homeTeamName} className="cd-card flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-full border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-[var(--text-secondary)]">
          {line.weekLabel}
        </span>
        {line.isLookahead ? (
          <span className="rounded-full border border-[var(--accent-stroke)] px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-[var(--accent-primary)]">
            Lookahead
          </span>
        ) : null}
      </div>
      <h3 className="text-base font-bold text-[var(--text-primary)]">{label}</h3>
      <div className="cd-elevated rounded-lg px-3 py-1.5">
        <div className="flex justify-end gap-3 text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
          <span>Spread</span>
          <span className="w-14 text-right">ML</span>
        </div>
        <SideRow team={line.awayTeamName} coach={line.awayCoachName} spread={-line.spreadHome} moneyline={line.moneylineAway} />
        <SideRow team={line.homeTeamName} coach={line.homeCoachName} spread={line.spreadHome} moneyline={line.moneylineHome} />
      </div>
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
        <span className="text-[var(--text-secondary)]">Total</span>
        {line.overUnder !== null ? (
          <span className="flex items-baseline gap-2">
            <span className="font-mono-tabular font-bold text-[var(--text-primary)]">O/U {line.overUnder.toFixed(1)}</span>
            <span className="text-[11px] text-[var(--text-muted)]">{totalBasisLabel(line.totalBasis, line.paceSampleGames)}</span>
          </span>
        ) : (
          <span className="text-[var(--text-muted)]">Total: Off the board</span>
        )}
      </div>
      {edgePill ? (
        <p className="rounded-md border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs text-[var(--text-secondary)]">
          {edgePill}
        </p>
      ) : null}
      {line.vinnyNote ? (
        <p className="text-xs text-[var(--text-muted)]">
          <span className="font-semibold text-[var(--text-secondary)]">Vinny&apos;s lean:</span> {line.vinnyNote}
        </p>
      ) : null}
    </article>
  );
}
