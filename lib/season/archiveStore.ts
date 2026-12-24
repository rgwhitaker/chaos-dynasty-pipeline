import { createHash } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { SeasonEloSnapshotEntry } from "@/lib/season/rollover";

export interface EncodedPayload {
  payloadEncoding: "gzip_base64";
  payloadGzipBase64: string;
  rawBytes: number;
  storedBytes: number;
  contentSha256: string;
}

export function encodeGzipPayload(data: unknown): EncodedPayload {
  const json = JSON.stringify(data);
  const rawBuf = Buffer.from(json, "utf8");
  const gzBuf = gzipSync(rawBuf, { level: 6 });
  const payloadGzipBase64 = gzBuf.toString("base64");
  const contentSha256 = createHash("sha256").update(rawBuf).digest("hex");
  return {
    payloadEncoding: "gzip_base64",
    payloadGzipBase64,
    rawBytes: rawBuf.byteLength,
    storedBytes: Buffer.byteLength(payloadGzipBase64, "utf8"),
    contentSha256,
  };
}

export function decodeGzipPayload<T = unknown>(payloadGzipBase64: string): T {
  const gzBuf = Buffer.from(payloadGzipBase64, "base64");
  const rawBuf = gunzipSync(gzBuf);
  return JSON.parse(rawBuf.toString("utf8")) as T;
}

export interface PeriodSnapshotRow {
  id: number;
  dynastyId: string;
  leagueId: number;
  seasonYear: number;
  weekIndex: number | null;
  periodKey: string;
  apiPeriodId: number | null;
  endpoint: string;
  scope: string;
  payloadEncoding: "gzip_base64" | "json";
  payloadGzipBase64: string | null;
  payloadJson: unknown | null;
  rawBytes: number;
  storedBytes: number;
  itemCount: number;
  contentSha256: string;
  capturedAt: string;
}

export interface InsertPeriodSnapshotInput {
  dynastyId: string;
  leagueId: number;
  seasonYear: number;
  weekIndex: number | null;
  periodKey: string;
  apiPeriodId: number | null;
  endpoint: string;
  scope: string;
  payload: unknown;
  itemCount: number;
}

export interface SeasonArchiveRow {
  dynastyId: string;
  leagueId: number;
  seasonYear: number;
  seasonNumber: number | null;
  finalPeriodKey: string | null;
  championTeamId: number | null;
  championTeamName: string | null;
  championCoachName: string | null;
  finalEloSnapshotJson: SeasonEloSnapshotEntry[] | null;
  summaryJson: Record<string, unknown>;
  payloadEncoding: "gzip_base64" | "json";
  archivePayloadGzipBase64: string | null;
  rawBytes: number;
  storedBytes: number;
  contentSha256: string;
  completenessJson: Record<string, number | boolean | null>;
  archivedAt: string;
}

export interface InsertSeasonArchiveInput {
  dynastyId: string;
  leagueId: number;
  seasonYear: number;
  seasonNumber: number | null;
  finalPeriodKey: string | null;
  championTeamId: number | null;
  championTeamName: string | null;
  championCoachName: string | null;
  finalEloSnapshotJson: SeasonEloSnapshotEntry[] | null;
  summaryJson: Record<string, unknown>;
  archivePayload: Record<string, unknown>;
  completenessJson: Record<string, number | boolean | null>;
}

export interface SeasonArchiveStore {
  listPeriodSnapshotKeys(dynastyId: string, periodKey: string): Promise<Set<string>>;
  insertPeriodSnapshot(input: InsertPeriodSnapshotInput): Promise<{ inserted: boolean; rawBytes: number; storedBytes: number }>;
  listPeriodSnapshots(dynastyId: string, periodKey: string): Promise<PeriodSnapshotRow[]>;
  getSeasonArchive(dynastyId: string, seasonYear: number): Promise<SeasonArchiveRow | null>;
  listSeasonArchives(dynastyId: string): Promise<SeasonArchiveRow[]>;
  insertSeasonArchive(input: InsertSeasonArchiveInput): Promise<{ inserted: boolean; rawBytes: number; storedBytes: number }>;
}

