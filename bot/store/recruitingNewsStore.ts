import {
  getSupabaseServiceClient,
  hasSupabaseServiceCredentials,
} from "@/lib/supabase/service";

export const MAX_SEEN_RECRUITING_EVENT_KEYS = 5_000;

export interface RecruitingNewsState {
  leagueId: number;
  season: number;
  baselined: boolean;
  seenEventKeys: string[];
  lastAnnouncedDataVersion?: number;
  lastAnnouncedPeriodId?: number;
  previousRanks: Record<string, number>;
}

export interface RecruitingNewsStore {
  load(leagueId: number, season: number): Promise<RecruitingNewsState>;
  save(state: RecruitingNewsState): Promise<void>;
}

interface RecruitingNewsStateRow {
  league_id: number;
  season: number;
  baselined_at: string | null;
  seen_event_keys: string[] | null;
  last_announced_data_version: number | null;
  last_announced_period_id: number | null;
  previous_ranks: Record<string, number> | null;
}

function defaultState(leagueId: number, season: number): RecruitingNewsState {
  return {
    leagueId,
    season,
    baselined: false,
    seenEventKeys: [],
    previousRanks: {},
  };
}

export function capSeenEventKeys(keys: readonly string[]): string[] {
  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const key of keys) {
    if (!key || seen.has(key)) continue;
    seen.add(key);
    deduped.push(key);
  }
  if (deduped.length <= MAX_SEEN_RECRUITING_EVENT_KEYS) {
    return deduped;
  }
  return deduped.slice(deduped.length - MAX_SEEN_RECRUITING_EVENT_KEYS);
}

function normalizeRanks(ranks: Record<string, number> | null | undefined): Record<string, number> {
  if (!ranks || typeof ranks !== "object") return {};
  const result: Record<string, number> = {};
  for (const [key, value] of Object.entries(ranks)) {
    if (typeof value === "number" && Number.isFinite(value)) {
      result[key] = value;
    }
  }
  return result;
}

function cloneState(state: RecruitingNewsState): RecruitingNewsState {
  return {
    leagueId: state.leagueId,
    season: state.season,
    baselined: state.baselined,
    seenEventKeys: capSeenEventKeys(state.seenEventKeys),
    ...(state.lastAnnouncedDataVersion !== undefined
      ? { lastAnnouncedDataVersion: state.lastAnnouncedDataVersion }
      : {}),
    ...(state.lastAnnouncedPeriodId !== undefined
      ? { lastAnnouncedPeriodId: state.lastAnnouncedPeriodId }
      : {}),
    previousRanks: normalizeRanks(state.previousRanks),
  };
}

export class InMemoryRecruitingNewsStore implements RecruitingNewsStore {
  private readonly rows = new Map<string, RecruitingNewsState>();

  private key(leagueId: number, season: number): string {
    return `${leagueId}:${season}`;
  }

  async load(leagueId: number, season: number): Promise<RecruitingNewsState> {
    const existing = this.rows.get(this.key(leagueId, season));
    return existing ? cloneState(existing) : defaultState(leagueId, season);
  }

  async save(state: RecruitingNewsState): Promise<void> {
    this.rows.set(this.key(state.leagueId, state.season), cloneState(state));
  }
}

class SupabaseRecruitingNewsStore implements RecruitingNewsStore {
  async load(leagueId: number, season: number): Promise<RecruitingNewsState> {
    const supabase = getSupabaseServiceClient();
    const { data, error } = await supabase
      .from("recruiting_news_state")
      .select(
        "league_id, season, baselined_at, seen_event_keys, last_announced_data_version, last_announced_period_id, previous_ranks",
      )
      .eq("league_id", leagueId)
      .eq("season", season)
      .maybeSingle<RecruitingNewsStateRow>();

    if (error) {
      throw new Error(`Failed to load recruiting news state: ${error.message}`);
    }

    if (!data) {
      return defaultState(leagueId, season);
    }

    return {
      leagueId: data.league_id,
      season: data.season,
      baselined: Boolean(data.baselined_at),
      seenEventKeys: capSeenEventKeys(data.seen_event_keys ?? []),
      ...(data.last_announced_data_version !== null
        ? { lastAnnouncedDataVersion: Number(data.last_announced_data_version) }
        : {}),
      ...(data.last_announced_period_id !== null
        ? { lastAnnouncedPeriodId: data.last_announced_period_id }
        : {}),
      previousRanks: normalizeRanks(data.previous_ranks),
    };
  }

  async save(state: RecruitingNewsState): Promise<void> {
    const supabase = getSupabaseServiceClient();
    const capped = capSeenEventKeys(state.seenEventKeys);
    const { error } = await supabase.from("recruiting_news_state").upsert(
      {
        league_id: state.leagueId,
        season: state.season,
        baselined_at: state.baselined ? new Date().toISOString() : null,
        seen_event_keys: capped,
        last_announced_data_version: state.lastAnnouncedDataVersion ?? null,
        last_announced_period_id: state.lastAnnouncedPeriodId ?? null,
        previous_ranks: normalizeRanks(state.previousRanks),
        updated_at: new Date().toISOString(),
      },
      { onConflict: "league_id,season" },
    );

    if (error) {
      throw new Error(`Failed to save recruiting news state: ${error.message}`);
    }
  }
}

const globalForRecruitingNewsStore = globalThis as typeof globalThis & {
  recruitingNewsStore?: RecruitingNewsStore;
  recruitingNewsStoreWarned?: boolean;
};

export function getRecruitingNewsStore(): RecruitingNewsStore {
  if (!globalForRecruitingNewsStore.recruitingNewsStore) {
    if (hasSupabaseServiceCredentials()) {
      globalForRecruitingNewsStore.recruitingNewsStore = new SupabaseRecruitingNewsStore();
    } else {
      if (!globalForRecruitingNewsStore.recruitingNewsStoreWarned) {
        globalForRecruitingNewsStore.recruitingNewsStoreWarned = true;
        console.warn(
          "[bot] Supabase credentials not configured; using in-memory recruiting news store (state will not persist across restarts).",
        );
      }
      globalForRecruitingNewsStore.recruitingNewsStore = new InMemoryRecruitingNewsStore();
    }
  }
  return globalForRecruitingNewsStore.recruitingNewsStore;
}
