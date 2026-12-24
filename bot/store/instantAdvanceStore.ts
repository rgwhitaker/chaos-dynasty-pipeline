import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  InstantAdvanceClaimOutcome,
  InstantAdvanceClaimResponse,
  InstantAdvanceFinishResult,
  InstantAdvanceSource,
} from "@/lib/pacing/instantAdvance";
import { getSupabaseServiceClient, hasSupabaseServiceCredentials } from "@/lib/supabase/service";

export interface InstantAdvanceStore {
  claimCheck(input: {
    dynastyId: string;
    claimToken: string;
    source: InstantAdvanceSource;
    actorDiscordId: string;
  }): Promise<InstantAdvanceClaimResponse>;
  finishCheck(input: {
    dynastyId: string;
    claimToken: string;
    result: InstantAdvanceFinishResult;
    cooldownSeconds: number;
  }): Promise<boolean>;
}

interface MemoryCheckRow {
  dynastyId: string;
  state: "idle" | "running";
  claimToken: string | null;
  startedAtMs: number | null;
  finishedAtMs: number | null;
  lastResult: InstantAdvanceFinishResult | null;
  lastSource: InstantAdvanceSource | null;
  lastActorDiscordId: string | null;
  cooldownUntilMs: number | null;
}

export class InMemoryInstantAdvanceStore implements InstantAdvanceStore {
  private readonly rows = new Map<string, MemoryCheckRow>();

  constructor(private readonly now: () => number = () => Date.now()) {}

  async claimCheck(input: {
    dynastyId: string;
    claimToken: string;
    source: InstantAdvanceSource;
    actorDiscordId: string;
  }): Promise<InstantAdvanceClaimResponse> {
    const nowMs = this.now();
    let row = this.rows.get(input.dynastyId);
    if (!row) {
      row = {
        dynastyId: input.dynastyId,
        state: "idle",
        claimToken: null,
        startedAtMs: null,
        finishedAtMs: null,
        lastResult: null,
        lastSource: null,
        lastActorDiscordId: null,
        cooldownUntilMs: null,
      };
      this.rows.set(input.dynastyId, row);
    }

    if (row.state === "running" && row.startedAtMs !== null && nowMs - row.startedAtMs < 90_000) {
      return {
        outcome: "joined_running",
        cooldownUntil: row.cooldownUntilMs ? new Date(row.cooldownUntilMs).toISOString() : null,
        lastResult: row.lastResult,
      };
    }

    if (row.cooldownUntilMs !== null && row.cooldownUntilMs > nowMs) {
      return {
        outcome: "cooldown",
        cooldownUntil: new Date(row.cooldownUntilMs).toISOString(),
        lastResult: row.lastResult,
      };
    }

    row.state = "running";
    row.claimToken = input.claimToken;
    row.startedAtMs = nowMs;
    row.lastSource = input.source;
    row.lastActorDiscordId = input.actorDiscordId;
    return {
      outcome: "claimed",
      cooldownUntil: null,
      lastResult: row.lastResult,
    };
  }

  async finishCheck(input: {
    dynastyId: string;
    claimToken: string;
    result: InstantAdvanceFinishResult;
    cooldownSeconds: number;
  }): Promise<boolean> {
    const row = this.rows.get(input.dynastyId);
    if (!row || row.claimToken !== input.claimToken) return false;
    const nowMs = this.now();
    row.state = "idle";
    row.claimToken = null;
    row.finishedAtMs = nowMs;
    row.lastResult = input.result;
    row.cooldownUntilMs = input.cooldownSeconds > 0 ? nowMs + input.cooldownSeconds * 1000 : null;
    return true;
  }
}

export class SupabaseInstantAdvanceStore implements InstantAdvanceStore {
  constructor(private readonly client: SupabaseClient) {}

  async claimCheck(input: {
    dynastyId: string;
    claimToken: string;
    source: InstantAdvanceSource;
    actorDiscordId: string;
  }): Promise<InstantAdvanceClaimResponse> {
    const { data, error } = await this.client.rpc("claim_instant_advance_check", {
      p_dynasty_id: input.dynastyId,
      p_claim_token: input.claimToken,
      p_source: input.source,
      p_actor: input.actorDiscordId,
    });
    if (error) throw new Error("Failed to claim instant advance check: " + error.message);
    const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | undefined;
    if (!row || typeof row.outcome !== "string") {
      throw new Error("Invalid claim_instant_advance_check response.");
    }
    return {
      outcome: row.outcome as InstantAdvanceClaimOutcome,
      cooldownUntil: typeof row.cooldown_until === "string" ? row.cooldown_until : null,
      lastResult: typeof row.last_result === "string" ? (row.last_result as InstantAdvanceFinishResult) : null,
    };
  }

  async finishCheck(input: {
    dynastyId: string;
    claimToken: string;
    result: InstantAdvanceFinishResult;
    cooldownSeconds: number;
  }): Promise<boolean> {
    const { data, error } = await this.client.rpc("finish_instant_advance_check", {
      p_dynasty_id: input.dynastyId,
      p_claim_token: input.claimToken,
      p_result: input.result,
      p_cooldown_seconds: input.cooldownSeconds,
    });
    if (error) throw new Error("Failed to finish instant advance check: " + error.message);
    return data === true;
  }
}

const globalForInstantAdvance = globalThis as typeof globalThis & {
  instantAdvanceStore?: InstantAdvanceStore;
};

export function getInstantAdvanceStore(): InstantAdvanceStore {
  if (!globalForInstantAdvance.instantAdvanceStore) {
    globalForInstantAdvance.instantAdvanceStore = hasSupabaseServiceCredentials()
      ? new SupabaseInstantAdvanceStore(getSupabaseServiceClient())
      : new InMemoryInstantAdvanceStore();
  }
  return globalForInstantAdvance.instantAdvanceStore;
}
