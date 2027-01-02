import type { Client } from "discord.js";
import { fetchSendableTextChannel } from "@/bot/channels";
import {
  getAnnounceChannelId,
  getLeagueConfig,
  getStatusChannelId,
} from "@/bot/config";
import { computeCoachReadiness, type CoachReadiness } from "@/bot/dynastyReadiness";
import {
  getDynastyStatusSnapshot,
  type DynastyStatusSnapshot,
} from "@/bot/dynastyStatus";
import { getApiPeriodKey } from "@/bot/dynastyWeekSync";
import { resolveEffectiveDeadline } from "@/bot/effectiveDeadline";
import { logError, logWarn } from "@/bot/logger";
import { getDynastyAdvanceStore } from "@/bot/store/dynastyAdvanceStore";
import { getReadyStore } from "@/bot/store/readyStore";

type WeekState = Awaited<ReturnType<ReturnType<typeof getReadyStore>["getWeekState"]>>;
import { MS_PER_HOUR } from "@/bot/time";
import { formatDeadline } from "@/bot/ui/weekDeadline";
import { deriveHolidayName, holidayReasonLine } from "@/lib/holidays";

/* Display only: schedule index 0 shows the granular label "Preseason Setup". */
function displayWeekName(week: { weekNumber: number; weekName: string }): string {
  return week.weekNumber === 0 || week.weekName === "Preseason" ? "Preseason Setup" : week.weekName;
}

export const ALL_READY_KEY = "all-ready";
export const DEADLINE_WARNING_12H_KEY = "deadline-warning-12h";
export const DEADLINE_WARNING_6H_KEY = "deadline-warning-6h";
export const DEADLINE_OVERDUE_KEY = "deadline-overdue";

const TWELVE_HOURS_MS = 12 * MS_PER_HOUR;
const SIX_HOURS_MS = 6 * MS_PER_HOUR;
const LONG_WEEK_THRESHOLD_MS = 36 * MS_PER_HOUR;
export const REMINDER_SPACING_BUFFER_MS = 1 * MS_PER_HOUR;

const globalForAdvanceNotifications = globalThis as typeof globalThis & {
  advanceNotificationMissingChannelLogged?: boolean;
  advanceNotificationMissingCommissionerRoleLogged?: boolean;
};

export function deadlineReminderDue(input: {
  isGameWeek: boolean;
  deadlineMs: number;
  startedAtMs?: number;
  effectiveDeadlineMs: number;
  nowMs: number;
}): { key: string; kind: "warning" | "overdue" } | undefined {
  if (
    !Number.isFinite(input.deadlineMs) ||
    !Number.isFinite(input.effectiveDeadlineMs) ||
    !Number.isFinite(input.nowMs)
  ) {
    return undefined;
  }

  const remainingMs = input.effectiveDeadlineMs - input.nowMs;
  if (remainingMs <= 0) {
    return { key: DEADLINE_OVERDUE_KEY, kind: "overdue" };
  }

  const use12hWindow =
    input.startedAtMs !== undefined && Number.isFinite(input.startedAtMs)
      ? input.deadlineMs - input.startedAtMs > LONG_WEEK_THRESHOLD_MS
      : input.isGameWeek;

  const windowMs = use12hWindow ? TWELVE_HOURS_MS : SIX_HOURS_MS;
  if (remainingMs <= windowMs) {
    return {
      key: use12hWindow ? DEADLINE_WARNING_12H_KEY : DEADLINE_WARNING_6H_KEY,
      kind: "warning",
    };
  }

  return undefined;
}

async function resolveNotificationChannel(client: Client) {
  const channelId = getAnnounceChannelId() ?? getStatusChannelId();
  if (!channelId) {
    if (!globalForAdvanceNotifications.advanceNotificationMissingChannelLogged) {
      globalForAdvanceNotifications.advanceNotificationMissingChannelLogged = true;
      logError(
        "Neither ANNOUNCE_CHANNEL_ID nor STATUS_CHANNEL_ID is configured; skipping Dynasty advance notifications.",
      );
    }
    return undefined;
  }

  const channel = await fetchSendableTextChannel(client, channelId);
  if (!channel) {
    if (!globalForAdvanceNotifications.advanceNotificationMissingChannelLogged) {
      globalForAdvanceNotifications.advanceNotificationMissingChannelLogged = true;
      logError(
        "The Dynasty advance notification channel is unavailable; skipping Dynasty advance notifications.",
      );
    }
    return undefined;
  }

  globalForAdvanceNotifications.advanceNotificationMissingChannelLogged = false;
  return channel;
}

