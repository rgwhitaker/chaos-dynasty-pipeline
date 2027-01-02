import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import {
  computeImageCost,
  computeTextCost,
  computeTtsCost,
  PRICING_VERSION,
  type TextUsage,
} from "./pricing";

export const AI_FEATURES = [
  "blitz_script",
  "blitz_factfix",
  "blitz_xposts",
  "blitz_memory",
  "blitz_tts",
  "daily_drive",
  "rumor_mill",
  "portal_scout",
  "avatars",
  "matchup_posters",
  "roster_talent",
  "box_scores",
  "screenshot_analysis",
  "score_reports",
  "record_book",
  "depth_chart",
  "discord_chat",
  "commissioner_override",
  "coach_history",
  "roasts",
] as const;

export type AiFeature = (typeof AI_FEATURES)[number];

export interface AiUsageContext {
  feature: AiFeature;
  periodKey?: string | null;
  advanceId?: string | null;
  dynastyId?: string;
  discordUserId?: string | null;
}

export interface AiUsageScope {
  periodKey?: string | null;
  advanceId?: string | null;
  dynastyId?: string;
  discordUserId?: string | null;
  feature?: AiFeature;
}

export type MeterKind = "text" | "image" | "image_edit" | "tts";
export type MeterProvider = "xai" | "elevenlabs" | "google_chirp3";

export interface MeterInfo {
  kind: MeterKind;
  provider: MeterProvider;
  requestedModel: string;
  attempt?: number;
  purpose?: string;
  voice?: string | null;
  characters?: number | null;
  inputImages?: number | null;
  voices?: Record<string, number>;
}

export interface AiUsageRow {
  id: string;
  dynasty_id: string;
  feature: string;
  discord_user_id: string | null;
  model: string;
  prompt_tokens: number;
  completion_tokens: number;
  estimated_cost_usd: number;
  metadata: Record<string, unknown>;
  created_at: string;
  kind: MeterKind;
  provider: MeterProvider;
  cached_tokens: number | null;
  reasoning_tokens: number | null;
  extra_reasoning_tokens: number;
  voice: string | null;
  characters: number | null;
  audio_seconds: number | null;
  image_count: number | null;
  period_key: string | null;
  advance_id: string | null;
  provider_cost_usd: number | null;
  cost_status: "estimated" | "unknown" | "failed";
  status: "ok" | "error" | "timeout";
  pricing_version: string;
  counts_toward_cap: false;
}

export type AiUsageSink = (row: AiUsageRow) => Promise<unknown> | unknown;

const scopeStorage = new AsyncLocalStorage<AiUsageScope>();

let testSink: AiUsageSink | null | undefined;
let offlineCheck: (() => boolean) | null = null;
const pending = new Set<Promise<void>>();

export function withAiUsageScope<T>(scope: AiUsageScope, fn: () => T): T {
  const parent = scopeStorage.getStore();
  return scopeStorage.run({ ...(parent ?? {}), ...scope }, fn);
}

export function currentAiUsageScope(): AiUsageScope | undefined {
  return scopeStorage.getStore();
}

/** Inject a sink for tests. Pass null to force writes off. */
export function setAiUsageSinkForTests(sink: AiUsageSink | null | undefined): void {
  testSink = sink;
}

export function setAiUsageOfflineCheck(check: (() => boolean) | null): void {
  offlineCheck = check;
}

function isOffline(): boolean {
  if (offlineCheck?.()) return true;
  return Boolean((globalThis as { __chaosOfflineReadOnly?: boolean }).__chaosOfflineReadOnly);
}

function inUnitTest(): boolean {
  return Boolean(process.env.NODE_TEST_CONTEXT) || process.env.NODE_ENV === "test";
}

function snapshotContext(usage: AiUsageContext): AiUsageContext {
  const merged = mergeContext(usage);
  return {
    feature: merged.feature,
    periodKey: merged.periodKey ?? null,
    advanceId: merged.advanceId ?? null,
    dynastyId: merged.dynastyId,
    discordUserId: merged.discordUserId ?? null,
  };
}

