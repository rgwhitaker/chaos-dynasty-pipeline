import type { SupabaseClient } from "@supabase/supabase-js";
import {
  pruneFullRosterStorage,
  pruneHeavyPeriodSnapshots,
  type RetentionLogger,
  type RetentionRosterObject,
  type RetentionSnapshotRow,
} from "./storageRetention";

const PAGE = 1000;

async function selectAllPages<T>(
  load: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await load(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const page = data ?? [];
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
}

function periodFields(row: Record<string, unknown>) {
  return {
    dynastyId: String(row.dynasty_id),
    periodKey: String(row.period_key),
    seasonYear: Number(row.season_year),
    weekIndex: row.week_index === null || row.week_index === undefined ? null : Number(row.week_index),
    capturedAt: row.captured_at ? String(row.captured_at) : null,
  };
}

export async function pruneStoredFullRosters(
  client: SupabaseClient,
  dynastyId: string,
  logger?: RetentionLogger,
): Promise<{ deleted: number; failed: boolean }> {
  return pruneFullRosterStorage({
    dynastyId,
    logger,
    async listObjects(id) {
      const rows = await selectAllPages<Record<string, unknown>>((from, to) =>
        client
          .from("dynasty_period_storage_objects")
          .select("id, dynasty_id, period_key, season_year, week_index, storage_bucket, storage_path, stored_bytes, captured_at")
          .eq("dynasty_id", id)
          .eq("endpoint", "rosters")
          .eq("scope", "all")
          .order("id", { ascending: true })
          .range(from, to),
      );
      return rows.map((row): RetentionRosterObject => ({
        ...periodFields(row),
        id: Number(row.id),
        storageBucket: String(row.storage_bucket),
        storagePath: String(row.storage_path),
        storedBytes: Number(row.stored_bytes ?? 0),
      }));
    },
    async deleteObject(bucket, path) {
      const { error } = await client.storage.from(bucket).remove([path]);
      if (error) throw new Error("Failed to delete roster object " + path + ": " + error.message);
    },
    async deleteIndexRow(id) {
      const { error } = await client.from("dynasty_period_storage_objects").delete().eq("id", id);
      if (error) throw new Error("Failed to delete roster index row " + id + ": " + error.message);
    },
  });
}

export async function pruneStoredPeriodSnapshots(
  client: SupabaseClient,
  dynastyId: string,
  logger?: RetentionLogger,
): Promise<{ deleted: number; failed: boolean }> {
  return pruneHeavyPeriodSnapshots({
    dynastyId,
    logger,
    async listRows(id) {
      const rows = await selectAllPages<Record<string, unknown>>((from, to) =>
        client
          .from("dynasty_period_snapshots")
          .select("id, dynasty_id, period_key, season_year, week_index, endpoint, scope, stored_bytes, captured_at")
          .eq("dynasty_id", id)
          .order("id", { ascending: true })
          .range(from, to),
      );
      return rows.map((row): RetentionSnapshotRow => ({
        ...periodFields(row),
        id: Number(row.id),
        endpoint: String(row.endpoint),
        scope: String(row.scope),
        storedBytes: Number(row.stored_bytes ?? 0),
      }));
    },
    async deleteRows(ids) {
      for (let i = 0; i < ids.length; i += 100) {
        const chunk = ids.slice(i, i + 100);
        const { error } = await client.from("dynasty_period_snapshots").delete().in("id", chunk);
        if (error) throw new Error("Failed to delete period snapshot rows: " + error.message);
      }
    },
  });
}