async function maybeSendAllReadyNotification(
  client: Client,
  leagueId: number,
  periodKey: string,
  week: WeekState,
  coaches: readonly CoachReadiness[],
): Promise<boolean> {
  if (coaches.length === 0 || !coaches.every((coach) => coach.ready)) {
    return false;
  }

  const channel = await resolveNotificationChannel(client);
  if (!channel) {
    return true;
  }

  const advanceStore = getDynastyAdvanceStore();
  if (!(await advanceStore.claimNotification(leagueId, periodKey, ALL_READY_KEY))) {
    return true;
  }

  const commissionerRoleId = getLeagueConfig().commissionerRoleId;
  if (!commissionerRoleId && !globalForAdvanceNotifications.advanceNotificationMissingCommissionerRoleLogged) {
    globalForAdvanceNotifications.advanceNotificationMissingCommissionerRoleLogged = true;
    logWarn(
      "DISCORD_COMMISSIONER_ROLE_ID is not configured; posting all-ready notification without a role mention.",
    );
  }

  const baseMessage =
    `✅ All ${coaches.length} coaches are ready for **${displayWeekName(week)}**, time to advance the week in-game.`;
  const content = commissionerRoleId
    ? `<@&${commissionerRoleId}> ${baseMessage}`
    : baseMessage;
  const allowedMentions = commissionerRoleId
    ? { roles: [commissionerRoleId] }
    : { parse: [] as [] };

  try {
    await channel.send({ content, allowedMentions });
    await advanceStore.completeNotification(leagueId, periodKey, ALL_READY_KEY);
  } catch (error) {
    logError("Failed to post Dynasty all-ready notification", error);
    await advanceStore.releaseNotification(leagueId, periodKey, ALL_READY_KEY);
  }
  return true;
}

