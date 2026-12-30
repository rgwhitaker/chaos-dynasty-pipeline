export const MS_PER_HOUR = 3_600_000;
export const MAX_GRID_BLOCKS = 48;
export const DEFAULT_TIME_ZONE = "America/New_York";
export const LEAGUE_CALENDAR_TIME_ZONE = "America/New_York";

export const COMMON_TIME_ZONES: ReadonlyArray<{ value: string; label: string }> = [
  { value: "America/New_York", label: "Eastern Time (ET)" },
  { value: "America/Chicago", label: "Central Time (CT)" },
  { value: "America/Denver", label: "Mountain Time (MT)" },
  { value: "America/Phoenix", label: "Arizona (MST)" },
  { value: "America/Los_Angeles", label: "Pacific Time (PT)" },
  { value: "America/Anchorage", label: "Alaska Time" },
  { value: "Pacific/Honolulu", label: "Hawaii Time (HST)" },
  { value: "America/Toronto", label: "Toronto" },
  { value: "Europe/London", label: "London" },
  { value: "Europe/Berlin", label: "Berlin" },
  { value: "UTC", label: "UTC" },
];

export function isValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== "string" || tz.length < 1 || tz.length > 64 || tz !== tz.trim()) return false;
  if (!/^[A-Za-z][A-Za-z0-9_+./]*$/.test(tz)) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz }).format(new Date(0));
    return true;
  } catch {
    return false;
  }
}

export function displayTimeZone(tz: unknown): string {
  return isValidTimeZone(tz) ? tz : DEFAULT_TIME_ZONE;
}

export function ceilToUtcHourMs(ms: number): number {
  return Math.ceil(ms / MS_PER_HOUR) * MS_PER_HOUR;
}

export function computeGridStart(periodStartIso: string): string {
  const ms = Date.parse(periodStartIso);
  if (!Number.isFinite(ms)) throw new Error("Invalid period start.");
  return new Date(ceilToUtcHourMs(ms)).toISOString();
}

export function blockStartIso(gridStartIso: string, index: number): string {
  return new Date(Date.parse(gridStartIso) + index * MS_PER_HOUR).toISOString();
}

export function getCalendarDayInTimeZone(iso: string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: displayTimeZone(timeZone),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(iso));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return get("year") + "-" + get("month") + "-" + get("day");
}

export function nextCalendarDay(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

export function formatTimeInZone(iso: string, timeZone: string, includeWeekday = true): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: displayTimeZone(timeZone),
    weekday: includeWeekday ? "short" : undefined,
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
    hour12: true,
  }).formatToParts(new Date(iso));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const minute = get("minute");
  const clock = get("hour") + (minute && minute !== "00" ? ":" + minute : "") + " " + get("dayPeriod");
  return (includeWeekday ? get("weekday") + " " : "") + clock + " " + get("timeZoneName");
}

export function formatDayHeading(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: displayTimeZone(timeZone),
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(new Date(iso));
}
