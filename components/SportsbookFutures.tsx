import { basisLabel, percentLabel } from "@/lib/website/sportsbookFormat";
import type {
  SportsbookConferenceFuturesGroup,
  SportsbookFuturesEntry,
} from "@/lib/website/sportsbookTypes";

function FuturesTable({ caption, entries }: { caption: string; entries: readonly SportsbookFuturesEntry[] }) {
  return (
    <div className="cd-card p-4">
      <h3 className="mb-2 text-sm font-bold uppercase tracking-wider text-[var(--text-secondary)]">{caption}</h3>
      <div className="hidden overflow-x-auto sm:block">
        <table className="w-full text-left text-sm text-[var(--text-secondary)]">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr className="border-b border-[var(--border-main)] text-xs uppercase tracking-wider text-[var(--text-muted)]">
              <th scope="col" className="py-1.5 pr-3">Coach</th>
              <th scope="col" className="py-1.5 pr-3">Team</th>
              <th scope="col" className="py-1.5 pr-3">Odds</th>
              <th scope="col" className="py-1.5 pr-3">Implied</th>
              <th scope="col" className="py-1.5">Basis</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((e) => (
              <tr key={e.teamKey + ":" + e.team} className="border-b border-[var(--border-main)]">
                <td className="py-1.5 pr-3 font-semibold text-[var(--text-primary)]">{e.coach}</td>
                <td className="py-1.5 pr-3">{e.team}</td>
                <td className="font-mono-tabular py-1.5 pr-3 font-bold text-[var(--accent-primary)]">{e.oddsLabel}</td>
                <td className="font-mono-tabular py-1.5 pr-3">{percentLabel(e.probability)}</td>
                <td className="py-1.5 text-xs">{basisLabel(e.basis)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="flex flex-col gap-2 sm:hidden">
        {entries.map((e) => (
          <li key={e.teamKey + ":" + e.team} className="cd-elevated rounded-lg p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[var(--text-primary)]">{e.coach} ({e.team})</span>
              <span className="font-mono-tabular font-bold text-[var(--accent-primary)]">{e.oddsLabel}</span>
            </div>
            <div className="mt-1 flex justify-between text-xs text-[var(--text-muted)]">
              <span>{basisLabel(e.basis)}</span>
              <span className="font-mono-tabular">{percentLabel(e.probability)} implied</span>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function SportsbookFutures({
  conferences,
  national,
}: {
  conferences: readonly SportsbookConferenceFuturesGroup[];
  national: readonly SportsbookFuturesEntry[];
}) {
  return (
    <section aria-labelledby="sportsbook-futures-heading" className="flex flex-col gap-4">
      <h2 id="sportsbook-futures-heading" className="font-display text-2xl font-extrabold uppercase tracking-wide text-[var(--accent-primary)]">
        Conference Title and National Championship Futures
      </h2>
      <p className="text-xs text-[var(--text-muted)]">Odds among the league&apos;s coaches.</p>
      {conferences.length > 0 ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {conferences.map((g) => (
            <FuturesTable key={g.conference} caption={g.conference + " Title Futures"} entries={g.entries} />
          ))}
        </div>
      ) : (
        <p className="cd-card p-5 text-sm text-[var(--text-muted)]">Conference futures open once conference assignments are synced.</p>
      )}
      {national.length > 0 ? (
        <FuturesTable caption="National Championship Futures" entries={national} />
      ) : (
        <p className="cd-card p-5 text-sm text-[var(--text-muted)]">National title futures are not posted yet.</p>
      )}
    </section>
  );
}
