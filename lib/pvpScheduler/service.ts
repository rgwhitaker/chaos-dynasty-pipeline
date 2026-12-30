import { sanitizeNoDashes } from "@/lib/text/noDashes";
import { logBot, logError, logWarn } from "@/bot/logger";
import { siteUrl } from "@/lib/website/siteLinks";
import { loadRowWindow, type PvpContext, type RowWindow } from "./context";
import { discordErrorCode, isPermanentDmError } from "./discord";
import {
  indexesFromMask,
  matchAvailability,
  storeNearMisses,
  toMask,
  validateSubmission,
} from "./matching";
import {
  commissionerNoOverlapMessage,
  commissionerRescheduleMessage,
  lobbyMessage,
  noOverlapMessage,
  reschedulingLobbyMessage,
  resetLobbyMessage,
  scheduledMessage,
  timeChangeMessage,
} from "./messages";
import {
  CLEAR_RESULT_DELIVERY_ATTEMPTS,
  MAX_DELIVERY_ATTEMPTS,
  SIDES,
  sideOf,
  type PvpScheduleRow,
  type Side,
} from "./store";
import { displayTimeZone, isValidTimeZone, blockStartIso } from "./time";
import { isPeriodEligible, isSchedulerEnvDisabled } from "./window";

export type ServiceFailure = { ok: false; status: number; error: string };
export type ServiceResult = { ok: true; row: PvpScheduleRow } | ServiceFailure;

function sameMisses(a: unknown, b: unknown): boolean {
  const norm = (v: unknown) =>
    Array.isArray(v)
      ? v.map((m) => [m.a, m.b, m.gapMinutes, m.aSide])
      : [];
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
}

/* Compute the state change for a row whose coaches have both submitted. */
export function matchingPatch(
  row: PvpScheduleRow,
  window: RowWindow,
  options: { tick?: boolean } = {},
): Partial<PvpScheduleRow> | null {
  if (row.status !== "requested" && row.status !== "no_overlap") return null;
  if (!row.home_submitted_at || !row.away_submitted_at) return null;
  const result = matchAvailability({
    gridStartIso: row.grid_start_at,
    homeMask: toMask(row.home_availability_mask),
    awayMask: toMask(row.away_availability_mask),
    openIndexes: window.blocks.map((b) => b.index),
  });
  if (result.outcome === "scheduled" && result.primaryIndex !== null) {
    return {
      status: "scheduled",
      scheduled_at: blockStartIso(row.grid_start_at, result.primaryIndex),
      backup_at: result.backupIndex === null ? null : blockStartIso(row.grid_start_at, result.backupIndex),
      near_misses: null,
      result_version: row.result_version + 1,
      deadline_risk: false,
    };
  }
  const near = storeNearMisses(row.grid_start_at, result.nearMisses);
  if (row.status === "no_overlap" && sameMisses(row.near_misses, near)) {
    return { near_misses: near };
  }
  if (row.status === "no_overlap" && options.tick) {
    /* Time passing only refreshes suggestions; it does not send another DM. */
    return { near_misses: near };
  }
  return {
    status: "no_overlap",
    scheduled_at: null,
    backup_at: null,
    near_misses: near,
    result_version: row.result_version + 1,
  };
}


export const RESCHEDULE_QUIET_MS = 2 * 60 * 1000;
export const KICKOFF_LOCKED_MESSAGE = "Kickoff time has arrived, so times can no longer change. Ask the Commissioner if something came up.";

function sameInstant(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return !a && !b;
  return Date.parse(a) === Date.parse(b);
}
function sameAnnounced(row: PvpScheduleRow): boolean {
  if (!row.announced_status || row.announced_status !== row.status) return false;
  if (row.status === "scheduled") {
    return (
      sameInstant(row.announced_scheduled_at, row.scheduled_at) &&
      sameInstant(row.announced_backup_at, row.backup_at)
    );
  }
  return row.status === "no_overlap";
}
function announcedPatch(row: PvpScheduleRow): Partial<PvpScheduleRow> {
  return {
    announced_status: row.status,
    announced_scheduled_at: row.status === "scheduled" ? row.scheduled_at : null,
    announced_backup_at: row.status === "scheduled" ? row.backup_at : null,
  };
}

