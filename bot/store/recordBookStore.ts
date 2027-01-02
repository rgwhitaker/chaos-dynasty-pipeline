import { activeRecordKeys, filterActiveRecords } from "../../lib/records/types";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseServiceClient, hasSupabaseServiceCredentials } from "@/lib/supabase/service";
import type {
  LeagueRecordEventRow,
  LeagueRecordRow,
  LeagueRecordSyncState,
  RecordAlertStatus,
  RecordCategory,
  RecordComparison,
  RecordEventKind,
  RecordPriorityTier,
  RecordScope,
  TiedHolder,
} from "@/lib/records/types";

export type InsertRecordEventInput = Omit<LeagueRecordEventRow, "id" | "createdAt" | "updatedAt">;

export interface RecordBookStore {
  listRecords(leagueId: number, category?: RecordCategory): Promise<LeagueRecordRow[]>;
  getRecord(leagueId: number, recordKey: string): Promise<LeagueRecordRow | undefined>;
  upsertRecord(record: LeagueRecordRow): Promise<void>;
  insertEvent(event: InsertRecordEventInput): Promise<LeagueRecordEventRow | undefined>;
  listPendingEvents(leagueId: number, season?: number, periodId?: number): Promise<LeagueRecordEventRow[]>;
  listEventsForPeriod(
    leagueId: number,
    season: number,
    periodId: number,
    statuses?: readonly RecordAlertStatus[],
  ): Promise<LeagueRecordEventRow[]>;
  listRecentEvents(leagueId: number, limit?: number): Promise<LeagueRecordEventRow[]>;
  markEventRolledToDigest(
    eventId: string,
    leagueId: number,
    recordKey: string,
    newValue: number,
  ): Promise<void>;
  claimAlert(eventId: string, claimToken: string): Promise<boolean>;
  completeAlert(input: {
    eventId: string;
    claimToken: string;
    personaId: string;
    broadcastCopy: string;
    channelId: string;
    messageId: string;
  }): Promise<void>;
  releaseAlert(eventId: string, claimToken: string, error?: string): Promise<void>;
  getSyncState(leagueId: number): Promise<LeagueRecordSyncState | undefined>;
  upsertSyncState(state: LeagueRecordSyncState): Promise<void>;
}