async function maybeSendDeadlineReminder(
  client: Client,
  leagueId: number,
  periodKey: string,
  week: WeekState,
  coaches: readonly CoachReadiness[],
  nowMs: number,
): Promise<void> {
  if (week.overridePaused) return;
  if (coaches.length === 0 || coaches.every((coach) => coach.ready)) {
    return;
  }

  const advanceStore = getDynastyAdvanceStore();
  const earlyDeadline =
    week.isGameWeek && !week.overrideDeadlineSet
      ? await advanceStore.getDeadline(leagueId, periodKey)
      : undefined;
  const effective = resolveEffectiveDeadline({
    week,
    earlyDeadline,
    earlyAnnounced: true,
  });
  if (effective.kind !== "deadline") return;

  const effectiveIso = effective.iso;
  const effectiveMs = Date.parse(effectiveIso);
  const calendarMs = week.deadline ? Date.parse(week.deadline) : effectiveMs;
  const deadlineMs = Number.isFinite(calendarMs) ? calendarMs : effectiveMs;
  if (!Number.isFinite(effectiveMs) || !Number.isFinite(deadlineMs)) return;

  const parsedStartedAt = week.advancedAt ? Date.parse(week.advancedAt) : Number.NaN;
  const startedAtMs = Number.isFinite(parsedStartedAt) ? parsedStartedAt : undefined;

  // Anti-spam spacing guard: never fire warning/overdue personal pings within 1 hour of a
  // week-advance post or early-advance announcement.
  if (startedAtMs !== undefined && nowMs - startedAtMs < REMINDER_SPACING_BUFFER_MS) {
    return;
  }
  const earlyAnnouncementSentAt = advanceStore.getNotificationSentAt
    ? await advanceStore.getNotificationSentAt(leagueId, periodKey, "announcement")
    : undefined;
  if (earlyAnnouncementSentAt) {
    const earlySentMs = Date.parse(earlyAnnouncementSentAt);
    if (Number.isFinite(earlySentMs) && nowMs - earlySentMs < REMINDER_SPACING_BUFFER_MS) {
      return;
    }
  }

  const due = deadlineReminderDue({
    isGameWeek: week.isGameWeek,
    deadlineMs,
    startedAtMs,
    effectiveDeadlineMs: effectiveMs,
    nowMs,
  });
  if (!due) return;

  const unready = coaches.filter((coach) => !coach.ready);
  if (unready.length === 0) return;

  const channel = await resolveNotificationChannel(client);
  if (!channel) return;

  if (!(await advanceStore.claimNotification(leagueId, periodKey, due.key))) {
    return;
  }

  const mentionsOrNames = unready
    .map((coach) =>
      coach.discordUserId
        ? `<@${coach.discordUserId}>`
        : `${coach.teamName} (${coach.displayName ?? coach.userName})`,
    )
    .join(", ");
  const linkedUnreadyUserIds = [
    ...new Set(
      unready
        .map((coach) => coach.discordUserId)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  const formattedDeadline = formatDeadline(effectiveIso) ?? effectiveIso;
  const holidayReason =
    deriveHolidayName(week) && week.deadline && Math.abs(Date.parse(week.deadline) - effectiveMs) <= 1000
      ? holidayReasonLine(deriveHolidayName(week), effectiveIso)
      : null;
  const holidayLine = holidayReason ? `\n${holidayReason}` : "";
  const content =
    due.kind === "overdue"
      ? `🚨 **${displayWeekName(week)}** is past its advance deadline (${formattedDeadline}) and still waiting on ${unready.length} coach(es).\n${mentionsOrNames}${holidayLine}\nPress **Declare Ready** on the #lobby week-advance post when you're done.`
      : `⏰ **Reminder: ${displayWeekName(week)}** is waiting on ${unready.length} coach(es).\n${mentionsOrNames}\n🗓️ Deadline: ${formattedDeadline}${holidayLine}\nPress **Declare Ready** on the #lobby week-advance post when you're done.`;

  try {
    await channel.send({
      content,
      allowedMentions: { users: linkedUnreadyUserIds, parse: [] },
    });
    await advanceStore.completeNotification(leagueId, periodKey, due.key);
    if (due.kind === "overdue") {
      for (const warningKey of [DEADLINE_WARNING_12H_KEY, DEADLINE_WARNING_6H_KEY]) {
        if (await advanceStore.claimNotification(leagueId, periodKey, warningKey)) {
          await advanceStore.completeNotification(leagueId, periodKey, warningKey);
        }
      }
    }
  } catch (error) {
    logError(`Failed to post Dynasty ${due.key} reminder`, error);
    await advanceStore.releaseNotification(leagueId, periodKey, due.key);
  }
}

async function loadReadinessForPeriod(
  snapshot: DynastyStatusSnapshot,
): Promise<{ leagueId: number; periodKey: string; week: WeekState; coaches: CoachReadiness[] } | undefined> {
  const { response, links } = snapshot;
  const leagueId = response.league_id;
  const periodKey = getApiPeriodKey(response);
  const week = await getReadyStore().getWeekState();
  if (week.apiPeriodKey !== periodKey) {
    return undefined;
  }

  const declarations = await getDynastyAdvanceStore().listDeclarations(leagueId, periodKey);
  const coaches = computeCoachReadiness(response.data, links, declarations);
  return { leagueId, periodKey, week, coaches };
}

export async function processDynastyAdvanceNotifications(
  client: Client,
  snapshot: DynastyStatusSnapshot,
  options?: { now?: Date },
): Promise<void> {
  const state = await loadReadinessForPeriod(snapshot);
  if (!state) return;

  const { leagueId, periodKey, week, coaches } = state;
  const allReady = await maybeSendAllReadyNotification(
    client,
    leagueId,
    periodKey,
    week,
    coaches,
  );
  if (allReady) return;

  const nowMs = (options?.now ?? new Date()).getTime();
  await maybeSendDeadlineReminder(client, leagueId, periodKey, week, coaches, nowMs);
}

/** Runs the all-ready check only (used by the Declare Ready button). Never throws. */
export async function checkAllReadyAfterDeclaration(client: Client): Promise<void> {
  try {
    const snapshot = await getDynastyStatusSnapshot();
    const state = await loadReadinessForPeriod(snapshot);
    if (!state) return;

    await maybeSendAllReadyNotification(
      client,
      state.leagueId,
      state.periodKey,
      state.week,
      state.coaches,
    );
  } catch (error) {
    logError("Failed to run post-declaration all-ready check", error);
  }
}
