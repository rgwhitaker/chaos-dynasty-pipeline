/* DST-safe America/New_York waking-hours math and deterministic organic drop planner (DBM-35 Section 3.4). */

export type OrganicDropKind = "blitz_episode" | "blitz_xpost" | "record_book_alert" | "marquee";

export interface PlannedDropSlot {
  kind: OrganicDropKind;
  slot: number;
  scheduledFor: Date | null;
  skipReason?: "no_feasible_window";
}

export interface PlanOrganicDropsInput {
  dynastyId: string;
  periodKey: string;
  /** Gate opened_at (T+0). */
  openedAt: Date;
  /** Current clock (usually equals openedAt; later during degraded recovery). */
  now?: Date;
  /** Advance deadline if known. */
  deadline?: Date | null;
  includeBlitzEpisode: boolean;
  highlightKinds: readonly ("blitz_xpost" | "record_book_alert")[];
}

export const WAKING_START_MINUTE_ET = 9 * 60; // 9:00 AM ET
export const WAKING_END_MINUTE_ET = 22 * 60 + 30; // 10:30 PM ET
export const BLITZ_WINDOW_MIN_MS = 6 * 3600_000;
export const BLITZ_WINDOW_MAX_MS = 28 * 3600_000;
export const HIGHLIGHT_WINDOW_MIN_MS = 3 * 3600_000;
export const HIGHLIGHT_WINDOW_MAX_MS = 48 * 3600_000;
export const MIN_DROP_GAP_MS = 6 * 3600_000;
export const TARGET_DROP_GAP_MS = 8 * 3600_000;
export const MIN_GAP_FROM_T0_MS = 3 * 3600_000;
export const MIN_GAP_FROM_BLITZ_MS = 3 * 3600_000;
export const BLITZ_DEADLINE_BUFFER_MS = 4 * 3600_000;
export const HIGHLIGHT_DEADLINE_BUFFER_MS = 2 * 3600_000;

const ET_FORMATTER = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

export interface EtDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

export function getEtParts(date: Date): EtDateParts {
  const parts = ET_FORMATTER.formatToParts(date);
  const map = new Map(parts.map((p) => [p.type, p.value]));
  return {
    year: Number(map.get("year")),
    month: Number(map.get("month")),
    day: Number(map.get("day")),
    hour: Number(map.get("hour")) % 24,
    minute: Number(map.get("minute")),
    second: Number(map.get("second")),
  };
}

export function isWithinEtWakingHours(date: Date): boolean {
  const p = getEtParts(date);
  const minuteOfDay = p.hour * 60 + p.minute + p.second / 60;
  return minuteOfDay >= WAKING_START_MINUTE_ET && minuteOfDay <= WAKING_END_MINUTE_ET;
}

/**
 * Convert an America/New_York civil date + hour/minute into a UTC epoch ms, DST-safe.
 */
export function etWallTimeToUtcMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
): number {
  const targetUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  let guess = targetUtc + 5 * 3600_000; // Start with EST (+5h)
  for (let i = 0; i < 4; i++) {
    const p = getEtParts(new Date(guess));
    const observedUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second, 0);
    const diff = targetUtc - observedUtc;
    if (diff === 0) return guess;
    guess += diff;
  }
  return guess;
}

