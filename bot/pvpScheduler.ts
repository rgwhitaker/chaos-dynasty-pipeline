import type { Client } from "discord.js";
import type { MembersResponse, ScheduleResponse } from "cfb27-dynasty";
import type { DynastyStatusSnapshot } from "@/bot/dynastyStatus";
import { getDynastyApiClient } from "@/bot/dynastyStatus";
import { getApiPeriodKey, getWeekIndexFromApiPeriod } from "@/bot/dynastyWeekSync";
import { logBot, logError, logWarn } from "@/bot/logger";
import { getDynastyMemberLinkStore, type DynastyMemberLink } from "@/bot/store/dynastyMemberLinks";
import { getPvpContext, loadRowWindow, type PvpContext } from "@/lib/pvpScheduler/context";
import { discordErrorCode, isPermanentDmError } from "@/lib/pvpScheduler/discord";
import { findPvpGamesForPeriod } from "@/lib/pvpScheduler/games";
import { deadlineRiskMessage, reminderMessage, requestMessage } from "@/lib/pvpScheduler/messages";
import { deliverResultNotifications, matchingPatch } from "@/lib/pvpScheduler/service";
import { MAX_DELIVERY_ATTEMPTS, SIDES, type DeliveryKind, type PvpCloseReason, type PvpScheduleRow, type Side } from "@/lib/pvpScheduler/store";
import { computeGridStart, displayTimeZone, MS_PER_HOUR } from "@/lib/pvpScheduler/time";
import { computeWindowCap, isPeriodEligible, isSchedulerEnvDisabled, listOpenBlocks, periodEligibilityReason } from "@/lib/pvpScheduler/window";
import { formatGranularWeekLabel } from "@/lib/season/labels";
import type { WeekState } from "@/lib/types";

export interface PvpBotDeps {
  ctx: PvpContext;
  listSchedule: (season: number) => Promise<ScheduleResponse>;
  listLinks: (leagueId: number) => Promise<DynastyMemberLink[]>;
}

const loggedPeriods = new Map<string, string>();
let lastPrunePeriod: string | null = null;

export function resetPvpBotMemory(): void {
  loggedPeriods.clear();
  lastPrunePeriod = null;
}

function eligible(settings: Awaited<ReturnType<PvpContext["store"]["getSettings"]>>, row: PvpScheduleRow): boolean {
  return isPeriodEligible(settings, {
    periodKey: row.period_key,
    seasonYear: row.season_year,
    weekIndex: row.week_index,
  });
}

function defaults(client: Client): PvpBotDeps {
  const ctx = getPvpContext(client);
  return {
    ctx,
    listSchedule: (season) => getDynastyApiClient().listSchedule({ season }),
    listLinks: (leagueId) => getDynastyMemberLinkStore().listForLeague(leagueId),
  };
}