const CLEAR_REMINDERS: Partial<PvpScheduleRow> = {
  home_reminder_claimed_at: null,
  home_reminder_sent_at: null,
  home_reminder_attempts: 0,
  home_reminder_failed: false,
  away_reminder_claimed_at: null,
  away_reminder_sent_at: null,
  away_reminder_attempts: 0,
  away_reminder_failed: false,
};

function scheduledEditPatch(row: PvpScheduleRow, window: RowWindow, nowMs: number): Partial<PvpScheduleRow> | null {
  const result = matchAvailability({
    gridStartIso: row.grid_start_at,
    homeMask: toMask(row.home_availability_mask),
    awayMask: toMask(row.away_availability_mask),
    openIndexes: window.blocks.map((b) => b.index),
  });
  const quiet = new Date(nowMs + RESCHEDULE_QUIET_MS).toISOString();
  if (result.outcome !== "scheduled" || result.primaryIndex === null) {
    return {
      status: "no_overlap",
      previous_scheduled_at: row.scheduled_at,
      scheduled_at: null,
      backup_at: null,
      near_misses: storeNearMisses(row.grid_start_at, result.nearMisses),
      result_version: row.result_version + 1,
      notify_not_before: quiet,
      deadline_risk: false,
      ...CLEAR_REMINDERS,
    };
  }
  const primary = blockStartIso(row.grid_start_at, result.primaryIndex);
  const backup = result.backupIndex === null ? null : blockStartIso(row.grid_start_at, result.backupIndex);
  if (sameInstant(primary, row.scheduled_at) && sameInstant(backup, row.backup_at)) return null;
  const primaryChanged = !sameInstant(primary, row.scheduled_at);
  return {
    status: "scheduled",
    previous_scheduled_at: row.scheduled_at,
    scheduled_at: primary,
    backup_at: backup,
    near_misses: null,
    result_version: row.result_version + 1,
    reschedule_count: (row.reschedule_count ?? 0) + 1,
    notify_not_before: quiet,
    deadline_risk: false,
    ...(primaryChanged ? CLEAR_REMINDERS : {}),
  };
}

async function rowSendingAllowed(ctx: PvpContext, row: PvpScheduleRow): Promise<boolean> {
  if (isSchedulerEnvDisabled()) return false;
  const settings = await ctx.store.getSettings(row.dynasty_id);
  return isPeriodEligible(settings, {
    periodKey: row.period_key,
    seasonYear: row.season_year,
    weekIndex: row.week_index,
  });
}

