import Link from "next/link";
import { GameOfTheWeekCard } from "@/components/GameOfTheWeekCard";
import { SiteNav } from "@/components/SiteNav";
import { TeamMedallion } from "@/components/TeamMedallion";
import { loadGameOfTheWeekPageData, type GotwSideView } from "@/lib/gameOfTheWeek/service";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Game of the Week | Chaos Dynasty",
};

function SidePanel({ side }: { side: GotwSideView }) {
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-[var(--border-main)] bg-[var(--bg-elevated)] p-4">
      <div className="flex items-center gap-3">
        <TeamMedallion slug={side.logoSlug} teamName={side.teamName} size={48} />
        <div className="min-w-0">
          <div className="truncate text-base font-extrabold text-[var(--text-primary)]">
            {side.rank ? <span className="text-[var(--accent-secondary)]">No. {side.rank} </span> : null}
            {side.teamName}
          </div>
          <div className="text-xs text-[var(--text-muted)]">
            {side.coachName ? "Coach " + side.coachName : "CPU opponent"}
          </div>
        </div>
      </div>
      <dl className="grid grid-cols-3 gap-2 text-center">
        <div>
          <dt className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">Record</dt>
          <dd className="font-mono-tabular text-sm font-bold text-[var(--text-primary)]">{side.record ?? "n/a"}</dd>
        </div>
        <div>
          <dt className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">Elo</dt>
          <dd className="font-mono-tabular text-sm font-bold text-[var(--text-primary)]">{side.elo ?? "n/a"}</dd>
        </div>
        <div>
          <dt className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">Rank</dt>
          <dd className="font-mono-tabular text-sm font-bold text-[var(--text-primary)]">{side.rank ? "No. " + side.rank : "NR"}</dd>
        </div>
      </dl>
      <div>
        <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">Key players</div>
        {side.keyPlayers.length === 0 ? (
          <p className="text-xs text-[var(--text-muted)]">Roster snapshot not available yet.</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {side.keyPlayers.map((p) => (
              <li key={p.name + p.position} className="flex justify-between gap-2 text-xs text-[var(--text-secondary)]">
                <span className="truncate">
                  {p.name} <span className="text-[var(--text-muted)]">{p.position}</span>
                </span>
                <span className="font-mono-tabular font-bold text-[var(--text-primary)]">
                  {p.overall} OVR{p.devTrait ? " · " + p.devTrait : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export default async function GameOfTheWeekPage() {
  const data = await loadGameOfTheWeekPageData();
  const game = data.featured;

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <SiteNav weekLabel={data.nav.weekLabel} syncKind={data.nav.syncKind} />
      <main className="mx-auto flex w-full max-w-[1200px] flex-col gap-5 px-4 py-6 sm:px-8">
        <div className="flex flex-col gap-1.5">
          <div className="text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-[var(--accent-primary)]">
            {data.nav.leagueName} · Season {data.nav.seasonYear} · {data.currentWeekLabel}
          </div>
          <h1 className="font-display text-4xl font-black uppercase leading-none tracking-wide text-[var(--text-primary)]">
            Game of the Week
          </h1>
          <p className="max-w-2xl text-sm text-[var(--text-secondary)]">
            Each week one featured game gets the spotlight: a coach vs coach game when there is one, otherwise the best game involving a league coach.
          </p>
        </div>

        {!game ? (
          <section className="cd-card p-6 text-center text-sm text-[var(--text-secondary)]">
            No Game of the Week has been picked for {data.currentWeekLabel} yet.
          </section>
        ) : (
          <>
            <GameOfTheWeekCard game={game} />

            <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <SidePanel side={game.away} />
              <SidePanel side={game.home} />
            </section>

            <section className="cd-card grid grid-cols-1 gap-4 p-4 sm:grid-cols-3">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">Line</div>
                <div className="text-sm font-bold text-[var(--text-primary)]">
                  {game.line ? game.line.favoriteText : "No line posted"}
                </div>
                {game.line?.overUnder !== null && game.line?.overUnder !== undefined ? (
                  <div className="text-xs text-[var(--text-muted)]">Total {game.line.overUnder}</div>
                ) : null}
              </div>
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">Head to head</div>
                <div className="text-sm font-bold text-[var(--text-primary)]">{game.headToHead?.text ?? "No history"}</div>
              </div>
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">Why this game</div>
                <div className="text-sm text-[var(--text-secondary)]">{game.reason}</div>
              </div>
            </section>

            <section className="cd-card p-4">
              <h2 className="font-display mb-2 text-lg font-extrabold uppercase tracking-wider">Record Book stakes</h2>
              {game.recordStakes.length === 0 ? (
                <p className="text-sm text-[var(--text-muted)]">Neither team holds a Record Book mark right now.</p>
              ) : (
                <ul className="flex flex-col gap-1 text-sm text-[var(--text-secondary)]">
                  {game.recordStakes.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ul>
              )}
            </section>

            {game.played && game.recap ? (
              <section className="cd-card flex flex-col gap-4 p-4">
                <h2 className="font-display text-lg font-extrabold uppercase tracking-wider">Recap: {game.recap.headline}</h2>
                <p className="text-sm text-[var(--text-secondary)]">{game.recap.winnerText}</p>
                {game.recap.quarters.length > 0 ? (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[320px] text-sm">
                      <thead>
                        <tr className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                          <th className="py-1 text-left">Team</th>
                          {game.recap.quarters.map((q) => (
                            <th key={q.label} className="py-1 text-center">{q.label}</th>
                          ))}
                          <th className="py-1 text-center">Final</th>
                        </tr>
                      </thead>
                      <tbody className="font-mono-tabular">
                        <tr className="border-t border-[var(--border-main)]">
                          <td className="py-1">{game.away.teamName}</td>
                          {game.recap.quarters.map((q) => (
                            <td key={q.label} className="py-1 text-center">{q.away}</td>
                          ))}
                          <td className="py-1 text-center font-bold">{game.away.score}</td>
                        </tr>
                        <tr className="border-t border-[var(--border-main)]">
                          <td className="py-1">{game.home.teamName}</td>
                          {game.recap.quarters.map((q) => (
                            <td key={q.label} className="py-1 text-center">{q.home}</td>
                          ))}
                          <td className="py-1 text-center font-bold">{game.home.score}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                ) : null}
                {game.recap.teamStats.length > 0 ? (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[320px] text-sm">
                      <thead>
                        <tr className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                          <th className="py-1 text-left">{game.away.teamName}</th>
                          <th className="py-1 text-center">Stat</th>
                          <th className="py-1 text-right">{game.home.teamName}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {game.recap.teamStats.map((s) => (
                          <tr key={s.label} className="border-t border-[var(--border-main)]">
                            <td className="font-mono-tabular py-1">{s.away}</td>
                            <td className="py-1 text-center text-xs text-[var(--text-muted)]">{s.label}</td>
                            <td className="font-mono-tabular py-1 text-right">{s.home}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : null}
                {game.recap.topPerformers.length > 0 ? (
                  <div>
                    <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">Top performers</div>
                    <ul className="grid grid-cols-1 gap-1 text-sm text-[var(--text-secondary)] sm:grid-cols-2">
                      {game.recap.topPerformers.map((p, i) => (
                        <li key={p.side + p.name + i}>
                          <span className="font-bold text-[var(--text-primary)]">{p.name}</span> ({p.side === "home" ? game.home.teamName : game.away.teamName}): {p.line}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </section>
            ) : null}
          </>
        )}

        <section className="cd-card p-4">
          <h2 className="font-display mb-3 text-lg font-extrabold uppercase tracking-wider">Past Games of the Week</h2>
          {data.archive.length === 0 ? (
            <p className="text-sm text-[var(--text-muted)]">Past picks will show up here after this week.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-[var(--border-main)]">
              {data.archive.map((a) => (
                <li key={a.weekIndex} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                  <span className="font-bold text-[var(--accent-primary)]">{a.weekLabel}</span>
                  <span className="text-[var(--text-secondary)]">
                    {a.away.teamName} {a.played ? a.away.score : ""} at {a.home.teamName} {a.played ? a.home.score : ""}
                  </span>
                  <span className="text-xs text-[var(--text-muted)]">{a.played && a.recap ? a.recap.winnerText : "Upcoming"}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <div className="flex flex-wrap gap-3 text-xs">
          <Link href="/watch" className="text-[var(--accent-primary)] underline">Watch</Link>
          <Link href="/pickem" className="text-[var(--accent-primary)] underline">Pick&apos;em</Link>
          <Link href="/newsletter" className="text-[var(--accent-primary)] underline">Daily Drive</Link>
        </div>
      </main>
    </div>
  );
}
