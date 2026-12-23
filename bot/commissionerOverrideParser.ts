import { getWeekIndexFromApiPeriod } from "@/bot/dynastyWeekSync";
import type { EffectiveDeadline } from "@/bot/effectiveDeadline";
import { MS_PER_HOUR } from "@/bot/time";
import {
  findWeekIndexByName,
  isValidWeekIndex,
  searchWeeks,
} from "@/lib/weekSchedule";

export const MAX_DEADLINE_HORIZON_DAYS = 14;
export const MAX_DEADLINE_HORIZON_MS = MAX_DEADLINE_HORIZON_DAYS * 24 * MS_PER_HOUR;

export type ParsedDeadlineSpec =
  | { mode: "absolute"; iso: string; raw: string }
  | { mode: "relative_extend"; hours: number; raw: string };

export type ParsedCommissionerOverride =
  | { kind: "status" }
  | { kind: "clear"; reason?: string; quietly?: boolean }
  | { kind: "pause"; reason?: string; quietly?: boolean }
  | {
      kind: "reset";
      resetHours?: number;
      deadlineIso?: string;
      reason?: string;
      quietly?: boolean;
    }
  | { kind: "week"; weekIndex: number; reason?: string; quietly?: boolean }
  | {
      kind: "deadline";
      deadline: ParsedDeadlineSpec;
      reason?: string;
      quietly?: boolean;
    }
  | {
      kind: "week+deadline";
      weekIndex: number;
      deadline: ParsedDeadlineSpec;
      reason?: string;
      quietly?: boolean;
    }
  | { kind: "error"; message: string }
  | { kind: "ambiguous"; missing: string[] };

const INTENT_GATE_REGEX =
  /\b(?:override|pause|unpause|resume|extend|push|hold\s+(?:the\s+)?clock|freeze\s+(?:the\s+)?(?:[\w-]+\s+)?(?:clock|deadline)|reset\s+(?:the\s+)?(?:deadline|clock|override)|start\s+(?:the\s+)?clock|clear\s+(?:the\s+)?override|override\s+status|(?:set|change|move)\s+(?:the\s+)?(?:current\s+)?week|(?:set|change|move|advance)\s+(?:the\s+)?(?:advance\s+)?deadline)\b/i;

export function matchesCommissionerOverrideIntent(prompt: string): boolean {
  return INTENT_GATE_REGEX.test(prompt.trim());
}

const NON_EASTERN_ZONE_REGEX =
  /\b(?:pt|pst|pdt|pacific|ct|cst|cdt|central|mt|mst|mdt|mountain|utc|gmt)\b/i;

const EASTERN_ZONE_STRIP_REGEX = /\b(?:et|est|edt|eastern(?:\s+time)?)\b/gi;

const WEEKDAYS: Record<string, number> = {
  sun: 0,
  sunday: 0,
  mon: 1,
  monday: 1,
  tue: 2,
  tues: 2,
  tuesday: 2,
  wed: 3,
  weds: 3,
  wednesday: 3,
  thu: 4,
  thur: 4,
  thurs: 4,
  thursday: 4,
  fri: 5,
  friday: 5,
  sat: 6,
  saturday: 6,
};

const MONTHS: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

interface EasternDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: number;
}

const EASTERN_PARTS_FORMATTER = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  weekday: "short",
  hourCycle: "h23",
});

export function getEasternParts(date: Date): EasternDateParts {
  const parts = EASTERN_PARTS_FORMATTER.formatToParts(date);
  const byType = new Map(parts.map((p) => [p.type, p.value]));
  const weekdayKey = (byType.get("weekday") ?? "sun").toLowerCase();
  const rawHour = Number(byType.get("hour"));
  return {
    year: Number(byType.get("year")),
    month: Number(byType.get("month")),
    day: Number(byType.get("day")),
    hour: rawHour === 24 ? 0 : rawHour,
    minute: Number(byType.get("minute")),
    weekday: WEEKDAYS[weekdayKey] ?? 0,
  };
}

