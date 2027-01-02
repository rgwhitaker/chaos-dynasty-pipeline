import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { recordCacheResult } from "@/lib/cache/displayCache";

export const BLITZ_AUDIO_CACHE_MAX_BYTES = 30 * 1000 * 1000;

interface AudioEntry {
  path: string;
  buffer: Buffer;
  etag: string;
}
export interface AudioCacheState {
  entries: Map<string, AudioEntry>;
  inflight: Map<string, Promise<AudioEntry>>;
  bytes: number;
}
const g = globalThis as typeof globalThis & { chaosBlitzAudioCache?: AudioCacheState };

export function blitzAudioCache(): AudioCacheState {
  if (!g.chaosBlitzAudioCache) {
    g.chaosBlitzAudioCache = { entries: new Map(), inflight: new Map(), bytes: 0 };
  }
  return g.chaosBlitzAudioCache;
}

function remove(s: AudioCacheState, key: string): void {
  const old = s.entries.get(key);
  if (old) {
    s.bytes -= old.buffer.length;
    s.entries.delete(key);
  }
}

async function loadAudio(client: SupabaseClient, bucket: string, path: string, key: string): Promise<AudioEntry> {
  const s = blitzAudioCache();
  const cached = s.entries.get(key);
  if (cached) {
    recordCacheResult("blitzAudio", true);
    s.entries.delete(key);
    s.entries.set(key, cached);
    return cached;
  }
  const pending = s.inflight.get(key);
  if (pending) {
    recordCacheResult("blitzAudio", true);
    return pending;
  }
  recordCacheResult("blitzAudio", false);
  const current: { promise?: Promise<AudioEntry> } = {};
  const promise = (async () => {
    const { data, error } = await client.storage.from(bucket).download(path);
    if (error || !data) throw new Error("Blitz audio download failed");
    const buffer = Buffer.from(await data.arrayBuffer());
    const etag = '"' + createHash("sha256").update(buffer).digest("hex") + '"';
    const entry = { path, buffer, etag };
    if (s.inflight.get(key) === current.promise && buffer.length <= BLITZ_AUDIO_CACHE_MAX_BYTES) {
      remove(s, key);
      while (s.bytes + buffer.length > BLITZ_AUDIO_CACHE_MAX_BYTES && s.entries.size > 0) {
        const oldest = s.entries.keys().next().value;
        if (oldest === undefined) break;
        remove(s, oldest);
      }
      s.entries.set(key, entry);
      s.bytes += buffer.length;
    }
    return entry;
  })().finally(() => {
    if (s.inflight.get(key) === current.promise) s.inflight.delete(key);
  });
  current.promise = promise;
  s.inflight.set(key, promise);
  return promise;
}

function matchesEtag(header: string, etag: string): boolean {
  if (header.trim() === "*") return true;
  return header.split(",").some((part) => {
    const value = part.trim();
    return (value.startsWith("W/") ? value.slice(2) : value) === etag;
  });
}

export function parseAudioRange(header: string, size: number): { start: number; end: number } | null {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match || size <= 0) return null;
  const [, first, last] = match;
  if (!first && !last) return null;
  if (!first) {
    const suffix = Number(last);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return null;
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(first);
  if (!Number.isSafeInteger(start) || start >= size) return null;
  if (!last) return { start, end: size - 1 };
  const end = Number(last);
  if (!Number.isSafeInteger(end) || end < start) return null;
  return { start, end: Math.min(end, size - 1) };
}

function failure(status: number): Response {
  return new Response(status === 404 ? "Audio not found" : "Audio temporarily unavailable", {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function serveBlitzAudio(client: SupabaseClient, request: Request, id: string): Promise<Response> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return failure(404);
  }
  const { data, error } = await client
    .from("dynasty_blitz_episodes")
    .select("id, status, is_dry_run, storage_path, audio_bytes")
    .eq("id", id)
    .maybeSingle();
  if (error) return failure(503);
  const row = data as Record<string, unknown> | null;
  if (!row || row.status !== "delivered" || row.is_dry_run !== false || !row.storage_path) {
    return failure(404);
  }
  const bucket = process.env.BLITZ_STORAGE_BUCKET?.trim() || "chaos-blitz-room-episodes";
  const path = String(row.storage_path);
  const knownBytes =
    row.audio_bytes !== null && row.audio_bytes !== undefined && Number.isSafeInteger(Number(row.audio_bytes)) && Number(row.audio_bytes) >= 0
      ? Number(row.audio_bytes)
      : null;
  const key = JSON.stringify([bucket, path, knownBytes]);
  const head = request.method === "HEAD";
  const headers = new Headers({
    "Content-Type": "audio/mpeg",
    "Accept-Ranges": "bytes",
    "Cache-Control": "public, max-age=3600, must-revalidate",
  });

  const s = blitzAudioCache();
  if (head && !s.entries.has(key) && knownBytes !== null) {
    headers.set("Content-Length", String(knownBytes));
    return new Response(null, { status: 200, headers });
  }

  let entry: AudioEntry;
  try {
    entry = await loadAudio(client, bucket, path, key);
  } catch {
    return failure(503);
  }
  const size = entry.buffer.length;
  headers.set("ETag", entry.etag);
  const ifNoneMatch = request.headers.get("if-none-match");
  if (ifNoneMatch && matchesEtag(ifNoneMatch, entry.etag)) {
    return new Response(null, { status: 304, headers });
  }

  let rangeHeader = head ? null : request.headers.get("range");
  const ifRange = request.headers.get("if-range");
  if (rangeHeader && ifRange && ifRange !== entry.etag) rangeHeader = null;
  if (rangeHeader) {
    const range = parseAudioRange(rangeHeader, size);
    if (!range) {
      headers.set("Content-Range", "bytes */" + size);
      headers.set("Content-Length", "0");
      return new Response(null, { status: 416, headers });
    }
    headers.set("Content-Range", "bytes " + range.start + "-" + range.end + "/" + size);
    headers.set("Content-Length", String(range.end - range.start + 1));
    return new Response(new Uint8Array(entry.buffer.subarray(range.start, range.end + 1)), {
      status: 206,
      headers,
    });
  }
  headers.set("Content-Length", String(size));
  return new Response(head ? null : new Uint8Array(entry.buffer), { status: 200, headers });
}
