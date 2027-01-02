/**
 * Full custom week structure for a CHAOS dynasty season.
 *
 * The season is modelled as an ordered list of named weeks. A week's position in
 * {@link WEEK_SCHEDULE} (its 0-based index) is the stable integer identifier used
 * everywhere the code previously used a plain "week number" — including the
 * `week` columns in Supabase (`team_ready_states`, `newspapers`, `box_scores`)
 * and the in-memory readiness keys. API period changes map to one of these
 * stable indices, and week-specific state resets when the period changes.
 *
 * Each week carries the metadata used when synchronizing a new API period:
 *  - `isGameWeek`           — true for weeks where games are played.
 *  - `defaultDurationHours` — the default deadline window (48h for game weeks,
 *                             24h otherwise), used to calculate the next deadline
 *                             when the API reports a new period.
 */

/** Default deadline window (in hours) for a game week. */
export const GAME_WEEK_DURATION_HOURS = 48;

/** Default deadline window (in hours) for a non-game week. */
export const NON_GAME_WEEK_DURATION_HOURS = 24;

/** A single week in the dynasty schedule. */
export interface WeekDefinition {
  /** Stable, URL-safe slug used for lookups (e.g. `"week-0"`). */
  key: string;
  /** Human-readable name shown in Discord (e.g. `"Week 0"`). */
  name: string;
  /** True for weeks where games are played. */
  isGameWeek: boolean;
  /** Default deadline duration in hours (48 for game weeks, 24 otherwise). */
  defaultDurationHours: number;
}