export function snapshotKey(endpoint: string, scope: string): string {
  return `${endpoint}::${scope}`;
}

export class InMemorySeasonArchiveStore implements SeasonArchiveStore {
  private nextId = 1;
  private readonly snapshots = new Map<string, PeriodSnapshotRow>();
  private readonly archives = new Map<string, SeasonArchiveRow>();

  async listPeriodSnapshotKeys(dynastyId: string, periodKey: string): Promise<Set<string>> {
    const keys = new Set<string>();
    for (const row of this.snapshots.values()) {
      if (row.dynastyId === dynastyId && row.periodKey === periodKey) {
        keys.add(snapshotKey(row.endpoint, row.scope));
      }
    }
    return keys;
  }

  async insertPeriodSnapshot(
    input: InsertPeriodSnapshotInput,
  ): Promise<{ inserted: boolean; rawBytes: number; storedBytes: number }> {
    const mapKey = `${input.dynastyId}|${input.periodKey}|${input.endpoint}|${input.scope}`;
    const encoded = encodeGzipPayload(input.payload);
    if (this.snapshots.has(mapKey)) {
      return { inserted: false, rawBytes: encoded.rawBytes, storedBytes: encoded.storedBytes };
    }
    this.snapshots.set(mapKey, {
      id: this.nextId++,
      dynastyId: input.dynastyId,
      leagueId: input.leagueId,
      seasonYear: input.seasonYear,
      weekIndex: input.weekIndex,
      periodKey: input.periodKey,
      apiPeriodId: input.apiPeriodId,
      endpoint: input.endpoint,
      scope: input.scope,
      payloadEncoding: encoded.payloadEncoding,
      payloadGzipBase64: encoded.payloadGzipBase64,
      payloadJson: null,
      rawBytes: encoded.rawBytes,
      storedBytes: encoded.storedBytes,
      itemCount: input.itemCount,
      contentSha256: encoded.contentSha256,
      capturedAt: new Date().toISOString(),
    });
    return { inserted: true, rawBytes: encoded.rawBytes, storedBytes: encoded.storedBytes };
  }

  async listPeriodSnapshots(dynastyId: string, periodKey: string): Promise<PeriodSnapshotRow[]> {
    return [...this.snapshots.values()]
      .filter((r) => r.dynastyId === dynastyId && r.periodKey === periodKey)
      .sort((a, b) => a.id - b.id);
  }

  async getSeasonArchive(dynastyId: string, seasonYear: number): Promise<SeasonArchiveRow | null> {
    return this.archives.get(`${dynastyId}|${seasonYear}`) ?? null;
  }

  async listSeasonArchives(dynastyId: string): Promise<SeasonArchiveRow[]> {
    return [...this.archives.values()]
      .filter((r) => r.dynastyId === dynastyId)
      .sort((a, b) => b.seasonYear - a.seasonYear);
  }

  async insertSeasonArchive(
    input: InsertSeasonArchiveInput,
  ): Promise<{ inserted: boolean; rawBytes: number; storedBytes: number }> {
    const mapKey = `${input.dynastyId}|${input.seasonYear}`;
    const encoded = encodeGzipPayload(input.archivePayload);
    if (this.archives.has(mapKey)) {
      return { inserted: false, rawBytes: encoded.rawBytes, storedBytes: encoded.storedBytes };
    }
    this.archives.set(mapKey, {
      dynastyId: input.dynastyId,
      leagueId: input.leagueId,
      seasonYear: input.seasonYear,
      seasonNumber: input.seasonNumber,
      finalPeriodKey: input.finalPeriodKey,
      championTeamId: input.championTeamId,
      championTeamName: input.championTeamName,
      championCoachName: input.championCoachName,
      finalEloSnapshotJson: input.finalEloSnapshotJson,
      summaryJson: input.summaryJson,
      payloadEncoding: encoded.payloadEncoding,
      archivePayloadGzipBase64: encoded.payloadGzipBase64,
      rawBytes: encoded.rawBytes,
      storedBytes: encoded.storedBytes,
      contentSha256: encoded.contentSha256,
      completenessJson: input.completenessJson,
      archivedAt: new Date().toISOString(),
    });
    return { inserted: true, rawBytes: encoded.rawBytes, storedBytes: encoded.storedBytes };
  }
}

