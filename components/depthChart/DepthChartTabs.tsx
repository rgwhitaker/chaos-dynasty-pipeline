"use client";

import type { KeyboardEvent } from "react";
import { DEPTH_CHART_TABS, type DepthChartTab } from "@/lib/depthChart/types";

export interface DepthChartTabsProps {
  activeTab: DepthChartTab;
  onSelectTab: (tab: DepthChartTab) => void;
}

export function DepthChartTabs({ activeTab, onSelectTab }: DepthChartTabsProps) {
  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let nextIndex = index;
    if (event.key === "ArrowRight") {
      nextIndex = (index + 1) % DEPTH_CHART_TABS.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (index - 1 + DEPTH_CHART_TABS.length) % DEPTH_CHART_TABS.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = DEPTH_CHART_TABS.length - 1;
    } else {
      return;
    }
    event.preventDefault();
    const nextTab = DEPTH_CHART_TABS[nextIndex];
    onSelectTab(nextTab.id);
    const el = document.getElementById(`depth-tab-${nextTab.id}`);
    el?.focus();
  }

  return (
    <div
      role="tablist"
      aria-label="Depth chart unit tabs"
      className="flex flex-wrap gap-2 border-b border-[var(--border-main)] pb-3"
    >
      {DEPTH_CHART_TABS.map((tab, index) => {
        const selected = tab.id === activeTab;
        return (
          <button
            key={tab.id}
            id={`depth-tab-${tab.id}`}
            role="tab"
            type="button"
            aria-selected={selected}
            aria-controls={`depth-panel-${tab.id}`}
            tabIndex={selected ? 0 : -1}
            onClick={() => onSelectTab(tab.id)}
            onKeyDown={(e) => handleKeyDown(e, index)}
            className={`min-h-[44px] rounded-xl border px-4 py-2 text-xs font-extrabold uppercase tracking-wider transition ${
              selected
                ? "border-[var(--accent-stroke)] bg-[var(--accent-tint)] text-[var(--accent-primary)]"
                : "border-[var(--border-main)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--accent-stroke)] hover:text-[var(--text-primary)]"
            }`}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}
