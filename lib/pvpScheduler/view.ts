import { logWarn } from "@/bot/logger";
import { hasSupabaseServiceCredentials } from "@/lib/supabase/service";
import { formatGranularWeekLabel } from "@/lib/season/labels";
import { getPvpContext, loadRowWindow, type PvpContext } from "./context";
import { selectedBlocks } from "./service";
import { sideOf, SIDES, MAX_DELIVERY_ATTEMPTS, type PvpScheduleRow, type PvpStatus } from "./store";
import { isValidTimeZone } from "./time";
import { isPeriodEligible, isSchedulerEnvDisabled } from "./window";

export interface PvpGridView {
  gameKey: number;
  weekLabel: string;
  homeCoachName: string;
  awayCoachName: string;
  homeTeamName: string;
  awayTeamName: string;
  status: PvpStatus;
  editable: boolean;
  closeReason: string | null;
  enabled: boolean;
  signedIn: boolean;
  isParticipant: boolean;
  side: "home" | "away" | null;
  opponentName: string | null;
  opponentSubmitted: boolean;
  submitted: boolean;
  blocks: string[];
  selectedBlocks: string[];
  windowEndAt: string;
  deadlineSource: "deadline" | "fallback_48h" | "paused_48h";
  deadlineAt: string | null;
  scheduledAt: string | null;
  backupAt: string | null;
  deadlineRisk: boolean;
  nearMisses: Array<{ home: string; away: string; gapMinutes: number }>;
  savedTimeZone: string | null;
}

export async function buildGridView(
  ctx: PvpContext,
  row: PvpScheduleRow,
  viewerId: string | null,
): Promise<PvpGridView> {
  const side = sideOf(row, viewerId);
  const week = await ctx.getWeek();
  const window = await loadRowWindow(ctx, row, week);
  const settings = await ctx.store.getSettings(row.dynasty_id);
  const zones = viewerId ? await ctx.store.getTimeZones([viewerId]) : new Map<string, string>();
  const saved = viewerId ? zones.get(viewerId) : undefined;
  const ended = week.apiPeriodKey !== row.period_key;
  const status: PvpStatus = ended && row.status !== "closed" ? "closed" : row.status;
  const open =
    status === "requested" ||
    status === "no_overlap" ||
    (status === "scheduled" && Boolean(row.scheduled_at) && ctx.now() < Date.parse(row.scheduled_at!));
  const enabled =
    isPeriodEligible(settings, {
      periodKey: row.period_key,
      seasonYear: row.season_year,
      weekIndex: row.week_index,
    }) || (status === "closed" && !isSchedulerEnvDisabled());
  const opponentSide = side === "home" ? "away" : "home";

  return {
    gameKey: row.game_key,
    weekLabel: formatGranularWeekLabel(row.week_index),
    homeCoachName: row.home_coach_name,
    awayCoachName: row.away_coach_name,
    homeTeamName: row.home_team_name,
    awayTeamName: row.away_team_name,
    status,
    editable: open,
    closeReason: ended && row.status !== "closed" ? "period_advanced" : row.close_reason,
    enabled,
    signedIn: Boolean(viewerId),
    isParticipant: side !== null,
    side,
    opponentName: side ? (opponentSide === "home" ? row.home_coach_name : row.away_coach_name) : null,
    opponentSubmitted: side ? Boolean(opponentSide === "home" ? row.home_submitted_at : row.away_submitted_at) : false,
    submitted: side ? Boolean(side === "home" ? row.home_submitted_at : row.away_submitted_at) : false,
    blocks: side && open && enabled ? window.blocks.map((b) => b.startIso) : [],
    selectedBlocks: side && open ? selectedBlocks(row, side) : [],
    windowEndAt: window.capIso,
    deadlineSource: window.cap.source,
    deadlineAt: window.effective.kind === "deadline" ? window.effective.iso : null,
    scheduledAt: row.scheduled_at,
    backupAt: row.backup_at,
    deadlineRisk: row.deadline_risk,
    nearMisses:
      side && status === "no_overlap"
        ? (row.near_misses ?? []).map((m) => ({ home: m.a, away: m.b, gapMinutes: m.gapMinutes }))
        : [],
    savedTimeZone: isValidTimeZone(saved) ? saved : null,
  };
}

export interface PvpScheduleBadgeData {
  gameKey: number;
  status: PvpStatus;
  scheduledAt: string | null;
  backupAt: string | null;
  link: string | null;
}

export interface PvpBadgeCollection {
  badges: Record<string, PvpScheduleBadgeData>;
  viewerTimeZone: string | null;
}

