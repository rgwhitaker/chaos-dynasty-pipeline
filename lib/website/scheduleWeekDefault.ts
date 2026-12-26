import { findWeekIndexByName } from "@/lib/weekSchedule";

export interface ScheduleWeekDefaultInput {
  /** In-game week labels that have at least one game, in any order. */
  weeks: readonly string[];
  /** Current in-game week label from the shared season context, e.g. "Week 1". */
  currentWeekLabel: string | null | undefined;
  /** Explicit week from the URL, e.g. "Week 3", "week-3", or "3". */
  requestedWeek?: string | string[] | null;
}

function firstValue(value: string | string[] | null | undefined): string | undefined {
  const raw = Array.isArray(value) ? value[0] : value;
  const trimmed = raw?.trim();
  return trimmed ? trimmed : undefined;
}

/** Match a requested week against the weeks that have games. */
export function matchScheduleWeek(weeks: readonly string[], requested: string): string | undefined {
  const exact = weeks.find((w) => w === requested);
  if (exact) return exact;

  let index = findWeekIndexByName(requested);
  if (index < 0 && /^\d+$/.test(requested)) {
    index = findWeekIndexByName(`Week ${Number(requested)}`);
  }
  if (index < 0) return undefined;
  return weeks.find((w) => findWeekIndexByName(w) === index);
}

/**
 * Pick the week the schedule tab opens on.
 * 1. An explicit URL week wins when it names a week that has games.
 * 2. Otherwise the current in-game week, when it has games.
 * 3. Otherwise the nearest week that has games. On a tie, the earlier week wins.
 * 4. Otherwise the first listed week.
 */
export function resolveScheduleDefaultWeek(input: ScheduleWeekDefaultInput): string {
  const weeks = input.weeks;
  const requested = firstValue(input.requestedWeek);
  if (requested) {
    const match = matchScheduleWeek(weeks, requested);
    if (match) return match;
  }

  const current = input.currentWeekLabel?.trim() ?? "";
  if (current) {
    const match = matchScheduleWeek(weeks, current);
    if (match) return match;
  }

  if (weeks.length === 0) return current || "Week 0";

  let currentIndex = current ? findWeekIndexByName(current) : -1;
  if (currentIndex < 0 && current && /^preseason/i.test(current)) {
    currentIndex = findWeekIndexByName("Preseason");
  }
  if (currentIndex < 0) return weeks[0];

  let best: string | undefined;
  let bestIndex = -1;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const week of weeks) {
    const index = findWeekIndexByName(week);
    if (index < 0) continue;
    const distance = Math.abs(index - currentIndex);
    if (distance < bestDistance || (distance === bestDistance && index < bestIndex)) {
      best = week;
      bestIndex = index;
      bestDistance = distance;
    }
  }
  return best ?? weeks[0];
}
