import { getSupabaseServiceClient, hasSupabaseServiceCredentials } from "@/lib/supabase/service";
import type { StoredNearMiss } from "./matching";
import type { PvpSchedulerSettings } from "./window";

export type PvpStatus = "requested" | "scheduled" | "no_overlap" | "closed";
export type PvpCloseReason = "played" | "period_advanced" | "window_passed" | "no_window" | "commissioner";
export type Side = "home" | "away";
export const SIDES: readonly Side[] = ["home", "away"];

export interface PvpScheduleRow {
  game_key: number;
  dynasty_id: string;
  league_id: number;
  season_year: number;
  period_key: string;
  week_index: number;
  week_label: string;
  home_discord_user_id: string | null;
  away_discord_user_id: string | null;
  home_member_user_id: number;
  away_member_user_id: number;
  home_coach_name: string;
  away_coach_name: string;
  home_team_name: string;
  away_team_name: string;
  grid_start_at: string;
  window_end_at: string;
  status: PvpStatus;
  close_reason: PvpCloseReason | null;
  home_availability_mask: number | null;
  away_availability_mask: number | null;
  home_submitted_at: string | null;
  away_submitted_at: string | null;
  scheduled_at: string | null;
  backup_at: string | null;
  near_misses: StoredNearMiss[] | null;
  home_request_claimed_at: string | null;
  home_request_sent_at: string | null;
  home_request_attempts: number;
  home_request_failed: boolean;
  away_request_claimed_at: string | null;
  away_request_sent_at: string | null;
  away_request_attempts: number;
  away_request_failed: boolean;
  result_version: number;
  notified_version: number;
  notify_claimed_at: string | null;
  notify_not_before: string | null;
  previous_scheduled_at: string | null;
  reschedule_count: number;
  announced_status: string | null;
  announced_scheduled_at: string | null;
  announced_backup_at: string | null;
  last_editor_discord_user_id: string | null;
  home_result_notified_version: number;
  away_result_notified_version: number;
  home_result_attempts: number;
  away_result_attempts: number;
  home_result_failed: boolean;
  away_result_failed: boolean;
  lobby_message_id: string | null;
  commissioner_alert_version: number;
  home_reminder_claimed_at: string | null;
  home_reminder_sent_at: string | null;
  home_reminder_attempts: number;
  home_reminder_failed: boolean;
  away_reminder_claimed_at: string | null;
  away_reminder_sent_at: string | null;
  away_reminder_attempts: number;
  away_reminder_failed: boolean;
  deadline_risk: boolean;
  reset_count: number;
  created_at: string;
  updated_at: string;
}

export type NewPvpSchedule = Pick<
  PvpScheduleRow,
  | "game_key"
  | "dynasty_id"
  | "league_id"
  | "season_year"
  | "period_key"
  | "week_index"
  | "week_label"
  | "home_discord_user_id"
  | "away_discord_user_id"
  | "home_member_user_id"
  | "away_member_user_id"
  | "home_coach_name"
  | "away_coach_name"
  | "home_team_name"
  | "away_team_name"
  | "grid_start_at"
  | "window_end_at"
  | "status"
  | "close_reason"
>;

export type DeliveryKind = "request" | "reminder";
export const CLEAR_RESULT_DELIVERY_ATTEMPTS: Partial<PvpScheduleRow> = {
  home_result_attempts: 0,
  away_result_attempts: 0,
  home_result_failed: false,
  away_result_failed: false,
};
export const CLAIM_TTL_MS = 10 * 60 * 1000;
export const MAX_DELIVERY_ATTEMPTS = 5;