export async function loadPvpScheduleBadges(
  keys: number[],
  viewerId: string | null | undefined,
  ctxOverride?: PvpContext,
): Promise<PvpBadgeCollection> {
  const empty: PvpBadgeCollection = { badges: {}, viewerTimeZone: null };
  if (!keys.length || (!ctxOverride && !hasSupabaseServiceCredentials())) return empty;
  try {
    const ctx = ctxOverride ?? getPvpContext();
    const [rows, zones] = await Promise.all([
      ctx.store.listByKeys(keys),
      viewerId ? ctx.store.getTimeZones([viewerId]) : Promise.resolve(new Map<string, string>()),
    ]);
    const badges: Record<string, PvpScheduleBadgeData> = {};
    const disabled = isSchedulerEnvDisabled();
    for (const row of rows) {
      if (row.dynasty_id !== ctx.dynastyId()) continue;
      const participant = sideOf(row, viewerId) !== null;
      const canSet =
    participant &&
    !disabled &&
    (row.status === "requested" ||
      row.status === "no_overlap" ||
      (row.status === "scheduled" && Boolean(row.scheduled_at) && ctx.now() < Date.parse(row.scheduled_at!)));
      badges[String(row.game_key)] = {
        gameKey: row.game_key,
        status: row.status,
        scheduledAt: row.scheduled_at,
        backupAt: row.backup_at,
        link: canSet ? "/pvp-schedule/" + row.game_key : null,
      };
    }
    const zone = viewerId ? zones.get(viewerId) : undefined;
    return { badges, viewerTimeZone: isValidTimeZone(zone) ? zone : null };
  } catch (error) {
    logWarn("PvP scheduler: could not load schedule badges.", error);
    return empty;
  }
}

export interface CommissionerPvpSide {
  name: string;
  team: string;
  linked: boolean;
  submitted: boolean;
  requestDelivery: "sent" | "pending" | "failed" | "not_linked";
  resultFailed: boolean;
  resultDelivery: "none" | "pending" | "delivered" | "retrying" | "failed" | "not_linked";
  resultAttempts: number;
  reminderDelivery: "sent" | "pending" | "failed" | "not_linked";
}

export interface CommissionerPvpGame {
  gameKey: number;
  periodKey: string;
  isCurrent: boolean;
  weekLabel: string;
  status: PvpStatus;
  partial: boolean;
  closeReason: string | null;
  scheduledAt: string | null;
  backupAt: string | null;
  deadlineRisk: boolean;
  resetCount: number;
  rescheduleCount: number;
  previousScheduledAt: string | null;
  home: CommissionerPvpSide;
  away: CommissionerPvpSide;
}

function resultDelivery(row: PvpScheduleRow, side: "home" | "away"): CommissionerPvpSide["resultDelivery"] {
  if (row.status === "requested" || row.result_version <= 0) return "none";
  const home = side === "home";
  const id = home ? row.home_discord_user_id : row.away_discord_user_id;
  if (!id) return "not_linked";
  const delivered = home ? row.home_result_notified_version : row.away_result_notified_version;
  if (delivered === row.result_version) return "delivered";
  if (home ? row.home_result_failed : row.away_result_failed) return "failed";
  if ((home ? row.home_result_attempts : row.away_result_attempts) > 0) return "retrying";
  return "pending";
}

export function commissionerGame(row: PvpScheduleRow, currentPeriod: string | null): CommissionerPvpGame {
  const side = (s: "home" | "away"): CommissionerPvpSide => {
    const home = s === "home";
    const id = home ? row.home_discord_user_id : row.away_discord_user_id;
    const requestSent = home ? row.home_request_sent_at : row.away_request_sent_at;
    const requestFailed = home ? row.home_request_failed : row.away_request_failed;
    const requestAttempts = home ? row.home_request_attempts : row.away_request_attempts;
    const reminderSent = home ? row.home_reminder_sent_at : row.away_reminder_sent_at;
    const reminderAttempts = home ? row.home_reminder_attempts : row.away_reminder_attempts;
    return {
      name: home ? row.home_coach_name : row.away_coach_name,
      team: home ? row.home_team_name : row.away_team_name,
      linked: Boolean(id),
      submitted: Boolean(home ? row.home_submitted_at : row.away_submitted_at),
      requestDelivery: !id
        ? "not_linked"
        : requestSent
          ? "sent"
          : requestFailed || requestAttempts >= MAX_DELIVERY_ATTEMPTS
            ? "failed"
            : "pending",
      resultFailed:
        Boolean(id) &&
        row.status !== "requested" &&
        row.result_version > 0 &&
        (home ? row.home_result_notified_version : row.away_result_notified_version) !== row.result_version &&
        (home ? row.home_result_failed : row.away_result_failed),
      resultDelivery: resultDelivery(row, s),
      resultAttempts: home ? row.home_result_attempts : row.away_result_attempts,
      reminderDelivery: !id
        ? "not_linked"
        : reminderSent
          ? "sent"
          : (home ? row.home_reminder_failed : row.away_reminder_failed) || reminderAttempts >= MAX_DELIVERY_ATTEMPTS
            ? "failed"
            : "pending",
    };
  };
  const submittedCount = SIDES.filter((s) => (s === "home" ? row.home_submitted_at : row.away_submitted_at)).length;
  return {
    gameKey: row.game_key,
    periodKey: row.period_key,
    isCurrent: row.period_key === currentPeriod,
    weekLabel: formatGranularWeekLabel(row.week_index),
    status: row.status,
    partial: row.status === "requested" && submittedCount === 1,
    closeReason: row.close_reason,
    scheduledAt: row.scheduled_at,
    backupAt: row.backup_at,
    deadlineRisk: row.deadline_risk,
    resetCount: row.reset_count,
    rescheduleCount: row.reschedule_count ?? 0,
    previousScheduledAt: row.previous_scheduled_at ?? null,
    home: side("home"),
    away: side("away"),
  };
}
