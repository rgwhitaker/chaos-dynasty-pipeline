"use client";

import type { DepthChartSlotDef } from "@/lib/depthChart/slots";
import type {
  DepthChartApiPlayer,
  DepthChartRationaleItem,
} from "@/lib/depthChart/types";
import { PlayerChip } from "./PlayerChip";
import { RationaleCallout } from "./RationaleCallout";

const ORDINAL_LABELS = ["1st", "2nd", "3rd", "4th", "5th"];

export interface SlotCardProps {
  slot: DepthChartSlotDef;
  assignedKeys: readonly number[];
  playerMap: ReadonlyMap<number, DepthChartApiPlayer>;
  eligibleBench: DepthChartApiPlayer[];
  rationaleItems: readonly DepthChartRationaleItem[];
  readOnly: boolean;
  onMove: (fromIndex: number, toIndex: number) => void;
  onSwap: (index: number, replacementPlayerKey: number) => void;
}

export function SlotCard({
  slot,
  assignedKeys,
  playerMap,
  eligibleBench,
  rationaleItems,
  readOnly,
  onMove,
  onSwap,
}: SlotCardProps) {
  return (
    <section
      aria-label={`${slot.label} depth chart`}
      className="cd-card flex min-w-0 flex-col p-4"
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="font-display text-xl font-black uppercase tracking-wide text-[var(--text-primary)]">
            {slot.label}
          </h2>
          <span className="rounded-md border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
            Top {slot.starterCount} start
          </span>
        </div>
        <span className="text-[11px] font-semibold text-[var(--text-muted)]">
          {assignedKeys.length}/{slot.depth} filled
        </span>
      </div>

      {assignedKeys.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--border-main)] px-3 py-4 text-center text-xs text-[var(--text-muted)]">
          No eligible players available for {slot.label}.
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {assignedKeys.map((playerKey, index) => {
            const player = playerMap.get(playerKey);
            if (!player) return null;
            return (
              <PlayerChip
                key={playerKey}
                player={player}
                rankLabel={ORDINAL_LABELS[index] ?? `${index + 1}th`}
                isStarter={index < slot.starterCount}
                canMoveUp={index > 0}
                canMoveDown={index < assignedKeys.length - 1}
                readOnly={readOnly}
                eligibleBench={eligibleBench}
                slotLabel={slot.label}
                onMoveUp={() => onMove(index, index - 1)}
                onMoveDown={() => onMove(index, index + 1)}
                onSwap={(replacementKey) => onSwap(index, replacementKey)}
              />
            );
          })}
        </div>
      )}

      <RationaleCallout items={rationaleItems} slotLabel={slot.label} />
    </section>
  );
}
