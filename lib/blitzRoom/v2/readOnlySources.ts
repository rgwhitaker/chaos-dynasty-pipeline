import { activeRecordKeys, filterActiveRecords } from "@/lib/records/types";
import { readFileSync } from "node:fs";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { meteredSupabaseFetch } from "@/lib/supabase/egressMeter";
import type { BlockedCallEntry } from "./types";

const DEFAULT_DYNASTY_API_BASE = "https://dynasty.prestonchoate.dev/v1";
const READ_ONLY_RPC_ALLOWLIST = new Set<string>([]);
const BLOCKED_DB_METHODS = new Set(["insert", "update", "upsert", "delete"]);
const BLOCKED_STORAGE_METHODS = new Set([
  "upload",
  "uploadToSignedUrl",
  "update",
  "remove",
  "move",
  "copy",
  "createBucket",
  "updateBucket",
  "emptyBucket",
  "deleteBucket",
]);

export class OfflineWriteGuardError extends Error {
  readonly entry: BlockedCallEntry;

  constructor(entry: BlockedCallEntry) {
    super("Offline write guard blocked " + entry.channel + " " + entry.method + " on " + entry.target + ": " + entry.reason);
    this.name = "OfflineWriteGuardError";
    this.entry = entry;
  }
}

function recordAndThrow(
  blockedCalls: BlockedCallEntry[],
  channel: BlockedCallEntry["channel"],
  method: string,
  target: string,
  reason: string,
): never {
  const entry: BlockedCallEntry = {
    at: new Date().toISOString(),
    channel,
    method,
    target,
    reason,
  };
  blockedCalls.push(entry);
  throw new OfflineWriteGuardError(entry);
}

function wrapQueryBuilder<T extends object>(
  builder: T,
  tableName: string,
  blockedCalls: BlockedCallEntry[],
): T {
  return new Proxy(builder, {
    get(target, prop, receiver) {
      if (typeof prop === "string" && BLOCKED_DB_METHODS.has(prop)) {
        return () =>
          recordAndThrow(
            blockedCalls,
            "supabase_db",
            prop,
            tableName,
            "Database writes are forbidden in offline v2 mode",
          );
      }
      const value = Reflect.get(target, prop, receiver);
      if (typeof value === "function") {
        return (...args: unknown[]) => {
          const out = value.apply(target, args);
          if (out && typeof out === "object" && typeof (out as { then?: unknown }).then !== "function") {
            return wrapQueryBuilder(out as object, tableName, blockedCalls);
          }
          return out;
        };
      }
      return value;
    },
  });
}

function wrapStorageBucket<T extends object>(
  bucket: T,
  bucketName: string,
  blockedCalls: BlockedCallEntry[],
): T {
  return new Proxy(bucket, {
    get(target, prop, receiver) {
      if (typeof prop === "string" && BLOCKED_STORAGE_METHODS.has(prop)) {
        return () =>
          recordAndThrow(
            blockedCalls,
            "supabase_storage",
            prop,
            bucketName,
            "Storage writes are forbidden in offline v2 mode",
          );
      }
      const value = Reflect.get(target, prop, receiver);
      if (typeof value === "function") {
        return value.bind(target);
      }
      return value;
    },
  });
}

