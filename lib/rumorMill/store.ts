import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseServiceClient, hasSupabaseServiceCredentials } from "@/lib/supabase/service";
import type { RumorSeverityTier, RumorXpostStatus, StoredRumorRow } from "./types";

export interface UpsertRumorInput {
  dynastyId: string;
  leagueId: number;
  seasonYear: number;
  weekIndex: number;
  periodKey: string;
  weekLabel: string;
  dedupeKey: string;
  recruitKey: number;
  recruitName: string;
  recruitPosition: string;
  recruitStars: number;
  recruitStage: string;
  subjectTeamKey: number;
  subjectTeamName: string;
  subjectCoachName: string;
  rivalTeamName: string | null;
  categoryKey: string;
  severityTier: RumorSeverityTier;
  heatScore: number;
  headline: string;
  rumorText: string;
  personaId: string;
  signalsJson: Record<string, unknown>;
}

export interface RumorArchivePeriod {
  periodKey: string;
  seasonYear: number;
  weekIndex: number;
  weekLabel: string;
  count: number;
  maxHeatScore: number;
}

export interface RumorMillStore {
  upsertRumors(rows: readonly UpsertRumorInput[]): Promise<number>;
  listRumorsForPeriod(dynastyId: string, periodKey: string): Promise<StoredRumorRow[]>;
  listRecentRumors(dynastyId: string, limit?: number): Promise<StoredRumorRow[]>;
  listArchivePeriods(dynastyId: string): Promise<RumorArchivePeriod[]>;
  countPostedForWeek(dynastyId: string, seasonYear: number, weekIndex: number): Promise<number>;
  countPendingForPeriod(dynastyId: string, periodKey: string): Promise<number>;
  getTopPendingForPeriod(dynastyId: string, periodKey: string): Promise<StoredRumorRow | null>;
  markRumorPosted(input: {
    id: string;
    channelId: string;
    messageId: string;
    postedAt?: string;
  }): Promise<void>;
  markRumorSkipped(id: string): Promise<void>;
}

function mapRow(raw: Record<string, unknown>): StoredRumorRow {
  return {
    id: String(raw.id),
    dynastyId: String(raw.dynasty_id),
    leagueId: Number(raw.league_id),
    seasonYear: Number(raw.season_year),
    weekIndex: Number(raw.week_index),
    periodKey: String(raw.period_key),
    weekLabel: String(raw.week_label),
    dedupeKey: String(raw.dedupe_key),
    recruitKey: Number(raw.recruit_key),
    recruitName: String(raw.recruit_name),
    recruitPosition: String(raw.recruit_position),
    recruitStars: Number(raw.recruit_stars),
    recruitStage: String(raw.recruit_stage),
    subjectTeamKey: Number(raw.subject_team_key),
    subjectTeamName: String(raw.subject_team_name),
    subjectCoachName: String(raw.subject_coach_name),
    rivalTeamName: raw.rival_team_name ? String(raw.rival_team_name) : null,
    categoryKey: String(raw.category_key),
    severityTier: String(raw.severity_tier) as RumorSeverityTier,
    heatScore: Number(raw.heat_score),
    headline: String(raw.headline),
    rumorText: String(raw.rumor_text),
    personaId: String(raw.persona_id),
    signalsJson: (raw.signals_json as Record<string, unknown>) ?? {},
    xpostStatus: String(raw.xpost_status) as RumorXpostStatus,
    discordChannelId: raw.discord_channel_id ? String(raw.discord_channel_id) : null,
    discordMessageId: raw.discord_message_id ? String(raw.discord_message_id) : null,
    postedAt: raw.posted_at ? String(raw.posted_at) : null,
    createdAt: String(raw.created_at),
    updatedAt: String(raw.updated_at),
  };
}

export class SupabaseRumorMillStore implements RumorMillStore {
  constructor(private readonly client: SupabaseClient) {}

  async upsertRumors(rows: readonly UpsertRumorInput[]): Promise<number> {
    if (rows.length === 0) return 0;
    const nowIso = new Date().toISOString();
    const payload = rows.map((r) => ({
      dynasty_id: r.dynastyId,
      league_id: r.leagueId,
      season_year: r.seasonYear,
      week_index: r.weekIndex,
      period_key: r.periodKey,
      week_label: r.weekLabel,
      dedupe_key: r.dedupeKey,
      recruit_key: r.recruitKey,
      recruit_name: r.recruitName,
      recruit_position: r.recruitPosition,
      recruit_stars: r.recruitStars,
      recruit_stage: r.recruitStage,
      subject_team_key: r.subjectTeamKey,
      subject_team_name: r.subjectTeamName,
      subject_coach_name: r.subjectCoachName,
      rival_team_name: r.rivalTeamName,
      category_key: r.categoryKey,
      severity_tier: r.severityTier,
      heat_score: r.heatScore,
      headline: r.headline,
      rumor_text: r.rumorText,
      persona_id: r.personaId,
      signals_json: r.signalsJson,
      updated_at: nowIso,
    }));

    const { error, data } = await this.client
      .from("dynasty_rumor_mill")
      .upsert(payload, { onConflict: "dynasty_id,period_key,dedupe_key", ignoreDuplicates: true })
      .select("id");

    if (error) throw error;
    return Array.isArray(data) ? data.length : 0;
  }

