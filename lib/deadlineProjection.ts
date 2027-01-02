import { applyHolidayAdjustment } from "./holidays";
import { getNextWeekIndex, getWeekByIndex, LAST_WEEK_INDEX } from "./weekSchedule";
import { formatGranularWeekLabel } from "./season/labels";

export interface ProjectedDeadline {
  weekIndex: number;
  label: string;
  /** When this week starts, which is the previous week's deadline. */
  startIso: string;
  deadlineIso: string;
  holidays: string[];
}

export interface ProjectDeadlinesInput {
  /** Schedule index of the current week. */
  fromWeekIndex: number;
  /** Start of the current week, used when no stored deadline exists. */
  currentStartIso?: string;
  /** Stored deadline of the current week, used as is when present. */
  currentDeadlineIso?: string;
  /** Holidays that paused the current week's clock, when known. */
  currentHolidays?: string[];
  nowMs?: number;
}

/**
 * Project the next n deadlines, starting with the current week. Each later week
 * is assumed to start when the previous week's deadline passes, and holiday
 * pauses are applied to each projected window.
 */
export function projectDeadlines(input: ProjectDeadlinesInput, n = 6): ProjectedDeadline[] {
  const rows: ProjectedDeadline[] = [];
  let index = input.fromWeekIndex;
  const nowIso = new Date(input.nowMs ?? Date.now()).toISOString();
  let startIso = input.currentStartIso ?? nowIso;

  const firstDef = getWeekByIndex(index);
  if (!firstDef) return rows;
  let deadlineIso: string;
  let holidays: string[];
  if (input.currentDeadlineIso && Number.isFinite(Date.parse(input.currentDeadlineIso))) {
    deadlineIso = input.currentDeadlineIso;
    holidays = input.currentHolidays ?? [];
  } else {
    const base = new Date(Date.parse(startIso) + firstDef.defaultDurationHours * 60 * 60 * 1000).toISOString();
    const adjusted = applyHolidayAdjustment(base, startIso);
    deadlineIso = adjusted.iso;
    holidays = adjusted.holidays;
  }
  rows.push({ weekIndex: index, label: formatGranularWeekLabel(index), startIso, deadlineIso, holidays });

  while (rows.length < n && index < LAST_WEEK_INDEX) {
    startIso = deadlineIso;
    index = getNextWeekIndex(index);
    const def = getWeekByIndex(index);
    if (!def) break;
    const base = new Date(Date.parse(startIso) + def.defaultDurationHours * 60 * 60 * 1000).toISOString();
    const adjusted = applyHolidayAdjustment(base, startIso);
    deadlineIso = adjusted.iso;
    rows.push({ weekIndex: index, label: formatGranularWeekLabel(index), startIso, deadlineIso, holidays: adjusted.holidays });
  }
  return rows;
}

/** Plain text list for the ephemeral Deadlines reply. */
export function formatProjectedDeadlines(rows: readonly ProjectedDeadline[]): string {
  if (rows.length === 0) return "No upcoming deadlines are available.";
  const lines = ["**Upcoming deadlines (estimated)**"];
  for (const row of rows) {
    const unix = Math.floor(Date.parse(row.deadlineIso) / 1000);
    const holiday = row.holidays.length > 0 ? " (paused for " + row.holidays.join(", ") + ")" : "";
    lines.push(row.label + ": <t:" + unix + ":F>" + holiday);
  }
  return lines.join(String.fromCharCode(10));
}