function addCalendarDay(year: number, month: number, day: number): { year: number; month: number; day: number } {
  const d = new Date(Date.UTC(year, month - 1, day + 1, 12, 0, 0));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

export interface TimeInterval {
  startMs: number;
  endMs: number;
}

/**
 * Intersect [windowStartMs, windowEndMs] with America/New_York waking hours (9:00 AM to 10:30 PM ET).
 */
export function intersectWithEtWakingHours(
  windowStartMs: number,
  windowEndMs: number,
): TimeInterval[] {
  if (windowEndMs < windowStartMs) return [];
  const startParts = getEtParts(new Date(windowStartMs));
  const endParts = getEtParts(new Date(windowEndMs));
  const intervals: TimeInterval[] = [];

  let cur = { year: startParts.year, month: startParts.month, day: startParts.day };
  for (let guard = 0; guard < 10; guard++) {
    const wakeStart = etWallTimeToUtcMs(cur.year, cur.month, cur.day, 9, 0);
    const wakeEnd = etWallTimeToUtcMs(cur.year, cur.month, cur.day, 22, 30);
    const s = Math.max(windowStartMs, wakeStart);
    const e = Math.min(windowEndMs, wakeEnd);
    if (e >= s) {
      intervals.push({ startMs: s, endMs: e });
    }
    if (
      cur.year > endParts.year ||
      (cur.year === endParts.year && cur.month > endParts.month) ||
      (cur.year === endParts.year && cur.month === endParts.month && cur.day >= endParts.day)
    ) {
      break;
    }
    cur = addCalendarDay(cur.year, cur.month, cur.day);
  }
  return intervals;
}

/** FNV-1a 32-bit hash for deterministic per-slot seeding. */
export function fnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Mulberry32 deterministic PRNG returning values in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sampleUniformFromIntervals(intervals: readonly TimeInterval[], rand: () => number): number | null {
  const total = intervals.reduce((acc, iv) => acc + Math.max(0, iv.endMs - iv.startMs), 0);
  if (intervals.length === 0) return null;
  if (total === 0) return intervals[0].startMs;
  let offset = rand() * total;
  for (const iv of intervals) {
    const span = iv.endMs - iv.startMs;
    if (offset <= span) {
      return Math.round(iv.startMs + offset);
    }
    offset -= span;
  }
  return intervals[intervals.length - 1].endMs;
}

function respectsGaps(
  candidateMs: number,
  t0Ms: number,
  blitzMs: number | null,
  existingDropsMs: readonly number[],
  minPairGapMs: number,
): boolean {
  if (Math.abs(candidateMs - t0Ms) < MIN_GAP_FROM_T0_MS) return false;
  if (blitzMs !== null && Math.abs(candidateMs - blitzMs) < MIN_GAP_FROM_BLITZ_MS) return false;
  for (const other of existingDropsMs) {
    if (Math.abs(candidateMs - other) < minPairGapMs) return false;
  }
  return true;
}

function findFarthestFeasiblePoint(
  intervals: readonly TimeInterval[],
  t0Ms: number,
  blitzMs: number | null,
  existingDropsMs: readonly number[],
  minPairGapMs: number,
): number | null {
  let bestMs: number | null = null;
  let bestDist = -1;
  const stepMs = 15 * 60_000;
  for (const iv of intervals) {
    for (let t = iv.startMs; t <= iv.endMs; t += stepMs) {
      if (!respectsGaps(t, t0Ms, blitzMs, existingDropsMs, minPairGapMs)) continue;
      const dist = existingDropsMs.length === 0
        ? Math.abs(t - t0Ms)
        : Math.min(...existingDropsMs.map((d) => Math.abs(t - d)));
      if (dist > bestDist) {
        bestDist = dist;
        bestMs = t;
      }
    }
    if (respectsGaps(iv.endMs, t0Ms, blitzMs, existingDropsMs, minPairGapMs)) {
      const dist = existingDropsMs.length === 0
        ? Math.abs(iv.endMs - t0Ms)
        : Math.min(...existingDropsMs.map((d) => Math.abs(iv.endMs - d)));
      if (dist > bestDist) {
        bestDist = dist;
        bestMs = iv.endMs;
      }
    }
  }
  return bestMs;
}

export function planOrganicDrops(input: PlanOrganicDropsInput): PlannedDropSlot[] {
  const t0Ms = input.openedAt.getTime();
  const nowMs = (input.now ?? input.openedAt).getTime();
  const deadlineMs = input.deadline ? input.deadline.getTime() : null;
  const results: PlannedDropSlot[] = [];
  const placedMs: number[] = [];
  let blitzMs: number | null = null;

  /* 1. Plan Blitz Room episode first */
  if (input.includeBlitzEpisode) {
    const startMs = Math.max(t0Ms + BLITZ_WINDOW_MIN_MS, nowMs);
    const rawEnd = t0Ms + BLITZ_WINDOW_MAX_MS;
    const endMs = deadlineMs !== null ? Math.min(rawEnd, deadlineMs - BLITZ_DEADLINE_BUFFER_MS) : rawEnd;
    const intervals = intersectWithEtWakingHours(startMs, endMs);
    const seed = fnv1a32(`${input.dynastyId}:${input.periodKey}:blitz_episode:0`);
    const rand = mulberry32(seed);
    const picked = sampleUniformFromIntervals(intervals, rand);
    if (picked === null) {
      results.push({ kind: "blitz_episode", slot: 0, scheduledFor: null, skipReason: "no_feasible_window" });
    } else {
      blitzMs = picked;
      placedMs.push(picked);
      results.push({ kind: "blitz_episode", slot: 0, scheduledFor: new Date(picked) });
    }
  }

  /* 2. Plan highlight drops (blitz_xpost / record_book_alert) */
  const slotCounters = new Map<string, number>();
  for (const kind of input.highlightKinds) {
    const slot = slotCounters.get(kind) ?? 0;
    slotCounters.set(kind, slot + 1);

    const startMs = Math.max(t0Ms + HIGHLIGHT_WINDOW_MIN_MS, nowMs);
    const rawEnd = t0Ms + HIGHLIGHT_WINDOW_MAX_MS;
    const endMs = deadlineMs !== null ? Math.min(rawEnd, deadlineMs - HIGHLIGHT_DEADLINE_BUFFER_MS) : rawEnd;
    const intervals = intersectWithEtWakingHours(startMs, endMs);

    const seed = fnv1a32(`${input.dynastyId}:${input.periodKey}:${kind}:${slot}`);
    const rand = mulberry32(seed);

    let chosen: number | null = null;
    /* Try 8h target gap first, then relax to 6h floor */
    for (const gapMs of [TARGET_DROP_GAP_MS, MIN_DROP_GAP_MS]) {
      for (let attempt = 0; attempt < 50; attempt++) {
        const candidate = sampleUniformFromIntervals(intervals, rand);
        if (candidate !== null && respectsGaps(candidate, t0Ms, blitzMs, placedMs, gapMs)) {
          chosen = candidate;
          break;
        }
      }
      if (chosen !== null) break;
    }

    if (chosen === null) {
      chosen = findFarthestFeasiblePoint(intervals, t0Ms, blitzMs, placedMs, MIN_DROP_GAP_MS);
    }

    if (chosen === null) {
      results.push({ kind, slot, scheduledFor: null, skipReason: "no_feasible_window" });
    } else {
      placedMs.push(chosen);
      results.push({ kind, slot, scheduledFor: new Date(chosen) });
    }
  }

  return results;
}