function toNum(v: unknown): number | undefined {
  if (v === null || v === undefined) return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

function mapRecordRow(row: Record<string, unknown>): LeagueRecordRow {
  return {
    leagueId: Number(row.league_id),
    recordKey: String(row.record_key),
    category: row.category as RecordCategory,
    scope: row.scope as RecordScope,
    comparison: (row.comparison as RecordComparison) ?? "higher",
    displayLabel: String(row.display_label),
    currentValue: Number(row.current_value),
    displayValue: String(row.display_value),
    holderKey: String(row.holder_key),
    holderMemberUserId: toNum(row.holder_member_user_id),
    holderUserName: row.holder_user_name ? String(row.holder_user_name) : undefined,
    holderTeamKey: toNum(row.holder_team_key),
    holderTeamName: row.holder_team_name ? String(row.holder_team_name) : undefined,
    holderPlayerKey: toNum(row.holder_player_key),
    holderPlayerName: row.holder_player_name ? String(row.holder_player_name) : undefined,
    holderPosition: row.holder_position ? String(row.holder_position) : undefined,
    opponentMemberUserId: toNum(row.opponent_member_user_id),
    opponentUserName: row.opponent_user_name ? String(row.opponent_user_name) : undefined,
    opponentTeamKey: toNum(row.opponent_team_key),
    opponentTeamName: row.opponent_team_name ? String(row.opponent_team_name) : undefined,
    season: Number(row.season),
    weekLabel: String(row.week_label),
    apiPeriodKey: String(row.api_period_key),
    gameKey: row.game_key ? String(row.game_key) : undefined,
    achievedAt: String(row.achieved_at),
    brokenFromValue: toNum(row.broken_from_value),
    brokenFromDisplayValue: row.broken_from_display_value ? String(row.broken_from_display_value) : undefined,
    brokenFromHolderKey: row.broken_from_holder_key ? String(row.broken_from_holder_key) : undefined,
    brokenFromMemberUserId: toNum(row.broken_from_member_user_id),
    brokenFromUserName: row.broken_from_user_name ? String(row.broken_from_user_name) : undefined,
    brokenFromTeamName: row.broken_from_team_name ? String(row.broken_from_team_name) : undefined,
    brokenFromPlayerName: row.broken_from_player_name ? String(row.broken_from_player_name) : undefined,
    lastAnnouncedValue: toNum(row.last_announced_value),
    lastAnnouncedAt: row.last_announced_at ? String(row.last_announced_at) : undefined,
    tiedHolders: Array.isArray(row.tied_holders) ? (row.tied_holders as TiedHolder[]) : [],
    isBaseline: Boolean(row.is_baseline),
    metadata: (row.metadata && typeof row.metadata === "object" ? row.metadata : {}) as Record<string, unknown>,
    createdAt: row.created_at ? String(row.created_at) : undefined,
    updatedAt: row.updated_at ? String(row.updated_at) : undefined,
  };
}

function mapEventRow(row: Record<string, unknown>): LeagueRecordEventRow {
  return {
    id: String(row.id),
    leagueId: Number(row.league_id),
    recordKey: String(row.record_key),
    category: row.category as RecordCategory,
    eventKind: row.event_kind as RecordEventKind,
    season: Number(row.season),
    periodId: Number(row.period_id),
    weekLabel: String(row.week_label),
    apiPeriodKey: String(row.api_period_key),
    gameKey: row.game_key ? String(row.game_key) : undefined,
    holderKey: String(row.holder_key),
    holderMemberUserId: toNum(row.holder_member_user_id),
    holderUserName: row.holder_user_name ? String(row.holder_user_name) : undefined,
    holderTeamKey: toNum(row.holder_team_key),
    holderTeamName: row.holder_team_name ? String(row.holder_team_name) : undefined,
    holderPlayerKey: toNum(row.holder_player_key),
    holderPlayerName: row.holder_player_name ? String(row.holder_player_name) : undefined,
    holderPosition: row.holder_position ? String(row.holder_position) : undefined,
    opponentMemberUserId: toNum(row.opponent_member_user_id),
    opponentUserName: row.opponent_user_name ? String(row.opponent_user_name) : undefined,
    opponentTeamName: row.opponent_team_name ? String(row.opponent_team_name) : undefined,
    previousValue: toNum(row.previous_value),
    previousDisplayValue: row.previous_display_value ? String(row.previous_display_value) : undefined,
    previousHolderKey: row.previous_holder_key ? String(row.previous_holder_key) : undefined,
    previousMemberUserId: toNum(row.previous_member_user_id),
    previousUserName: row.previous_user_name ? String(row.previous_user_name) : undefined,
    previousTeamName: row.previous_team_name ? String(row.previous_team_name) : undefined,
    previousPlayerName: row.previous_player_name ? String(row.previous_player_name) : undefined,
    newValue: Number(row.new_value),
    newDisplayValue: String(row.new_display_value),
    priorityTier: Number(row.priority_tier) as RecordPriorityTier,
    priorityScore: Number(row.priority_score),
    alertStatus: row.alert_status as RecordAlertStatus,
    personaId: row.persona_id ? String(row.persona_id) : undefined,
    broadcastCopy: row.broadcast_copy ? String(row.broadcast_copy) : undefined,
    channelId: row.channel_id ? String(row.channel_id) : undefined,
    discordMessageId: row.discord_message_id ? String(row.discord_message_id) : undefined,
    claimToken: row.claim_token ? String(row.claim_token) : undefined,
    leaseUntil: row.lease_until ? String(row.lease_until) : undefined,
    attempts: Number(row.attempts ?? 0),
    lastError: row.last_error ? String(row.last_error) : undefined,
    postedAt: row.posted_at ? String(row.posted_at) : undefined,
    metadata: (row.metadata && typeof row.metadata === "object" ? row.metadata : {}) as Record<string, unknown>,
    createdAt: row.created_at ? String(row.created_at) : undefined,
    updatedAt: row.updated_at ? String(row.updated_at) : undefined,
  };
}

export class SupabaseRecordBookStore implements RecordBookStore {
  constructor(private readonly client: SupabaseClient = getSupabaseServiceClient()) {}

  async listRecords(leagueId: number, category?: RecordCategory): Promise<LeagueRecordRow[]> {
    let query = this.client
      .from("league_records")
      .select("*")
      .eq("league_id", leagueId)
      .order("category", { ascending: true })
      .order("record_key", { ascending: true });
    if (category) {
      query = query.eq("category", category);
    }
    const { data, error } = await query;
    if (error) throw new Error("Failed to list league_records: " + error.message);
    return (data ?? []).map((r) => mapRecordRow(r as Record<string, unknown>));
  }

  async getRecord(leagueId: number, recordKey: string): Promise<LeagueRecordRow | undefined> {
    const { data, error } = await this.client
      .from("league_records")
      .select("*")
      .eq("league_id", leagueId)
      .eq("record_key", recordKey)
      .maybeSingle();
    if (error) throw new Error("Failed to fetch league_records row: " + error.message);
    return data ? mapRecordRow(data as Record<string, unknown>) : undefined;
  }

  async upsertRecord(record: LeagueRecordRow): Promise<void> {
    const { error } = await this.client.from("league_records").upsert(
      {
        league_id: record.leagueId,
        record_key: record.recordKey,
        category: record.category,
        scope: record.scope,
        comparison: record.comparison,
        display_label: record.displayLabel,
        current_value: record.currentValue,
        display_value: record.displayValue,
        holder_key: record.holderKey,
        holder_member_user_id: record.holderMemberUserId ?? null,
        holder_user_name: record.holderUserName ?? null,
        holder_team_key: record.holderTeamKey ?? null,
        holder_team_name: record.holderTeamName ?? null,
        holder_player_key: record.holderPlayerKey ?? null,
        holder_player_name: record.holderPlayerName ?? null,
        holder_position: record.holderPosition ?? null,
        opponent_member_user_id: record.opponentMemberUserId ?? null,
        opponent_user_name: record.opponentUserName ?? null,
        opponent_team_key: record.opponentTeamKey ?? null,
        opponent_team_name: record.opponentTeamName ?? null,
        season: record.season,
        week_label: record.weekLabel,
        api_period_key: record.apiPeriodKey,
        game_key: record.gameKey ?? null,
        achieved_at: record.achievedAt,
        broken_from_value: record.brokenFromValue ?? null,
        broken_from_display_value: record.brokenFromDisplayValue ?? null,
        broken_from_holder_key: record.brokenFromHolderKey ?? null,
        broken_from_member_user_id: record.brokenFromMemberUserId ?? null,
        broken_from_user_name: record.brokenFromUserName ?? null,
        broken_from_team_name: record.brokenFromTeamName ?? null,
        broken_from_player_name: record.brokenFromPlayerName ?? null,
        last_announced_value: record.lastAnnouncedValue ?? null,
        last_announced_at: record.lastAnnouncedAt ?? null,
        tied_holders: record.tiedHolders,
        is_baseline: record.isBaseline,
        metadata: record.metadata,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "league_id,record_key" },
    );
    if (error) throw new Error("Failed to upsert league_records: " + error.message);
  }

  async insertEvent(event: InsertRecordEventInput): Promise<LeagueRecordEventRow | undefined> {
    const { data, error } = await this.client
      .from("league_record_events")
      .upsert(
        {
          league_id: event.leagueId,
          record_key: event.recordKey,
          category: event.category,
          event_kind: event.eventKind,
          season: event.season,
          period_id: event.periodId,
          week_label: event.weekLabel,
          api_period_key: event.apiPeriodKey,
          game_key: event.gameKey ?? null,
          holder_key: event.holderKey,
          holder_member_user_id: event.holderMemberUserId ?? null,
          holder_user_name: event.holderUserName ?? null,
          holder_team_key: event.holderTeamKey ?? null,
          holder_team_name: event.holderTeamName ?? null,
          holder_player_key: event.holderPlayerKey ?? null,
          holder_player_name: event.holderPlayerName ?? null,
          holder_position: event.holderPosition ?? null,
          opponent_member_user_id: event.opponentMemberUserId ?? null,
          opponent_user_name: event.opponentUserName ?? null,
          opponent_team_name: event.opponentTeamName ?? null,
          previous_value: event.previousValue ?? null,
          previous_display_value: event.previousDisplayValue ?? null,
          previous_holder_key: event.previousHolderKey ?? null,
          previous_member_user_id: event.previousMemberUserId ?? null,
          previous_user_name: event.previousUserName ?? null,
          previous_team_name: event.previousTeamName ?? null,
          previous_player_name: event.previousPlayerName ?? null,
          new_value: event.newValue,
          new_display_value: event.newDisplayValue,
          priority_tier: event.priorityTier,
          priority_score: event.priorityScore,
          alert_status: event.alertStatus,
          persona_id: event.personaId ?? null,
          broadcast_copy: event.broadcastCopy ?? null,
          channel_id: event.channelId ?? null,
          discord_message_id: event.discordMessageId ?? null,
          attempts: event.attempts,
          last_error: event.lastError ?? null,
          posted_at: event.postedAt ?? null,
          metadata: event.metadata,
        },
        {
          onConflict: "league_id,record_key,api_period_key,holder_key,new_value",
          ignoreDuplicates: true,
        },
      )
      .select("*")
      .maybeSingle();

    if (error) throw new Error("Failed to insert league_record_events: " + error.message);
    return data ? mapEventRow(data as Record<string, unknown>) : undefined;
  }

  async listPendingEvents(
    leagueId: number,
    season?: number,
    periodId?: number,
  ): Promise<LeagueRecordEventRow[]> {
    let query = this.client
      .from("league_record_events")
      .select("*")
      .eq("league_id", leagueId)
      .in("alert_status", ["pending", "failed"])
      .lt("attempts", 5)
      .order("priority_score", { ascending: false })
      .order("record_key", { ascending: true });
    if (season !== undefined) query = query.eq("season", season);
    if (periodId !== undefined) query = query.eq("period_id", periodId);
    const { data, error } = await query;
    if (error) throw new Error("Failed to list pending league_record_events: " + error.message);
    return (data ?? []).map((r) => mapEventRow(r as Record<string, unknown>));
  }

  async listEventsForPeriod(
    leagueId: number,
    season: number,
    periodId: number,
    statuses?: readonly RecordAlertStatus[],
  ): Promise<LeagueRecordEventRow[]> {
    let query = this.client
      .from("league_record_events")
      .select("*")
      .eq("league_id", leagueId)
      .eq("season", season)
      .eq("period_id", periodId)
      .order("priority_score", { ascending: false })
      .order("record_key", { ascending: true });
    if (statuses && statuses.length > 0) {
      query = query.in("alert_status", [...statuses]);
    }
    const { data, error } = await query;
    if (error) throw new Error("Failed to list period league_record_events: " + error.message);
    return (data ?? []).map((r) => mapEventRow(r as Record<string, unknown>));
  }

  async listRecentEvents(leagueId: number, limit = 15): Promise<LeagueRecordEventRow[]> {
    const { data, error } = await this.client
      .from("league_record_events")
      .select("*")
      .eq("league_id", leagueId)
      .in("alert_status", ["posted", "rolled_to_digest"])
      .in("record_key", activeRecordKeys())
      .order("created_at", { ascending: false })
      .limit(limit);
    if (error) throw new Error("Failed to list recent league_record_events: " + error.message);
    return (data ?? []).map((r) => mapEventRow(r as Record<string, unknown>));
  }

  async markEventRolledToDigest(
    eventId: string,
    leagueId: number,
    recordKey: string,
    newValue: number,
  ): Promise<void> {
    const nowIso = new Date().toISOString();
    const { error: eventErr } = await this.client
      .from("league_record_events")
      .update({ alert_status: "rolled_to_digest", updated_at: nowIso })
      .eq("id", eventId);
    if (eventErr) throw new Error("Failed to mark event rolled_to_digest: " + eventErr.message);

    const { error: recErr } = await this.client
      .from("league_records")
      .update({ last_announced_value: newValue, last_announced_at: nowIso, updated_at: nowIso })
      .eq("league_id", leagueId)
      .eq("record_key", recordKey);
    if (recErr) throw new Error("Failed to update last_announced_value: " + recErr.message);
  }

  async claimAlert(eventId: string, claimToken: string): Promise<boolean> {
    const { data, error } = await this.client.rpc("claim_record_alert", {
      p_event_id: eventId,
      p_claim_token: claimToken,
    });
    if (error) throw new Error("claim_record_alert failed: " + error.message);
    return Boolean(data);
  }

  async completeAlert(input: {
    eventId: string;
    claimToken: string;
    personaId: string;
    broadcastCopy: string;
    channelId: string;
    messageId: string;
  }): Promise<void> {
    const { error } = await this.client.rpc("complete_record_alert", {
      p_event_id: input.eventId,
      p_claim_token: input.claimToken,
      p_persona_id: input.personaId,
      p_broadcast_copy: input.broadcastCopy,
      p_channel_id: input.channelId,
      p_message_id: input.messageId,
    });
    if (error) throw new Error("complete_record_alert failed: " + error.message);
  }

  async releaseAlert(eventId: string, claimToken: string, errorMessage?: string): Promise<void> {
    const { error } = await this.client.rpc("release_record_alert", {
      p_event_id: eventId,
      p_claim_token: claimToken,
      p_error: errorMessage ?? null,
    });
    if (error) throw new Error("release_record_alert failed: " + error.message);
  }

  async getSyncState(leagueId: number): Promise<LeagueRecordSyncState | undefined> {
    const { data, error } = await this.client
      .from("league_record_sync_state")
      .select("*")
      .eq("league_id", leagueId)
      .maybeSingle();
    if (error) throw new Error("Failed to fetch league_record_sync_state: " + error.message);
    if (!data) return undefined;
    return {
      leagueId: Number(data.league_id),
      lastSeason: toNum(data.last_season),
      lastPeriodId: toNum(data.last_period_id),
      lastPeriodText: data.last_period_text ? String(data.last_period_text) : undefined,
      lastDataVersion: toNum(data.last_data_version),
      lastPersonaId: data.last_persona_id ? String(data.last_persona_id) : undefined,
      lastRunAt: data.last_run_at ? String(data.last_run_at) : undefined,
      updatedAt: data.updated_at ? String(data.updated_at) : undefined,
    };
  }

  async upsertSyncState(state: LeagueRecordSyncState): Promise<void> {
    const { error } = await this.client.from("league_record_sync_state").upsert(
      {
        league_id: state.leagueId,
        last_season: state.lastSeason ?? null,
        last_period_id: state.lastPeriodId ?? null,
        last_period_text: state.lastPeriodText ?? null,
        last_data_version: state.lastDataVersion ?? null,
        last_persona_id: state.lastPersonaId ?? null,
        last_run_at: state.lastRunAt ?? new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      { onConflict: "league_id" },
    );
    if (error) throw new Error("Failed to upsert league_record_sync_state: " + error.message);
  }
}

export class InMemoryRecordBookStore implements RecordBookStore {
  private readonly records = new Map<string, LeagueRecordRow>();
  private readonly events = new Map<string, LeagueRecordEventRow>();
  private readonly eventUniqueKeys = new Map<string, string>();
  private readonly syncStates = new Map<number, LeagueRecordSyncState>();

  private recordMapKey(leagueId: number, recordKey: string): string {
    return leagueId + ":" + recordKey;
  }

  private eventUniqueKey(e: {
    leagueId: number;
    recordKey: string;
    apiPeriodKey: string;
    holderKey: string;
    newValue: number;
  }): string {
    return [e.leagueId, e.recordKey, e.apiPeriodKey, e.holderKey, e.newValue].join("|");
  }

  async listRecords(leagueId: number, category?: RecordCategory): Promise<LeagueRecordRow[]> {
    return [...this.records.values()]
      .filter((r) => r.leagueId === leagueId && (!category || r.category === category))
      .sort((a, b) => a.category.localeCompare(b.category) || a.recordKey.localeCompare(b.recordKey))
      .map((r) => structuredClone(r));
  }

  async getRecord(leagueId: number, recordKey: string): Promise<LeagueRecordRow | undefined> {
    const rec = this.records.get(this.recordMapKey(leagueId, recordKey));
    return rec ? structuredClone(rec) : undefined;
  }

  async upsertRecord(record: LeagueRecordRow): Promise<void> {
    this.records.set(this.recordMapKey(record.leagueId, record.recordKey), structuredClone(record));
  }

  async insertEvent(event: InsertRecordEventInput): Promise<LeagueRecordEventRow | undefined> {
    const uKey = this.eventUniqueKey(event);
    if (this.eventUniqueKeys.has(uKey)) return undefined;
    const id = randomUUID();
    const nowIso = new Date().toISOString();
    const full: LeagueRecordEventRow = {
      ...structuredClone(event),
      id,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.events.set(id, full);
    this.eventUniqueKeys.set(uKey, id);
    return structuredClone(full);
  }

  async listPendingEvents(
    leagueId: number,
    season?: number,
    periodId?: number,
  ): Promise<LeagueRecordEventRow[]> {
    return [...this.events.values()]
      .filter(
        (e) =>
          e.leagueId === leagueId &&
          (e.alertStatus === "pending" || e.alertStatus === "failed") &&
          e.attempts < 5 &&
          (season === undefined || e.season === season) &&
          (periodId === undefined || e.periodId === periodId),
      )
      .sort((a, b) => b.priorityScore - a.priorityScore || a.recordKey.localeCompare(b.recordKey))
      .map((e) => structuredClone(e));
  }

  async listEventsForPeriod(
    leagueId: number,
    season: number,
    periodId: number,
    statuses?: readonly RecordAlertStatus[],
  ): Promise<LeagueRecordEventRow[]> {
    return [...this.events.values()]
      .filter(
        (e) =>
          e.leagueId === leagueId &&
          e.season === season &&
          e.periodId === periodId &&
          (!statuses || statuses.length === 0 || statuses.includes(e.alertStatus)),
      )
      .sort((a, b) => b.priorityScore - a.priorityScore || a.recordKey.localeCompare(b.recordKey))
      .map((e) => structuredClone(e));
  }

  async listRecentEvents(leagueId: number, limit = 15): Promise<LeagueRecordEventRow[]> {
    return filterActiveRecords([...this.events.values()])
      .filter(
        (e) =>
          e.leagueId === leagueId &&
          (e.alertStatus === "posted" || e.alertStatus === "rolled_to_digest"),
      )
      .sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""))
      .slice(0, limit)
      .map((e) => structuredClone(e));
  }

  async markEventRolledToDigest(
    eventId: string,
    leagueId: number,
    recordKey: string,
    newValue: number,
  ): Promise<void> {
    const nowIso = new Date().toISOString();
    const evt = this.events.get(eventId);
    if (evt) {
      evt.alertStatus = "rolled_to_digest";
      evt.updatedAt = nowIso;
    }
    const rec = this.records.get(this.recordMapKey(leagueId, recordKey));
    if (rec) {
      rec.lastAnnouncedValue = newValue;
      rec.lastAnnouncedAt = nowIso;
      rec.updatedAt = nowIso;
    }
  }

  async claimAlert(eventId: string, claimToken: string): Promise<boolean> {
    const evt = this.events.get(eventId);
    if (!evt || evt.attempts >= 5) return false;
    const now = Date.now();
    const leaseExpired = !evt.leaseUntil || Date.parse(evt.leaseUntil) < now;
    const eligible =
      evt.alertStatus === "pending" ||
      evt.alertStatus === "failed" ||
      (evt.alertStatus === "claimed" && leaseExpired);
    if (!eligible) return false;

    evt.alertStatus = "claimed";
    evt.claimToken = claimToken;
    evt.leaseUntil = new Date(now + 5 * 60_000).toISOString();
    evt.attempts += 1;
    evt.updatedAt = new Date(now).toISOString();
    return true;
  }

  async completeAlert(input: {
    eventId: string;
    claimToken: string;
    personaId: string;
    broadcastCopy: string;
    channelId: string;
    messageId: string;
  }): Promise<void> {
    const evt = this.events.get(input.eventId);
    if (!evt || evt.claimToken !== input.claimToken) return;
    const nowIso = new Date().toISOString();
    evt.alertStatus = "posted";
    evt.personaId = input.personaId;
    evt.broadcastCopy = input.broadcastCopy;
    evt.channelId = input.channelId;
    evt.discordMessageId = input.messageId;
    evt.claimToken = undefined;
    evt.leaseUntil = undefined;
    evt.lastError = undefined;
    evt.postedAt = nowIso;
    evt.updatedAt = nowIso;

    const rec = this.records.get(this.recordMapKey(evt.leagueId, evt.recordKey));
    if (rec) {
      rec.lastAnnouncedValue = evt.newValue;
      rec.lastAnnouncedAt = nowIso;
      rec.updatedAt = nowIso;
    }

    const sync = this.syncStates.get(evt.leagueId) ?? { leagueId: evt.leagueId };
    sync.lastPersonaId = input.personaId;
    sync.updatedAt = nowIso;
    this.syncStates.set(evt.leagueId, sync);
  }

  async releaseAlert(eventId: string, claimToken: string, errorMessage?: string): Promise<void> {
    const evt = this.events.get(eventId);
    if (!evt || evt.claimToken !== claimToken) return;
    evt.claimToken = undefined;
    evt.leaseUntil = undefined;
    evt.alertStatus = evt.postedAt ? "posted" : "failed";
    evt.lastError = errorMessage;
    evt.updatedAt = new Date().toISOString();
  }

  async getSyncState(leagueId: number): Promise<LeagueRecordSyncState | undefined> {
    const state = this.syncStates.get(leagueId);
    return state ? structuredClone(state) : undefined;
  }

  async upsertSyncState(state: LeagueRecordSyncState): Promise<void> {
    this.syncStates.set(state.leagueId, structuredClone(state));
  }
}

let cachedStore: RecordBookStore | undefined;

export function getRecordBookStore(): RecordBookStore {
  if (!cachedStore) {
    cachedStore = hasSupabaseServiceCredentials()
      ? new SupabaseRecordBookStore()
      : new InMemoryRecordBookStore();
  }
  return cachedStore;
}

export function setRecordBookStoreForTests(store: RecordBookStore | undefined): void {
  cachedStore = store;
}

/* Clear shared display caches after writes. Uses globalThis directly so older bot test loaders keep working. */
for (const storeClass of [InMemoryRecordBookStore, SupabaseRecordBookStore]) {
  const proto = storeClass.prototype as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
  for (const method of ["upsertRecord", "insertEvent"]) {
    const original = proto[method];
    proto[method] = async function (this: unknown, ...args: unknown[]) {
      let result: unknown;
      try {
        result = await original.apply(this, args);
      } catch (error) {
        invalidateDisplayAfterWrite();
        throw error;
      }
      invalidateDisplayAfterWrite();
      return result;
    };
  }
}

function invalidateDisplayAfterWrite(): void {
  const g = globalThis as typeof globalThis & {
    chaosDisplayCache?: {
      generation: number;
      blitzGeneration: number;
      entries: Map<string, unknown>;
      inflight: Map<string, unknown>;
    };
  };
  const cache = g.chaosDisplayCache;
  if (!cache) return;
  cache.generation += 1;
  cache.entries.clear();
  cache.inflight.clear();
}