/** Turn a display name into a stable slug key. */
function slugifyWeekName(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Build a game week (48h default deadline). */
function gameWeek(name: string): WeekDefinition {
  return {
    key: slugifyWeekName(name),
    name,
    isGameWeek: true,
    defaultDurationHours: GAME_WEEK_DURATION_HOURS,
  };
}

/** Build a non-game week (24h default deadline). */
function nonGameWeek(name: string): WeekDefinition {
  return {
    key: slugifyWeekName(name),
    name,
    isGameWeek: false,
    defaultDurationHours: NON_GAME_WEEK_DURATION_HOURS,
  };
}

/** Week 0 … Week 15 are all game weeks (they occupy schedule indices 1–16). */
const numberedGameWeeks: WeekDefinition[] = Array.from({ length: 16 }, (_, index) =>
  gameWeek(`Week ${index}`),
);

/**
 * The complete, ordered dynasty schedule. The index of each entry is its stable
 * integer identifier used throughout the app.
 */
export const WEEK_SCHEDULE: readonly WeekDefinition[] = [
  nonGameWeek("Preseason"),
  ...numberedGameWeeks,
  gameWeek("Conference Championships"),
  gameWeek("Bowl Week 1"),
  gameWeek("Bowl Week 2"),
  gameWeek("Bowl Week 3"),
  gameWeek("National Championship"),
  nonGameWeek("End of Season Recap"),
  nonGameWeek("Players Leaving"),
  nonGameWeek("Offseason Recruiting Week 1"),
  nonGameWeek("Offseason Recruiting Week 2"),
  nonGameWeek("Offseason Recruiting Week 3"),
  nonGameWeek("Offseason Recruiting Week 4"),
  nonGameWeek("National Signing Day"),
  nonGameWeek("Training Results"),
  nonGameWeek("Offseason"),
];

/** Index of the first week in the schedule. */
export const FIRST_WEEK_INDEX = 0;

/** Index of the last week in the schedule. */
export const LAST_WEEK_INDEX = WEEK_SCHEDULE.length - 1;

/** Whether `index` refers to a real week in the schedule. */
export function isValidWeekIndex(index: number): boolean {
  return Number.isInteger(index) && index >= FIRST_WEEK_INDEX && index <= LAST_WEEK_INDEX;
}

/** Clamp an arbitrary number to a valid schedule index. */
export function clampWeekIndex(index: number): number {
  if (!Number.isFinite(index)) {
    return FIRST_WEEK_INDEX;
  }
  return Math.min(Math.max(Math.trunc(index), FIRST_WEEK_INDEX), LAST_WEEK_INDEX);
}

/** Resolve a week definition by its schedule index, if valid. */
export function getWeekByIndex(index: number): WeekDefinition | undefined {
  return isValidWeekIndex(index) ? WEEK_SCHEDULE[index] : undefined;
}

/** Whether the week at `index` is the last week of the schedule. */
export function isLastWeekIndex(index: number): boolean {
  return index === LAST_WEEK_INDEX;
}

/**
 * Resolve the next schedule index after `index`, wrapping from the final week
 * back to the start of the schedule.
 */
export function getNextWeekIndex(index: number): number {
  const normalized = clampWeekIndex(index);
  return isLastWeekIndex(normalized) ? FIRST_WEEK_INDEX : normalized + 1;
}

/**
 * Human-readable label for a schedule index. Falls back to `Week {index}` for
 * out-of-range values so callers always have something to show.
 */
export function getWeekName(index: number): string {
  return getWeekByIndex(index)?.name ?? `Week ${index}`;
}

/** Normalize free-form user input for name/key matching. */
function normalizeWeekQuery(value: string): string {
  return value.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

/**
 * Resolve a week index from a user-supplied name, slug, or key. Matching is
 * case-insensitive and punctuation-insensitive (so "Bowl Week 1", "bowl-week-1",
 * and "bowl week 1" all resolve to the same week). Returns `-1` when no week
 * matches.
 */
export function findWeekIndexByName(query: string): number {
  const needle = normalizeWeekQuery(query);
  if (!needle) {
    return -1;
  }
  return WEEK_SCHEDULE.findIndex((week) => week.key === needle);
}

/**
 * Search the schedule for weeks whose name or key contains `query`, for Discord
 * autocomplete. An empty query returns the start of the schedule. Results are
 * capped at `limit` (Discord allows at most 25 autocomplete choices).
 */
export function searchWeeks(query: string, limit = 25): Array<{ index: number; week: WeekDefinition }> {
  const needle = normalizeWeekQuery(query);
  const matches: Array<{ index: number; week: WeekDefinition }> = [];

  for (let index = 0; index < WEEK_SCHEDULE.length; index += 1) {
    const week = WEEK_SCHEDULE[index];
    if (!needle || week.key.includes(needle)) {
      matches.push({ index, week });
    }
    if (matches.length >= limit) {
      break;
    }
  }

  return matches;
}

/**
 * Calculate a deadline for a week. When `overrideHours` is provided (and valid)
 * it wins over the week's `defaultDurationHours`, letting a commissioner force a
 * shorter/longer window (e.g. 24h on a game week). Returns an ISO timestamp.
 */
export function calculateDeadline(
  week: WeekDefinition,
  overrideHours?: number,
  from: Date = new Date(),
): string {
  const hours =
    typeof overrideHours === "number" && Number.isFinite(overrideHours) && overrideHours > 0
      ? overrideHours
      : week.defaultDurationHours;
  const base = new Date(from.getTime() + hours * 60 * 60 * 1000).toISOString();
  return applyHolidayAdjustment(base, from.toISOString()).iso;
}

/**
 * Same calculation as {@link calculateDeadline}, also returning the holidays
 * that paused the clock so posts can explain the later deadline.
 */
export function calculateDeadlineWithHolidays(
  week: WeekDefinition,
  overrideHours?: number,
  from: Date = new Date(),
): { iso: string; holidays: string[] } {
  const hours =
    typeof overrideHours === "number" && Number.isFinite(overrideHours) && overrideHours > 0
      ? overrideHours
      : week.defaultDurationHours;
  const base = new Date(from.getTime() + hours * 60 * 60 * 1000).toISOString();
  return applyHolidayAdjustment(base, from.toISOString());
}

/**
 * Holiday pause policy for advance deadlines.
 *
 * Holidays are full days, midnight to midnight America/New_York. While a holiday
 * is in progress the deadline clock does not run, so the deadline moves later by
 * the holiday time inside the window. No observed day shifts are applied.
 */

export const HOLIDAY_TIME_ZONE = "America/New_York";

export interface HolidayWindow {
  name: string;
  /** First calendar day, YYYY-MM-DD in ET. */
  startDate: string;
  /** Last calendar day, inclusive, YYYY-MM-DD in ET. */
  endDate: string;
  /** Midnight ET at the start of the first day, epoch ms. */
  startMs: number;
  /** Midnight ET after the last day, epoch ms. */
  endMs: number;
}

const HOUR_MS = 60 * 60 * 1000;

const etFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: HOLIDAY_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

interface EtParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function etParts(ms: number): EtParts {
  const parts = etFormatter.formatToParts(new Date(ms));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? "0");
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour") % 24,
    minute: get("minute"),
    second: get("second"),
  };
}