  async listRumorsForPeriod(dynastyId: string, periodKey: string): Promise<StoredRumorRow[]> {
    const { data, error } = await this.client
      .from("dynasty_rumor_mill")
      .select("*")
      .eq("dynasty_id", dynastyId)
      .eq("period_key", periodKey)
      .order("heat_score", { ascending: false })
      .order("recruit_stars", { ascending: false })
      .order("created_at", { ascending: true });

    if (error) throw error;
    return (data ?? []).map((r) => mapRow(r as Record<string, unknown>));
  }

  async listRecentRumors(dynastyId: string, limit = 50): Promise<StoredRumorRow[]> {
    const { data, error } = await this.client
      .from("dynasty_rumor_mill")
      .select("*")
      .eq("dynasty_id", dynastyId)
      .order("season_year", { ascending: false })
      .order("week_index", { ascending: false })
      .order("heat_score", { ascending: false })
      .limit(limit);

    if (error) throw error;
    return (data ?? []).map((r) => mapRow(r as Record<string, unknown>));
  }

  async listArchivePeriods(dynastyId: string): Promise<RumorArchivePeriod[]> {
    const { data, error } = await this.client
      .from("dynasty_rumor_mill")
      .select("period_key, season_year, week_index, week_label, heat_score")
      .eq("dynasty_id", dynastyId)
      .order("season_year", { ascending: false })
      .order("week_index", { ascending: false });

    if (error) throw error;
    const byPeriod = new Map<string, RumorArchivePeriod>();
    for (const raw of data ?? []) {
      const r = raw as Record<string, unknown>;
      const key = String(r.period_key);
      const existing = byPeriod.get(key);
      const heat = Number(r.heat_score ?? 0);
      if (existing) {
        existing.count += 1;
        if (heat > existing.maxHeatScore) existing.maxHeatScore = heat;
      } else {
        byPeriod.set(key, {
          periodKey: key,
          seasonYear: Number(r.season_year),
          weekIndex: Number(r.week_index),
          weekLabel: String(r.week_label),
          count: 1,
          maxHeatScore: heat,
        });
      }
    }
    return [...byPeriod.values()];
  }

  async countPostedForWeek(
    dynastyId: string,
    seasonYear: number,
    weekIndex: number,
  ): Promise<number> {
    const { count, error } = await this.client
      .from("dynasty_rumor_mill")
      .select("id", { count: "exact", head: true })
      .eq("dynasty_id", dynastyId)
      .eq("season_year", seasonYear)
      .eq("week_index", weekIndex)
      .eq("xpost_status", "posted");

    if (error) throw error;
    return count ?? 0;
  }

  async countPendingForPeriod(dynastyId: string, periodKey: string): Promise<number> {
    const { count, error } = await this.client
      .from("dynasty_rumor_mill")
      .select("id", { count: "exact", head: true })
      .eq("dynasty_id", dynastyId)
      .eq("period_key", periodKey)
      .eq("xpost_status", "pending");

    if (error) throw error;
    return count ?? 0;
  }

  async getTopPendingForPeriod(dynastyId: string, periodKey: string): Promise<StoredRumorRow | null> {
    const { data, error } = await this.client
      .from("dynasty_rumor_mill")
      .select("*")
      .eq("dynasty_id", dynastyId)
      .eq("period_key", periodKey)
      .eq("xpost_status", "pending")
      .order("heat_score", { ascending: false })
      .order("recruit_stars", { ascending: false })
      .limit(1);

    if (error) throw error;
    const first = data?.[0];
    return first ? mapRow(first as Record<string, unknown>) : null;
  }

  async markRumorPosted(input: {
    id: string;
    channelId: string;
    messageId: string;
    postedAt?: string;
  }): Promise<void> {
    const nowIso = input.postedAt ?? new Date().toISOString();
    const { error } = await this.client
      .from("dynasty_rumor_mill")
      .update({
        xpost_status: "posted",
        discord_channel_id: input.channelId,
        discord_message_id: input.messageId,
        posted_at: nowIso,
        updated_at: nowIso,
      })
      .eq("id", input.id);

    if (error) throw error;
  }

