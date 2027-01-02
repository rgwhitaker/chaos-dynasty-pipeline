export const HEAVY_SNAPSHOT_ENDPOINTS: readonly string[] = Object.freeze([
  "recruits",
  "rosters",
  "rosters-skills",
  "school-grades",
  "school-grades-playing-style",
  "school-grades-pro-potential",
]);

export interface RetentionPeriod {
  dynastyId: string;
  periodKey: string;
  seasonYear: number;
  weekIndex: number | null;
  capturedAt: string | null;
}

export interface RetentionRosterObject extends RetentionPeriod {
  id: number;
  storageBucket: string;
  storagePath: string;
  storedBytes: number;
}

export interface RetentionSnapshotRow extends RetentionPeriod {
  id: number;
  endpoint: string;
  scope: string;
  storedBytes: number;
}

function compareNewestFirst(a: RetentionPeriod, b: RetentionPeriod): number {
  if (a.seasonYear !== b.seasonYear) return b.seasonYear - a.seasonYear;
  const aw = a.weekIndex ?? -1;
  const bw = b.weekIndex ?? -1;
  if (aw !== bw) return bw - aw;
  const captured = String(b.capturedAt ?? "").localeCompare(String(a.capturedAt ?? ""));
  if (captured !== 0) return captured;
  return b.periodKey.localeCompare(a.periodKey);
}

function uniquePeriods(rows: readonly RetentionPeriod[]): RetentionPeriod[] {
  const seen = new Map<string, RetentionPeriod>();
  for (const row of rows) {
    const key = row.dynastyId + "|" + row.periodKey;
    const prev = seen.get(key);
    if (!prev || compareNewestFirst(row, prev) < 0) seen.set(key, row);
  }
  return [...seen.values()].sort(compareNewestFirst);
}

function seasonLastKeys(periods: readonly RetentionPeriod[]): Set<string> {
  const last = new Map<string, RetentionPeriod>();
  for (const period of periods) {
    const key = period.dynastyId + "|" + period.seasonYear;
    const prev = last.get(key);
    if (!prev || compareNewestFirst(period, prev) < 0) last.set(key, period);
  }
  return new Set([...last.values()].map((p) => p.dynastyId + "|" + p.periodKey));
}

/** Keep the newest 2 periods, plus the last period of each season. */
export function planRosterRetention(objects: readonly RetentionRosterObject[]): {
  keep: RetentionRosterObject[];
  prune: RetentionRosterObject[];
} {
  const periods = uniquePeriods(objects);
  const keepPeriods = new Set(periods.slice(0, 2).map((p) => p.dynastyId + "|" + p.periodKey));
  for (const key of seasonLastKeys(periods)) keepPeriods.add(key);
  const keep: RetentionRosterObject[] = [];
  const prune: RetentionRosterObject[] = [];
  for (const object of objects) {
    if (keepPeriods.has(object.dynastyId + "|" + object.periodKey)) keep.push(object);
    else prune.push(object);
  }
  return { keep, prune };
}

/** For periods older than the newest 3, except each season's last period, prune only heavy endpoints. */
export function planSnapshotThinning(rows: readonly RetentionSnapshotRow[]): {
  keep: RetentionSnapshotRow[];
  prune: RetentionSnapshotRow[];
} {
  const periods = uniquePeriods(rows);
  const protectedPeriods = new Set(periods.slice(0, 3).map((p) => p.dynastyId + "|" + p.periodKey));
  for (const key of seasonLastKeys(periods)) protectedPeriods.add(key);
  const heavy = new Set(HEAVY_SNAPSHOT_ENDPOINTS);
  const keep: RetentionSnapshotRow[] = [];
  const prune: RetentionSnapshotRow[] = [];
  for (const row of rows) {
    const old = !protectedPeriods.has(row.dynastyId + "|" + row.periodKey);
    if (old && heavy.has(row.endpoint)) prune.push(row);
    else keep.push(row);
  }
  return { keep, prune };
}

export interface RetentionLogger {
  warn?: (message: string) => void;
}

export async function pruneFullRosterStorage(input: {
  dynastyId: string;
  listObjects: (dynastyId: string) => Promise<RetentionRosterObject[]>;
  deleteObject: (bucket: string, path: string) => Promise<void>;
  deleteIndexRow: (id: number) => Promise<void>;
  logger?: RetentionLogger;
}): Promise<{ deleted: number; failed: boolean }> {
  try {
    const objects = await input.listObjects(input.dynastyId);
    const plan = planRosterRetention(objects);
    let deleted = 0;
    for (const object of plan.prune) {
      await input.deleteObject(object.storageBucket, object.storagePath);
      await input.deleteIndexRow(object.id);
      deleted += 1;
    }
    return { deleted, failed: false };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    input.logger?.warn?.("Full roster storage prune failed: " + detail);
    return { deleted: 0, failed: true };
  }
}

export async function pruneHeavyPeriodSnapshots(input: {
  dynastyId: string;
  listRows: (dynastyId: string) => Promise<RetentionSnapshotRow[]>;
  deleteRows: (ids: number[]) => Promise<void>;
  logger?: RetentionLogger;
}): Promise<{ deleted: number; failed: boolean }> {
  try {
    const rows = await input.listRows(input.dynastyId);
    const plan = planSnapshotThinning(rows);
    if (plan.prune.length > 0) await input.deleteRows(plan.prune.map((row) => row.id));
    return { deleted: plan.prune.length, failed: false };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    input.logger?.warn?.("Period snapshot prune failed: " + detail);
    return { deleted: 0, failed: true };
  }
}
