"use client";

import { useState } from "react";
import type { DepthChartRationaleItem } from "@/lib/depthChart/types";

export interface RationaleCalloutProps {
  items: readonly DepthChartRationaleItem[];
  slotLabel: string;
}

export function RationaleCallout({ items, slotLabel }: RationaleCalloutProps) {
  const [open, setOpen] = useState(false);

  if (items.length === 0) {
    return null;
  }

  return (
    <div className="mt-3 rounded-lg border border-[var(--accent-stroke)]/60 bg-[var(--accent-tint)]/20 px-3 py-2">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className="flex min-h-[44px] w-full items-center justify-between gap-2 text-left text-xs font-bold text-[var(--accent-primary)]"
      >
        <span>
          Optimizer Notes for {slotLabel} ({items.length})
        </span>
        <span aria-hidden="true">{open ? "▴" : "▾"}</span>
      </button>
      {open ? (
        <ul className="mt-1 space-y-2 border-t border-[var(--border-main)] pt-2">
          {items.map((item, idx) => (
            <li key={`${item.slot}-${idx}`} className="text-xs">
              <div className="font-bold text-[var(--text-primary)]">{item.headline}</div>
              <p className="mt-0.5 text-[var(--text-secondary)]">{item.detail}</p>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
