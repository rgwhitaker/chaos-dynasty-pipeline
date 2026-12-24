export const EASTERN_TIMEZONE = "America/New_York";

const ET_FORMATTER = new Intl.DateTimeFormat("en-US", {
  timeZone: EASTERN_TIMEZONE,
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

export function formatEtDateTime(iso: string | null | undefined): string {
  if (!iso) return "Not set";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "Not set";
  return `${ET_FORMATTER.format(new Date(ms))} ET`;
}

function easternOffsetMs(utcMs: number): number {
  const parts = ET_PARTS_FORMATTER.formatToParts(new Date(utcMs));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? "0");
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"), get("second"));
  return asUtc - utcMs;
}

const ET_PARTS_FORMATTER = new Intl.DateTimeFormat("en-US", {
  timeZone: EASTERN_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

/**
 * Converts a datetime-local value (YYYY-MM-DDTHH:mm) entered as Eastern Time
 * into an ISO UTC timestamp, independent of the browser's own timezone.
 * Returns null when the input is not a valid datetime-local value.
 */
export function easternLocalInputToIso(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value.trim());
  if (!match) return null;
  const [year, month, day, hour, minute, second] = match.slice(1).map((v) => (v === undefined ? 0 : Number(v)));
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) return null;
  const wallAsUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  let utc = wallAsUtc - easternOffsetMs(wallAsUtc);
  utc = wallAsUtc - easternOffsetMs(utc);
  const roundTrip = new Date(utc + easternOffsetMs(utc));
  if (roundTrip.getUTCMonth() !== month - 1 || roundTrip.getUTCDate() !== day || roundTrip.getUTCHours() !== hour) {
    return null;
  }
  return new Date(utc).toISOString();
}