function mergeContext(usage: AiUsageContext): Required<Pick<AiUsageContext, "feature">> & AiUsageContext {
  const scope = scopeStorage.getStore();
  return {
    feature: usage.feature ?? scope?.feature ?? usage.feature,
    periodKey: usage.periodKey !== undefined ? usage.periodKey : scope?.periodKey ?? null,
    advanceId: usage.advanceId !== undefined ? usage.advanceId : scope?.advanceId ?? null,
    dynastyId: usage.dynastyId ?? scope?.dynastyId ?? "default",
    discordUserId: usage.discordUserId !== undefined ? usage.discordUserId : scope?.discordUserId ?? null,
  };
}

function logWriteFailure(id: string, code: string): void {
  console.error("[ai-usage] ledger write failed", { id, code });
}

function errorCode(error: unknown): string {
  if (error && typeof error === "object" && "code" in error && typeof (error as { code?: unknown }).code === "string") {
    return (error as { code: string }).code;
  }
  return "unknown";
}

async function writeRow(row: AiUsageRow, sink: AiUsageSink): Promise<void> {
  const attempt = async () => {
    const result = await sink(row);
    if (result && typeof result === "object" && "error" in result && (result as { error?: unknown }).error) {
      const err = (result as { error: { code?: string } }).error;
      throw Object.assign(new Error("ledger error"), { code: err?.code ?? "unknown" });
    }
  };
  try {
    await attempt();
  } catch (first) {
    try {
      await attempt();
    } catch (second) {
      logWriteFailure(row.id, errorCode(second ?? first));
    }
  }
}

async function defaultSink(row: AiUsageRow): Promise<unknown> {
  const { getSupabaseServiceClient } = await import("@/lib/supabase/service");
  return getSupabaseServiceClient()
    .from("ai_usage_ledger")
    .upsert(row, { onConflict: "id", ignoreDuplicates: true });
}

function scheduleWrite(row: AiUsageRow): void {
  if (isOffline()) return;
  let sink: AiUsageSink | null = null;
  if (testSink !== undefined) {
    sink = testSink;
  } else if (inUnitTest()) {
    return;
  } else {
    sink = defaultSink;
  }
  if (!sink) return;
  if (testSink === undefined) {
    try {
      /* Credentials are checked lazily inside defaultSink failures, and here before scheduling. */
    } catch {
      return;
    }
  }
  const task = Promise.resolve()
    .then(async () => {
      if (testSink === undefined) {
        const { hasSupabaseServiceCredentials } = await import("@/lib/supabase/service");
        if (!hasSupabaseServiceCredentials()) return;
      }
      await writeRow(row, sink!);
    })
    .catch((error) => {
      logWriteFailure(row.id, errorCode(error));
    })
    .finally(() => {
      pending.delete(task);
    });
  pending.add(task);
}

