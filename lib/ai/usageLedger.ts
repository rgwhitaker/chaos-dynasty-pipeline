import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseServiceClient, hasSupabaseServiceCredentials } from "@/lib/supabase/service";

export const DEFAULT_PORTAL_SCOUT_DAILY_AI_CAP = 8;

export function resolvePortalScoutDailyAiCap(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.PORTAL_SCOUT_DAILY_AI_CAP?.trim();
  if (!raw) return DEFAULT_PORTAL_SCOUT_DAILY_AI_CAP;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return DEFAULT_PORTAL_SCOUT_DAILY_AI_CAP;
  return parsed;
}

/** Return the current UTC day start and next UTC midnight reset timestamp. */
export function utcDayWindow(nowMs = Date.now()): { sinceIso: string; resetAtIso: string } {
  const d = new Date(nowMs);
  const startMs = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0, 0);
  const resetMs = startMs + 24 * 60 * 60 * 1000;
  return {
    sinceIso: new Date(startMs).toISOString(),
    resetAtIso: new Date(resetMs).toISOString(),
  };
}

export class AiDailyCapError extends Error {
  readonly status = 429;
  readonly feature: string;
  readonly limit: number;
  readonly used: number;
  readonly resetAt: string;

  constructor(input: { feature: string; limit: number; used: number; resetAt: string }) {
    super(
      `Daily AI limit reached (${input.used}/${input.limit}). Cached results remain available, and your daily allowance resets at ${input.resetAt}.`,
    );
    this.name = "AiDailyCapError";
    this.feature = input.feature;
    this.limit = input.limit;
    this.used = input.used;
    this.resetAt = input.resetAt;
  }
}

export interface AiUsageRecordInput {
  dynastyId: string;
  feature: string;
  discordUserId: string | null;
  model: string;
  promptTokens: number;
  completionTokens: number;
  estimatedCostUsd?: number;
  metadata?: Record<string, unknown>;
  createdAtIso?: string;
}

export interface AiUsageLedger {
  countUsageSince(input: {
    feature: string;
    discordUserId: string;
    sinceIso: string;
  }): Promise<number>;
  recordUsage(input: AiUsageRecordInput): Promise<void>;
}

export class SupabaseAiUsageLedger implements AiUsageLedger {
  private readonly client: SupabaseClient;

  constructor(client?: SupabaseClient) {
    this.client = client ?? getSupabaseServiceClient();
  }

  async countUsageSince(input: {
    feature: string;
    discordUserId: string;
    sinceIso: string;
  }): Promise<number> {
    const { count, error } = await this.client
      .from("ai_usage_ledger")
      .select("id", { count: "exact", head: true })
      .eq("feature", input.feature)
      .eq("discord_user_id", input.discordUserId)
      .eq("counts_toward_cap", true)
      .gte("created_at", input.sinceIso);
    if (error) throw new Error("Failed to count AI usage: " + error.message);
    return count ?? 0;
  }

  async recordUsage(input: AiUsageRecordInput): Promise<void> {
    const { error } = await this.client.from("ai_usage_ledger").insert({
      kind: "quota",
      counts_toward_cap: true,
      cost_status: "estimated",
      status: "ok",
      dynasty_id: input.dynastyId,
      feature: input.feature,
      discord_user_id: input.discordUserId,
      model: input.model,
      prompt_tokens: 0,
      completion_tokens: 0,
      estimated_cost_usd: 0,
      metadata: input.metadata ?? {},
      ...(input.createdAtIso ? { created_at: input.createdAtIso } : {}),
    });
    if (error) throw new Error("Failed to record AI usage: " + error.message);
  }
}

export class InMemoryAiUsageLedger implements AiUsageLedger {
  readonly rows: Array<AiUsageRecordInput & { createdAtIso: string }> = [];

  async countUsageSince(input: {
    feature: string;
    discordUserId: string;
    sinceIso: string;
  }): Promise<number> {
    const sinceMs = Date.parse(input.sinceIso);
    return this.rows.filter(
      (row) =>
        row.feature === input.feature &&
        row.discordUserId === input.discordUserId &&
        Date.parse(row.createdAtIso) >= sinceMs,
    ).length;
  }

  async recordUsage(input: AiUsageRecordInput): Promise<void> {
    this.rows.push({
      ...input,
      createdAtIso: input.createdAtIso ?? new Date().toISOString(),
    });
  }
}

const globalForUsageLedger = globalThis as typeof globalThis & {
  aiUsageLedger?: AiUsageLedger;
};

export function getAiUsageLedger(): AiUsageLedger | null {
  if (!hasSupabaseServiceCredentials()) return null;
  if (!globalForUsageLedger.aiUsageLedger) {
    globalForUsageLedger.aiUsageLedger = new SupabaseAiUsageLedger();
  }
  return globalForUsageLedger.aiUsageLedger;
}

export async function enforceAndRecordDailyAiCap<T>(input: {
  ledger: AiUsageLedger | null;
  dynastyId: string;
  feature: string;
  discordUserId: string;
  dailyLimit: number;
  nowMs?: number;
  metadata?: Record<string, unknown>;
  run: () => Promise<{
    result: T;
    model: string;
    promptTokens: number;
    completionTokens: number;
    estimatedCostUsd?: number;
  }>;
}): Promise<T> {
  const nowMs = input.nowMs ?? Date.now();
  const { sinceIso, resetAtIso } = utcDayWindow(nowMs);

  if (input.ledger) {
    const used = await input.ledger.countUsageSince({
      feature: input.feature,
      discordUserId: input.discordUserId,
      sinceIso,
    });
    if (used >= input.dailyLimit) {
      throw new AiDailyCapError({
        feature: input.feature,
        limit: input.dailyLimit,
        used,
        resetAt: resetAtIso,
      });
    }
  }

  const outcome = await input.run();

  if (input.ledger) {
    await input.ledger
      .recordUsage({
        dynastyId: input.dynastyId,
        feature: input.feature,
        discordUserId: input.discordUserId,
        model: outcome.model,
        promptTokens: outcome.promptTokens,
        completionTokens: outcome.completionTokens,
        estimatedCostUsd: outcome.estimatedCostUsd,
        metadata: input.metadata,
        createdAtIso: new Date(nowMs).toISOString(),
      })
      .catch((error) => {
        console.error("Failed to record AI usage ledger entry:", error);
      });
  }

  return outcome.result;
}
