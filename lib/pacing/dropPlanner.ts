import {
  WEEKLY_RUMOR_MILL_RESERVED_SLOTS,
  getRemainingNonRumorXpostSlots,
  getRemainingSharedXpostSlots,
} from "@/lib/blitzRoom/xposts";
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
  rumorMillPostedCount?: number;
  pendingRumorMillCount?: number;
}

/**
 * Combine phase throttle policy, shared #lobby weekly X-post cap (with 1 reserved
 * slot for Recruiting Rumor Mill), and ET waking-hours planner into idempotent
 * scheduled drop rows ready for dynasty_scheduled_drops.
 */
export function buildPlannedDrops(input: BuildPlannedDropsInput): PlannedDropInsert[] {
  const policy = resolvePhaseThrottlePolicy(input.phase, input.weekIndex);
  if (policy.mode === "minimal") {
    return [];
  }

  const rumorPosted = Math.max(0, input.rumorMillPostedCount ?? 0);
  const remainingSharedCap = getRemainingSharedXpostSlots({
    weekIndex: input.weekIndex,
    recordBookPostedCount: input.recordBookPostedCount,
    blitzPostedCount: input.blitzXpostsPostedCount,
    rumorPostedCount: rumorPosted,
  });

  const remainingNonRumorCap = getRemainingNonRumorXpostSlots({
    weekIndex: input.weekIndex,
    recordBookPostedCount: input.recordBookPostedCount,
    blitzPostedCount: input.blitzXpostsPostedCount,
  });

  const maxTotalHighlights = Math.min(policy.maxHighlightDrops, Math.max(0, remainingSharedCap));
  const highlightKinds: ("blitz_xpost" | "record_book_alert" | "rumor_mill")[] = [];

  /* Reserve up to 1 weekly slot exclusively for rumor_mill when eligible. */
  const rumorRemaining = Math.max(0, WEEKLY_RUMOR_MILL_RESERVED_SLOTS - rumorPosted);
  const rumorWanted =
    input.pendingRumorMillCount === undefined
      ? rumorRemaining
      : Math.min(Math.max(0, input.pendingRumorMillCount), rumorRemaining);
  const rumorSlots = Math.min(rumorWanted, maxTotalHighlights);

  const nonRumorBudget = Math.min(remainingNonRumorCap, maxTotalHighlights - rumorSlots);

  const rbSlots = Math.min(Math.max(0, input.pendingRecordBookCount), nonRumorBudget);
  for (let i = 0; i < rbSlots; i++) {
    highlightKinds.push("record_book_alert");
  }

  const remainingForBlitz = nonRumorBudget - rbSlots;
  const blitzHighlightCount =
    input.pendingBlitzXpostCount === undefined
      ? remainingForBlitz
      : Math.min(Math.max(0, input.pendingBlitzXpostCount), remainingForBlitz);

  for (let i = 0; i < blitzHighlightCount; i++) {
    highlightKinds.push("blitz_xpost");
  }

  for (let i = 0; i < rumorSlots; i++) {
    highlightKinds.push("rumor_mill");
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
