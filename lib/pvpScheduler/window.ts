import type { EffectiveDeadline } from "@/bot/effectiveDeadline";
import { blockStartIso, MAX_GRID_BLOCKS, MS_PER_HOUR } from "./time";

export interface WindowCap {
  endMs: number;
  source: "deadline" | "fallback_48h" | "paused_48h";
}

export interface PvpSchedulerSettings {
  dynasty_id: string;
  enabled: boolean;
  skip_period_key: string | null;
  skip_season_year: number | null;
  skip_week_index: number | null;
  activated_at?: string;
  updated_at?: string;
}

export function computeWindowCap(input: { gridStartIso: string; effective: EffectiveDeadline }): WindowCap {
  const full = Date.parse(input.gridStartIso) + MAX_GRID_BLOCKS * MS_PER_HOUR;
  if (input.effective.kind === "paused") return { endMs: full, source: "paused_48h" };
  if (input.effective.kind === "deadline") {
    const deadline = Date.parse(input.effective.iso);
    if (Number.isFinite(deadline)) return { endMs: Math.min(full, deadline), source: "deadline" };
  }
  return { endMs: full, source: "fallback_48h" };
}

export function listOpenBlocks(input: {
  gridStartIso: string;
  capEndMs: number;
  nowMs: number;
}): Array<{ index: number; startIso: string }> {
  const start = Date.parse(input.gridStartIso);
  if (!Number.isFinite(start) || !Number.isFinite(input.capEndMs)) return [];
  const blocks: Array<{ index: number; startIso: string }> = [];
  for (let index = 0; index < MAX_GRID_BLOCKS; index++) {
    const ms = start + index * MS_PER_HOUR;
    if (ms >= input.nowMs && ms + MS_PER_HOUR <= input.capEndMs) {
      blocks.push({ index, startIso: blockStartIso(input.gridStartIso, index) });
    }
  }
  return blocks;
}

export function isSchedulerEnvDisabled(env: Record<string, string | undefined> = process.env): boolean {
  return ["false", "0", "off"].includes((env.PVP_SCHEDULER_ENABLED ?? "").trim().toLowerCase());
}

export function periodEligibilityReason(
  settings: PvpSchedulerSettings | null | undefined,
  current: { periodKey: string; seasonYear: number; weekIndex: number },
  env: Record<string, string | undefined> = process.env,
): string | null {
  if (isSchedulerEnvDisabled(env)) return "disabled by environment";
  if (!settings) return "missing settings";
  if (!settings.enabled) return "disabled by settings";
  if (settings.skip_period_key === null || settings.skip_period_key === undefined || settings.skip_period_key === "") {
    return "missing skipped period";
  }
  if (current.periodKey === settings.skip_period_key) return "skipped period";
  if (env.PVP_SCHEDULER_SKIP_PERIOD_KEY?.trim() === current.periodKey) return "skipped period override";
  if (
    settings.skip_season_year !== null &&
    current.seasonYear === settings.skip_season_year &&
    settings.skip_week_index !== null &&
    current.weekIndex <= settings.skip_week_index
  ) {
    return "skipped week";
  }
  if (settings.skip_season_year !== null && current.seasonYear < settings.skip_season_year) return "earlier season";
  return null;
}

export function isPeriodEligible(
  settings: PvpSchedulerSettings | null | undefined,
  current: { periodKey: string; seasonYear: number; weekIndex: number },
  env: Record<string, string | undefined> = process.env,
): boolean {
  return periodEligibilityReason(settings, current, env) === null;
}
