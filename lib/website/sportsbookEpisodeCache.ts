import type { SupabaseClient } from "@supabase/supabase-js";
import { displayCacheState, recordCacheResult } from "@/lib/cache/displayCache";
import {
  ELIGIBLE_EPISODE_STATUSES,
  mapRawEpisodeRow,
  storedEdgePills,
  type SportsbookEpisodeCandidate,
} from "./sportsbookData";

interface CacheState {
  generation: number;
  lists: Map<string, { value: SportsbookEpisodeCandidate[]; expires: number }>;
  listLoads: Map<string, Promise<SportsbookEpisodeCandidate[]>>;
  pills: Map<string, { value: Record<string, string>; expires: number }>;
  pillLoads: Map<string, Promise<Record<string, string>>>;
}

const g = globalThis as typeof globalThis & { chaosSportsbookEpisodeCache?: CacheState };
const TTL = 5 * 60_000;
const MAX = 100;

function state(): CacheState {
  const generation = displayCacheState().blitzGeneration;
  if (!g.chaosSportsbookEpisodeCache || g.chaosSportsbookEpisodeCache.generation !== generation) {
    g.chaosSportsbookEpisodeCache = {
      generation,
      lists: new Map(),
      listLoads: new Map(),
      pills: new Map(),
      pillLoads: new Map(),
    };
  }
  return g.chaosSportsbookEpisodeCache;
}

function put<V>(map: Map<string, V>, key: string, value: V): void {
  map.delete(key);
  map.set(key, value);
  while (map.size > MAX) {
    const first = map.keys().next().value;
    if (first === undefined) break;
    map.delete(first);
  }
}

function copy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function mapSlimSportsbookEpisode(row: Record<string, unknown>): SportsbookEpisodeCandidate {
  const packet =
    row.betting_board == null
      ? null
      : {
          bettingBoard: row.betting_board,
          mode: row.mode ?? null,
          players: { usageLeaders: row.usage_leaders ?? null },
        };
  return mapRawEpisodeRow({ ...row, packet_json: packet });
}

function listKey(dynastyId: string, seasonYear: number): string {
  return JSON.stringify([dynastyId, seasonYear]);
}

export function discardSportsbookCandidates(dynastyId: string, seasonYear: number): void {
  const s = state();
  const key = listKey(dynastyId, seasonYear);
  s.lists.delete(key);
  s.listLoads.delete(key);
}

export async function loadSlimSportsbookEpisodes(
  client: SupabaseClient,
  dynastyId: string,
  seasonYear: number,
): Promise<SportsbookEpisodeCandidate[]> {
  const s = state();
  const key = listKey(dynastyId, seasonYear);
  const hit = s.lists.get(key);
  if (hit && hit.expires > Date.now()) {
    recordCacheResult("sportsbook", true);
    return copy(hit.value);
  }
  const pending = s.listLoads.get(key);
  if (pending) {
    recordCacheResult("sportsbook", true);
    return copy(await pending);
  }
  recordCacheResult("sportsbook", false);
  const current: { promise?: Promise<SportsbookEpisodeCandidate[]> } = {};
  const promise = (async () => {
    const { data, error } = await client
      .from("dynasty_blitz_episodes")
      .select("id, period_key, season_year, stage_index, week_index, week_label, status, is_dry_run, episode_revision, betting_board:packet_json->bettingBoard, mode:packet_json->mode, usage_leaders:packet_json->players->usageLeaders, updated_at, delivered_at")
      .eq("dynasty_id", dynastyId)
      .eq("season_year", seasonYear)
      .eq("is_dry_run", false)
      .in("status", Array.from(ELIGIBLE_EPISODE_STATUSES))
      .order("updated_at", { ascending: false })
      .limit(60);
    if (error) return [];
    const value = (data ?? []).map((r) => mapSlimSportsbookEpisode(r as unknown as Record<string, unknown>));
    if (state() === s && s.listLoads.get(key) === current.promise) {
      put(s.lists, key, { value, expires: Date.now() + TTL });
    }
    return value;
  })().finally(() => {
    if (s.listLoads.get(key) === current.promise) s.listLoads.delete(key);
  });
  current.promise = promise;
  s.listLoads.set(key, promise);
  return copy(await promise);
}

export class SportsbookVersionChanged extends Error {}

export async function loadSportsbookEdgePills(
  client: SupabaseClient,
  episode: SportsbookEpisodeCandidate,
): Promise<Record<string, string>> {
  const s = state();
  const key = JSON.stringify([episode.id, episode.updatedAt, episode.episodeRevision]);
  const hit = s.pills.get(key);
  if (hit && hit.expires > Date.now()) {
    recordCacheResult("sportsbookPills", true);
    return { ...hit.value };
  }
  const pending = s.pillLoads.get(key);
  if (pending) {
    recordCacheResult("sportsbookPills", true);
    return { ...(await pending) };
  }
  recordCacheResult("sportsbookPills", false);
  const promise = (async () => {
    const { data, error } = await client
      .from("dynasty_blitz_episodes")
      .select("updated_at, episode_revision, scouting:packet_json->scouting")
      .eq("id", episode.id)
      .maybeSingle();
    if (error) throw new Error("Failed to load Sportsbook episode details: " + error.message);
    const row = data as unknown as Record<string, unknown> | null;
    if (
      !row ||
      (row.updated_at ? String(row.updated_at) : null) !== episode.updatedAt ||
      Number(row.episode_revision ?? 0) !== episode.episodeRevision
    ) {
      throw new SportsbookVersionChanged("Sportsbook episode changed between reads");
    }
    const pills = storedEdgePills({ scouting: row.scouting });
    if (state() === s) {
      put(s.pills, key, { value: pills, expires: Date.now() + TTL });
    }
    return pills;
  })().finally(() => {
    if (s.pillLoads.get(key) === promise) s.pillLoads.delete(key);
  });
  s.pillLoads.set(key, promise);
  return { ...(await promise) };
}
