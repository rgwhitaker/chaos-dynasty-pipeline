import { LAST_WEEK_INDEX, WEEK_SCHEDULE } from "@/lib/weekSchedule";
import { formatGranularWeekLabel, formatGranularWeekLabelFromRaw } from "@/lib/season/labels";

export interface GranularWeekStripChip {
  label: string;
  state: "done" | "current" | "upcoming";
}

/**
 * Compact granular progress strip for the home lifecycle card.
 * Shows the previous granular label (done), the current granular label (current),
 * and the next granular label (upcoming). Never shows broad phase names.
 */
export function buildGranularWeekStrip(currentWeekLabel: string | null | undefined): GranularWeekStripChip[] {
  const current = formatGranularWeekLabelFromRaw(currentWeekLabel);
  const labels = WEEK_SCHEDULE.map((_, index) => formatGranularWeekLabel(index));
  let index = labels.indexOf(current);
  if (index < 0) index = 0;
  const chips: GranularWeekStripChip[] = [];
  if (index > 0) chips.push({ label: labels[index - 1], state: "done" });
  chips.push({ label: labels[index], state: "current" });
  if (index < LAST_WEEK_INDEX) chips.push({ label: labels[index + 1], state: "upcoming" });
  return chips;
}