/**
 * Convert an America/New_York wall-clock timestamp to a UTC Date using Intl,
 * handling both EST (UTC-5) and EDT (UTC-4) accurately across DST transitions.
 */
export function easternWallTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour24: number,
  minute: number,
): Date | undefined {
  // Validate calendar date (reject e.g. Feb 30 or month 13).
  const check = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day
  ) {
    return undefined;
  }

  // Start with UTC guess at the same numeric fields, then adjust by the NY offset twice.
  const targetUtcMs = Date.UTC(year, month - 1, day, hour24, minute, 0);
  let candidateMs = targetUtcMs + 5 * MS_PER_HOUR;
  for (let i = 0; i < 3; i += 1) {
    const parts = getEasternParts(new Date(candidateMs));
    const observedAsUtcMs = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      0,
    );
    const diffMs = targetUtcMs - observedAsUtcMs;
    if (diffMs === 0) break;
    candidateMs += diffMs;
  }
  return new Date(candidateMs);
}

function addCalendarDays(
  year: number,
  month: number,
  day: number,
  deltaDays: number,
): { year: number; month: number; day: number } {
  const d = new Date(Date.UTC(year, month - 1, day + deltaDays, 12, 0, 0));
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
  };
}

function to24Hour(hour12: number, meridiem: string): number | undefined {
  if (!Number.isInteger(hour12) || hour12 < 1 || hour12 > 12) return undefined;
  const lower = meridiem.toLowerCase();
  if (lower === "am") return hour12 === 12 ? 0 : hour12;
  if (lower === "pm") return hour12 === 12 ? 12 : hour12 + 12;
  return undefined;
}

export function validateDeadlineDate(
  date: Date,
  now: Date,
): { iso: string } | { error: string } {
  const ms = date.getTime();
  if (!Number.isFinite(ms)) {
    return { error: "Could not understand that deadline date/time." };
  }
  const delta = ms - now.getTime();
  if (delta <= 0) {
    return { error: "That deadline is in the past. Please choose a future Eastern time." };
  }
  if (delta > MAX_DEADLINE_HORIZON_MS) {
    return { error: `Deadlines can be set at most ${MAX_DEADLINE_HORIZON_DAYS} days from now.` };
  }
  return { iso: date.toISOString() };
}

/**
 * Resolve an absolute Eastern date/time phrase into a validated future ISO timestamp.
 */
