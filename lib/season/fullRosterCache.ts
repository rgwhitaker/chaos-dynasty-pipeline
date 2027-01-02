import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { recordCacheResult } from "@/lib/cache/displayCache";

export interface FullRosterClient {
  storage: {
    from(bucket: string): {
      download(path: string): Promise<{ data: Blob | null; error?: unknown }>;
    };
  };
}

export interface FullRosterKey {
  bucket: string;
  path: string;
  periodKey: string | null;
  sha256: string | null;
}

interface RosterCacheState {
  sequence: number;
  current: { key: string; sequence: number; players: unknown[] } | null;
  inflight: Map<string, Promise<unknown[] | null>>;
}

const g = globalThis as typeof globalThis & { chaosFullRosterCache?: RosterCacheState };

function state(): RosterCacheState {
  if (!g.chaosFullRosterCache) {
    g.chaosFullRosterCache = { sequence: 0, current: null, inflight: new Map() };
  }
  return g.chaosFullRosterCache;
}

/** Returns one shared read only roster per storage object version. Null means the download returned no file. */
export async function readFullRoster<T>(client: FullRosterClient, input: FullRosterKey): Promise<T[] | null> {
  const s = state();
  const key = JSON.stringify([input.bucket, input.path, input.periodKey, input.sha256]);
  if (s.current?.key === key) {
    recordCacheResult("roster", true);
    return s.current.players as T[];
  }
  const pending = s.inflight.get(key);
  if (pending) {
    recordCacheResult("roster", true);
    return (await pending) as T[] | null;
  }
  recordCacheResult("roster", false);
  s.sequence += 1;
  const sequence = s.sequence;
  const promise = (async () => {
    const { data: blob, error } = await client.storage.from(input.bucket).download(input.path);
    if (error || !blob) return null;
    const raw = gunzipSync(Buffer.from(await blob.arrayBuffer()));
    if (input.sha256) {
      const actual = createHash("sha256").update(raw).digest("hex");
      if (actual !== input.sha256.toLowerCase()) {
        throw new Error("Full roster content hash does not match its index.");
      }
    }
    const parsed = JSON.parse(raw.toString("utf8")) as unknown;
    const players: unknown[] = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === "object" && Array.isArray((parsed as { data?: unknown }).data)
        ? ((parsed as { data: unknown[] }).data)
        : [];
    Object.freeze(players);
    if (!s.current || s.current.sequence < sequence) {
      s.current = { key, sequence, players };
    }
    return players;
  })().finally(() => {
    if (s.inflight.get(key) === promise) s.inflight.delete(key);
  });
  s.inflight.set(key, promise);
  return (await promise) as T[] | null;
}

export function resetFullRosterCacheForTests(): void {
  g.chaosFullRosterCache = undefined;
}