export async function submitAvailability(
  ctx: PvpContext,
  input: { gameKey: number; discordUserId: string; blocks: unknown; timeZone?: unknown },
): Promise<ServiceResult> {
  if (isSchedulerEnvDisabled()) return { ok: false, status: 503, error: "PvP scheduling is not open yet." };
  if (input.timeZone !== undefined && !isValidTimeZone(input.timeZone)) {
    return { ok: false, status: 400, error: "Pick a valid time zone." };
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    const row = await ctx.store.get(input.gameKey);
    if (!row || row.dynasty_id !== ctx.dynastyId()) return { ok: false, status: 404, error: "Game not found." };
    const side = sideOf(row, input.discordUserId);
    if (!side) return { ok: false, status: 403, error: "Only the two coaches in this game can submit availability." };
    if (row.status === "scheduled" && (!row.scheduled_at || ctx.now() >= Date.parse(row.scheduled_at))) {
      return { ok: false, status: 409, error: KICKOFF_LOCKED_MESSAGE };
    }
    if (row.status === "closed") return { ok: false, status: 409, error: "Scheduling for this game is closed." };

    const week = await ctx.getWeek();
    if (week.apiPeriodKey !== row.period_key) {
      return { ok: false, status: 409, error: "Scheduling for this game is closed." };
    }
    if (!(await rowSendingAllowed(ctx, row))) {
      return { ok: false, status: 409, error: "PvP scheduling is not open for this game." };
    }

    const window = await loadRowWindow(ctx, row, week);
    const valid = validateSubmission(input.blocks, window.blocks);
    if (!valid.ok) return { ok: false, status: 400, error: valid.error };

    const nowIso = new Date(ctx.now()).toISOString();
    if (attempt === 0 && typeof input.timeZone === "string") {
      await ctx.store.setTimeZone(input.discordUserId, input.timeZone, nowIso);
    }

    const own: Partial<PvpScheduleRow> =
      side === "home"
        ? { home_availability_mask: Number(valid.mask), home_submitted_at: nowIso }
        : { away_availability_mask: Number(valid.mask), away_submitted_at: nowIso };
    const next = { ...row, ...own };
    let match =
      row.status === "scheduled"
        ? scheduledEditPatch(next, window, ctx.now())
        : matchingPatch(next, window);
    const pendingQuiet =
      Boolean(row.notify_not_before) && row.notified_version < row.result_version;
    const changed = Boolean(match && match.result_version !== undefined && match.result_version !== row.result_version);
    if (pendingQuiet) {
      match = { ...(match ?? {}), notify_not_before: new Date(ctx.now() + RESCHEDULE_QUIET_MS).toISOString() };
    }
    if (row.status === "scheduled" && row.scheduled_at && ctx.now() >= Date.parse(row.scheduled_at)) {
      return { ok: false, status: 409, error: KICKOFF_LOCKED_MESSAGE };
    }
    const changes: Partial<PvpScheduleRow> = {};
    if (changed) {
      changes.last_editor_discord_user_id = input.discordUserId;
      const partiallyAnnounced =
        row.notified_version < row.result_version &&
        (row.home_result_notified_version === row.result_version ||
          row.away_result_notified_version === row.result_version);
      if (partiallyAnnounced) Object.assign(changes, announcedPatch(row));
    }
    const saved = await ctx.store.compareAndSet(
      row,
      { ...own, ...(match ?? {}), ...changes, window_end_at: window.capIso },
      nowIso,
      true,
    );
    if (!saved) continue;

    logBot("PvP scheduler: submission saved for game " + row.game_key + ", side " + (side as Side) + ", blocks " + valid.indexes.length + ".");
    if (match && saved.result_version !== row.result_version) {
      logBot(
        "PvP scheduler: result for game " + row.game_key + ": " + saved.status +
          ", primary " + (saved.scheduled_at ?? "none") +
          ", backup " + (saved.backup_at ?? "none") +
          ", near misses " + (saved.near_misses?.length ?? 0) +
          ", version " + saved.result_version + ".",
      );
    }
    try {
      await deliverResultNotifications(ctx, saved);
    } catch (error) {
      logError("PvP scheduler: result notification failed for game " + row.game_key, error);
    }
    return { ok: true, row: (await ctx.store.get(row.game_key)) ?? saved };
  }
  return { ok: false, status: 409, error: "Please try again." };
}