function mapPeriodSnapshotRow(row: Record<string, unknown>): PeriodSnapshotRow {
  return {
    id: Number(row.id),
    dynastyId: String(row.dynasty_id),
    leagueId: Number(row.league_id),
    seasonYear: Number(row.season_year),
    weekIndex: row.week_index === null || row.week_index === undefined ? null : Number(row.week_index),
    periodKey: String(row.period_key),
    apiPeriodId: row.api_period_id === null || row.api_period_id === undefined ? null : Number(row.api_period_id),
    endpoint: String(row.endpoint),
    scope: String(row.scope),
    payloadEncoding: row.payload_encoding === "json" ? "json" : "gzip_base64",
    payloadGzipBase64: row.payload_gzip_base64 ? String(row.payload_gzip_base64) : null,
    payloadJson: row.payload_json ?? null,
    rawBytes: Number(row.raw_bytes ?? 0),
    storedBytes: Number(row.stored_bytes ?? 0),
    itemCount: Number(row.item_count ?? 0),
    contentSha256: String(row.content_sha256 ?? ""),
    capturedAt: String(row.captured_at ?? ""),
  };
}

function mapSeasonArchiveRow(row: Record<string, unknown>): SeasonArchiveRow {
  return {
    dynastyId: String(row.dynasty_id),
    leagueId: Number(row.league_id),
    seasonYear: Number(row.season_year),
    seasonNumber: row.season_number === null || row.season_number === undefined ? null : Number(row.season_number),
    finalPeriodKey: row.final_period_key ? String(row.final_period_key) : null,
    championTeamId: row.champion_team_id === null || row.champion_team_id === undefined ? null : Number(row.champion_team_id),
    championTeamName: row.champion_team_name ? String(row.champion_team_name) : null,
    championCoachName: row.champion_coach_name ? String(row.champion_coach_name) : null,
    finalEloSnapshotJson: Array.isArray(row.final_elo_snapshot_json)
      ? (row.final_elo_snapshot_json as SeasonEloSnapshotEntry[])
      : null,
    summaryJson: (row.summary_json as Record<string, unknown>) ?? {},
    payloadEncoding: row.payload_encoding === "json" ? "json" : "gzip_base64",
    archivePayloadGzipBase64: row.archive_payload_gzip_base64 ? String(row.archive_payload_gzip_base64) : null,
    rawBytes: Number(row.raw_bytes ?? 0),
    storedBytes: Number(row.stored_bytes ?? 0),
    contentSha256: String(row.content_sha256 ?? ""),
    completenessJson: (row.completeness_json as Record<string, number | boolean | null>) ?? {},
    archivedAt: String(row.archived_at ?? ""),
  };
}

export class SupabaseSeasonArchiveStore implements SeasonArchiveStore {
  constructor(private readonly client: SupabaseClient) {}

  async listPeriodSnapshotKeys(dynastyId: string, periodKey: string): Promise<Set<string>> {
    const { data, error } = await this.client
      .from("dynasty_period_snapshots")
      .select("endpoint, scope")
      .eq("dynasty_id", dynastyId)
      .eq("period_key", periodKey);
    if (error) {
      throw new Error(`Failed to list period snapshot keys: ${error.message}`);
    }
    const keys = new Set<string>();
    for (const row of data ?? []) {
      keys.add(snapshotKey(String(row.endpoint), String(row.scope)));
    }
    return keys;
  }