export function createReadOnlySupabaseGuard<T extends object>(
  client: T,
  blockedCalls: BlockedCallEntry[],
): T {
  return new Proxy(client, {
    get(target, prop, receiver) {
      if (prop === "from") {
        const origFrom = Reflect.get(target, prop, receiver) as (table: string) => object;
        return (table: string) => wrapQueryBuilder(origFrom.call(target, table), table, blockedCalls);
      }
      if (prop === "rpc") {
        const origRpc = Reflect.get(target, prop, receiver) as (fn: string, ...rest: unknown[]) => unknown;
        return (fn: string, ...rest: unknown[]) => {
          if (!READ_ONLY_RPC_ALLOWLIST.has(fn)) {
            recordAndThrow(
              blockedCalls,
              "supabase_db",
              "rpc:" + fn,
              fn,
              "RPC not on read only allowlist",
            );
          }
          return origRpc.call(target, fn, ...rest);
        };
      }
      if (prop === "storage") {
        const origStorage = Reflect.get(target, prop, receiver) as object;
        return new Proxy(origStorage, {
          get(sTarget, sProp, sReceiver) {
            if (typeof sProp === "string" && BLOCKED_STORAGE_METHODS.has(sProp)) {
              return () =>
                recordAndThrow(
                  blockedCalls,
                  "supabase_storage",
                  sProp,
                  "storage",
                  "Storage bucket mutations are forbidden in offline v2 mode",
                );
            }
            if (sProp === "from") {
              const origBucketFrom = Reflect.get(sTarget, sProp, sReceiver) as (bucket: string) => object;
              return (bucket: string) =>
                wrapStorageBucket(origBucketFrom.call(sTarget, bucket), bucket, blockedCalls);
            }
            const val = Reflect.get(sTarget, sProp, sReceiver);
            return typeof val === "function" ? val.bind(sTarget) : val;
          },
        });
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

export function isAllowedOfflineFetch(method: string, urlStr: string): { ok: boolean; reason?: string } {
  let parsed: URL;
  try {
    parsed = new URL(urlStr);
  } catch {
    return { ok: false, reason: "Invalid URL" };
  }

  const host = parsed.hostname.toLowerCase();
  const upperMethod = method.toUpperCase();

  if (
    host === "discord.com" ||
    host.endsWith(".discord.com") ||
    host === "discordapp.com" ||
    host.endsWith(".discordapp.com")
  ) {
    return { ok: false, reason: "Discord API hosts are blocked in offline v2 mode" };
  }

  if (upperMethod === "GET" || upperMethod === "HEAD") {
    const allowedGetHost =
      host === "dynasty.prestonchoate.dev" ||
      host === "api.cfb27dynasty.com" ||
      host.endsWith(".supabase.co") ||
      host === "api.x.ai";
    if (allowedGetHost) {
      return { ok: true };
    }
    return { ok: false, reason: "GET host not on offline allowlist: " + host };
  }

  if (upperMethod === "POST") {
    const path = parsed.pathname.toLowerCase();
    if (host === "api.x.ai" && (path === "/v1/chat/completions" || path === "/v1/tts")) {
      return { ok: true };
    }
    return { ok: false, reason: "POST not allowed to " + host + parsed.pathname };
  }

  return { ok: false, reason: "HTTP method " + upperMethod + " is blocked in offline v2 mode" };
}

export function installOfflineFetchGuard(
  blockedCalls: BlockedCallEntry[],
  baseFetch: typeof fetch = globalThis.fetch,
): () => void {
  const guardedFetch: typeof fetch = (input, init) => {
    const urlStr =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const method =
      init?.method ??
      (typeof input === "object" && "method" in input && typeof input.method === "string"
        ? input.method
        : "GET");

    const check = isAllowedOfflineFetch(method, urlStr);
    if (!check.ok) {
      recordAndThrow(
        blockedCalls,
        "fetch",
        method.toUpperCase(),
        urlStr,
        check.reason ?? "Blocked by offline fetch guard",
      );
    }
    return baseFetch(input, init);
  };

  globalThis.fetch = guardedFetch;
  (globalThis as { __chaosOfflineReadOnly?: boolean }).__chaosOfflineReadOnly = true;
  return () => {
    globalThis.fetch = baseFetch;
    (globalThis as { __chaosOfflineReadOnly?: boolean }).__chaosOfflineReadOnly = false;
  };
}

export interface DynastyScheduleRow {
  key: number;
  season: number;
  week: number;
  displayed_week?: string;
  date?: string;
  matchup?: string;
  bowl_name?: string | null;
  result?: string;
  played: boolean;
  kind?: string;
  has_box_score?: boolean;
  home: {
    team: string;
    team_key: number;
    score?: number | null;
    user_id?: number | null;
    user_name?: string | null;
    rank_at_game?: number | null;
  };
  away: {
    team: string;
    team_key: number;
    score?: number | null;
    user_id?: number | null;
    user_name?: string | null;
    rank_at_game?: number | null;
  };
}

export interface DynastyGameResponse {
  key: number;
  season: number;
  week: number;
  displayed_week?: string;
  date?: string;
  result?: string;
  played: boolean;
  kind?: string;
  has_box_score?: boolean;
  home: DynastyScheduleRow["home"];
  away: DynastyScheduleRow["away"];
  box_score?: unknown;
}

export interface DynastyRosterPlayer {
  key?: number;
  player_key?: number;
  name?: string;
  first_name?: string;
  last_name?: string;
  team?: string;
  team_key?: number;
  position?: string;
  overall?: number;
  injured?: boolean;
  injury_status?: string | null;
}

export interface CanonicalCoachRow {
  displayName: string;
  teamName: string;
  teamKey: number | null;
  memberUserId: number | null;
  gamertag: string | null;
  discordUserId: string | null;
}

export interface SourceError {
  source: string;
  error: string;
}

export function sourceErrorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

export interface ReadOnlySources {
  readonly sourceErrors?: SourceError[];
  readonly blockedCalls: BlockedCallEntry[];
  listSchedule(seasonYear: number): Promise<DynastyScheduleRow[]>;
  getGame(gameKey: number): Promise<DynastyGameResponse | null>;
  getTeamSchedule(teamKey: number, seasonYear: number): Promise<DynastyScheduleRow[]>;
  listRosters(seasonYear: number): Promise<DynastyRosterPlayer[]>;
  listStandings(seasonYear: number): Promise<Array<Record<string, unknown>>>;
  listTeamSeasonAnalytics(seasonYear: number): Promise<Array<Record<string, unknown>>>;
  listPlayerSeasonAnalytics(seasonYear: number): Promise<Array<Record<string, unknown>>>;
  listEloRatings(): Promise<Array<Record<string, unknown>>>;
  listEloHistory(seasonYear: number): Promise<Array<Record<string, unknown>>>;
  listLeagueRecords(): Promise<Array<Record<string, unknown>>>;
  listLeagueRecordEvents(seasonYear: number): Promise<Array<Record<string, unknown>>>;
  listSeasonPvpPicks(seasonYear: number): Promise<Array<Record<string, unknown>>>;
  listEpisodeMemory(seasonYear: number): Promise<Array<Record<string, unknown>>>;
  listNarratives(seasonYear: number): Promise<Array<Record<string, unknown>>>;
  listHostTakes(seasonYear: number): Promise<Array<Record<string, unknown>>>;
  getLatestDailyDrive(seasonYear: number, weekIndex: number): Promise<Record<string, unknown> | null>;
  listPeriodSnapshots(seasonYear: number, endpoint: string): Promise<Array<Record<string, unknown>>>;
  listRushmoreResults?(): Promise<Array<{ topic: string; winner: string | null }>>;
  listPickemPicks?(seasonYear: number): Promise<Array<Record<string, unknown>>>;
  loadDynastyHistory?(): Promise<{
    seasons: number;
    champions: Array<{ seasonYear: number; coachName?: string; teamName?: string }>;
    careers: Array<{ coachName: string; record: string }>;
  } | null>;
  loadCoaches(): Promise<CanonicalCoachRow[]>;
  loadStoredWeek5Packet(): Record<string, unknown> | null;
}

function unwrapApiData<T>(raw: unknown): T {
  if (raw && typeof raw === "object" && "data" in raw) {
    return (raw as { data: T }).data;
  }
  return raw as T;
}

export function createLiveReadOnlySources(options?: {
  dynastyApiKey?: string;
  dynastyApiBaseUrl?: string;
  supabaseUrl?: string;
  supabaseServiceKey?: string;
  storedWeek5PacketPath?: string;
  blockedCalls?: BlockedCallEntry[];
}): ReadOnlySources {
  const blockedCalls = options?.blockedCalls ?? [];
  const sourceErrors: SourceError[] = [];
  const recordSourceError = (source: string, error: unknown) => {
    sourceErrors.push({ source, error: sourceErrorText(error) });
  };
  const apiKey = (options?.dynastyApiKey ?? process.env.DYNASTY_API_KEY ?? "").trim();
  const apiBase = (
    options?.dynastyApiBaseUrl ??
    process.env.DYNASTY_API_BASE_URL ??
    DEFAULT_DYNASTY_API_BASE
  ).replace(/\/+$/, "");

  const supabaseUrl = (
    options?.supabaseUrl ??
    process.env.NEXT_PUBLIC_SUPABASE_URL ??
    process.env.SUPABASE_URL ??
    ""
  ).trim();
  const supabaseKey = (
    options?.supabaseServiceKey ??
    process.env.SUPABASE_SERVICE_ROLE_KEY ??
    ""
  ).trim();

  const rawSupabase: SupabaseClient | null =
    supabaseUrl && supabaseKey
      ? createClient(supabaseUrl, supabaseKey, { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: meteredSupabaseFetch } })
      : null;

  const db = rawSupabase ? createReadOnlySupabaseGuard(rawSupabase, blockedCalls) : null;

  async function dynastyGet<T>(path: string): Promise<T> {
    if (!apiKey) {
      throw new Error("DYNASTY_API_KEY is not configured.");
    }
    const url = apiBase + (path.startsWith("/") ? path : "/" + path);
    const res = await fetch(url, {
      method: "GET",
      headers: {
        Authorization: "Bearer " + apiKey,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      throw new Error("Dynasty API GET " + path + " failed HTTP " + res.status + ": " + txt.slice(0, 160));
    }
    const json = await res.json();
    return unwrapApiData<T>(json);
  }

  async function selectAll(
    table: string,
    build?: (q: ReturnType<SupabaseClient["from"]>) => unknown,
  ): Promise<Array<Record<string, unknown>>> {
    if (!db) return [];
    const base = db.from(table);
    const query = build ? build(base) : base.select("*");
    const result = (await query) as { data?: Array<Record<string, unknown>> | null; error?: { message: string } | null };
    if (result.error) {
      recordSourceError("supabase:" + table, result.error.message);
      return [];
    }
    return Array.isArray(result.data) ? result.data : [];
  }

  return {
    blockedCalls,
    sourceErrors,

    async listSchedule(seasonYear: number): Promise<DynastyScheduleRow[]> {
      const rows = await dynastyGet<DynastyScheduleRow[]>("/schedule?season=" + encodeURIComponent(String(seasonYear)));
      return Array.isArray(rows) ? rows : [];
    },

    async getGame(gameKey: number): Promise<DynastyGameResponse | null> {
      try {
        const game = await dynastyGet<DynastyGameResponse>("/games/" + encodeURIComponent(String(gameKey)));
        return game && typeof game === "object" ? game : null;
      } catch (error) {
        recordSourceError("getGame:" + gameKey, error);
        return null;
      }
    },

    async getTeamSchedule(teamKey: number, seasonYear: number): Promise<DynastyScheduleRow[]> {
      try {
        const rows = await dynastyGet<DynastyScheduleRow[]>(
          "/teams/" + encodeURIComponent(String(teamKey)) + "/schedule?season=" + encodeURIComponent(String(seasonYear)),
        );
        return Array.isArray(rows) ? rows : [];
      } catch (error) {
        recordSourceError("getTeamSchedule:" + teamKey, error);
        return [];
      }
    },

    async listRosters(seasonYear: number): Promise<DynastyRosterPlayer[]> {
      try {
        const rows = await dynastyGet<DynastyRosterPlayer[]>("/rosters?season=" + encodeURIComponent(String(seasonYear)));
        return Array.isArray(rows) ? rows : [];
      } catch (error) {
        recordSourceError("listRosters", error);
        return [];
      }
    },

    async listStandings(seasonYear: number): Promise<Array<Record<string, unknown>>> {
      try {
        const rows = await dynastyGet<Array<Record<string, unknown>>>(
          "/standings?season=" + encodeURIComponent(String(seasonYear)),
        );
        return Array.isArray(rows) ? rows : [];
      } catch (error) {
        recordSourceError("listStandings", error);
        return [];
      }
    },

    async listTeamSeasonAnalytics(seasonYear: number) {
      return selectAll("dynasty_team_season_analytics", (q) =>
        q.select("*").eq("season_year", seasonYear).order("week_index", { ascending: false }).limit(300),
      );
    },

    async listPlayerSeasonAnalytics(seasonYear: number) {
      return selectAll("dynasty_player_season_analytics", (q) =>
        q.select("*").eq("season_year", seasonYear).order("week_index", { ascending: false }).limit(600),
      );
    },

    async listEloRatings() {
      return selectAll("elo_ratings", (q) => q.select("*").order("rating", { ascending: false }).limit(50));
    },

    async listEloHistory(seasonYear: number) {
      return selectAll("elo_rating_history", (q) =>
        q.select("*").eq("season", seasonYear).order("sequence", { ascending: true }).limit(500),
      );
    },

    async listLeagueRecords() {
      return filterActiveRecords(await selectAll("league_records", (q) => q.select("*").in("record_key", activeRecordKeys()).limit(200)));
    },

    async listLeagueRecordEvents(seasonYear: number) {
      return filterActiveRecords(await selectAll("league_record_events", (q) =>
        q.select("*").in("record_key", activeRecordKeys()).eq("season", seasonYear).order("created_at", { ascending: false }).limit(200),
      ));
    },

    async listSeasonPvpPicks(seasonYear: number) {
      return selectAll("dynasty_blitz_pvp_picks", (q) =>
        q.select("*").eq("season_year", seasonYear).order("week_index", { ascending: true }).limit(200),
      );
    },

    async listEpisodeMemory(seasonYear: number) {
      return selectAll("dynasty_blitz_episode_memory", (q) =>
        q.select("*").eq("season_year", seasonYear).order("week_index", { ascending: false }).limit(10),
      );
    },

    async listNarratives(seasonYear: number) {
      return selectAll("dynasty_blitz_narratives", (q) =>
        q.select("*").eq("season_year", seasonYear).eq("status", "active").limit(30),
      );
    },

    async listHostTakes(seasonYear: number) {
      return selectAll("dynasty_blitz_host_takes", (q) =>
        q.select("*").eq("season_year", seasonYear).order("created_at", { ascending: false }).limit(30),
      );
    },

    async getLatestDailyDrive(seasonYear: number, weekIndex: number) {
      const rows = await selectAll("newsletter_editions", (q) =>
        q
          .select("*")
          .eq("season", seasonYear)
          .eq("status", "published")
          .order("period_id", { ascending: false })
          .limit(5),
      );
      if (rows.length === 0) return null;
      const matching = rows.find((r) => Number(r.recap_week) === weekIndex - 1);
      return matching ?? rows[0] ?? null;
    },

    async listPeriodSnapshots(seasonYear: number, endpoint: string) {
      return selectAll("dynasty_period_snapshots", (q) =>
        q
          .select("*")
          .eq("season_year", seasonYear)
          .eq("endpoint", endpoint)
          .order("week_index", { ascending: false })
          .limit(10),
      );
    },

    async loadCoaches(): Promise<CanonicalCoachRow[]> {
      if (!db) return [];
      const [coachesRes, tenuresRes, linksRes] = await Promise.all([
        db.from("coaches").select("*"),
        db.from("coach_tenures").select("*"),
        db.from("dynasty_member_links").select("*"),
      ]);
      for (const [table, result] of [
        ["coaches", coachesRes],
        ["coach_tenures", tenuresRes],
        ["dynasty_member_links", linksRes],
      ] as const) {
        if (result.error) recordSourceError("supabase:" + table, result.error.message);
      }
      const coaches = Array.isArray(coachesRes.data) ? (coachesRes.data as Array<Record<string, unknown>>) : [];
      const tenures = Array.isArray(tenuresRes.data) ? (tenuresRes.data as Array<Record<string, unknown>>) : [];
      const links = Array.isArray(linksRes.data) ? (linksRes.data as Array<Record<string, unknown>>) : [];

      const out: CanonicalCoachRow[] = [];
      for (const c of coaches) {
        const displayName = String(c.display_name ?? c.name ?? "").trim();
        const gamertag = typeof c.gamertag === "string" ? c.gamertag.trim() : null;
        if (!displayName || /pc-sync-01/i.test(displayName) || (gamertag && /pc-sync-01/i.test(gamertag))) {
          continue;
        }
        const coachId = c.id;
        const discordUserId = typeof c.discord_user_id === "string" ? c.discord_user_id : null;
        const activeTenure =
          tenures.find((t) => t.coach_id === coachId && t.is_current) ??
          tenures.find((t) => t.coach_id === coachId);
        const link = links.find(
          (l) =>
            (discordUserId && l.discord_user_id === discordUserId) ||
            (gamertag && typeof l.user_name === "string" && l.user_name.toLowerCase() === gamertag.toLowerCase()),
        );
        const teamName = String(activeTenure?.team_name ?? link?.team_name ?? c.current_school ?? "").trim();
        const teamKeyRaw = activeTenure?.team_key ?? link?.team_key ?? null;
        const memberRaw = link?.member_user_id ?? c.member_user_id ?? null;
        out.push({
          displayName,
          teamName,
          teamKey: teamKeyRaw !== null && Number.isFinite(Number(teamKeyRaw)) ? Number(teamKeyRaw) : null,
          memberUserId: memberRaw !== null && Number.isFinite(Number(memberRaw)) ? Number(memberRaw) : null,
          gamertag,
          discordUserId,
        });
      }
      return out;
    },

    async listRushmoreResults() {
      const rows = await selectAll("dynasty_blitz_rushmore", (q) =>
        q.select("topic,winner").order("created_at", { ascending: true }).limit(500),
      );
      return rows.map((row) => ({
        topic: typeof row.topic === "string" ? row.topic : "",
        winner: typeof row.winner === "string" ? row.winner : null,
      }));
    },

    async listPickemPicks(seasonYear: number) {
      return selectAll("pickem_picks", (q) => q.select("*").eq("season_year", seasonYear).limit(1000));
    },

    async loadDynastyHistory() {
      try {
        const { loadHistoryData } = await import("@/lib/website/historyData");
        const data = await loadHistoryData({ season: "all" });
        const seasons = Math.max(data.seasonOptions.length, data.archivedSeasonCount + 1);
        return {
          seasons,
          champions: data.champions
            .filter((card) => card.nationalChampion?.crowned)
            .map((card) => ({
              seasonYear: card.seasonYear,
              coachName: card.nationalChampion.coachName,
              teamName: card.nationalChampion.teamName,
            })),
          careers: data.records.map((row) => ({ coachName: row.coachName, record: row.record })),
        };
      } catch (error) {
        recordSourceError("loadDynastyHistory", error);
        return null;
      }
    },

    loadStoredWeek5Packet(): Record<string, unknown> | null {
      const candidatePath =
        options?.storedWeek5PacketPath ?? "/workspace/blitz-redesign-notes/measure/packet5.json";
      try {
        const raw = readFileSync(candidatePath, "utf8");
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        return parsed && typeof parsed === "object" ? parsed : null;
      } catch {
        return null;
      }
    },
  };
}
