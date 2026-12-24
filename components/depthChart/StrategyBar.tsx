"use client";

import {
  DEPTH_CHART_STRATEGIES,
  STRATEGY_META,
  type DepthChartPreviousOrderInfo,
  type DepthChartRateLimitInfo,
  type DepthChartStrategy,
} from "@/lib/depthChart/types";

export interface StrategyBarProps {
  selectedStrategy: DepthChartStrategy;
  coachNote: string;
  isDirty: boolean;
  isCustomEdited: boolean;
  aiStale: boolean;
  readOnly: boolean;
  busyAction: "optimize" | "save" | "reset" | "revert" | null;
  rateLimit: DepthChartRateLimitInfo;
  previousOrder: DepthChartPreviousOrderInfo | null;
  onSelectStrategy: (strategy: DepthChartStrategy) => void;
  onCoachNoteChange: (value: string) => void;
  onOptimize: (forceRegenerate: boolean) => void;
  onReset: () => void;
  onRevert: () => void;
  onSave: () => void;
}

function formatSavedTime(savedAt: string | null): string {
  if (!savedAt) return "";
  const date = new Date(savedAt);
  if (Number.isNaN(date.getTime())) return "";
  try {
    const formatted = new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(date);
    return ` (saved ${formatted})`;
  } catch {
    return "";
  }
}

function getRevertTitle(previousOrder: DepthChartPreviousOrderInfo | null): string {
  if (!previousOrder?.available) {
    return "No previous order saved yet";
  }
  const base =
    previousOrder.reason === "reset"
      ? "Restores the order you had before Reset to AI"
      : previousOrder.reason === "revert"
        ? "Switches back to the order you just reverted from"
        : "Restores the order you had before AI optimize";
  return `${base}${formatSavedTime(previousOrder.savedAt)}`;
}

export function StrategyBar({
  selectedStrategy,
  coachNote,
  isDirty,
  isCustomEdited,
  aiStale,
  readOnly,
  busyAction,
  rateLimit,
  previousOrder,
  onSelectStrategy,
  onCoachNoteChange,
  onOptimize,
  onReset,
  onRevert,
  onSave,
}: StrategyBarProps) {
  const isBusy = busyAction !== null;
  const canRevert = Boolean(previousOrder?.available) && !isBusy && !readOnly;
  const revertTitle = getRevertTitle(previousOrder);

  return (
    <section className="cd-card flex flex-col gap-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-[var(--accent-primary)]">
            Optimizer Strategy
          </div>
          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
            {STRATEGY_META[selectedStrategy].shortDescription}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold text-[var(--text-muted)]">
          <span className="rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2.5 py-1">
            AI runs left: {rateLimit.hourlyRemaining}/hr, {rateLimit.dailyRemaining}/day
          </span>
          {isCustomEdited ? (
            <span className="rounded-lg border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-2.5 py-1 text-[var(--accent-primary)]">
              Custom Edited
            </span>
          ) : null}
        </div>
      </div>

      {aiStale ? (
        <div
          role="status"
          className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-300"
        >
          Roster changed since the last AI run. Run Optimize with AI to refresh recommendations.
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {DEPTH_CHART_STRATEGIES.map((strategyId) => {
          const meta = STRATEGY_META[strategyId];
          const active = strategyId === selectedStrategy;
          return (
            <button
              key={strategyId}
              type="button"
              disabled={readOnly || isBusy}
              onClick={() => onSelectStrategy(strategyId)}
              aria-pressed={active}
              className={`min-h-[44px] rounded-xl border px-3 py-2 text-left text-xs font-extrabold transition disabled:cursor-not-allowed disabled:opacity-50 ${
                active
                  ? "border-[var(--accent-stroke)] bg-[var(--accent-tint)] text-[var(--accent-primary)]"
                  : "border-[var(--border-main)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--accent-stroke)]"
              }`}
            >
              {meta.label}
            </button>
          );
        })}
      </div>

      {!readOnly ? (
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div className="flex-1">
            <label
              htmlFor="depth-chart-coach-note"
              className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]"
            >
              Optional Coach Note ({coachNote.length}/200)
            </label>
            <input
              id="depth-chart-coach-note"
              type="text"
              maxLength={200}
              value={coachNote}
              disabled={isBusy}
              onChange={(e) => onCoachNoteChange(e.target.value)}
              placeholder="Example: Favor my freshman QB or keep senior WR in the slot"
              className="mt-1 min-h-[44px] w-full rounded-xl border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-stroke)] focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => onOptimize(false)}
              className="min-h-[44px] rounded-xl border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-4 text-xs font-extrabold text-[var(--accent-primary)] transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busyAction === "optimize" ? "Optimizing..." : "Optimize with AI"}
            </button>

            <button
              type="button"
              disabled={isBusy}
              onClick={() => {
                if (
                  typeof window === "undefined" ||
                  window.confirm("Force a fresh AI run? This uses one of your AI runs.")
                ) {
                  onOptimize(true);
                }
              }}
              className="min-h-[44px] rounded-xl border border-[var(--border-main)] bg-[var(--bg-surface)] px-3 text-xs font-bold text-[var(--text-primary)] transition hover:border-[var(--accent-stroke)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              Regenerate
            </button>

            <button
              type="button"
              disabled={isBusy}
              onClick={onReset}
              className="min-h-[44px] rounded-xl border border-[var(--border-main)] bg-[var(--bg-surface)] px-3 text-xs font-bold text-[var(--text-secondary)] transition hover:border-[var(--accent-stroke)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busyAction === "reset" ? "Resetting..." : "Reset to AI"}
            </button>

            <button
              type="button"
              disabled={!canRevert}
              onClick={onRevert}
              title={revertTitle}
              aria-label={!previousOrder?.available ? "No previous order saved yet" : revertTitle}
              className="min-h-[44px] rounded-xl border border-[var(--border-main)] bg-[var(--bg-surface)] px-3 text-xs font-bold text-[var(--text-secondary)] transition hover:border-[var(--accent-stroke)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busyAction === "revert" ? "Reverting..." : "Revert to Previous Order"}
            </button>

            <button
              type="button"
              disabled={isBusy || !isDirty}
              onClick={onSave}
              className="min-h-[44px] rounded-xl border border-[var(--accent-stroke)] bg-[var(--accent-primary)] px-4 text-xs font-extrabold text-[var(--bg-canvas)] transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {busyAction === "save" ? "Saving..." : "Save Changes"}
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
