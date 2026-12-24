import Link from "next/link";
import { HistoryEloChart } from "@/components/HistoryEloChart";
import { TeamMedallion } from "@/components/TeamMedallion";
import {
  buildHistoryHref,
  type CoachRecordRow,
  type EloSeries,
  type HistoryTab,
  type RivalryMatrix,
  type SeasonChampionCard,
} from "@/lib/website/historyHelpers";
import { HistoryChampions } from "./HistoryChampions";
import { HistoryRivalries, type UpcomingRivalryView } from "./HistoryRivalries";

function PanelLink({ tab, scopeParam, label }: { tab: HistoryTab; scopeParam: string; label: string }) {
  return (
    <Link href={buildHistoryHref(tab, scopeParam)} className="text-xs font-bold text-[var(--accent-primary)] hover:underline">
      {label} →
    </Link>
  );
}

export function HistoryOverview({
  records,
  eloSeries,
  champions,
  archivedSeasonCount,
  matrix,
  upcoming,
  scopeParam,
}: {
  records: CoachRecordRow[];
  eloSeries: EloSeries;
  champions: SeasonChampionCard[];
  archivedSeasonCount: number;
  matrix: RivalryMatrix;
  upcoming: UpcomingRivalryView[];
  scopeParam: string;
}) {
  return (
    <div className="flex flex-col gap-5">
      <section className="cd-card flex flex-col gap-3 p-4 sm:p-5" aria-labelledby="history-leaders-heading">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h2 id="history-leaders-heading" className="font-display text-2xl font-extrabold uppercase tracking-wider text-[var(--text-primary)]">
            Coach Leader Strip
          </h2>
          <PanelLink tab="records" scopeParam={scopeParam} label="Full career records" />
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-7">
          {records.map((r, i) => (
            <div key={r.memberUserId} className="cd-elevated flex flex-col items-center gap-1 rounded-xl p-3 text-center">
              <span className="font-mono-tabular text-[10px] font-bold text-[var(--text-muted)]">#{i + 1}</span>
              <TeamMedallion slug={r.teamSlug} teamName={r.teamName} size={36} />
              <div className="font-bold text-[var(--text-primary)]">{r.coachName}</div>
              <div className="text-[11px] text-[var(--text-secondary)]">{r.teamName}</div>
              <div className="font-mono-tabular text-lg font-bold text-[var(--accent-primary)]">{r.currentElo}</div>
              <div className="font-mono-tabular text-xs text-[var(--text-secondary)]">
                {r.record} · {r.winPct}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="cd-card flex flex-col gap-3 p-4 sm:p-5" aria-labelledby="history-elo-mini-heading">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h2 id="history-elo-mini-heading" className="font-display text-2xl font-extrabold uppercase tracking-wider text-[var(--text-primary)]">
            Elo Trends
          </h2>
          <PanelLink tab="elo" scopeParam={scopeParam} label="Full Elo chart" />
        </div>
        <HistoryEloChart series={eloSeries} compact />
      </section>

      <div className="flex justify-end">
        <PanelLink tab="champions" scopeParam={scopeParam} label="All championship seasons" />
      </div>
      <HistoryChampions cards={champions} archivedSeasonCount={archivedSeasonCount} compact />

      <div className="flex justify-end">
        <PanelLink tab="rivalries" scopeParam={scopeParam} label="Full rivalry logs" />
      </div>
      <HistoryRivalries matrix={matrix} log={[]} upcoming={upcoming} compact />
    </div>
  );
}
