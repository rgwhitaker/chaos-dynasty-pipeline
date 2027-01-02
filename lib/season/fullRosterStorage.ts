import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import type { SupabaseClient } from "@supabase/supabase-js";
import { countPayloadItems, type DynastyEndpointFetcher } from "@/lib/season/periodSnapshots";

export const FULL_ROSTER_STORAGE_BUCKET = "dynasty-period-snapshots";
export const FULL_ROSTER_STORAGE_GUARD_BYTES = 850 * 1024 * 1024;
export const FULL_ROSTER_ENDPOINT = "rosters";
export const FULL_ROSTER_SCOPE = "all";

export function buildFullRosterStoragePath(dynastyId: string, seasonYear: number, periodKey: string): string {
  const safePeriod = periodKey.replace(/[^A-Za-z0-9:_-]/g, "_");
  return `${dynastyId}/${seasonYear}/${safePeriod}/rosters-all.json.gz`;
}

export interface FullRosterStorageIndexRow {
  dynastyId: string;
  periodKey: string;
  storageBucket: string;
  storagePath: string;
  itemCount: number;
  rawBytes: number;
  storedBytes: number;
  contentSha256: string;
}

export interface InsertFullRosterStorageIndexInput extends FullRosterStorageIndexRow {
  leagueId: number;
  seasonYear: number;
  weekIndex: number | null;
  apiPeriodId: number | null;
}

export interface FullRosterStorageIndexStore {
  getIndexRow(dynastyId: string, periodKey: string): Promise<FullRosterStorageIndexRow | null>;
  insertIndexRow(input: InsertFullRosterStorageIndexInput): Promise<boolean>;
  sumStoredBytes(bucket: string): Promise<number>;
}

export interface FullRosterObjectStorage {
  objectExists(bucket: string, path: string): Promise<boolean>;
  /** Upload without overwriting. Returns false when the object already exists. */
  uploadGzip(bucket: string, path: string, body: Buffer): Promise<boolean>;
}

function mapIndexRow(row: Record<string, unknown>): FullRosterStorageIndexRow {
  return {
    dynastyId: String(row.dynasty_id),
    periodKey: String(row.period_key),
    storageBucket: String(row.storage_bucket),
    storagePath: String(row.storage_path),
    itemCount: Number(row.item_count ?? 0),
    rawBytes: Number(row.raw_bytes ?? 0),
    storedBytes: Number(row.stored_bytes ?? 0),
    contentSha256: String(row.content_sha256 ?? ""),
  };
}

export class SupabaseFullRosterStorageIndexStore implements FullRosterStorageIndexStore {
  constructor(private readonly client: SupabaseClient) {}

  async getIndexRow(dynastyId: string, periodKey: string): Promise<FullRosterStorageIndexRow | null> {
    const { data, error } = await this.client
      .from("dynasty_period_storage_objects")
      .select("dynasty_id, period_key, storage_bucket, storage_path, item_count, raw_bytes, stored_bytes, content_sha256")
      .eq("dynasty_id", dynastyId)
      .eq("period_key", periodKey)
      .eq("endpoint", FULL_ROSTER_ENDPOINT)
      .eq("scope", FULL_ROSTER_SCOPE)
      .maybeSingle();
    if (error) throw new Error(`Failed to read full roster storage index: ${error.message}`);
    return data ? mapIndexRow(data as Record<string, unknown>) : null;
  }

  async insertIndexRow(input: InsertFullRosterStorageIndexInput): Promise<boolean> {
    const { data, error } = await this.client
      .from("dynasty_period_storage_objects")
      .upsert(
        {
          dynasty_id: input.dynastyId,
          league_id: input.leagueId,
          season_year: input.seasonYear,
          week_index: input.weekIndex,
          period_key: input.periodKey,
          api_period_id: input.apiPeriodId,
          endpoint: FULL_ROSTER_ENDPOINT,
          scope: FULL_ROSTER_SCOPE,
          storage_bucket: input.storageBucket,
          storage_path: input.storagePath,
          item_count: input.itemCount,
          raw_bytes: input.rawBytes,
          stored_bytes: input.storedBytes,
          content_sha256: input.contentSha256,
        },
        { onConflict: "dynasty_id,period_key,endpoint,scope", ignoreDuplicates: true },
      )
      .select("id");
    if (error) throw new Error(`Failed to insert full roster storage index: ${error.message}`);
    return Array.isArray(data) && data.length > 0;
  }

  async sumStoredBytes(bucket: string): Promise<number> {
    const { data, error } = await this.client
      .from("dynasty_period_storage_objects")
      .select("stored_bytes")
      .eq("storage_bucket", bucket);
    if (error) throw new Error(`Failed to sum full roster storage usage: ${error.message}`);
    return (data ?? []).reduce((sum, row) => sum + Number((row as Record<string, unknown>).stored_bytes ?? 0), 0);
  }
}

export class InMemoryFullRosterStorageIndexStore implements FullRosterStorageIndexStore {
  readonly rows: InsertFullRosterStorageIndexInput[] = [];

  async getIndexRow(dynastyId: string, periodKey: string): Promise<FullRosterStorageIndexRow | null> {
    return this.rows.find((r) => r.dynastyId === dynastyId && r.periodKey === periodKey) ?? null;
  }

  async insertIndexRow(input: InsertFullRosterStorageIndexInput): Promise<boolean> {
    if (this.rows.some((r) => r.dynastyId === input.dynastyId && r.periodKey === input.periodKey)) return false;
    this.rows.push({ ...input });
    return true;
  }

  async sumStoredBytes(bucket: string): Promise<number> {
    return this.rows.filter((r) => r.storageBucket === bucket).reduce((s, r) => s + r.storedBytes, 0);
  }
}

