import type { DepthChartAiRunRecord, DepthChartRateLimitInfo, DepthChartRunStatus } from "./types";

export const DEFAULT_HOURLY_LIMIT = 5;
export const DEFAULT_DAILY_LIMIT = 15;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export const COUNTED_AI_RUN_STATUSES: ReadonlySet<DepthChartRunStatus> = new Set([
  "ok",
  "fallback_invalid_output",
  "fallback_error",
  "fallback_timeout",
]);

export interface RateLimitConfig {
  hourlyLimit: number;
  dailyLimit: number;
}

export function readRateLimitConfig(env: NodeJS.ProcessEnv = process.env): RateLimitConfig {
  const hourlyRaw = Number.parseInt(env.DEPTH_CHART_AI_HOURLY_LIMIT ?? "", 10);
  const dailyRaw = Number.parseInt(env.DEPTH_CHART_AI_DAILY_LIMIT ?? "", 10);
  return {
    hourlyLimit: Number.isFinite(hourlyRaw) && hourlyRaw > 0 ? hourlyRaw : DEFAULT_HOURLY_LIMIT,
    dailyLimit: Number.isFinite(dailyRaw) && dailyRaw > 0 ? dailyRaw : DEFAULT_DAILY_LIMIT,
  };
}

export function isDepthChartAiEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env.DEPTH_CHART_AI_ENABLED?.trim().toLowerCase();
  if (!raw) return true;
  return raw !== "false" && raw !== "0" && raw !== "off";
}

export interface RateLimitEvaluation {
  allowed: boolean;
  info: DepthChartRateLimitInfo;
}

export function evaluateRateLimit(
  runs: readonly Pick<DepthChartAiRunRecord, "status" | "cacheHit" | "createdAt">[],
  nowMs: number = Date.now(),
  config: RateLimitConfig = readRateLimitConfig(),
): RateLimitEvaluation {
  const hourCutoff = nowMs - HOUR_MS;
  const dayCutoff = nowMs - DAY_MS;

  const hourlyTimestamps: number[] = [];
  const dailyTimestamps: number[] = [];

  for (const run of runs) {
    if (run.cacheHit) continue;
    if (!COUNTED_AI_RUN_STATUSES.has(run.status)) continue;
    const ts = Date.parse(run.createdAt);
    if (!Number.isFinite(ts)) continue;
    if (ts > dayCutoff) {
      dailyTimestamps.push(ts);
      if (ts > hourCutoff) {
        hourlyTimestamps.push(ts);
      }
    }
  }

  hourlyTimestamps.sort((a, b) => a - b);
  dailyTimestamps.sort((a, b) => a - b);

  const hourlyRemaining = Math.max(0, config.hourlyLimit - hourlyTimestamps.length);
  const dailyRemaining = Math.max(0, config.dailyLimit - dailyTimestamps.length);

  let retryAfterSeconds = 0;
  if (hourlyTimestamps.length >= config.hourlyLimit) {
    const oldestHourly = hourlyTimestamps[0];
    const waitMs = oldestHourly + HOUR_MS - nowMs;
    retryAfterSeconds = Math.max(retryAfterSeconds, Math.max(1, Math.ceil(waitMs / 1000)));
  }
  if (dailyTimestamps.length >= config.dailyLimit) {
    const oldestDaily = dailyTimestamps[0];
    const waitMs = oldestDaily + DAY_MS - nowMs;
    retryAfterSeconds = Math.max(retryAfterSeconds, Math.max(1, Math.ceil(waitMs / 1000)));
  }

  return {
    allowed: hourlyRemaining > 0 && dailyRemaining > 0,
    info: {
      hourlyRemaining,
      dailyRemaining,
      retryAfterSeconds,
    },
  };
}