export function resolveEasternDeadline(
  rawInput: string,
  now: Date = new Date(),
): { iso: string } | { error: string } {
  const raw = rawInput.trim().replace(/[.,!?]+$/, "").trim();
  if (!raw) {
    return { error: "Please include a deadline time in Eastern (for example, `tomorrow 8pm ET`)." };
  }
  if (NON_EASTERN_ZONE_REGEX.test(raw)) {
    return { error: "Please give the time in Eastern." };
  }

  const cleaned = raw.replace(EASTERN_ZONE_STRIP_REGEX, "").replace(/\s+/g, " ").trim();
  const nowEt = getEasternParts(now);

  // Helper to parse the time piece and produce a UTC Date.
  const buildFromDateAndTime = (
    year: number,
    month: number,
    day: number,
    hourText: string | undefined,
    minuteText: string | undefined,
    ampm: string | undefined,
  ): { iso: string } | { error: string } => {
    if (!hourText) {
      return { error: "Please include a time in Eastern (for example, `Friday 9pm ET`)." };
    }
    if (!ampm) {
      return { error: "Please include AM or PM for the time (for example, `tomorrow 8pm ET`)." };
    }
    const hour12 = Number(hourText);
    const minute = minuteText ? Number(minuteText) : 0;
    if (!Number.isInteger(minute) || minute < 0 || minute > 59) {
      return { error: "Invalid minutes in time." };
    }
    const hour24 = to24Hour(hour12, ampm);
    if (hour24 === undefined) {
      return { error: "Invalid hour in time." };
    }
    const utcDate = easternWallTimeToUtc(year, month, day, hour24, minute);
    if (!utcDate) {
      return { error: "That calendar date is not valid." };
    }
    return validateDeadlineDate(utcDate, now);
  };

  // 1. today / tomorrow [at] H[:MM] [am|pm]
  const relDayMatch = cleaned.match(
    /^(today|tomorrow)(?:\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?)?$/i,
  );
  if (relDayMatch) {
    const [, dayWord, hourText, minText, ampm] = relDayMatch;
    const offset = dayWord.toLowerCase() === "tomorrow" ? 1 : 0;
    const targetDay = addCalendarDays(nowEt.year, nowEt.month, nowEt.day, offset);
    return buildFromDateAndTime(targetDay.year, targetDay.month, targetDay.day, hourText, minText, ampm);
  }

  // 2. <weekday> [at] H[:MM] [am|pm] -> next occurrence strictly after now
  const weekdayMatch = cleaned.match(
    /^(?:next\s+)?(sunday|sun|monday|mon|tuesday|tues|tue|wednesday|weds|wed|thursday|thurs|thur|thu|friday|fri|saturday|sat)(?:\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?)?$/i,
  );
  if (weekdayMatch) {
    const [, dayWord, hourText, minText, ampm] = weekdayMatch;
    if (!hourText) {
      return { error: "Please include a time in Eastern (for example, `Friday 9pm ET`)." };
    }
    if (!ampm) {
      return { error: "Please include AM or PM for the time (for example, `Friday 9pm ET`)." };
    }
    const hour12 = Number(hourText);
    const minute = minText ? Number(minText) : 0;
    if (!Number.isInteger(minute) || minute < 0 || minute > 59) {
      return { error: "Invalid minutes in time." };
    }
    const hour24 = to24Hour(hour12, ampm);
    if (hour24 === undefined) {
      return { error: "Invalid hour in time." };
    }
    const targetDow = WEEKDAYS[dayWord.toLowerCase()];
    let deltaDays = (targetDow - nowEt.weekday + 7) % 7;
    let candidateDay = addCalendarDays(nowEt.year, nowEt.month, nowEt.day, deltaDays);
    let candidateUtc = easternWallTimeToUtc(
      candidateDay.year,
      candidateDay.month,
      candidateDay.day,
      hour24,
      minute,
    );
    if (!candidateUtc || candidateUtc.getTime() <= now.getTime()) {
      deltaDays += 7;
      candidateDay = addCalendarDays(nowEt.year, nowEt.month, nowEt.day, deltaDays);
      candidateUtc = easternWallTimeToUtc(
        candidateDay.year,
        candidateDay.month,
        candidateDay.day,
        hour24,
        minute,
      );
    }
    if (!candidateUtc) {
      return { error: "Could not resolve that weekday deadline." };
    }
    return validateDeadlineDate(candidateUtc, now);
  }

  // 3. M/D[/YY|YYYY] [at] H[:MM] [am|pm]
  const slashDateMatch = cleaned.match(
    /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?(?:\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?)?$/i,
  );
  if (slashDateMatch) {
    const [, mText, dText, yText, hourText, minText, ampm] = slashDateMatch;
    const month = Number(mText);
    const day = Number(dText);
    let year = nowEt.year;
    if (yText) {
      year = yText.length === 2 ? 2000 + Number(yText) : Number(yText);
    } else if (month < nowEt.month - 6) {
      // e.g. in December, "1/2 8pm ET" refers to next year.
      year = nowEt.year + 1;
    }
    return buildFromDateAndTime(year, month, day, hourText, minText, ampm);
  }

  // 4. <Month> D[, YYYY] [at] H[:MM] [am|pm]
  const monthDateMatch = cleaned.match(
    /^(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(\d{4}))?(?:\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?)?$/i,
  );
  if (monthDateMatch) {
    const [, monWord, dText, yText, hourText, minText, ampm] = monthDateMatch;
    const month = MONTHS[monWord.toLowerCase()];
    const day = Number(dText);
    let year = yText ? Number(yText) : nowEt.year;
    if (!yText && month < nowEt.month - 6) {
      year = nowEt.year + 1;
    }
    return buildFromDateAndTime(year, month, day, hourText, minText, ampm);
  }

  return { error: `Could not parse deadline "${raw}". Try a format like \`tomorrow 8pm ET\`, \`Friday 9pm ET\`, or \`12/26 10pm ET\`.` };
}