export function createSupabaseFullRosterObjectStorage(client: SupabaseClient): FullRosterObjectStorage {
  return {
    async objectExists(bucket, path) {
      const slash = path.lastIndexOf("/");
      const folder = slash >= 0 ? path.slice(0, slash) : "";
      const name = slash >= 0 ? path.slice(slash + 1) : path;
      const { data, error } = await client.storage.from(bucket).list(folder, { search: name, limit: 100 });
      if (error) throw new Error(`Failed to list storage folder ${folder}: ${error.message}`);
      return (data ?? []).some((o) => o.name === name);
    },
    async uploadGzip(bucket, path, body) {
      const { error } = await client.storage.from(bucket).upload(path, body, {
        contentType: "application/gzip",
        upsert: false,
      });
      if (!error) return true;
      const msg = (error.message ?? "").toLowerCase();
      const status = String((error as { statusCode?: string | number }).statusCode ?? "");
      if (status === "409" || msg.includes("already exists") || msg.includes("duplicate")) return false;
      throw new Error(`Storage upload failed for ${path}: ${error.message}`);
    },
  };
}

export type FullRosterArchiveStatus =
  | "uploaded"
  | "indexed_existing_object"
  | "skipped_indexed"
  | "skipped_guard"
  | "skipped_empty"
  | "failed";

export interface ArchiveFullRosterInput {
  dynastyId: string;
  leagueId: number;
  seasonYear: number;
  weekIndex: number | null;
  periodKey: string;
  apiPeriodId: number | null;
  indexStore: FullRosterStorageIndexStore;
  storage: FullRosterObjectStorage;
  fetchEndpoint: DynastyEndpointFetcher;
  bucket?: string;
  guardBytes?: number;
  logger?: { warn?: (message: string) => void };
  /** Runs after a new upload succeeds. Failures are logged and never block the archive. */
  afterUpload?: () => Promise<void>;
}

export interface ArchiveFullRosterResult {
  status: FullRosterArchiveStatus;
  storagePath: string;
  itemCount: number;
  rawBytes: number;
  storedBytes: number;
  bucketBytesBefore: number;
  error?: string;
}

/**
 * Save the full league roster (GET /rosters?scope=all, every CPU and user team) for one period
 * as a gzipped object in private Storage, and record a small index row.
 * Idempotent on (dynasty_id, period_key): an indexed period is skipped without any API or Storage call.
 * Never throws; failures return status "failed" so the caller can retry on the next catch-up.
 */
export async function archiveFullRosterToStorage(input: ArchiveFullRosterInput): Promise<ArchiveFullRosterResult> {
  const bucket = input.bucket ?? FULL_ROSTER_STORAGE_BUCKET;
  const guardBytes = input.guardBytes ?? FULL_ROSTER_STORAGE_GUARD_BYTES;
  const storagePath = buildFullRosterStoragePath(input.dynastyId, input.seasonYear, input.periodKey);
  const base = { storagePath, itemCount: 0, rawBytes: 0, storedBytes: 0, bucketBytesBefore: 0 };

  try {
    const existing = await input.indexStore.getIndexRow(input.dynastyId, input.periodKey);
    if (existing) return { ...base, status: "skipped_indexed", storagePath: existing.storagePath };

    const bucketBytesBefore = await input.indexStore.sumStoredBytes(bucket);
    if (bucketBytesBefore > guardBytes) {
      input.logger?.warn?.(
        `Full roster storage guard: bucket ${bucket} holds ${(bucketBytesBefore / 1024 / 1024).toFixed(1)} MB, above the ${(guardBytes / 1024 / 1024).toFixed(0)} MB limit. Skipping upload for ${input.periodKey}.`,
      );
      return { ...base, status: "skipped_guard", bucketBytesBefore };
    }

    const objectAlreadyThere = await input.storage.objectExists(bucket, storagePath);
    const payload = await input.fetchEndpoint(`/rosters?scope=all&season=${input.seasonYear}`);
    const itemCount = countPayloadItems(payload);
    if (itemCount === 0) {
      input.logger?.warn?.(`Full roster storage: /rosters?scope=all returned no players for ${input.periodKey}; will retry later.`);
      return { ...base, status: "skipped_empty", bucketBytesBefore };
    }

    const raw = Buffer.from(JSON.stringify(payload), "utf8");
    const gz = gzipSync(raw, { level: 9 });
    const contentSha256 = createHash("sha256").update(raw).digest("hex");

    let uploaded = false;
    if (!objectAlreadyThere) {
      uploaded = await input.storage.uploadGzip(bucket, storagePath, gz);
    }

    await input.indexStore.insertIndexRow({
      dynastyId: input.dynastyId,
      leagueId: input.leagueId,
      seasonYear: input.seasonYear,
      weekIndex: input.weekIndex,
      periodKey: input.periodKey,
      apiPeriodId: input.apiPeriodId,
      storageBucket: bucket,
      storagePath,
      itemCount,
      rawBytes: raw.byteLength,
      storedBytes: gz.byteLength,
      contentSha256,
    });

    if (uploaded && input.afterUpload) {
      try {
        await input.afterUpload();
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        input.logger?.warn?.("Full roster storage prune failed for " + input.periodKey + ": " + detail);
      }
    }

    return {
      status: uploaded ? "uploaded" : "indexed_existing_object",
      storagePath,
      itemCount,
      rawBytes: raw.byteLength,
      storedBytes: gz.byteLength,
      bucketBytesBefore,
    };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    input.logger?.warn?.(`Full roster storage archive failed for ${input.periodKey}: ${detail}`);
    return { ...base, status: "failed", error: detail };
  }
}