/** Offset of ET from UTC at the given instant, in ms (negative west of UTC). */
function etOffsetMs(ms: number): number {
  const p = etParts(ms);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function dateKey(year: number, month: number, day: number): string {
  return year + "-" + pad(month) + "-" + pad(day);
}

/** Epoch ms of midnight ET on the given calendar date. */
export function etMidnightMs(year: number, month: number, day: number): number {
  const wall = Date.UTC(year, month - 1, day, 0, 0, 0);
  let guess = wall - etOffsetMs(wall);
  guess = wall - etOffsetMs(guess);
  return guess;
}

function addDays(year: number, month: number, day: number, days: number): { year: number; month: number; day: number } {
  const d = new Date(Date.UTC(year, month - 1, day + days));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

function weekdayOf(year: number, month: number, day: number): number {
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

/** Gregorian Easter Sunday (anonymous Gregorian Computus). */
export function easterSunday(year: number): { month: number; day: number } {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return { month, day };
}

function nthWeekday(year: number, month: number, weekday: number, n: number): number {
  const first = weekdayOf(year, month, 1);
  return 1 + ((weekday - first + 7) % 7) + (n - 1) * 7;
}

function lastWeekday(year: number, month: number, weekday: number): number {
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const last = weekdayOf(year, month, lastDay);
  return lastDay - ((last - weekday + 7) % 7);
}

function window(
  name: string,
  start: { year: number; month: number; day: number },
  end: { year: number; month: number; day: number },
): HolidayWindow {
  const after = addDays(end.year, end.month, end.day, 1);
  return {
    name,
    startDate: dateKey(start.year, start.month, start.day),
    endDate: dateKey(end.year, end.month, end.day),
    startMs: etMidnightMs(start.year, start.month, start.day),
    endMs: etMidnightMs(after.year, after.month, after.day),
  };
}

/**
 * Holiday windows that belong to a calendar year, in chronological order.
 * New Year covers Dec 31 of the previous year through Jan 1 of this year.
 */
export function holidayWindows(year: number): HolidayWindow[] {
  const easter = easterSunday(year);
  const thanksgivingDay = nthWeekday(year, 11, 4, 4);
  const list: HolidayWindow[] = [
    window("New Year", { year: year - 1, month: 12, day: 31 }, { year, month: 1, day: 1 }),
    window("Easter", { year, month: easter.month, day: easter.day }, { year, month: easter.month, day: easter.day }),
    window("Memorial Day", { year, month: 5, day: lastWeekday(year, 5, 1) }, { year, month: 5, day: lastWeekday(year, 5, 1) }),
    window("July 4", { year, month: 7, day: 4 }, { year, month: 7, day: 4 }),
    window("Labor Day", { year, month: 9, day: nthWeekday(year, 9, 1, 1) }, { year, month: 9, day: nthWeekday(year, 9, 1, 1) }),
    window("Thanksgiving", { year, month: 11, day: thanksgivingDay }, { year, month: 11, day: thanksgivingDay }),
    window("Christmas", { year, month: 12, day: 24 }, { year, month: 12, day: 25 }),
  ];
  return list.sort((a, b) => a.startMs - b.startMs);
}

function windowsAround(ms: number): HolidayWindow[] {
  const year = etParts(ms).year;
  return [...holidayWindows(year - 1), ...holidayWindows(year), ...holidayWindows(year + 1), ...holidayWindows(year + 2)];
}

export interface HolidayAdjustment {
  iso: string;
  holidays: string[];
}

/**
 * Extend a deadline by the holiday time inside the window from start to deadline,
 * repeating until the deadline stops moving. If the start falls inside a holiday,
 * the clock starts when that holiday ends, which the same rule produces because
 * the time from start to the holiday end is holiday time.
 *
 * deadlineIso is the unadjusted deadline (start plus duration).
 */
export function applyHolidayAdjustment(deadlineIso: string, startIso: string): HolidayAdjustment {
  const startMs = Date.parse(startIso);
  const baseMs = Date.parse(deadlineIso);
  if (!Number.isFinite(startMs) || !Number.isFinite(baseMs) || baseMs <= startMs) {
    return { iso: deadlineIso, holidays: [] };
  }
  const durationMs = baseMs - startMs;
  const windows = windowsAround(startMs);
  let deadline = baseMs;
  const names: string[] = [];
  for (let pass = 0; pass < 50; pass += 1) {
    let paused = 0;
    const hit: string[] = [];
    for (const w of windows) {
      const overlap = Math.min(deadline, w.endMs) - Math.max(startMs, w.startMs);
      if (overlap > 0) {
        paused += overlap;
        if (!hit.includes(w.name)) hit.push(w.name);
      }
    }
    names.splice(0, names.length, ...hit);
    const next = startMs + durationMs + paused;
    if (next === deadline) break;
    deadline = next;
  }
  return { iso: new Date(deadline).toISOString(), holidays: names };
}

/** Format a holiday list for display, for example "Christmas, New Year". */
export function formatHolidayNames(holidays: readonly string[]): string | null {
  return holidays.length > 0 ? holidays.join(", ") : null;
}

/** Short ET label such as "Sat 8:00 PM ET". */
export function formatShortEastern(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: HOLIDAY_TIME_ZONE,
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(new Date(ms));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return get("weekday") + " " + get("hour") + ":" + get("minute") + " " + get("dayPeriod") + " ET";
}

/** Reason line for deadline posts, or null when no holiday paused the clock. */
export function holidayReasonLine(holidayName: string | null | undefined, deadlineIso: string | null | undefined): string | null {
  if (!holidayName || !deadlineIso) return null;
  return "Clock paused for " + holidayName + ". Deadline is now " + formatShortEastern(deadlineIso) + ".";
}

export const HOLIDAY_HOUR_MS = HOUR_MS;

export interface HolidayNameInput {
  weekNumber: number;
  deadline?: string;
  advancedAt?: string;
  overrideDeadlineSet?: boolean;
  overridePaused?: boolean;
}

/**
 * Work out which holidays paused the clock for a stored week, without a stored
 * column. The stored deadline is compared with the holiday adjusted deadline
 * computed from the stored week start and the week's default duration. A
 * commissioner deadline, a paused clock, or any deadline that does not match
 * returns null.
 */
export function deriveHolidayName(week: HolidayNameInput): string | null {
  if (!week.deadline || !week.advancedAt) return null;
  if (week.overrideDeadlineSet || week.overridePaused) return null;
  const def = getWeekByIndex(week.weekNumber);
  if (!def) return null;
  const startMs = Date.parse(week.advancedAt);
  const storedMs = Date.parse(week.deadline);
  if (!Number.isFinite(startMs) || !Number.isFinite(storedMs)) return null;
  const base = new Date(startMs + def.defaultDurationHours * 60 * 60 * 1000).toISOString();
  const adjusted = applyHolidayAdjustment(base, new Date(startMs).toISOString());
  if (adjusted.holidays.length === 0) return null;
  if (Math.abs(Date.parse(adjusted.iso) - storedMs) > 1000) return null;
  return formatHolidayNames(adjusted.holidays);
}
