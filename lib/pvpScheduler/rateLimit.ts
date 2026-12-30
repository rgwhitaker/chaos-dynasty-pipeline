const windows = new Map<string, number[]>();
export const RATE_WINDOW_MS = 10 * 60 * 1000;

export function consumeRateLimit(key: string, limit: number, nowMs = Date.now()): boolean {
  const recent = (windows.get(key) ?? []).filter((t) => nowMs - t < RATE_WINDOW_MS);
  if (recent.length >= limit) {
    windows.set(key, recent);
    return false;
  }
  recent.push(nowMs);
  windows.set(key, recent);
  if (windows.size > 1000) {
    for (const [k, values] of windows) {
      if (!values.some((t) => nowMs - t < RATE_WINDOW_MS)) windows.delete(k);
    }
  }
  return true;
}

export function resetRateLimits(): void {
  windows.clear();
}
