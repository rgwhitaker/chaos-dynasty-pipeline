/*
 * In process cache for website data that only changes when the dynasty period
 * changes, the sync gate releases, or a Commissioner override or refresh runs.
 * Entries are keyed by name, period key and a generation counter kept on
 * globalThis, so the bot running inside the Next.js server process can clear
 * them by bumping the counter. Ready counts, declarations and deadlines are
 * never stored here.
 */

interface PeriodCacheEntry {
  periodKey: string;
  generation: number;
  value: unknown;
}

interface PeriodCacheState {
  generation: number;
  entries: Map<string, PeriodCacheEntry>;
  lastGood: Map<string, { periodKey: string; value: unknown }>;
}

const globalForPeriodCache = globalThis as typeof globalThis & {
  chaosPeriodCache?: PeriodCacheState;
};

function state(): PeriodCacheState {
  if (!globalForPeriodCache.chaosPeriodCache) {
    globalForPeriodCache.chaosPeriodCache = {
      generation: 0,
      entries: new Map(),
      lastGood: new Map(),
    };
  }
  return globalForPeriodCache.chaosPeriodCache;
}

export function getPeriodCacheGeneration(): number {
  return state().generation;
}

/** Clears every cached entry. Safe to call from background jobs. */
export function bumpPeriodCacheGeneration(reason: string): void {
  const s = state();
  s.generation += 1;
  s.entries.clear();
  void reason;
}

export interface PeriodCacheResult<T> {
  value: T;
  /** True when the live load failed and the last good value for this period was served. */
  stale: boolean;
}

export class PeriodCacheMissError extends Error {}

/**
 * Returns the cached value for name and period key at the current generation,
 * or loads it. When periodKey is missing the loader runs uncached.
 * If the loader throws, or reports failure through failed(), the last good
 * value stored for the same name and period key is returned and marked stale.
 * With no last good value the error is rethrown, or the failed value returned.
 */
export async function getOrLoad<T>(
  name: string,
  periodKey: string | undefined,
  loader: () => Promise<T>,
  failed?: (value: T) => boolean,
): Promise<PeriodCacheResult<T>> {
  const s = state();
  if (!periodKey) {
    return { value: await loader(), stale: false };
  }
  const generation = s.generation;
  const key = name + "|" + periodKey + "|" + generation;
  const hit = s.entries.get(key);
  if (hit) return { value: hit.value as T, stale: false };

  const goodKey = name + "|" + periodKey;
  let value: T;
  try {
    value = await loader();
  } catch (error) {
    const good = s.lastGood.get(goodKey);
    if (good) return { value: good.value as T, stale: true };
    throw error;
  }
  if (failed?.(value)) {
    const good = s.lastGood.get(goodKey);
    if (good) return { value: good.value as T, stale: true };
    return { value, stale: false };
  }
  if (s.generation === generation) {
    s.entries.set(key, { periodKey, generation, value });
    s.lastGood.set(goodKey, { periodKey, value });
  }
  return { value, stale: false };
}

/** Test helper. */
export function resetPeriodCacheForTests(): void {
  globalForPeriodCache.chaosPeriodCache = undefined;
}
