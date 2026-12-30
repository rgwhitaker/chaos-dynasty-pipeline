import type { WeekState } from "@/lib/types";
import type { EffectiveDeadline } from "@/bot/effectiveDeadline";
import { resolveEffectiveDeadline } from "@/bot/effectiveDeadline";
import { getDynastyAdvanceStore } from "@/bot/store/dynastyAdvanceStore";
import { getReadyStore } from "@/bot/store/readyStore";
import { getLeagueConfig } from "@/bot/config";
import { logWarn } from "@/bot/logger";
import type { Client } from "discord.js";
import { createPvpDiscord, type PvpDiscord } from "./discord";
import { getPvpStore, type PvpScheduleRow, type PvpStore } from "./store";
import { computeWindowCap, listOpenBlocks, type WindowCap } from "./window";

export interface PvpContext {
  store: PvpStore;
  discord: PvpDiscord;
  now: () => number;
  dynastyId: () => string;
  getWeek: () => Promise<WeekState>;
  loadDeadline: (leagueId: number, periodKey: string, week: WeekState) => Promise<EffectiveDeadline>;
  isGamePlayed: (gameKey: number) => Promise<boolean>;
}

export async function loadEffectiveDeadline(
  leagueId: number,
  periodKey: string,
  week: WeekState,
): Promise<EffectiveDeadline> {
  try {
    const advanceStore = getDynastyAdvanceStore();
    const earlyAnnounced =
      !week.overridePaused &&
      !week.overrideDeadlineSet &&
      (await advanceStore.notificationSent(leagueId, periodKey, "announcement"));
    const earlyDeadline = earlyAnnounced ? await advanceStore.getDeadline(leagueId, periodKey) : undefined;
    return resolveEffectiveDeadline({ week, earlyDeadline, earlyAnnounced });
  } catch (error) {
    logWarn("PvP scheduler: could not load the advance deadline; using the 48 hour fallback.", error);
    return { kind: "none" };
  }
}

export function getPvpContext(client?: Client): PvpContext {
  return {
    store: getPvpStore(),
    discord: createPvpDiscord(client),
    now: () => Date.now(),
    dynastyId: () => getLeagueConfig().dynastyId,
    getWeek: () => getReadyStore().getWeekState(),
    loadDeadline: loadEffectiveDeadline,
    isGamePlayed: async (gameKey) => {
      const { getDynastyApiClient } = await import("@/bot/dynastyStatus");
      const response = await getDynastyApiClient().getGame(gameKey);
      return Boolean(response.data.played);
    },
  };
}

export interface RowWindow {
  effective: EffectiveDeadline;
  cap: WindowCap;
  blocks: Array<{ index: number; startIso: string }>;
  capIso: string;
}

export async function loadRowWindow(
  ctx: PvpContext,
  row: PvpScheduleRow,
  weekInput?: WeekState,
): Promise<RowWindow> {
  const week = weekInput ?? (await ctx.getWeek());
  const effective: EffectiveDeadline =
    week.apiPeriodKey === row.period_key
      ? await ctx.loadDeadline(row.league_id, row.period_key, week)
      : { kind: "none" };
  const cap = computeWindowCap({ gridStartIso: row.grid_start_at, effective });
  return {
    effective,
    cap,
    blocks: listOpenBlocks({ gridStartIso: row.grid_start_at, capEndMs: cap.endMs, nowMs: ctx.now() }),
    capIso: new Date(cap.endMs).toISOString(),
  };
}
