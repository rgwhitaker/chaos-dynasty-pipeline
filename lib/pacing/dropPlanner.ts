import { getRemainingSharedXpostSlots } from "@/lib/blitzRoom/xposts";
import { resolvePhaseThrottlePolicy } from "@/lib/pacing/phaseThrottle";
import { planOrganicDrops, type OrganicDropKind } from "@/lib/pacing/windows";
import type { SeasonPhase } from "@/lib/season/types";

export interface PlannedDropInsert {
  dynastyId: string;
  periodKey: string;
  gateId: string | null;
  seasonYear: number;
  weekIndex: number;
  phase: SeasonPhase;
  kind: OrganicDropKind;
  slot: number;
  sourceRef: string | null;
  scheduledFor: string;
  status: "scheduled" | "skipped_no_window";
}

export interface BuildPlannedDropsInput {
  dynastyId: string;
  periodKey: string;
  gateId: string | null;
  seasonYear: number;
  weekIndex: number;
  phase: SeasonPhase;
  openedAt: Date;
  now?: Date;
  deadline?: Date | null;
  recordBookPostedCount: number;
  blitzXpostsPostedCount: number;
  pendingRecordBookCount: number;
  pendingBlitzXpostCount?: number;
}

/**
 * Combine phase throttle policy, shared #lobby weekly X-post cap, and ET waking-hours planner
 * into idempotent scheduled drop rows ready for dynasty_scheduled_drops.
 */
export function buildPlannedDrops(input: BuildPlannedDropsInput): PlannedDropInsert[] {
  const policy = resolvePhaseThrottlePolicy(input.phase, input.weekIndex);
  if (policy.mode === "minimal") {
    return [];
  }

  const remainingSharedCap = getRemainingSharedXpostSlots({
    weekIndex: input.weekIndex,
    recordBookPostedCount: input.recordBookPostedCount,
    blitzPostedCount: input.blitzXpostsPostedCount,
  });

  const maxHighlights = Math.min(policy.maxHighlightDrops, Math.max(0, remainingSharedCap));
  const highlightKinds: ("blitz_xpost" | "record_book_alert")[] = [];

  const rbSlots = Math.min(input.pendingRecordBookCount, maxHighlights);
  for (let i = 0; i < rbSlots; i++) {
    highlightKinds.push("record_book_alert");
  }

  const remainingForBlitz = maxHighlights - highlightKinds.length;
  const blitzHighlightCount =
    input.pendingBlitzXpostCount === undefined
      ? remainingForBlitz
      : Math.min(input.pendingBlitzXpostCount, remainingForBlitz);

  for (let i = 0; i < blitzHighlightCount; i++) {
    highlightKinds.push("blitz_xpost");
  }

  const planned = planOrganicDrops({
    dynastyId: input.dynastyId,
    periodKey: input.periodKey,
    openedAt: input.openedAt,
    now: input.now,
    deadline: input.deadline ?? null,
    includeBlitzEpisode: policy.blitzEpisode,
    highlightKinds,
  });

  const fallbackIso = (input.now ?? input.openedAt).toISOString();
  return planned.map((item) => ({
    dynastyId: input.dynastyId,
    periodKey: input.periodKey,
    gateId: input.gateId,
    seasonYear: input.seasonYear,
    weekIndex: input.weekIndex,
    phase: input.phase,
    kind: item.kind,
    slot: item.slot,
    sourceRef: null,
    scheduledFor: item.scheduledFor ? item.scheduledFor.toISOString() : fallbackIso,
    status: item.scheduledFor ? "scheduled" : "skipped_no_window",
  }));
}
