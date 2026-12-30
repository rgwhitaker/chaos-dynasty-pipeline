import {
  blockStartIso,
  getCalendarDayInTimeZone,
  LEAGUE_CALENDAR_TIME_ZONE,
  MAX_GRID_BLOCKS,
  nextCalendarDay,
} from "./time";

const ZERO = BigInt(0);
const ONE = BigInt(1);
export const MAX_AVAILABILITY_MASK = (ONE << BigInt(48)) - ONE;

export function toMask(value: number | string | bigint | null | undefined): bigint {
  if (value === null || value === undefined) return ZERO;
  return BigInt(value);
}

export function maskFromIndexes(indexes: readonly number[]): bigint {
  let mask = ZERO;
  for (const index of indexes) {
    if (!Number.isInteger(index) || index < 0 || index >= MAX_GRID_BLOCKS) {
      throw new Error("Block index is out of range.");
    }
    mask |= ONE << BigInt(index);
  }
  return mask;
}

export function indexesFromMask(mask: bigint): number[] {
  const result: number[] = [];
  for (let i = 0; i < MAX_GRID_BLOCKS; i++) {
    if ((mask & (ONE << BigInt(i))) !== ZERO) result.push(i);
  }
  return result;
}

export interface MatchResult {
  outcome: "scheduled" | "no_overlap";
  primaryIndex: number | null;
  backupIndex: number | null;
  nearMisses: NearMiss[];
}

export interface NearMiss {
  homeIndex: number;
  awayIndex: number;
  gapMinutes: number;
  meetIndex: number;
}

export interface StoredNearMiss {
  a: string;
  b: string;
  gapMinutes: number;
  aSide: "home";
}

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;

export function validateSubmission(
  blocks: unknown,
  openBlocks: ReadonlyArray<{ index: number; startIso: string }>,
): { ok: true; indexes: number[]; mask: bigint } | { ok: false; error: string } {
  if (!Array.isArray(blocks)) return { ok: false, error: "Blocks must be a list of start times." };
  if (blocks.length > MAX_GRID_BLOCKS) return { ok: false, error: "You can select at most 48 blocks." };
  const allowed = new Map(openBlocks.map((b) => [Date.parse(b.startIso), b.index]));
  const selected = new Set<number>();
  for (const block of blocks) {
    if (typeof block !== "string" || !ISO_INSTANT.test(block)) {
      return { ok: false, error: "Each block must be a valid UTC start time." };
    }
    const ms = Date.parse(block);
    if (!Number.isFinite(ms)) return { ok: false, error: "A selected block is not a valid time." };
    const index = allowed.get(ms);
    if (index === undefined) {
      return { ok: false, error: "A selected block is not open: " + block + ". Refresh the grid and try again." };
    }
    selected.add(index);
  }
  const indexes = [...selected].sort((a, b) => a - b);
  return { ok: true, indexes, mask: maskFromIndexes(indexes) };
}

export function matchAvailability(input: {
  gridStartIso: string;
  homeMask: bigint;
  awayMask: bigint;
  openIndexes: readonly number[];
}): MatchResult {
  const open = maskFromIndexes(input.openIndexes);
  const home = input.homeMask & open;
  const away = input.awayMask & open;
  const common = indexesFromMask(home & away);
  if (common.length > 0) {
    const primaryIndex = common[0];
    const primaryDay = getCalendarDayInTimeZone(
      blockStartIso(input.gridStartIso, primaryIndex),
      LEAGUE_CALENDAR_TIME_ZONE,
    );
    const nextDay = nextCalendarDay(primaryDay);
    const backup = common.find(
      (i) => getCalendarDayInTimeZone(blockStartIso(input.gridStartIso, i), LEAGUE_CALENDAR_TIME_ZONE) === nextDay,
    );
    return { outcome: "scheduled", primaryIndex, backupIndex: backup ?? null, nearMisses: [] };
  }

  const homeIndexes = indexesFromMask(home);
  const awayIndexes = indexesFromMask(away);
  const pairs: NearMiss[] = [];
  for (const homeIndex of homeIndexes) {
    for (const awayIndex of awayIndexes) {
      pairs.push({
        homeIndex,
        awayIndex,
        gapMinutes: Math.abs(homeIndex - awayIndex) * 60,
        meetIndex: Math.max(homeIndex, awayIndex),
      });
    }
  }
  pairs.sort(
    (a, b) =>
      a.gapMinutes - b.gapMinutes ||
      a.meetIndex - b.meetIndex ||
      a.homeIndex - b.homeIndex ||
      a.awayIndex - b.awayIndex,
  );

  const kept: NearMiss[] = [];
  const usedHome = new Set<number>();
  const usedAway = new Set<number>();
  for (const pair of pairs) {
    if (usedHome.has(pair.homeIndex) || usedAway.has(pair.awayIndex)) continue;
    kept.push(pair);
    usedHome.add(pair.homeIndex);
    usedAway.add(pair.awayIndex);
    if (kept.length === 3) break;
  }
  if (kept.length < 2) {
    for (const pair of pairs) {
      if (kept.includes(pair)) continue;
      kept.push(pair);
      if (kept.length === 2) break;
    }
  }
  return { outcome: "no_overlap", primaryIndex: null, backupIndex: null, nearMisses: kept };
}

export function storeNearMisses(gridStartIso: string, misses: readonly NearMiss[]): StoredNearMiss[] {
  return misses.map((m) => ({
    a: blockStartIso(gridStartIso, m.homeIndex),
    b: blockStartIso(gridStartIso, m.awayIndex),
    gapMinutes: m.gapMinutes,
    aSide: "home",
  }));
}
