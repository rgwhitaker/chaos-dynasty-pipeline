import type { SyncRun } from "cfb27-dynasty";
import { getLeagueConfig } from "@/bot/config";
import { getDynastyApiClient } from "@/bot/dynastyStatus";
import { triggerInstantAdvanceCheck } from "@/bot/instantAdvance";
import { createDynastySyncProbe } from "@/lib/pacing/dynastySyncProbe";
import type { InstantAdvanceCheckResult } from "@/lib/pacing/instantAdvance";
import { getSupabaseServiceClient, hasSupabaseServiceCredentials } from "@/lib/supabase/service";
import { getReadyProcessDiscordClient } from "./botClient";
import { formatEtDateTime } from "./etTime";

export interface FormattedSyncRun {
  kind: string;
  status: string;
  trigger: string;
  startedAt: string;
  startedAtEt: string;
  finishedAt: string | null;
  finishedAtEt: string | null;
  error: string | null;
}

export interface InstantCheckStatusRow {
  state: "idle" | "running";
  finishedAt: string | null;
  finishedAtEt: string | null;
  lastResult: string | null;
  lastSource: string | null;
  cooldownUntil: string | null;
  cooldownUntilEt: string | null;
}

export interface CommissionerSyncSnapshot {
  checkState: InstantCheckStatusRow | null;
  syncRuns: FormattedSyncRun[];
}

export type WebFreshReadResult =
  | {
      ok: true;
      status: 200;
      outcome: InstantAdvanceCheckResult["outcome"];
      message: string;
      reply: string;
      checkState: InstantCheckStatusRow | null;
      syncRuns: FormattedSyncRun[];
    }
  | {
      ok: false;
      status: 503;
      error: string;
      checkState: InstantCheckStatusRow | null;
      syncRuns: FormattedSyncRun[];
    };

export function formatSyncRuns(runs: readonly SyncRun[], limit: number = 5): FormattedSyncRun[] {
  return runs.slice(0, limit).map((run) => ({
    kind: run.kind,
    status: run.status,
    trigger: run.trigger,
    startedAt: run.started_at,
    startedAtEt: formatEtDateTime(run.started_at),
    finishedAt: run.finished_at ?? null,
    finishedAtEt: run.finished_at ? formatEtDateTime(run.finished_at) : null,
    error: run.error ?? null,
  }));
}

export function mapInstantAdvanceOutcome(
  result: Pick<InstantAdvanceCheckResult, "outcome" | "reply">,
  cooldownSecondsRemaining?: number | null,
): string {
  switch (result.outcome) {
    case "changed": {
      const labelMatch = result.reply.match(/for\s+\*\*([^*]+)\*\*/i) ??
        result.reply.match(/detected:\s*(.+)$/i);
      const label = labelMatch?.[1]?.trim();
      return label ? `New week detected: ${label}` : "New week detected";
    }
    case "no_change":
      return "No change yet";
    case "already_detected":
    case "already_open":
      return "This week was already detected";
    case "joined_running":
      return "A check is already running";
    case "cooldown": {
      const secondsMatch = result.reply.match(/(\d+)\s*s/i);
      const secs =
        cooldownSecondsRemaining && cooldownSecondsRemaining > 0
          ? Math.ceil(cooldownSecondsRemaining)
          : secondsMatch
            ? Number(secondsMatch[1])
            : null;
      return secs ? `Checked recently, try again in ${secs} seconds` : "Checked recently, try again shortly";
    }
    case "error":
    default:
      return "Could not read the Dynasty API";
  }
}

interface RawCheckRow {
  state: "idle" | "running";
  finished_at: string | null;
  last_result: string | null;
  last_source: string | null;
  cooldown_until: string | null;
}

export async function loadInstantCheckRow(
  dynastyId: string = getLeagueConfig().dynastyId,
): Promise<InstantCheckStatusRow | null> {
  if (!hasSupabaseServiceCredentials()) return null;
  try {
    const client = getSupabaseServiceClient();
    const { data, error } = await client
      .from("dynasty_instant_advance_checks")
      .select("state, finished_at, last_result, last_source, cooldown_until")
      .eq("dynasty_id", dynastyId)
      .maybeSingle<RawCheckRow>();
    if (error || !data) return null;
    return {
      state: data.state,
      finishedAt: data.finished_at,
      finishedAtEt: data.finished_at ? formatEtDateTime(data.finished_at) : null,
      lastResult: data.last_result,
      lastSource: data.last_source,
      cooldownUntil: data.cooldown_until,
      cooldownUntilEt: data.cooldown_until ? formatEtDateTime(data.cooldown_until) : null,
    };
  } catch {
    return null;
  }
}

async function defaultReadSyncRuns(): Promise<SyncRun[]> {
  try {
    const probe = createDynastySyncProbe(getDynastyApiClient());
    const snap = await probe.readCurrent();
    return snap.syncRuns;
  } catch {
    return [];
  }
}

export async function loadCommissionerSyncSnapshot(deps: {
  loadCheckRow?: () => Promise<InstantCheckStatusRow | null>;
  readSyncRuns?: () => Promise<SyncRun[]>;
} = {}): Promise<CommissionerSyncSnapshot> {
  const [checkState, runs] = await Promise.all([
    (deps.loadCheckRow ?? loadInstantCheckRow)(),
    (deps.readSyncRuns ?? defaultReadSyncRuns)(),
  ]);
  return {
    checkState,
    syncRuns: formatSyncRuns(runs, 5),
  };
}

export interface RunWebFreshReadDeps {
  getReadyClient?: () => import("discord.js").Client | null;
  triggerCheck?: (input: {
    client: import("discord.js").Client;
    source: "button";
    actorDiscordId: string;
  }) => Promise<InstantAdvanceCheckResult>;
  readSyncRuns?: () => Promise<SyncRun[]>;
  loadCheckRow?: () => Promise<InstantCheckStatusRow | null>;
  nowMs?: () => number;
}

export async function runWebFreshRead(
  actorDiscordId: string,
  deps: RunWebFreshReadDeps = {},
): Promise<WebFreshReadResult> {
  const getClient = deps.getReadyClient ?? getReadyProcessDiscordClient;
  const readRuns = deps.readSyncRuns ?? defaultReadSyncRuns;
  const loadRow = deps.loadCheckRow ?? loadInstantCheckRow;
  const client = getClient();

  if (!client) {
    const [checkState, runs] = await Promise.all([loadRow(), readRuns()]);
    return {
      ok: false,
      status: 503,
      error: "Instant check needs the Discord bot process",
      checkState,
      syncRuns: formatSyncRuns(runs, 5),
    };
  }

  const trigger =
    deps.triggerCheck ??
    ((args) =>
      triggerInstantAdvanceCheck({
        client: args.client,
        source: args.source,
        actorDiscordId: args.actorDiscordId,
      }));

  const result = await trigger({
    client,
    source: "button",
    actorDiscordId,
  });

  const [checkState, runs] = await Promise.all([loadRow(), readRuns()]);
  const nowMs = (deps.nowMs ?? Date.now)();
  const cooldownRemaining =
    checkState?.cooldownUntil && Date.parse(checkState.cooldownUntil) > nowMs
      ? (Date.parse(checkState.cooldownUntil) - nowMs) / 1000
      : null;

  return {
    ok: true,
    status: 200,
    outcome: result.outcome,
    message: mapInstantAdvanceOutcome(result, cooldownRemaining),
    reply: result.reply,
    checkState,
    syncRuns: formatSyncRuns(runs, 5),
  };
}