export async function flushAiUsage(timeoutMs = 2000): Promise<void> {
  if (pending.size === 0) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, timeoutMs);
  });
  try {
    await Promise.race([Promise.allSettled([...pending]), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

interface AttemptOutcome {
  status: "ok" | "error" | "timeout";
  httpOk: boolean;
  resolvedModel?: string | null;
  textUsage?: TextUsage | null;
  providerCostUsd?: number | null;
  imageCount?: number | null;
  audioBytes?: number | null;
  characters?: number | null;
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function extractTextUsage(body: unknown): { usage: TextUsage | null; model: string | null; providerCostUsd: number | null } {
  if (!body || typeof body !== "object") return { usage: null, model: null, providerCostUsd: null };
  const record = body as Record<string, unknown>;
  const model = typeof record.model === "string" ? record.model : null;
  const usage = record.usage && typeof record.usage === "object" ? (record.usage as Record<string, unknown>) : null;
  if (!usage) return { usage: null, model, providerCostUsd: null };
  const promptDetails = usage.prompt_tokens_details as Record<string, unknown> | undefined;
  const completionDetails = usage.completion_tokens_details as Record<string, unknown> | undefined;
  const ticks = num(usage.cost_in_usd_ticks);
  const providerCostUsd = ticks !== null ? ticks / 1e10 : num(usage.cost_usd);
  return {
    model,
    providerCostUsd,
    usage: {
      promptTokens: num(usage.prompt_tokens),
      completionTokens: num(usage.completion_tokens),
      cachedTokens: num(promptDetails?.cached_tokens),
      reasoningTokens: num(completionDetails?.reasoning_tokens),
      totalTokens: num(usage.total_tokens),
    },
  };
}

function buildRow(
  usage: AiUsageContext,
  info: MeterInfo,
  startedAt: Date,
  outcome: AttemptOutcome,
): AiUsageRow {
  const ctx = mergeContext(usage);
  const metadata: Record<string, unknown> = {
    requestedModel: info.requestedModel,
    attempt: info.attempt ?? 1,
  };
  if (info.purpose) metadata.purpose = info.purpose;
  if (info.voices) metadata.voices = info.voices;

  let model = outcome.resolvedModel || info.requestedModel;
  let costStatus: AiUsageRow["cost_status"] = "unknown";
  let cost = 0;
  let extra = 0;
  const text = outcome.textUsage ?? null;

  if (outcome.status !== "ok") {
    costStatus = outcome.status === "error" ? "failed" : "unknown";
  } else if (info.kind === "text") {
    const computed = computeTextCost(outcome.resolvedModel || info.requestedModel, text);
    cost = computed.costUsd;
    costStatus = computed.costStatus;
    extra = computed.extraReasoningTokens;
  } else if (info.kind === "image" || info.kind === "image_edit") {
    const computed = computeImageCost(info.requestedModel, outcome.imageCount ?? 1, info.inputImages ?? (info.kind === "image_edit" ? 1 : 0));
    cost = computed.costUsd;
    costStatus = computed.costStatus;
    model = info.requestedModel;
  } else if (info.kind === "tts") {
    const computed = computeTtsCost(info.requestedModel, outcome.characters ?? info.characters ?? 0);
    cost = computed.costUsd;
    costStatus = computed.costStatus;
    model = info.requestedModel;
  }

  const audioSeconds =
    info.kind === "tts" && info.provider !== "google_chirp3" && typeof outcome.audioBytes === "number"
      ? Number(((outcome.audioBytes * 8) / 128000).toFixed(3))
      : null;

  return {
    id: randomUUID(),
    dynasty_id: ctx.dynastyId ?? "default",
    feature: ctx.feature,
    discord_user_id: ctx.discordUserId ?? null,
    model,
    prompt_tokens: Math.max(0, Math.round(text?.promptTokens ?? 0)),
    completion_tokens: Math.max(0, Math.round(text?.completionTokens ?? 0)),
    estimated_cost_usd: cost,
    metadata,
    created_at: startedAt.toISOString(),
    kind: info.kind,
    provider: info.provider,
    cached_tokens: text?.cachedTokens ?? null,
    reasoning_tokens: text?.reasoningTokens ?? null,
    extra_reasoning_tokens: extra,
    voice: info.voice ?? null,
    characters: outcome.characters ?? info.characters ?? null,
    audio_seconds: audioSeconds,
    image_count: info.kind === "image" || info.kind === "image_edit" ? outcome.imageCount ?? null : null,
    period_key: ctx.periodKey ?? null,
    advance_id: ctx.advanceId ?? null,
    provider_cost_usd: outcome.providerCostUsd ?? null,
    cost_status: costStatus,
    status: outcome.status,
    pricing_version: PRICING_VERSION,
    counts_toward_cap: false,
  };
}

function isTimeout(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const name = (error as { name?: unknown }).name;
  return name === "TimeoutError" || name === "AbortError";
}

function record(usage: AiUsageContext, info: MeterInfo, startedAt: Date, outcome: AttemptOutcome): void {
  try {
    scheduleWrite(buildRow(usage, info, startedAt, outcome));
  } catch (error) {
    logWriteFailure("unscheduled", errorCode(error));
  }
}

async function parseJsonSafe(text: string): Promise<unknown> {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * Send one provider attempt, buffer its body, queue a usage row, and return an equivalent response.
 */
export async function meteredFetch(
  usage: AiUsageContext,
  info: MeterInfo,
  send: () => Promise<Response>,
): Promise<Response> {
  usage = snapshotContext(usage);
  const startedAt = new Date();
  let response: Response;
  try {
    response = await send();
  } catch (error) {
    record(usage, info, startedAt, { status: "timeout", httpOk: false });
    throw error;
  }

  const buffer = Buffer.from(await response.arrayBuffer());
  const outcome: AttemptOutcome = {
    status: response.ok ? "ok" : "error",
    httpOk: response.ok,
  };

  if (info.kind === "tts") {
    outcome.characters = info.characters ?? null;
    if (response.ok) {
      if (info.provider === "google_chirp3") {
        const json = await parseJsonSafe(buffer.toString("utf8")) as { audioContent?: string } | null;
        outcome.audioBytes = json?.audioContent ? Buffer.from(json.audioContent, "base64").length : null;
      } else {
        outcome.audioBytes = buffer.length;
      }
    }
  } else {
    const json = await parseJsonSafe(buffer.toString("utf8"));
    const extracted = extractTextUsage(json);
    outcome.resolvedModel = extracted.model;
    outcome.providerCostUsd = extracted.providerCostUsd;
    if (info.kind === "text") {
      outcome.textUsage = extracted.usage;
      if (response.ok && (!extracted.usage || extracted.usage.promptTokens === null || extracted.usage.completionTokens === null)) {
        /* Missing usage is recorded as unknown cost. */
      }
    } else if (json && typeof json === "object") {
      const data = (json as { data?: unknown }).data;
      outcome.imageCount = Array.isArray(data) ? data.length : response.ok ? 1 : 0;
    }
  }

  record(usage, info, startedAt, outcome);
  return new Response(buffer, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

export interface MeteredStreamCapture {
  capture(data: unknown): void;
  fail(status: "error" | "timeout"): void;
}

/**
 * Record one row for a streamed or JSON provider call. The caller reports the
 * latest usage object through capture. If nothing is captured, the row is unknown.
 */
export async function withMeteredStream<T>(
  usage: AiUsageContext,
  info: MeterInfo,
  run: (capture: MeteredStreamCapture) => Promise<T>,
): Promise<T> {
  usage = snapshotContext(usage);
  const startedAt = new Date();
  let latest: unknown;
  let captured = false;
  let failure: "error" | "timeout" | null = null;
  const api: MeteredStreamCapture = {
    capture(data: unknown) {
      latest = data;
      captured = true;
    },
    fail(status) {
      failure = status;
    },
  };
  try {
    return await run(api);
  } catch (error) {
    failure = failure ?? (isTimeout(error) ? "timeout" : "timeout");
    throw error;
  } finally {
    const extracted = captured ? extractTextUsage(latest && typeof latest === "object" && "usage" in (latest as object) ? latest : { usage: latest, model: (latest as { model?: string } | undefined)?.model }) : { usage: null, model: null, providerCostUsd: null };
    const status = failure ?? (captured ? "ok" : "ok");
    record(usage, info, startedAt, {
      status: failure ?? "ok",
      httpOk: !failure,
      resolvedModel: extracted.model,
      textUsage: extracted.usage,
      providerCostUsd: extracted.providerCostUsd,
    });
    void status;
  }
}