export async function deliverResultNotifications(ctx: PvpContext, initial: PvpScheduleRow): Promise<void> {
  if (initial.status !== "scheduled" && initial.status !== "no_overlap") return;
  if (initial.notified_version >= initial.result_version) return;
  if (initial.notify_not_before && Date.parse(initial.notify_not_before) > ctx.now()) return;
  if (!(await rowSendingAllowed(ctx, initial))) return;

  const claimed = await ctx.store.claimNotification(initial, ctx.now());
  if (!claimed) return;
  const version = claimed.result_version;
  let retry = false;
  let sentAny =
    claimed.home_result_notified_version === version ||
    claimed.away_result_notified_version === version;
  const resolved = new Set<Side>();
  let lobbyDone = false;

  const record = async (patch: Partial<PvpScheduleRow>): Promise<boolean> => {
    const saved = await ctx.store.updateNotification(claimed, patch, new Date(ctx.now()).toISOString());
    return saved !== null;
  };

  const current = async (): Promise<boolean> => {
    if (isSchedulerEnvDisabled()) return false;
    const latest = await ctx.store.get(claimed.game_key);
    if (!latest || latest.reset_count !== claimed.reset_count || latest.status === "closed") return false;
    const week = await ctx.getWeek();
    return week.apiPeriodKey === claimed.period_key && latest.result_version === version;
  };

  try {
    const deferred = Boolean(claimed.notify_not_before);
    if (deferred && !sentAny && sameAnnounced(claimed)) {
      const finished = await ctx.store.updateNotification(
        claimed,
        {
          notify_claimed_at: null,
          notified_version: version,
          notify_not_before: null,
          home_result_notified_version: version,
          away_result_notified_version: version,
        },
        new Date(ctx.now()).toISOString(),
        version,
      );
      if (!finished) await record({ notify_claimed_at: null });
      return;
    }

    const zones = await ctx.store.getTimeZones([claimed.home_discord_user_id, claimed.away_discord_user_id]);
    const zone = (id: string | null) => displayTimeZone(id ? zones.get(id) : undefined);
    const previousScheduled =
      deferred && claimed.announced_status === "scheduled" ? claimed.announced_scheduled_at : null;
    const editorSide = claimed.last_editor_discord_user_id === claimed.home_discord_user_id
      ? "home"
      : claimed.last_editor_discord_user_id === claimed.away_discord_user_id
        ? "away"
        : null;
    const editor = editorSide === "home"
      ? claimed.home_coach_name
      : editorSide === "away"
        ? claimed.away_coach_name
        : "One coach";

    for (const side of SIDES) {
      const sideVersion = side === "home" ? claimed.home_result_notified_version : claimed.away_result_notified_version;
      const id = claimed[side === "home" ? "home_discord_user_id" : "away_discord_user_id"];
      if (sideVersion >= version || !id) {
        resolved.add(side);
        continue;
      }
      if (!(await current())) break;
      const failed = side === "home" ? claimed.home_result_failed : claimed.away_result_failed;
      const previousAttempts = side === "home" ? claimed.home_result_attempts : claimed.away_result_attempts;
      if (failed || previousAttempts >= MAX_DELIVERY_ATTEMPTS) {
        if (!failed) {
          await ctx.store.updateNotification(
            claimed,
            side === "home" ? { home_result_failed: true } : { away_result_failed: true },
            new Date(ctx.now()).toISOString(),
            version,
          );
        }
        resolved.add(side);
        continue;
      }
      let message =
        claimed.status === "scheduled"
          ? scheduledMessage(claimed, side, zone(id))
          : noOverlapMessage(claimed, side, zone(id));
      if (claimed.status === "scheduled" && previousScheduled) {
        message = timeChangeMessage(claimed, side, zone(id), editor, previousScheduled);
      } else if (claimed.status === "no_overlap" && previousScheduled) {
        message = {
          ...message,
          content: sanitizeNoDashes(
            editor + " updated their availability and your old time no longer works. " + message.content,
          ),
        };
      }
      const attempts = previousAttempts + 1;
      const started = await ctx.store.updateNotification(
        claimed,
        side === "home" ? { home_result_attempts: attempts } : { away_result_attempts: attempts },
        new Date(ctx.now()).toISOString(),
        version,
      );
      if (!started) break;
      try {
        await ctx.discord.sendDm(id, message);
      } catch (error) {
        const permanent = isPermanentDmError(error);
        const exhausted = attempts >= MAX_DELIVERY_ATTEMPTS;
        logWarn(
          "PvP scheduler: result DM failed for game " + claimed.game_key + ", side " + side +
            ", attempt " + attempts + (permanent || exhausted ? ", stopped" : ", will retry") + ".",
          discordErrorCode(error) ?? "",
        );
        if (permanent || exhausted) {
          const saved = await ctx.store.updateNotification(
            claimed,
            side === "home" ? { home_result_failed: true } : { away_result_failed: true },
            new Date(ctx.now()).toISOString(),
            version,
          );
          if (saved) resolved.add(side);
          else retry = true;
        } else {
          retry = true;
        }
        continue;
      }
      sentAny = true;
      const marked = await record(
        side === "home"
          ? { home_result_notified_version: version }
          : { away_result_notified_version: version },
      );
      if (!marked) throw new Error("PvP scheduler: could not record result DM for game " + claimed.game_key + ".");
      resolved.add(side);
    }

    let lobbyId = claimed.lobby_message_id;
    const dropLobby =
      claimed.status === "no_overlap" && Boolean(lobbyId) && Boolean(previousScheduled);
    const needsLobby = claimed.status === "scheduled" || dropLobby;
    if (!needsLobby) lobbyDone = true;
    if (needsLobby && (await current())) {
      try {
        const away = zone(claimed.away_discord_user_id);
        const home = zone(claimed.home_discord_user_id);
        if (lobbyId) {
          const lobbyText =
            claimed.status === "no_overlap"
              ? reschedulingLobbyMessage(claimed)
              : lobbyMessage(claimed, away, home, true);
          try {
            await ctx.discord.editLobby(lobbyId, lobbyText);
          } catch (error) {
            const code = discordErrorCode(error);
            if (code !== 10008 && code !== 10003) throw error;
            lobbyId = await ctx.discord.postLobby(lobbyText);
          }
        } else {
          lobbyId = await ctx.discord.postLobby(lobbyMessage(claimed, away, home));
        }
        sentAny = true;
        logBot("PvP scheduler: lobby message " + lobbyId + " saved for game " + claimed.game_key + ".");
        const recorded = await record({ lobby_message_id: lobbyId });
        if (!recorded) {
          /* A reset may have happened while posting. Preserve the id and correct the message. */
          await preserveLobbyAfterReset(ctx, claimed, lobbyId);
        }
        lobbyDone = true;
      } catch (error) {
        logError("PvP scheduler: lobby notification failed for game " + claimed.game_key, error);
        retry = true;
      }
    }

    const alertCommissioners =
      claimed.commissioner_alert_version < version &&
      (claimed.status === "no_overlap" ||
        (deferred && claimed.status === "scheduled" && (claimed.reschedule_count ?? 0) >= 6));
    let commissionersDone = !alertCommissioners;
    if (alertCommissioners && (await current())) {
      try {
        const commissioners = await ctx.discord.listCommissioners();
        for (const id of commissioners) {
          try {
            let content: string;
            if (claimed.status === "no_overlap") {
              content = commissionerNoOverlapMessage(claimed, siteUrl().replace(/\/$/, ""));
            } else {
              const timeZones = await ctx.store.getTimeZones([id]);
              content = commissionerRescheduleMessage(
                claimed,
                displayTimeZone(timeZones.get(id)),
                siteUrl().replace(/\/$/, ""),
              );
            }
            await ctx.discord.sendDm(id, { content });
          } catch (error) {
            logWarn(
              "PvP scheduler: Commissioner DM failed for game " + claimed.game_key + ", recipient " + id + ".",
              discordErrorCode(error) ?? "",
            );
          }
        }
      } catch (error) {
        logError("PvP scheduler: Commissioner lookup failed for game " + claimed.game_key, error);
      }
      commissionersDone = await record({ commissioner_alert_version: version });
      if (!commissionersDone) retry = true;
    }

    const complete = resolved.size === SIDES.length && lobbyDone && commissionersDone && !retry;
    const latest = await ctx.store.get(claimed.game_key);
    const superseded =
      !latest ||
      latest.reset_count !== claimed.reset_count ||
      latest.result_version !== version ||
      latest.status === "closed";

    const patch: Partial<PvpScheduleRow> = { notify_claimed_at: null };
    if (complete || (superseded && sentAny)) {
      Object.assign(patch, announcedPatch(claimed));
      patch.notified_version = version;
      if (!superseded) patch.notify_not_before = null;
    }
    if (superseded) {
      await record(patch);
    } else {
      const finished = await ctx.store.updateNotification(
        claimed,
        patch,
        new Date(ctx.now()).toISOString(),
        version,
      );
      if (!finished) {
        const fallback: Partial<PvpScheduleRow> = { notify_claimed_at: null };
        if (sentAny) {
          Object.assign(fallback, announcedPatch(claimed));
          fallback.notified_version = version;
        }
        await record(fallback);
      }
    }
  } catch (error) {
    try {
      await record({ notify_claimed_at: null });
    } catch (releaseError) {
      logError("PvP scheduler: could not release result notification claim", releaseError);
    }
    throw error;
  }
}