export interface PvpStore {
  getSettings(dynastyId: string): Promise<PvpSchedulerSettings | null>;
  get(gameKey: number): Promise<PvpScheduleRow | null>;
  insert(row: NewPvpSchedule): Promise<void>;
  listOpen(dynastyId: string): Promise<PvpScheduleRow[]>;
  listByKeys(keys: number[]): Promise<PvpScheduleRow[]>;
  listForCommissioner(dynastyId: string, currentPeriod: string | null): Promise<PvpScheduleRow[]>;
  /* Conditional update: matches only if none of the game state fields changed. */
  compareAndSet(expected: PvpScheduleRow, patch: Partial<PvpScheduleRow>, nowIso: string, requireUnchanged?: boolean): Promise<PvpScheduleRow | null>;
  fillLink(gameKey: number, side: Side, discordUserId: string, nowIso: string): Promise<void>;
  claimDelivery(row: PvpScheduleRow, side: Side, kind: DeliveryKind, nowMs: number): Promise<PvpScheduleRow | null>;
  finishDelivery(
    claimed: PvpScheduleRow,
    side: Side,
    kind: DeliveryKind,
    outcome: "sent" | "retry" | "failed",
    nowIso: string,
  ): Promise<void>;
  claimNotification(row: PvpScheduleRow, nowMs: number): Promise<PvpScheduleRow | null>;
  updateNotification(claimed: PvpScheduleRow, patch: Partial<PvpScheduleRow>, nowIso: string, resultVersion?: number): Promise<PvpScheduleRow | null>;
  saveLobbyMessage(gameKey: number, messageId: string, nowIso: string): Promise<void>;
  getTimeZones(ids: Array<string | null | undefined>): Promise<Map<string, string>>;
  setTimeZone(id: string, timeZone: string, nowIso: string): Promise<void>;
  prune(dynastyId: string, currentSeason: number): Promise<{ compacted: number; deleted: number }>;
}

export function sideOf(row: PvpScheduleRow, discordUserId: string | null | undefined): Side | null {
  if (!discordUserId) return null;
  if (row.home_discord_user_id === discordUserId) return "home";
  if (row.away_discord_user_id === discordUserId) return "away";
  return null;
}