/**
 * Resolve a week label to a 0-based schedule index.
 * Bare "POST Wk N" / "Postseason Week N" returns "ambiguous" (matching Wave 4).
 */
export function resolveWeekLabel(rawInput: string): number | "ambiguous" | undefined {
  const cleaned = rawInput
    .trim()
    .replace(/^["'`]|["'`]$/g, "")
    .replace(/[.,!?]+$/, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return undefined;

  // Reject bare POST Wk N / Postseason Week N as ambiguous (same as Wave 4).
  if (/^(?:\d{4}\s+)?(?:post|postseason|post-season)\s*[-:]?\s*(?:wk\.?|week)\s*\d+$/i.test(cleaned)) {
    return "ambiguous";
  }

  // 1. Exact schedule name first (so "Week 0", "Week 1", "Preseason", "Conference Championships" match directly).
  const exact = findWeekIndexByName(cleaned);
  if (exact >= 0) return exact;

  // 2. Wave 4 API-style aliases (CCG, Conference Championship, REG Wk N -> Week N-1, PRE Wk N -> Preseason, etc.).
  const apiResolved = getWeekIndexFromApiPeriod({
    id: 0,
    season: 2026,
    season_text: cleaned,
    first_seen_at: "",
    last_seen_at: "",
  });
  if (apiResolved !== undefined && isValidWeekIndex(apiResolved)) {
    return apiResolved;
  }

  // 3. Unique substring match in schedule.
  const matches = searchWeeks(cleaned, 5);
  if (matches.length === 1) {
    return matches[0].index;
  }

  return undefined;
}

export function parseDurationHours(raw: string): number | undefined {
  const match = raw.trim().match(/^(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours|d|day|days)$/i);
  if (!match) return undefined;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount) || amount <= 0) return undefined;
  const unit = match[2].toLowerCase();
  const hours = unit.startsWith("d") ? amount * 24 : amount;
  if (hours > MAX_DEADLINE_HORIZON_DAYS * 24) return undefined;
  return hours;
}

function extractReasonAndQuietly(prompt: string): {
  body: string;
  reason?: string;
  quietly: boolean;
} {
  let working = prompt.trim();
  let reason: string | undefined;

  const reasonMatch = working.match(/\s+(?:because|reason\s*:)\s+(.+)$/i);
  if (reasonMatch) {
    reason = reasonMatch[1].trim();
    working = working.slice(0, reasonMatch.index).trim();
  }

  let quietly = false;
  if (/\bquietly\b/i.test(working)) {
    quietly = true;
    working = working.replace(/\bquietly\b/gi, "").replace(/\s+/g, " ").trim();
  }

  return { body: working, reason, quietly };
}

/**
 * Resolve a ParsedDeadlineSpec against the current effective deadline and current time.
 */
export function resolveDeadlineFromSpec(
  spec: ParsedDeadlineSpec,
  effective: EffectiveDeadline,
  now: Date = new Date(),
): { iso: string } | { error: string } {
  if (spec.mode === "absolute") {
    return validateDeadlineDate(new Date(spec.iso), now);
  }
  if (effective.kind === "paused") {
    return { error: "The clock is paused. Say `start clock 24h` or `set deadline to …`." };
  }
  if (effective.kind !== "deadline") {
    return { error: "There is no active deadline to extend. Say `start clock 24h` or `set deadline to …`." };
  }
  const baseMs = Date.parse(effective.iso);
  if (!Number.isFinite(baseMs)) {
    return { error: "There is no valid active deadline to extend." };
  }
  const nextDate = new Date(baseMs + spec.hours * MS_PER_HOUR);
  return validateDeadlineDate(nextDate, now);
}

/**
 * Deterministic parser for natural-language commissioner override requests (§2.2–§2.3).
 */
export function parseCommissionerOverride(
  prompt: string,
  now: Date = new Date(),
): ParsedCommissionerOverride | undefined {
  if (!matchesCommissionerOverrideIntent(prompt)) {
    return undefined;
  }

  const { body, reason, quietly } = extractReasonAndQuietly(prompt);
  const cleaned = body.replace(/[.,!?]+$/, "").trim();

  // 1. Inspect / status
  if (
    /^(?:show\s+)?override\s+status$/i.test(cleaned) ||
    /^(?:show|check|what(?:'s| is))\s+(?:the\s+)?(?:current\s+)?override(?:\s+status)?$/i.test(cleaned)
  ) {
    return { kind: "status" };
  }

  // 2. Clear override
  if (
    /^(?:clear|remove|cancel)\s+(?:the\s+)?(?:commissioner\s+)?override(?:\s+.*)?$/i.test(cleaned) ||
    /^reset\s+(?:the\s+)?override(?:\s+to\s+api(?:\s+sync)?)?$/i.test(cleaned)
  ) {
    return { kind: "clear", reason, quietly };
  }

  // 3. Pause / hold / freeze clock
  if (
    /^(?:pause|hold|freeze)\s+(?:the\s+)?(?:(?:preseason|advance|current|week)\s+)?(?:deadline|clock)$/i.test(cleaned) ||
    /^override\s+pause(?:\s+(?:deadline|clock))?$/i.test(cleaned)
  ) {
    return { kind: "pause", reason, quietly };
  }

  // 4. Fresh reset / start clock / unpause / resume
  // 4a. unpause/resume and set deadline to <absolute>
  const unpauseSetMatch = cleaned.match(
    /^(?:unpause|resume|reset|start)(?:\s+(?:the\s+)?(?:advance\s+)?(?:clock|deadline))?\s+(?:and\s+)?(?:set|push|move)\s+(?:the\s+)?(?:advance\s+)?deadline\s+(?:to\s+)?(.+)$/i,
  );
  if (unpauseSetMatch) {
    const resolved = resolveEasternDeadline(unpauseSetMatch[1], now);
    if ("error" in resolved) return { kind: "error", message: resolved.error };
    return { kind: "reset", deadlineIso: resolved.iso, reason, quietly };
  }

  // 4b. reset deadline / start clock / resume clock / unpause [for] [N h|d]
  const resetClockMatch = cleaned.match(
    /^(?:reset|start|restart|resume|unpause)(?:\s+(?:the\s+)?(?:advance\s+)?(?:deadline|clock))?(?:\s+(?:for\s+|to\s+)?(.+))?$/i,
  );
  if (
    resetClockMatch &&
    /\b(?:reset|start|restart|resume|unpause)\b/i.test(cleaned) &&
    !/\boverride\b/i.test(cleaned)
  ) {
    const tail = resetClockMatch[1]?.trim();
    if (!tail) {
      return { kind: "reset", reason, quietly };
    }
    const hours = parseDurationHours(tail);
    if (hours !== undefined) {
      return { kind: "reset", resetHours: hours, reason, quietly };
    }
    // Maybe an absolute time like "unpause to tomorrow 8pm ET"
    const abs = resolveEasternDeadline(tail, now);
    if ("iso" in abs) {
      return { kind: "reset", deadlineIso: abs.iso, reason, quietly };
    }
    return { kind: "error", message: abs.error };
  }

  // 5. Combined week + deadline
  const combinedMatch = cleaned.match(
    /^(?:override|set|change|move)\s+(?:the\s+)?(?:current\s+)?week\s+(?:to\s+)?(.+?)\s+and\s+(?:(?:set|push|move|extend)\s+)?(?:the\s+)?(?:advance\s+)?deadline\s+(?:to\s+|by\s+)?(.+)$/i,
  );
  if (combinedMatch) {
    const [, weekRaw, deadlineRaw] = combinedMatch;
    const weekIdx = resolveWeekLabel(weekRaw);
    if (weekIdx === "ambiguous") {
      return { kind: "ambiguous", missing: ["week (use an exact in-game label such as Conference Championships or Bowl Week 1)"] };
    }
    if (weekIdx === undefined) {
      return { kind: "ambiguous", missing: ["week"] };
    }
    const dur = parseDurationHours(deadlineRaw);
    if (dur !== undefined) {
      return {
        kind: "week+deadline",
        weekIndex: weekIdx,
        deadline: { mode: "relative_extend", hours: dur, raw: deadlineRaw.trim() },
        reason,
        quietly,
      };
    }
    const abs = resolveEasternDeadline(deadlineRaw, now);
    if ("error" in abs) return { kind: "error", message: abs.error };
    return {
      kind: "week+deadline",
      weekIndex: weekIdx,
      deadline: { mode: "absolute", iso: abs.iso, raw: deadlineRaw.trim() },
      reason,
      quietly,
    };
  }

  // 6. Week-only override
  const weekOnlyMatch = cleaned.match(
    /^(?:override|set|change|move)\s+(?:the\s+)?(?:current\s+)?week\s+(?:to\s+)?(.+)$/i,
  );
  if (weekOnlyMatch) {
    const weekIdx = resolveWeekLabel(weekOnlyMatch[1]);
    if (weekIdx === "ambiguous") {
      return {
        kind: "ambiguous",
        missing: ["week (bare POST Wk N is ambiguous; use Conference Championships, Bowl Week 1-3, or National Championship)"],
      };
    }
    if (weekIdx === undefined) {
      return { kind: "ambiguous", missing: ["week"] };
    }
    return { kind: "week", weekIndex: weekIdx, reason, quietly };
  }

  // 7. Extend / push deadline by <duration>
  const extendMatch = cleaned.match(
    /^(?:extend|push|move|bump)\s+(?:the\s+)?(?:advance\s+)?(?:deadline|clock)(?:\s+(?:out|back))?\s+(?:by\s+)?(\d+(?:\.\d+)?\s*(?:h|hr|hrs|hour|hours|d|day|days))$/i,
  );
  if (extendMatch) {
    const hours = parseDurationHours(extendMatch[1]);
    if (hours === undefined) {
      return {
        kind: "error",
        message: `Invalid duration. Extensions must be between 1 hour and ${MAX_DEADLINE_HORIZON_DAYS} days.`,
      };
    }
    return {
      kind: "deadline",
      deadline: { mode: "relative_extend", hours, raw: extendMatch[1].trim() },
      reason,
      quietly,
    };
  }

  // 8. Set / push / move / override / advance deadline [to] <absolute>
  const setDeadlineMatch = cleaned.match(
    /^(?:override|set|change|move|push|extend|advance)\s+(?:the\s+)?(?:advance\s+)?deadline\s+(?:to\s+)?(.+)$/i,
  );
  if (setDeadlineMatch) {
    const target = setDeadlineMatch[1].trim();
    const abs = resolveEasternDeadline(target, now);
    if ("error" in abs) return { kind: "error", message: abs.error };
    return {
      kind: "deadline",
      deadline: { mode: "absolute", iso: abs.iso, raw: target },
      reason,
      quietly,
    };
  }

  // Intent gate matched, but deterministic rules couldn't parse a complete mutation.
  return { kind: "ambiguous", missing: ["intent or target value"] };
}

/**
 * Validate and re-resolve untrusted JSON output from the optional Grok fallback (§2.4).
 * Never executes; never returns a mutation from partial or unresolvable values.
 */
export function parseGrokOverrideJson(
  rawText: string,
  now: Date = new Date(),
  options?: { reason?: string; quietly?: boolean },
): ParsedCommissionerOverride | undefined {
  const jsonMatch = rawText.match(/\{[\s\S]*\}/);
  if (!jsonMatch) return undefined;

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonMatch[0]);
  } catch {
    return undefined;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return undefined;
  }
  const obj = parsed as Record<string, unknown>;
  const intent = typeof obj.intent === "string" ? obj.intent.trim().toLowerCase() : "";
  const weekLabel = typeof obj.weekLabel === "string" ? obj.weekLabel.trim() : null;
  const deadlineText = typeof obj.deadlineText === "string" ? obj.deadlineText.trim() : null;
  const relativeHours =
    typeof obj.relativeHours === "number" && Number.isFinite(obj.relativeHours) && obj.relativeHours > 0
      ? obj.relativeHours
      : null;
  const resetHours =
    typeof obj.resetHours === "number" && Number.isFinite(obj.resetHours) && obj.resetHours > 0
      ? obj.resetHours
      : null;

  const reason = options?.reason;
  const quietly = options?.quietly;

  switch (intent) {
    case "status":
      return { kind: "status" };
    case "clear":
      return { kind: "clear", reason, quietly };
    case "pause":
      return { kind: "pause", reason, quietly };
    case "reset": {
      if (deadlineText) {
        const abs = resolveEasternDeadline(deadlineText, now);
        if ("error" in abs) return undefined;
        return { kind: "reset", deadlineIso: abs.iso, reason, quietly };
      }
      if (resetHours !== null) {
        if (resetHours > MAX_DEADLINE_HORIZON_DAYS * 24) return undefined;
        return { kind: "reset", resetHours, reason, quietly };
      }
      return { kind: "reset", reason, quietly };
    }
    case "week": {
      if (!weekLabel) return undefined;
      const idx = resolveWeekLabel(weekLabel);
      if (typeof idx !== "number") return undefined;
      return { kind: "week", weekIndex: idx, reason, quietly };
    }
    case "deadline": {
      if (relativeHours !== null) {
        if (relativeHours > MAX_DEADLINE_HORIZON_DAYS * 24) return undefined;
        return {
          kind: "deadline",
          deadline: { mode: "relative_extend", hours: relativeHours, raw: `${relativeHours}h` },
          reason,
          quietly,
        };
      }
      if (!deadlineText) return undefined;
      const abs = resolveEasternDeadline(deadlineText, now);
      if ("error" in abs) return undefined;
      return {
        kind: "deadline",
        deadline: { mode: "absolute", iso: abs.iso, raw: deadlineText },
        reason,
        quietly,
      };
    }
    case "week+deadline": {
      if (!weekLabel) return undefined;
      const idx = resolveWeekLabel(weekLabel);
      if (typeof idx !== "number") return undefined;
      if (relativeHours !== null) {
        if (relativeHours > MAX_DEADLINE_HORIZON_DAYS * 24) return undefined;
        return {
          kind: "week+deadline",
          weekIndex: idx,
          deadline: { mode: "relative_extend", hours: relativeHours, raw: `${relativeHours}h` },
          reason,
          quietly,
        };
      }
      if (!deadlineText) return undefined;
      const abs = resolveEasternDeadline(deadlineText, now);
      if ("error" in abs) return undefined;
      return {
        kind: "week+deadline",
        weekIndex: idx,
        deadline: { mode: "absolute", iso: abs.iso, raw: deadlineText },
        reason,
        quietly,
      };
    }
    default:
      return undefined;
  }
}