async function preserveLobbyAfterReset(ctx: PvpContext, claimed: PvpScheduleRow, lobbyId: string): Promise<void> {
  const latest = await ctx.store.get(claimed.game_key);
  if (!latest) return;
  if (!latest.lobby_message_id) {
    await ctx.store.saveLobbyMessage(latest.game_key, lobbyId, new Date(ctx.now()).toISOString());
  }
  if (latest.reset_count !== claimed.reset_count && latest.status === "requested") {
    await ctx.discord.editLobby(lobbyId, resetLobbyMessage(latest));
  }
}

export async function resetSchedule(
  ctx: PvpContext,
  gameKey: number,
  resend: boolean,
): Promise<ServiceResult> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const row = await ctx.store.get(gameKey);
    if (!row || row.dynasty_id !== ctx.dynastyId()) return { ok: false, status: 404, error: "Game not found." };
    const week = await ctx.getWeek();
    if (row.period_key !== week.apiPeriodKey || row.close_reason === "period_advanced") {
      return { ok: false, status: 409, error: "This game belongs to a past period and cannot be reset." };
    }
    if (row.close_reason === "played") {
      return { ok: false, status: 409, error: "This game has already been played and cannot be reset." };
    }
    if (row.status === "closed") {
      try {
        if (await ctx.isGamePlayed(gameKey)) {
          return { ok: false, status: 409, error: "This game has already been played and cannot be reset." };
        }
      } catch (error) {
        logError("PvP scheduler: could not verify game before reset", error);
        return { ok: false, status: 503, error: "Could not verify the game status. Try again." };
      }
    }

    const window = await loadRowWindow(ctx, row, week);
    const patch: Partial<PvpScheduleRow> = {
      status: "requested",
      close_reason: null,
      home_availability_mask: null,
      away_availability_mask: null,
      home_submitted_at: null,
      away_submitted_at: null,
      scheduled_at: null,
      backup_at: null,
      near_misses: null,
      ...CLEAR_REMINDERS,
      deadline_risk: false,
      notify_not_before: null,
      previous_scheduled_at: null,
      reset_count: row.reset_count + 1,
      notified_version: row.result_version,
      notify_claimed_at: null,
      announced_status: null,
      announced_scheduled_at: null,
      announced_backup_at: null,
      last_editor_discord_user_id: null,
      ...CLEAR_RESULT_DELIVERY_ATTEMPTS,
      lobby_message_id: row.lobby_message_id,
      window_end_at: window.capIso,
    };
    if (resend) {
      Object.assign(patch, {
        home_request_claimed_at: null,
        home_request_sent_at: null,
        home_request_attempts: 0,
        home_request_failed: false,
        away_request_claimed_at: null,
        away_request_sent_at: null,
        away_request_attempts: 0,
        away_request_failed: false,
      });
    }
    const saved = await ctx.store.compareAndSet(row, patch, new Date(ctx.now()).toISOString());
    if (!saved) continue;

    if (saved.lobby_message_id && !isSchedulerEnvDisabled()) {
      try {
        if (await rowSendingAllowed(ctx, saved)) {
          await ctx.discord.editLobby(saved.lobby_message_id, resetLobbyMessage(saved));
          logBot("PvP scheduler: lobby message " + saved.lobby_message_id + " edited after reset.");
        }
      } catch (error) {
        logError("PvP scheduler: could not edit lobby message after reset", error);
      }
    }
    logBot("PvP scheduler: game " + gameKey + " reset by Commissioner.");
    return { ok: true, row: saved };
  }
  return { ok: false, status: 409, error: "The game changed while resetting. Please try again." };
}

export function selectedBlocks(row: PvpScheduleRow, side: Side | null): string[] {
  if (!side) return [];
  const mask = side === "home" ? row.home_availability_mask : row.away_availability_mask;
  return indexesFromMask(toMask(mask)).map((i) => blockStartIso(row.grid_start_at, i));
}