type Row = PvpScheduleRow;
type Result = { data: unknown; error: { message: string } | null; count?: number | null };
/* The database adapter is isolated here to keep query chaining readable. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Query = any;

function check(result: Result, action: string): unknown {
  if (result.error) throw new Error("PvP scheduler: " + action + " failed: " + result.error.message);
  return result.data;
}

function normalize(value: unknown): Row {
  const row = value as Row;
  return {
    ...row,
    game_key: Number(row.game_key),
    league_id: Number(row.league_id),
    home_member_user_id: Number(row.home_member_user_id),
    away_member_user_id: Number(row.away_member_user_id),
    home_availability_mask: row.home_availability_mask === null || row.home_availability_mask === undefined ? null : Number(row.home_availability_mask),
    away_availability_mask: row.away_availability_mask === null || row.away_availability_mask === undefined ? null : Number(row.away_availability_mask),
  };
}

function rows(result: Result, action: string): Row[] {
  const data = check(result, action);
  return Array.isArray(data) ? data.map(normalize) : [];
}

function first(result: Result, action: string): Row | null {
  return rows(result, action)[0] ?? null;
}

function matchValue(q: Query, column: string, value: unknown): Query {
  return value === null || value === undefined ? q.is(column, null) : q.eq(column, value);
}

export function createPvpStore(getClient: () => Query): PvpStore {
  const table = () => getClient().from("pvp_game_schedules");
  const update = (patch: Partial<Row>, nowIso: string): Query =>
    table().update({ ...patch, updated_at: nowIso });

  return {
    async getSettings(dynastyId) {
      const result = await getClient()
        .from("pvp_scheduler_settings")
        .select("*")
        .eq("dynasty_id", dynastyId)
        .maybeSingle();
      return (check(result, "load settings") as PvpSchedulerSettings | null) ?? null;
    },
    async get(gameKey) {
      return first(await table().select("*").eq("game_key", gameKey), "load game");
    },
    async insert(row) {
      check(await table().upsert(row, { onConflict: "game_key", ignoreDuplicates: true }), "create game");
    },
    async listOpen(dynastyId) {
      return rows(await table().select("*").eq("dynasty_id", dynastyId).neq("status", "closed"), "load open games");
    },
    async listByKeys(keys) {
      const unique = [...new Set(keys)];
      if (!unique.length) return [];
      return rows(await table().select("*").in("game_key", unique), "load games");
    },
    async listForCommissioner(dynastyId, currentPeriod) {
      const recent = rows(
        await table().select("*").eq("dynasty_id", dynastyId).order("created_at", { ascending: false }).limit(30),
        "load recent games",
      );
      if (!currentPeriod) return recent;
      const current = rows(
        await table().select("*").eq("dynasty_id", dynastyId).eq("period_key", currentPeriod),
        "load current games",
      );
      const map = new Map<number, Row>();
      for (const row of [...current, ...recent]) map.set(row.game_key, row);
      return [...map.values()];
    },
    async compareAndSet(expected, patch, nowIso, requireUnchanged = false) {
      const previous = Date.parse(expected.updated_at);
      const next = Date.parse(nowIso);
      const stamp = Number.isFinite(previous) && next <= previous ? new Date(previous + 1).toISOString() : nowIso;
      const changes: Partial<Row> =
        patch.result_version !== undefined && patch.result_version !== expected.result_version
          ? { ...patch, ...CLEAR_RESULT_DELIVERY_ATTEMPTS }
          : patch;
      let q = update(changes, stamp)
        .eq("game_key", expected.game_key)
        .eq("status", expected.status)
        .eq("reset_count", expected.reset_count)
        .eq("result_version", expected.result_version)
        .eq("deadline_risk", expected.deadline_risk);
      q = matchValue(q, "home_availability_mask", expected.home_availability_mask);
      q = matchValue(q, "away_availability_mask", expected.away_availability_mask);
      q = matchValue(q, "home_submitted_at", expected.home_submitted_at);
      q = matchValue(q, "away_submitted_at", expected.away_submitted_at);
      if (requireUnchanged) q = q.eq("updated_at", expected.updated_at);
      q = matchValue(q, "home_discord_user_id", expected.home_discord_user_id);
      q = matchValue(q, "away_discord_user_id", expected.away_discord_user_id);
      return first(await q.select("*"), "update game");
    },
    async fillLink(gameKey, side, discordUserId, nowIso) {
      const patch = { [side + "_discord_user_id"]: discordUserId } as Partial<Row>;
      check(
        await update(patch, nowIso)
          .eq("game_key", gameKey)
          .in("status", ["requested", "no_overlap"])
          .is(side + "_discord_user_id", null)
          .select("game_key"),
        "link coach",
      );
    },
    async claimDelivery(row, side, kind, nowMs) {
      const prefix = side + "_" + kind;
      const nowIso = new Date(nowMs).toISOString();
      const attempts = row[(prefix + "_attempts") as keyof Row] as number;
      if (attempts >= MAX_DELIVERY_ATTEMPTS) return null;
      let q = update(
        {
          [prefix + "_claimed_at"]: nowIso,
          [prefix + "_attempts"]: attempts + 1,
        } as Partial<Row>,
        nowIso,
      )
        .eq("game_key", row.game_key)
        .eq("reset_count", row.reset_count)
        .eq(prefix + "_attempts", attempts)
        .is(prefix + "_sent_at", null)
        .lt(prefix + "_attempts", MAX_DELIVERY_ATTEMPTS)
        .or(prefix + "_claimed_at.is.null," + prefix + "_claimed_at.lt." + new Date(nowMs - CLAIM_TTL_MS).toISOString());
      if (kind === "request") {
        q = q.eq(side + "_request_failed", false).in("status", ["requested", "no_overlap"]);
      } else {
        q = q.eq(side + "_reminder_failed", false).eq("status", "scheduled").eq("scheduled_at", row.scheduled_at).gt("scheduled_at", nowIso);
      }
      return first(await q.select("*"), "claim " + kind);
    },
    async finishDelivery(claimed, side, kind, outcome, nowIso) {
      const prefix = side + "_" + kind;
      const patch: Record<string, unknown> = { [prefix + "_claimed_at"]: null };
      if (outcome === "sent") patch[prefix + "_sent_at"] = nowIso;
      if (outcome === "failed") {
        patch[prefix + "_failed"] = true;
      }
      const claimedAt = claimed[(prefix + "_claimed_at") as keyof Row];
      let q = update(patch as Partial<Row>, nowIso)
        .eq("game_key", claimed.game_key)
        .eq("reset_count", claimed.reset_count)
        .eq(prefix + "_claimed_at", claimedAt);
      if (kind === "reminder") q = matchValue(q, "scheduled_at", claimed.scheduled_at);
      check(await q.select("game_key"), "finish " + kind);
    },
    async claimNotification(row, nowMs) {
      if (row.notified_version >= row.result_version) return null;
      if (row.notify_not_before && Date.parse(row.notify_not_before) > nowMs) return null;
      const nowIso = new Date(nowMs).toISOString();
      const q = update({ notify_claimed_at: nowIso }, nowIso)
        .eq("game_key", row.game_key)
        .eq("reset_count", row.reset_count)
        .eq("result_version", row.result_version)
        .lt("notified_version", row.result_version)
        .in("status", ["scheduled", "no_overlap"])
        .or("notify_not_before.is.null,notify_not_before.lte." + nowIso)
        .or("notify_claimed_at.is.null,notify_claimed_at.lt." + new Date(nowMs - CLAIM_TTL_MS).toISOString());
      return first(await q.select("*"), "claim result notification");
    },
    async updateNotification(claimed, patch, nowIso, resultVersion) {
      let q = update(patch, nowIso)
        .eq("game_key", claimed.game_key)
        .eq("reset_count", claimed.reset_count)
        .eq("notify_claimed_at", claimed.notify_claimed_at);
      if (resultVersion !== undefined) q = q.eq("result_version", resultVersion);
      return first(await q.select("*"), "finish result notification");
    },
    async saveLobbyMessage(gameKey, messageId, nowIso) {
      check(await update({ lobby_message_id: messageId }, nowIso).eq("game_key", gameKey).is("lobby_message_id", null).select("game_key"), "save lobby message");
    },
    async getTimeZones(ids) {
      const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
      const map = new Map<string, string>();
      if (!unique.length) return map;
      const data = check(
        await getClient().from("coach_timezones").select("discord_user_id,time_zone").in("discord_user_id", unique),
        "load time zones",
      ) as Array<{ discord_user_id: string; time_zone: string }> | null;
      for (const item of data ?? []) map.set(item.discord_user_id, item.time_zone);
      return map;
    },
    async setTimeZone(id, timeZone, nowIso) {
      check(
        await getClient()
          .from("coach_timezones")
          .upsert({ discord_user_id: id, time_zone: timeZone, updated_at: nowIso }, { onConflict: "discord_user_id" }),
        "save time zone",
      );
    },
    async prune(dynastyId, currentSeason) {
      const compacted = check(
        await table()
          .update({
            home_availability_mask: null,
            away_availability_mask: null,
            near_misses: null,
            home_request_claimed_at: null,
            away_request_claimed_at: null,
            notify_claimed_at: null,
            home_reminder_claimed_at: null,
            away_reminder_claimed_at: null,
          })
          .eq("dynasty_id", dynastyId)
          .eq("status", "closed")
          .or(
            "home_availability_mask.not.is.null,away_availability_mask.not.is.null,near_misses.not.is.null,home_request_claimed_at.not.is.null,away_request_claimed_at.not.is.null,notify_claimed_at.not.is.null,home_reminder_claimed_at.not.is.null,away_reminder_claimed_at.not.is.null",
          )
          .select("game_key"),
        "compact closed games",
      ) as unknown[] | null;
      const deleted = check(
        await table()
          .delete()
          .eq("dynasty_id", dynastyId)
          .eq("status", "closed")
          .lt("season_year", currentSeason - 1)
          .select("game_key"),
        "delete old games",
      ) as unknown[] | null;
      return { compacted: compacted?.length ?? 0, deleted: deleted?.length ?? 0 };
    },
  };
}

let defaultStore: PvpStore | null = null;

export function getPvpStore(): PvpStore {
  if (!defaultStore) {
    defaultStore = createPvpStore(() => {
      if (!hasSupabaseServiceCredentials()) throw new Error("PvP scheduler: Supabase is not configured.");
      return getSupabaseServiceClient();
    });
  }
  return defaultStore;
}

export async function listPvpSchedulesByGameKeys(keys: number[]): Promise<PvpScheduleRow[]> {
  return getPvpStore().listByKeys(keys);
}
