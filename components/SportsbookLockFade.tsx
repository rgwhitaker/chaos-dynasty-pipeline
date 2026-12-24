import { resultLabel, teamWithCoach } from "@/lib/website/sportsbookFormat";
import type {
  SportsbookBoard,
  SportsbookLedgerRow,
  SportsbookSeasonRecord,
} from "@/lib/website/sportsbookTypes";

export function SportsbookLockFade({
  board,
  record,
  ledger,
  seasonYear,
}: {
  board: SportsbookBoard;
  record: SportsbookSeasonRecord;
  ledger: readonly SportsbookLedgerRow[];
  seasonYear: number;
}) {
  const lock = board.lockOfTheWeek;
  const lockLine = lock ? board.pvpHeadlineBoard.find((l) => l.gameId === lock.gameId) : undefined;
  const fade = board.fade;
  return (
    <section aria-labelledby="sportsbook-lock-heading" className="flex flex-col gap-4">
      <h2 id="sportsbook-lock-heading" className="font-display text-2xl font-extrabold uppercase tracking-wide text-[var(--accent-primary)]">
        Lock, Fade, and Tracked Record
      </h2>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <article className="cd-card flex flex-col gap-2 p-5">
          <span className="inline-flex w-fit items-center rounded-full bg-[var(--accent-primary)] px-3 py-0.5 text-xs font-black uppercase tracking-wide text-[var(--accent-ink)]">
            Lock of the Week
          </span>
          {lock ? (
            <>
              <p className="text-lg font-bold text-[var(--text-primary)]">{lock.pick}</p>
              {lockLine ? (
                <p className="text-sm text-[var(--text-secondary)]">
                  {teamWithCoach(lockLine.awayTeamName, lockLine.awayCoachName)} at{" "}
                  {teamWithCoach(lockLine.homeTeamName, lockLine.homeCoachName)} ({lockLine.weekLabel})
                </p>
              ) : null}
              <p className="text-xs text-[var(--text-muted)]">{lock.reason}</p>
            </>
          ) : (
            <p className="text-sm text-[var(--text-muted)]">Vinny has no Lock posted yet.</p>
          )}
        </article>
        <article className="cd-card flex flex-col gap-2 p-5">
          <span className="inline-flex w-fit items-center rounded-full border border-[var(--border-main)] px-3 py-0.5 text-xs font-black uppercase tracking-wide text-[var(--text-secondary)]">
            Fade of the Week
          </span>
          {fade ? (
            <>
              <p className="text-lg font-bold text-[var(--text-primary)]">{fade.subject}</p>
              <p className="text-xs text-[var(--text-muted)]">{fade.reason}</p>
            </>
          ) : (
            <p className="text-sm text-[var(--text-muted)]">Vinny has no Fade posted yet.</p>
          )}
        </article>
      </div>
      <div className="cd-elevated flex flex-wrap items-center gap-6 rounded-lg p-4">
        <span className="text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">{seasonYear} Season</span>
        <span className="text-sm text-[var(--text-secondary)]">
          ATS <span className="font-mono-tabular font-bold text-[var(--text-primary)]">{record.ats}</span>
        </span>
        <span className="text-sm text-[var(--text-secondary)]">
          O/U <span className="font-mono-tabular font-bold text-[var(--text-primary)]">{record.ou}</span>
        </span>
      </div>
      <details className="cd-card p-4">
        <summary className="cursor-pointer text-xs font-bold uppercase tracking-wider text-[var(--accent-primary)]">
          Recent graded picks
        </summary>
        {ledger.length === 0 ? (
          <p className="mt-3 text-sm text-[var(--text-muted)]">No graded picks yet this season.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs text-[var(--text-secondary)]">
              <caption className="sr-only">Recent graded Vinny picks, newest first</caption>
              <thead>
                <tr className="border-b border-[var(--border-main)] text-[var(--text-muted)]">
                  <th scope="col" className="py-1.5 pr-3">Week</th>
                  <th scope="col" className="py-1.5 pr-3">Matchup</th>
                  <th scope="col" className="py-1.5 pr-3">Vinny&apos;s Pick</th>
                  <th scope="col" className="py-1.5 pr-3">Final</th>
                  <th scope="col" className="py-1.5 pr-3">ATS</th>
                  <th scope="col" className="py-1.5">O/U</th>
                </tr>
              </thead>
              <tbody>
                {ledger.map((row) => (
                  <tr key={row.id} className="border-b border-[var(--border-main)]">
                    <td className="py-1.5 pr-3">{row.weekLabel}</td>
                    <td className="py-1.5 pr-3 font-medium text-[var(--text-primary)]">{row.matchup}</td>
                    <td className="font-mono-tabular py-1.5 pr-3">{row.pick}</td>
                    <td className="font-mono-tabular py-1.5 pr-3">{row.finalScore ?? "Not final"}</td>
                    <td className="py-1.5 pr-3">{resultLabel(row.atsResult)}</td>
                    <td className="py-1.5">{resultLabel(row.ouResult)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </details>
    </section>
  );
}