  async markRumorSkipped(id: string): Promise<void> {
    const { error } = await this.client
      .from("dynasty_rumor_mill")
      .update({
        xpost_status: "skipped",
        updated_at: new Date().toISOString(),
      })
      .eq("id", id);

    if (error) throw error;
  }
}

export class InMemoryRumorMillStore implements RumorMillStore {
  private readonly rows = new Map<string, StoredRumorRow>();
  private seq = 1;

  async upsertRumors(rows: readonly UpsertRumorInput[]): Promise<number> {
    let inserted = 0;
    const now = new Date().toISOString();
    for (const r of rows) {
      const key = r.dynastyId + "::" + r.periodKey + "::" + r.dedupeKey;
      if (this.rows.has(key)) continue;
      this.rows.set(key, {
        ...r,
        id: "rumor-" + this.seq++,
        xpostStatus: "pending",
        discordChannelId: null,
        discordMessageId: null,
        postedAt: null,
        createdAt: now,
        updatedAt: now,
      });
      inserted += 1;
    }
    return inserted;
  }

  async listRumorsForPeriod(dynastyId: string, periodKey: string): Promise<StoredRumorRow[]> {
    return [...this.rows.values()]
      .filter((r) => r.dynastyId === dynastyId && r.periodKey === periodKey)
      .sort((a, b) => b.heatScore - a.heatScore || b.recruitStars - a.recruitStars);
  }

  async listRecentRumors(dynastyId: string, limit = 50): Promise<StoredRumorRow[]> {
    return [...this.rows.values()]
      .filter((r) => r.dynastyId === dynastyId)
      .sort((a, b) => b.seasonYear - a.seasonYear || b.weekIndex - a.weekIndex || b.heatScore - a.heatScore)
      .slice(0, limit);
  }

  async listArchivePeriods(dynastyId: string): Promise<RumorArchivePeriod[]> {
    const byPeriod = new Map<string, RumorArchivePeriod>();
    for (const r of this.rows.values()) {
      if (r.dynastyId !== dynastyId) continue;
      const existing = byPeriod.get(r.periodKey);
      if (existing) {
        existing.count += 1;
        if (r.heatScore > existing.maxHeatScore) existing.maxHeatScore = r.heatScore;
      } else {
        byPeriod.set(r.periodKey, {
          periodKey: r.periodKey,
          seasonYear: r.seasonYear,
          weekIndex: r.weekIndex,
          weekLabel: r.weekLabel,
          count: 1,
          maxHeatScore: r.heatScore,
        });
      }
    }
    return [...byPeriod.values()].sort((a, b) => b.seasonYear - a.seasonYear || b.weekIndex - a.weekIndex);
  }

  async countPostedForWeek(dynastyId: string, seasonYear: number, weekIndex: number): Promise<number> {
    return [...this.rows.values()].filter(
      (r) =>
        r.dynastyId === dynastyId &&
        r.seasonYear === seasonYear &&
        r.weekIndex === weekIndex &&
        r.xpostStatus === "posted",
    ).length;
  }

  async countPendingForPeriod(dynastyId: string, periodKey: string): Promise<number> {
    return [...this.rows.values()].filter(
      (r) => r.dynastyId === dynastyId && r.periodKey === periodKey && r.xpostStatus === "pending",
    ).length;
  }

  async getTopPendingForPeriod(dynastyId: string, periodKey: string): Promise<StoredRumorRow | null> {
    const list = (await this.listRumorsForPeriod(dynastyId, periodKey)).filter(
      (r) => r.xpostStatus === "pending",
    );
    return list[0] ?? null;
  }

  async markRumorPosted(input: { id: string; channelId: string; messageId: string; postedAt?: string }): Promise<void> {
    for (const r of this.rows.values()) {
      if (r.id === input.id) {
        r.xpostStatus = "posted";
        r.discordChannelId = input.channelId;
        r.discordMessageId = input.messageId;
        r.postedAt = input.postedAt ?? new Date().toISOString();
      }
    }
  }

  async markRumorSkipped(id: string): Promise<void> {
    for (const r of this.rows.values()) {
      if (r.id === id) r.xpostStatus = "skipped";
    }
  }
}

let cachedStore: RumorMillStore | null = null;

export function getRumorMillStore(): RumorMillStore {
  if (!cachedStore) {
    cachedStore = hasSupabaseServiceCredentials()
      ? new SupabaseRumorMillStore(getSupabaseServiceClient())
      : new InMemoryRumorMillStore();
  }
  return cachedStore;
}
