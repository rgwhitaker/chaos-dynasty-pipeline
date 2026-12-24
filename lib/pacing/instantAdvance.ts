import type { MembersResponse, SyncRun } from "cfb27-dynasty";
import type { SyncGateState } from "@/lib/pacing/syncGate";

export type InstantAdvanceSource = "button" | "mention";
export type InstantAdvanceClaimOutcome = "claimed" | "joined_running" | "cooldown";
export type InstantAdvanceFinishResult = "no_change" | "changed" | "already_detected" | "error";

export interface InstantAdvanceClaimResponse {
  outcome: InstantAdvanceClaimOutcome;
  cooldownUntil: string | null;
  lastResult: InstantAdvanceFinishResult | null;
}

export interface InstantAdvanceCheckResult {
  outcome:
    | "joined_running"
    | "cooldown"
    | "no_change"
    | "changed"
    | "already_detected"
    | "already_open"
    | "error";
  reply: string;
  startBurstWatch: boolean;
}

export interface InstantAdvanceDeps {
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
  readCurrent(): Promise<{ members: MembersResponse; syncRuns: SyncRun[] }>;
  getCurrentPeriodInfo(dynastyId: string): Promise<{
    periodKey: string | null;
    label: string;
    gateState: SyncGateState | null;
  }>;
  syncFromMembers(members: MembersResponse, source: InstantAdvanceSource): Promise<{
    changed: boolean;
    newLabel: string;
    periodKey: string;
    gateState: SyncGateState | null;
  }>;
  cooldownSeconds: number;
  now?: () => Date;
  createToken?: () => string;
}

export async function runInstantAdvanceCheck(
  input: {
    dynastyId: string;
    source: InstantAdvanceSource;
    actorDiscordId: string;
  },
  deps: InstantAdvanceDeps,
): Promise<InstantAdvanceCheckResult> {
  const now = deps.now ? deps.now() : new Date();
  const claimToken = deps.createToken ? deps.createToken() : `chk-${now.getTime()}-${Math.random().toString(36).slice(2, 10)}`;

  const claim = await deps.claimCheck({
    dynastyId: input.dynastyId,
    claimToken,
    source: input.source,
    actorDiscordId: input.actorDiscordId,
  });

  if (claim.outcome === "joined_running") {
    return {
      outcome: "joined_running",
      reply: "Already checking the Dynasty API for the new week. I'll post the update in #lobby as soon as the weekly sync finishes.",
      startBurstWatch: false,
    };
  }

  if (claim.outcome === "cooldown") {
    const info = await deps.getCurrentPeriodInfo(input.dynastyId);
    const remainingSec = claim.cooldownUntil
      ? Math.max(1, Math.ceil((Date.parse(claim.cooldownUntil) - now.getTime()) / 1000))
      : deps.cooldownSeconds;
    return {
      outcome: "cooldown",
      reply: `I checked the Dynasty API less than a minute ago and it still showed ${info.label}. Try again in ${remainingSec} seconds.`,
      startBurstWatch: false,
    };
  }

  try {
    const before = await deps.getCurrentPeriodInfo(input.dynastyId);
    const { members } = await deps.readCurrent();
    const synced = await deps.syncFromMembers(members, input.source);

    if (synced.changed) {
      await deps.finishCheck({
        dynastyId: input.dynastyId,
        claimToken,
        result: "changed",
        cooldownSeconds: 0,
      });
      return {
        outcome: "changed",
        reply: `Dynasty API shows ${synced.newLabel}. I'll post the week advance card in #lobby once the weekly sync finishes loading rosters and schedules.`,
        startBurstWatch: false,
      };
    }

    if (synced.gateState === "waiting") {
      await deps.finishCheck({
        dynastyId: input.dynastyId,
        claimToken,
        result: "already_detected",
        cooldownSeconds: 15,
      });
      return {
        outcome: "already_detected",
        reply: `${synced.newLabel} was already detected and I'm waiting on the weekly sync. The card posts as soon as it finishes.`,
        startBurstWatch: false,
      };
    }

    if (
      before.periodKey !== null &&
      before.periodKey === synced.periodKey &&
      (synced.gateState === "open" || synced.gateState === "released_by_commissioner")
    ) {
      await deps.finishCheck({
        dynastyId: input.dynastyId,
        claimToken,
        result: "no_change",
        cooldownSeconds: deps.cooldownSeconds,
      });
      return {
        outcome: "already_open",
        reply: `We're already in ${synced.newLabel}. The week advance card is up in #lobby.`,
        startBurstWatch: true,
      };
    }

    await deps.finishCheck({
      dynastyId: input.dynastyId,
      claimToken,
      result: "no_change",
      cooldownSeconds: deps.cooldownSeconds,
    });
    return {
      outcome: "no_change",
      reply: `Dynasty API still shows ${synced.newLabel}. Give EA a couple minutes to finish uploading and try again.`,
      startBurstWatch: true,
    };
  } catch {
    await deps.finishCheck({
      dynastyId: input.dynastyId,
      claimToken,
      result: "error",
      cooldownSeconds: 15,
    }).catch(() => false);
    return {
      outcome: "error",
      reply: "I couldn't reach the Dynasty API just now. Try again in a minute.",
      startBurstWatch: false,
    };
  }
}