async function step(label: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch (error) {
    logError("PvP scheduler: " + label + " failed", error);
  }
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

async function closeRow(ctx: PvpContext, row: PvpScheduleRow, reason: PvpCloseReason): Promise<void> {
  const saved = await ctx.store.compareAndSet(
    row,
    {
      status: "closed",
      close_reason: reason,
      home_availability_mask: null,
      away_availability_mask: null,
      near_misses: null,
    },
    iso(ctx.now()),
  );
  if (saved) logBot("PvP scheduler: closed game " + row.game_key + ", reason " + reason + ".");
}

async function runLifecycle(
  ctx: PvpContext,
  week: WeekState,
  schedules: Map<number, ScheduleResponse>,
): Promise<void> {
  const dynastyId = ctx.dynastyId();
  const settings = await ctx.store.getSettings(dynastyId);
  const rows = await ctx.store.listOpen(dynastyId);

  for (const original of rows) {
    await step("lifecycle for game " + original.game_key, async () => {
      let row = original;
      const game = schedules.get(row.season_year)?.data.find((g) => g.key === row.game_key);
      if (game?.played) {
        await closeRow(ctx, row, "played");
        return;
      }
      if (week.apiPeriodKey && row.period_key !== week.apiPeriodKey) {
        await closeRow(ctx, row, "period_advanced");
        return;
      }

      const window = await loadRowWindow(ctx, row, week);
      const now = ctx.now();
      if (now > window.cap.endMs && row.status !== "scheduled") {
        await closeRow(ctx, row, "window_passed");
        return;
      }

      const patch: Partial<PvpScheduleRow> = {};
      if (Date.parse(row.window_end_at) !== window.cap.endMs) patch.window_end_at = window.capIso;

      let riskChanged = false;
      if (row.status === "scheduled" && row.scheduled_at) {
        const risk =
          window.effective.kind === "deadline" &&
          Date.parse(row.scheduled_at) + MS_PER_HOUR > Date.parse(window.effective.iso);
        if (risk !== row.deadline_risk) {
          patch.deadline_risk = risk;
          riskChanged = true;
        }
      } else if (eligible(settings, row)) {
        const match = matchingPatch(row, window, { tick: true });
        if (match) {
          if (
            match.status !== undefined ||
JSON.stringify((match.near_misses ?? []).map((m) => [m.a, m.b, m.gapMinutes, m.aSide])) !==
              JSON.stringify((row.near_misses ?? []).map((m) => [m.a, m.b, m.gapMinutes, m.aSide]))
          ) {
            Object.assign(patch, match);
          }
        }
      }

      if (Object.keys(patch).length) {
        const saved = await ctx.store.compareAndSet(row, patch, iso(now));
        if (!saved) return;
        row = saved;
      }

      if (riskChanged) {
        logBot("PvP scheduler: deadline risk " + (row.deadline_risk ? "set" : "cleared") + " for game " + row.game_key + ".");
        if (row.deadline_risk && window.effective.kind === "deadline" && eligible(settings, row)) {
          const content = deadlineRiskMessage(row, window.effective.iso);
          const commissioners = await ctx.discord.listCommissioners();
          for (const id of commissioners) {
            try {
              await ctx.discord.sendDm(id, { content });
            } catch (error) {
              logWarn("PvP scheduler: deadline risk DM failed for game " + row.game_key + ".", discordErrorCode(error) ?? "");
            }
          }
        }
      }
    });
  }
}

async function deliverSide(
  ctx: PvpContext,
  row: PvpScheduleRow,
  side: Side,
  kind: DeliveryKind,
  windowEndIso?: string,
): Promise<void> {
  const id = side === "home" ? row.home_discord_user_id : row.away_discord_user_id;
  if (!id) return;
  const settings = await ctx.store.getSettings(row.dynasty_id);
  if (!eligible(settings, row)) return;

  const prefix = side + "_" + kind;
  if (row[(prefix + "_sent_at") as keyof PvpScheduleRow]) return;
  if (row[(prefix + "_failed") as keyof PvpScheduleRow]) return;
  if ((row[(prefix + "_attempts") as keyof PvpScheduleRow] as number) >= MAX_DELIVERY_ATTEMPTS) return;

  const claimed = await ctx.store.claimDelivery(row, side, kind, ctx.now());
  if (!claimed) return;
  try {
    const zones = await ctx.store.getTimeZones([id]);
    const zone = displayTimeZone(zones.get(id));
    const latest = await ctx.store.get(row.game_key);
    const week = await ctx.getWeek();
    if (
      !latest ||
      latest.reset_count !== claimed.reset_count ||
      latest.status === "closed" ||
      week.apiPeriodKey !== claimed.period_key ||
      isSchedulerEnvDisabled() ||
      (kind === "reminder" &&
        (latest.status !== "scheduled" ||
          !latest.scheduled_at ||
          !claimed.scheduled_at ||
          Date.parse(latest.scheduled_at) !== Date.parse(claimed.scheduled_at))) ||
      (kind === "request" && latest.status !== "requested" && latest.status !== "no_overlap")
    ) {
      await ctx.store.finishDelivery(claimed, side, kind, "retry", iso(ctx.now()));
      return;
    }
    if (kind === "reminder" && ctx.now() >= Date.parse(latest.scheduled_at!)) {
      logBot("PvP scheduler: reminder skipped because kickoff passed for game " + row.game_key + ".");
      await ctx.store.finishDelivery(claimed, side, kind, "retry", iso(ctx.now()));
      return;
    }
    const message =
      kind === "request"
        ? requestMessage(latest, side, zone, windowEndIso ?? latest.window_end_at)
        : reminderMessage(latest, side, zone);
    await ctx.discord.sendDm(id, message);
  } catch (error) {
    const code = discordErrorCode(error);
    const permanent = isPermanentDmError(error);
    const attempts = claimed[(prefix + "_attempts") as keyof PvpScheduleRow] as number;
    await ctx.store.finishDelivery(claimed, side, kind, permanent ? "failed" : "retry", iso(ctx.now()));
    if (permanent || attempts >= MAX_DELIVERY_ATTEMPTS) {
      logWarn("PvP scheduler: " + kind + " DM permanent failure for game " + row.game_key + ", side " + side + ", code " + (code ?? "unknown") + ".");
    } else {
      logWarn("PvP scheduler: " + kind + " DM will retry for game " + row.game_key + ", side " + side + ", attempt " + attempts + ".");
    }
    return;
  }
  await ctx.store.finishDelivery(claimed, side, kind, "sent", iso(ctx.now()));
  logBot("PvP scheduler: " + kind + " DM sent for game " + row.game_key + ", side " + side + ".");
}

async function discover(deps: PvpBotDeps, snapshot: DynastyStatusSnapshot, week: WeekState, schedules: Map<number, ScheduleResponse>): Promise<void> {
  const { ctx } = deps;
  const dynastyId = ctx.dynastyId();
  const response: MembersResponse = snapshot.response;
  const periodKey = getApiPeriodKey(response);
  const weekIndex = getWeekIndexFromApiPeriod(response.period);
  const settings = await ctx.store.getSettings(dynastyId);
  const reason =
    weekIndex === undefined
      ? "unknown period"
      : periodEligibilityReason(settings, { periodKey, seasonYear: response.period.season, weekIndex });
  if (reason || weekIndex === undefined) {
    if (loggedPeriods.get(dynastyId + ":" + periodKey) !== reason) {
      if (loggedPeriods.size > 100) loggedPeriods.clear();
      loggedPeriods.set(dynastyId + ":" + periodKey, reason ?? "");
      logBot("PvP scheduler: " + (weekIndex === undefined ? "current period" : formatGranularWeekLabel(weekIndex)) + " not eligible: " + reason + ".");
    }
    return;
  }
  if (!week.isGameWeek || week.apiPeriodKey !== periodKey || !week.advancedAt) return;

  const gridStart = computeGridStart(week.advancedAt);
  const effective = await ctx.loadDeadline(response.league_id, periodKey, week);
  const cap = computeWindowCap({ gridStartIso: gridStart, effective });
  const blocks = listOpenBlocks({ gridStartIso: gridStart, capEndMs: cap.endMs, nowMs: ctx.now() });

  const schedule = schedules.get(response.period.season);
  if (!schedule) return;

  let links: DynastyMemberLink[];
  try {
    links = await deps.listLinks(response.league_id);
  } catch (error) {
    logError("PvP scheduler: could not load coach links", error);
    return;
  }
  const games = findPvpGamesForPeriod({ schedule, members: response, links, currentWeekIndex: weekIndex });
  for (const game of games) {
    await step("request for game " + game.gameKey, async () => {
      let row = await ctx.store.get(game.gameKey);
      if (!row) {
        await ctx.store.insert({
          game_key: game.gameKey,
          dynasty_id: dynastyId,
          league_id: response.league_id,
          season_year: response.period.season,
          period_key: periodKey,
          week_index: weekIndex,
          week_label: formatGranularWeekLabel(weekIndex),
          home_discord_user_id: game.home.discordUserId,
          away_discord_user_id: game.away.discordUserId,
          home_member_user_id: game.home.memberUserId,
          away_member_user_id: game.away.memberUserId,
          home_coach_name: game.home.coachName,
          away_coach_name: game.away.coachName,
          home_team_name: game.home.teamName,
          away_team_name: game.away.teamName,
          grid_start_at: gridStart,
          window_end_at: iso(cap.endMs),
          status: blocks.length ? "requested" : "closed",
          close_reason: blocks.length ? null : "no_window",
        });
        row = await ctx.store.get(game.gameKey);
        if (row) {
          logBot("PvP scheduler: row available for game " + row.game_key + ", " + row.week_label + ", " + blocks.length + " blocks, cap " + cap.source + ".");
        }
      }
      if (!row || row.dynasty_id !== dynastyId || row.period_key !== periodKey) return;
      if (row.status !== "requested" && row.status !== "no_overlap") return;

      for (const side of SIDES) {
        const column = side === "home" ? "home_discord_user_id" : "away_discord_user_id";
        const candidate = game[side].discordUserId;
        if (!row[column] && candidate) {
          await ctx.store.fillLink(row.game_key, side, candidate, iso(ctx.now()));
        }
      }
      row = (await ctx.store.get(game.gameKey)) ?? row;
      if (!blocks.length) return;
      for (const side of SIDES) await deliverSide(ctx, row, side, "request", iso(cap.endMs));
    });
  }
}

async function pruneOnce(ctx: PvpContext, week: WeekState): Promise<void> {
  if (!week.apiPeriodKey) return;
  const key = ctx.dynastyId() + ":" + week.apiPeriodKey;
  if (lastPrunePeriod === key) return;
  const season = Number(week.apiPeriodKey.split(":")[1]);
  if (!Number.isInteger(season)) return;
  const result = await ctx.store.prune(ctx.dynastyId(), season);
  lastPrunePeriod = key;
  logBot("PvP scheduler: pruned rows, compacted " + result.compacted + ", deleted " + result.deleted + ".");
}

async function sendPendingResults(ctx: PvpContext, week: WeekState): Promise<void> {
  const settings = await ctx.store.getSettings(ctx.dynastyId());
  const rows = await ctx.store.listOpen(ctx.dynastyId());
  for (const row of rows) {
    if (row.period_key !== week.apiPeriodKey || !eligible(settings, row)) continue;
    if (row.notified_version < row.result_version && (row.status === "scheduled" || row.status === "no_overlap")) {
      await step("result notification for game " + row.game_key, () => deliverResultNotifications(ctx, row));
    }
  }
}

export async function processPvpSchedulerTick(
  client: Client,
  snapshot: DynastyStatusSnapshot,
  injected?: PvpBotDeps,
): Promise<void> {
  await step("advance tick", async () => {
    const deps = injected ?? defaults(client);
    if (!injected) {
      deps.listLinks = (leagueId) =>
        snapshot.links ? Promise.resolve(snapshot.links) : getDynastyMemberLinkStore().listForLeague(leagueId);
    }
    const { ctx } = deps;
    if (isSchedulerEnvDisabled()) {
      const key = ctx.dynastyId() + ":disabled";
      if (!loggedPeriods.has(key)) {
        loggedPeriods.set(key, "disabled");
        logBot("PvP scheduler: disabled by environment.");
      }
    }
    const week = await ctx.getWeek();
    const schedules = new Map<number, ScheduleResponse>();
    const open = await ctx.store.listOpen(ctx.dynastyId());
    const settings = await ctx.store.getSettings(ctx.dynastyId());
    const index = getWeekIndexFromApiPeriod(snapshot.response.period);
    const currentEligible =
      index !== undefined &&
      isPeriodEligible(settings, {
        periodKey: getApiPeriodKey(snapshot.response),
        seasonYear: snapshot.response.period.season,
        weekIndex: index,
      });
    const seasons = new Set(open.map((r) => r.season_year));
    if (currentEligible) seasons.add(snapshot.response.period.season);
    for (const season of seasons) {
      await step("load schedule", async () => {
        schedules.set(season, await deps.listSchedule(season));
      });
    }

    await runLifecycle(ctx, week, schedules);
    await step("prune", () => pruneOnce(ctx, week));
    await step("discover games", () => discover(deps, snapshot, week, schedules));
    await sendPendingResults(ctx, week);
  });
}

export async function processPvpSchedulerFastTick(client: Client, injected?: PvpBotDeps): Promise<void> {
  await step("fast tick", async () => {
    const deps = injected ?? defaults(client);
    const { ctx } = deps;
    const week = await ctx.getWeek();
    const open = await ctx.store.listOpen(ctx.dynastyId());
    if (!open.length) {
      await step("prune", () => pruneOnce(ctx, week));
      return;
    }
    const schedules = new Map<number, ScheduleResponse>();
    for (const season of new Set(open.map((r) => r.season_year))) {
      await step("load schedule", async () => {
        schedules.set(season, await deps.listSchedule(season));
      });
    }
    await runLifecycle(ctx, week, schedules);
    await step("prune", () => pruneOnce(ctx, week));
    await sendPendingResults(ctx, week);

    const settings = await ctx.store.getSettings(ctx.dynastyId());
    const rows = await ctx.store.listOpen(ctx.dynastyId());
    for (const row of rows) {
      if (row.period_key !== week.apiPeriodKey || !eligible(settings, row)) continue;
      await step("delivery for game " + row.game_key, async () => {
        if (row.status === "requested" || row.status === "no_overlap") {
          const window = await loadRowWindow(ctx, row, week);
          if (window.blocks.length) {
            for (const side of SIDES) await deliverSide(ctx, row, side, "request", window.capIso);
          }
          return;
        }
        if (row.status !== "scheduled" || !row.scheduled_at) return;
        const start = Date.parse(row.scheduled_at);
        const now = ctx.now();
        if (start <= now) {
          const missed = SIDES.some((s) => {
            const sent = s === "home" ? row.home_reminder_sent_at : row.away_reminder_sent_at;
            const id = s === "home" ? row.home_discord_user_id : row.away_discord_user_id;
            return id && !sent;
          });
          const key = "missed:" + row.game_key + ":" + row.reset_count;
          if (missed && !loggedPeriods.has(key)) {
            loggedPeriods.set(key, "missed");
            logBot("PvP scheduler: reminder skipped because kickoff passed for game " + row.game_key + ".");
          }
          return;
        }
        if (start <= now + 65 * 60_000) {
          for (const side of SIDES) await deliverSide(ctx, row, side, "reminder");
        }
      });
    }
  });
}
