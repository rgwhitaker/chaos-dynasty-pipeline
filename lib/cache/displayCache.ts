import { getPeriodCacheGeneration } from "@/lib/website/periodCache";

interface Entry {
  value: unknown;
  expires: number;
}

interface DisplayCacheState {
  generation: number;
  entries: Map<string, Entry>;
  inflight: Map<string, Promise<unknown>>;
  hits: number;
  misses: number;
  blitzGeneration: number;
}

const g = globalThis as typeof globalThis & { chaosDisplayCache?: DisplayCacheState };

export const DISPLAY_CACHE_TTL_MS = 5 * 60_000;
const MAX_ENTRIES = 100;

export function displayCacheState(): DisplayCacheState {
  if (!g.chaosDisplayCache) {
    g.chaosDisplayCache = {
      generation: 0,
      entries: new Map(),
      inflight: new Map(),
      hits: 0,
      misses: 0,
      blitzGeneration: 0,
    };
  }
  return g.chaosDisplayCache;
}

export function invalidateDisplayCache(): void {
  const s = displayCacheState();
  s.generation += 1;
  s.entries.clear();
  s.inflight.clear();
}

/** Clears display reads and the Sportsbook episode candidates after a Blitz episode changes. */
export function invalidateBlitzEpisodes(): void {
  const s = displayCacheState();
  s.blitzGeneration += 1;
  invalidateDisplayCache();
}

export function displayCacheVersion(): string {
  return getPeriodCacheGeneration() + ":" + displayCacheState().generation;
}

function countCache(name: string, hit: boolean): void {
  const c = globalThis as typeof globalThis & {
    chaosEgressCacheCounts?: Map<string, { hits: number; misses: number }>;
  };
  if (!c.chaosEgressCacheCounts) c.chaosEgressCacheCounts = new Map();
  const row = c.chaosEgressCacheCounts.get(name) ?? { hits: 0, misses: 0 };
  if (hit) row.hits += 1;
  else row.misses += 1;
  c.chaosEgressCacheCounts.set(name, row);
}

export function recordCacheResult(name: string, hit: boolean): void {
  countCache(name, hit);
}

export async function cachedDisplayRead<T>(
  name: string,
  params: unknown,
  loader: () => Promise<T>,
): Promise<T> {
  const s = displayCacheState();
  const version = displayCacheVersion();
  const key = JSON.stringify([name, params, version]);
  const now = Date.now();
  const hit = s.entries.get(key);
  if (hit && hit.expires > now) {
    s.entries.delete(key);
    s.entries.set(key, hit);
    s.hits += 1;
    countCache("display", true);
    return hit.value as T;
  }
  if (hit) s.entries.delete(key);
  const pending = s.inflight.get(key);
  if (pending) {
    countCache("display", true);
    return (await pending) as T;
  }
  s.misses += 1;
  countCache("display", false);
  const promise = Promise.resolve()
    .then(loader)
    .then((value) => {
      if (displayCacheVersion() === version && s.inflight.get(key) === promise) {
        s.entries.set(key, { value, expires: Date.now() + DISPLAY_CACHE_TTL_MS });
        while (s.entries.size > MAX_ENTRIES) {
          const oldest = s.entries.keys().next().value;
          if (oldest === undefined) break;
          s.entries.delete(oldest);
        }
      }
      return value;
    })
    .finally(() => {
      if (s.inflight.get(key) === promise) s.inflight.delete(key);
    });
  s.inflight.set(key, promise);
  return promise;
}

export function resetDisplayCacheForTests(): void {
  const s = displayCacheState();
  s.generation += 1;
  s.blitzGeneration += 1;
  s.entries.clear();
  s.inflight.clear();
}
