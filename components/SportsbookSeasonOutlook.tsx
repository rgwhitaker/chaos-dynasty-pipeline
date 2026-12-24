import type { SportsbookBoard } from "@/lib/website/sportsbookTypes";

function callLabel(call: "make" | "miss" | "bubble"): string {
  if (call === "make") return "Make CFP";
  if (call === "miss") return "Miss CFP";
  return "Bubble";
}

export function SportsbookSeasonOutlook({ board, propsActive }: { board: SportsbookBoard; propsActive: boolean }) {
  const rows = board.winTotals.map((w) => ({
    ...w,
    cfp: board.cfpOutlook.find((c) => c.team === w.team) ?? null,
  }));
  for (const c of board.cfpOutlook) {
    if (!rows.some((r) => r.team === c.team)) {
      rows.push({ coach: c.coach, team: c.team, winTotal: Number.NaN, lean: null, cfp: c });
    }
  }
  const props = board.playerProps ?? [];
  const teamTotals = board.pvpTeamTotals ?? [];

  return (
    <section aria-labelledby="sportsbook-outlook-heading" className="flex flex-col gap-4">
      <h2 id="sportsbook-outlook-heading" className="font-display text-2xl font-extrabold uppercase tracking-wide text-[var(--accent-primary)]">
        Win Totals, CFP Odds, and Player Props
      </h2>
      <div className="cd-card p-4">
        <h3 className="mb-2 text-sm font-bold uppercase tracking-wider text-[var(--text-secondary)]">
          Regular Season Win Totals and Make or Miss CFP
        </h3>
        {rows.length === 0 ? (
          <p className="text-sm text-[var(--text-muted)]">Win totals are not posted yet.</p>
        ) : (
          <>
            <div className="hidden overflow-x-auto sm:block">
              <table className="w-full text-left text-sm text-[var(--text-secondary)]">
                <caption className="sr-only">Regular season win totals and CFP odds by coach</caption>
                <thead>
                  <tr className="border-b border-[var(--border-main)] text-xs uppercase tracking-wider text-[var(--text-muted)]">
                    <th scope="col" className="py-1.5 pr-3">Coach</th>
                    <th scope="col" className="py-1.5 pr-3">Team</th>
                    <th scope="col" className="py-1.5 pr-3">Win Total</th>
                    <th scope="col" className="py-1.5 pr-3">Lean</th>
                    <th scope="col" className="py-1.5 pr-3">CFP Call</th>
                    <th scope="col" className="py-1.5 pr-3">Make</th>
                    <th scope="col" className="py-1.5">Miss</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.team} className="border-b border-[var(--border-main)]">
                      <td className="py-1.5 pr-3 font-semibold text-[var(--text-primary)]">{r.coach}</td>
                      <td className="py-1.5 pr-3">{r.team}</td>
                      <td className="font-mono-tabular py-1.5 pr-3">{Number.isNaN(r.winTotal) ? "Not posted" : r.winTotal.toFixed(1)}</td>
                      <td className="py-1.5 pr-3 capitalize">{r.lean ?? "No lean"}</td>
                      <td className="py-1.5 pr-3">{r.cfp ? callLabel(r.cfp.call) : "Not posted"}</td>
                      <td className="font-mono-tabular py-1.5 pr-3 font-bold text-[var(--accent-primary)]">{r.cfp?.makeOddsLabel ?? "Not posted"}</td>
                      <td className="font-mono-tabular py-1.5">{r.cfp?.missOddsLabel ?? "Not posted"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="flex flex-col gap-2 sm:hidden">
              {rows.map((r) => (
                <li key={r.team} className="cd-elevated rounded-lg p-3 text-sm">
                  <div className="flex justify-between gap-2">
                    <span className="font-semibold text-[var(--text-primary)]">{r.coach} ({r.team})</span>
                    <span className="font-mono-tabular">Win total {Number.isNaN(r.winTotal) ? "Not posted" : r.winTotal.toFixed(1)}</span>
                  </div>
                  <div className="mt-1 flex flex-wrap justify-between gap-2 text-xs text-[var(--text-muted)]">
                    <span>{r.cfp ? callLabel(r.cfp.call) : "CFP not posted"}</span>
                    <span className="font-mono-tabular">
                      Make {r.cfp?.makeOddsLabel ?? "Not posted"}, Miss {r.cfp?.missOddsLabel ?? "Not posted"}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>

      <div className="cd-card flex flex-col gap-3 p-4">
        <h3 className="text-sm font-bold uppercase tracking-wider text-[var(--text-secondary)]">Heisman Futures and Player Props</h3>
        {!propsActive ? (
          <p className="text-sm text-[var(--text-muted)]">Board opens once Week 1 box scores are in.</p>
        ) : (
          <>
            {board.heismanFutures.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm text-[var(--text-secondary)]">
                  <caption className="sr-only">Heisman futures</caption>
                  <thead>
                    <tr className="border-b border-[var(--border-main)] text-xs uppercase tracking-wider text-[var(--text-muted)]">
                      <th scope="col" className="py-1.5 pr-3">Player</th>
                      <th scope="col" className="py-1.5 pr-3">Pos</th>
                      <th scope="col" className="py-1.5 pr-3">Team</th>
                      <th scope="col" className="py-1.5 pr-3">Coach</th>
                      <th scope="col" className="py-1.5">Odds</th>
                    </tr>
                  </thead>
                  <tbody>
                    {board.heismanFutures.map((h) => (
                      <tr key={h.player + h.team} className="border-b border-[var(--border-main)]">
                        <td className="py-1.5 pr-3 font-semibold text-[var(--text-primary)]">{h.player}</td>
                        <td className="py-1.5 pr-3">{h.position}</td>
                        <td className="py-1.5 pr-3">{h.team}</td>
                        <td className="py-1.5 pr-3">{h.coach ?? ""}</td>
                        <td className="font-mono-tabular py-1.5 font-bold text-[var(--accent-primary)]">{h.oddsLabel}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-sm text-[var(--text-muted)]">Heisman futures are not posted yet.</p>
            )}
            {props.length > 0 ? (
              <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {props.map((p, i) => (
                  <li key={p.player + p.prop + i} className="cd-elevated flex justify-between gap-2 rounded-lg p-3 text-sm">
                    <span className="text-[var(--text-primary)]">{p.player} ({p.team}), {p.prop}</span>
                    <span className="font-mono-tabular font-bold text-[var(--accent-primary)]">
                      {typeof p.line === "number" ? p.line.toFixed(1) : p.line}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-[var(--text-muted)]">No player props posted for this week.</p>
            )}
            {teamTotals.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm text-[var(--text-secondary)]">
                  <caption className="sr-only">PvP team totals</caption>
                  <thead>
                    <tr className="border-b border-[var(--border-main)] text-xs uppercase tracking-wider text-[var(--text-muted)]">
                      <th scope="col" className="py-1.5 pr-3">Matchup</th>
                      <th scope="col" className="py-1.5 pr-3">Away Team Total</th>
                      <th scope="col" className="py-1.5">Home Team Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {teamTotals.map((t) => (
                      <tr key={t.gameId} className="border-b border-[var(--border-main)]">
                        <td className="py-1.5 pr-3">{t.awayTeamName} at {t.homeTeamName}</td>
                        <td className="font-mono-tabular py-1.5 pr-3">{t.awayTeamTotal.toFixed(1)}</td>
                        <td className="font-mono-tabular py-1.5">{t.homeTeamTotal.toFixed(1)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}