  async insertPeriodSnapshot(
    input: InsertPeriodSnapshotInput,
  ): Promise<{ inserted: boolean; rawBytes: number; storedBytes: number }> {
    const encoded = encodeGzipPayload(input.payload);
    const { data, error } = await this.client
      .from("dynasty_period_snapshots")
      .upsert(
        {
          dynasty_id: input.dynastyId,
          league_id: input.leagueId,
          season_year: input.seasonYear,
          week_index: input.weekIndex,
          period_key: input.periodKey,
          api_period_id: input.apiPeriodId,
          endpoint: input.endpoint,
          scope: input.scope,
          payload_encoding: encoded.payloadEncoding,
          payload_gzip_base64: encoded.payloadGzipBase64,
          payload_json: null,
          raw_bytes: encoded.rawBytes,
          stored_bytes: encoded.storedBytes,
          item_count: input.itemCount,
          content_sha256: encoded.contentSha256,
        },
        { onConflict: "dynasty_id,period_key,endpoint,scope", ignoreDuplicates: true },
      )
      .select("id");
    if (error) {
      throw new Error(`Failed to insert period snapshot (${input.endpoint}/${input.scope}): ${error.message}`);
    }
    return {
      inserted: Array.isArray(data) && data.length > 0,
      rawBytes: encoded.rawBytes,
      storedBytes: encoded.storedBytes,
    };
  }

  async listPeriodSnapshots(dynastyId: string, periodKey: string): Promise<PeriodSnapshotRow[]> {
    const { data, error } = await this.client
      .from("dynasty_period_snapshots")
      .select("*")
      .eq("dynasty_id", dynastyId)
      .eq("period_key", periodKey)
      .order("id", { ascending: true });
    if (error) {
      throw new Error(`Failed to list period snapshots: ${error.message}`);
    }
    return (data ?? []).map((row) => mapPeriodSnapshotRow(row as Record<string, unknown>));
  }

  async getSeasonArchive(dynastyId: string, seasonYear: number): Promise<SeasonArchiveRow | null> {
    const { data, error } = await this.client
      .from("dynasty_season_archives")
      .select("*")
      .eq("dynasty_id", dynastyId)
      .eq("season_year", seasonYear)
      .maybeSingle();
    if (error) {
      throw new Error(`Failed to read season archive: ${error.message}`);
    }
    return data ? mapSeasonArchiveRow(data as Record<string, unknown>) : null;
  }

  async listSeasonArchives(dynastyId: string): Promise<SeasonArchiveRow[]> {
    const { data, error } = await this.client
      .from("dynasty_season_archives")
      .select("*")
      .eq("dynasty_id", dynastyId)
      .order("season_year", { ascending: false });
    if (error) {
      throw new Error(`Failed to list season archives: ${error.message}`);
    }
    return (data ?? []).map((row) => mapSeasonArchiveRow(row as Record<string, unknown>));
  }

  async insertSeasonArchive(
    input: InsertSeasonArchiveInput,
  ): Promise<{ inserted: boolean; rawBytes: number; storedBytes: number }> {
    const encoded = encodeGzipPayload(input.archivePayload);
    const { data, error } = await this.client
      .from("dynasty_season_archives")
      .upsert(
        {
          dynasty_id: input.dynastyId,
          league_id: input.leagueId,
          season_year: input.seasonYear,
          season_number: input.seasonNumber,
          final_period_key: input.finalPeriodKey,
          champion_team_id: input.championTeamId,
          champion_team_name: input.championTeamName,
          champion_coach_name: input.championCoachName,
          final_elo_snapshot_json: input.finalEloSnapshotJson,
          summary_json: input.summaryJson,
          payload_encoding: encoded.payloadEncoding,
          archive_payload_gzip_base64: encoded.payloadGzipBase64,
          raw_bytes: encoded.rawBytes,
          stored_bytes: encoded.storedBytes,
          content_sha256: encoded.contentSha256,
          completeness_json: input.completenessJson,
        },
        { onConflict: "dynasty_id,season_year", ignoreDuplicates: true },
      )
      .select("season_year");
    if (error) {
      throw new Error(`Failed to insert season archive (${input.seasonYear}): ${error.message}`);
    }
    return {
      inserted: Array.isArray(data) && data.length > 0,
      rawBytes: encoded.rawBytes,
      storedBytes: encoded.storedBytes,
    };
  }
}
