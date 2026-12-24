"use client";

import type { DepthChartApiPlayer } from "@/lib/depthChart/types";

export interface PlayerChipProps {
  player: DepthChartApiPlayer;
  rankLabel: string;
  isStarter: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  readOnly: boolean;
  eligibleBench: DepthChartApiPlayer[];
  slotLabel: string;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onSwap: (replacementPlayerKey: number) => void;
}

export function PlayerChip({
  player,
  rankLabel,
  isStarter,
  canMoveUp,
  canMoveDown,
  readOnly,
  eligibleBench,
  slotLabel,
  onMoveUp,
  onMoveDown,
  onSwap,
}: PlayerChipProps) {
  return (
    <div
      className={`flex flex-col gap-2 rounded-xl border px-3 py-2.5 transition sm:flex-row sm:items-center sm:justify-between ${
        isStarter
          ? "border-[var(--accent-stroke)] bg-[var(--accent-tint)]/25"
          : "border-[var(--border-main)] bg-[var(--bg-elevated)]/60"
      }`}
    >
      <div className="flex min-w-0 flex-1 items-start gap-2.5 sm:items-center">
        <span
          className={`inline-flex h-7 w-9 shrink-0 items-center justify-center rounded-md font-mono-tabular text-[11px] font-extrabold uppercase ${
            isStarter
              ? "bg-[var(--accent-tint)] text-[var(--accent-primary)] border border-[var(--accent-stroke)]"
              : "bg-[var(--bg-surface)] text-[var(--text-muted)] border border-[var(--border-main)]"
          }`}
        >
          {rankLabel}
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono-tabular text-xs font-bold text-[var(--text-muted)]">
              #{player.jersey}
            </span>
            <span className="truncate text-sm font-extrabold text-[var(--text-primary)]">
              {player.name}
            </span>
            <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] font-bold uppercase text-[var(--text-secondary)] border border-[var(--border-main)]">
              {player.position}
            </span>
            {player.injured ? (
              <span className="rounded bg-red-500/15 px-1.5 py-0.5 text-[10px] font-extrabold uppercase text-red-400 border border-red-500/30">
                Injured
              </span>
            ) : null}
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-[var(--text-secondary)]">
            <span className="font-mono-tabular font-bold text-[var(--text-primary)]">
              OVR {player.overall}
            </span>
            <span className="font-mono-tabular">SPD {player.speed}</span>
            <span className="font-mono-tabular">ACC {player.acceleration}</span>
            <span>
              {player.classYear}
              {player.redshirted ? " (RS)" : ""}
            </span>
            <span className="font-semibold text-[var(--accent-primary)]">{player.devTrait}</span>
          </div>
        </div>
      </div>

      {!readOnly ? (
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={!canMoveUp}
            onClick={onMoveUp}
            aria-label={`Move ${player.name} up in ${slotLabel}`}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-[var(--border-main)] bg-[var(--bg-surface)] px-2 text-xs font-bold text-[var(--text-primary)] transition hover:border-[var(--accent-stroke)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            ↑
          </button>
          <button
            type="button"
            disabled={!canMoveDown}
            onClick={onMoveDown}
            aria-label={`Move ${player.name} down in ${slotLabel}`}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-[var(--border-main)] bg-[var(--bg-surface)] px-2 text-xs font-bold text-[var(--text-primary)] transition hover:border-[var(--accent-stroke)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            ↓
          </button>
          {eligibleBench.length > 0 ? (
            <label className="sr-only" htmlFor={`swap-${slotLabel}-${player.playerKey}`}>
              Swap {player.name} in {slotLabel}
            </label>
          ) : null}
          <select
            id={`swap-${slotLabel}-${player.playerKey}`}
            aria-label={`Swap ${player.name} in ${slotLabel}`}
            value=""
            disabled={eligibleBench.length === 0}
            onChange={(e) => {
              const val = Number.parseInt(e.target.value, 10);
              if (Number.isFinite(val)) {
                onSwap(val);
              }
            }}
            className="min-h-[44px] max-w-[155px] rounded-lg border border-[var(--border-main)] bg-[var(--bg-surface)] px-2 text-xs font-semibold text-[var(--text-primary)] transition hover:border-[var(--accent-stroke)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <option value="">Swap...</option>
            {eligibleBench.map((cand) => (
              <option key={cand.playerKey} value={cand.playerKey}>
                #{cand.jersey} {cand.name} ({cand.position} {cand.overall} OVR, {cand.speed} SPD)
              </option>
            ))}
          </select>
        </div>
      ) : null}
    </div>
  );
}
