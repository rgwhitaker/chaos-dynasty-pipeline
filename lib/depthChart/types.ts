import type { ScoutedRatingKey } from "@/lib/blitzRoom/metaRules";

export type DepthChartStrategy =
  | "speed_is_king"
  | "highest_ovr"
  | "balanced"
  | "develop_young";

export const DEPTH_CHART_STRATEGIES: readonly DepthChartStrategy[] = [
  "speed_is_king",
  "highest_ovr",
  "balanced",
  "develop_young",
] as const;

export const STRATEGY_META: Readonly<
  Record<
    DepthChartStrategy,
    { id: DepthChartStrategy; label: string; shortDescription: string }
  >
> = {
  speed_is_king: {
    id: "speed_is_king",
    label: "Speed Is King",
    shortDescription:
      "Prioritize raw speed, acceleration, and meta speed thresholds over raw overall.",
  },
  highest_ovr: {
    id: "highest_ovr",
    label: "Highest OVR",
    shortDescription:
      "Start the highest overall players with key position ratings breaking close ties.",
  },
  balanced: {
    id: "balanced",
    label: "Balanced",
    shortDescription:
      "Blend overall rating, speed, acceleration, and position needle mover ratings.",
  },
  develop_young: {
    id: "develop_young",
    label: "Develop Young Starters",
    shortDescription:
      "Favor underclassmen and high dev trait players while avoiding currently redshirting players.",
  },
};

export function isDepthChartStrategy(value: unknown): value is DepthChartStrategy {
  return (
    typeof value === "string" &&
    (DEPTH_CHART_STRATEGIES as readonly string[]).includes(value)
  );
}

export type DepthChartTab = "offense" | "defense" | "special_teams" | "specialists";

export const DEPTH_CHART_TABS: readonly { id: DepthChartTab; label: string }[] = [
  { id: "offense", label: "Offense" },
  { id: "defense", label: "Defense" },
  { id: "special_teams", label: "Special Teams" },
  { id: "specialists", label: "Specialists" },
] as const;

export type DepthChartSlotId =
  | "QB"
  | "HB"
  | "FB"
  | "WR"
  | "TE"
  | "LT"
  | "LG"
  | "C"
  | "RG"
  | "RT"
  | "LEDG"
  | "DT"
  | "REDG"
  | "SAM"
  | "MIKE"
  | "WILL"
  | "CB"
  | "FS"
  | "SS"
  | "K"
  | "P"
  | "KOS"
  | "RLE"
  | "RRE"
  | "RDT"
  | "SUBLB"
  | "SLWR"
  | "SLCB"
  | "3DRB"
  | "PWHB"
  | "KR"
  | "PR";

export type DepthChartSlots = Record<DepthChartSlotId, number[]>;

export interface DepthChartPlayer {
  playerKey: number;
  name: string;
  jersey: number;
  position: string;
  archetype: string;
  overall: number;
  classYear: string;
  redshirt: string;
  redshirted: boolean;
  devTrait: string;
  injured: boolean;
  ratings: Partial<Record<ScoutedRatingKey, number>>;
}

export interface DepthChartApiPlayer {
  playerKey: number;
  name: string;
  jersey: number;
  position: string;
  overall: number;
  speed: number;
  acceleration: number;
  classYear: string;
  redshirt: string;
  redshirted: boolean;
  devTrait: string;
  injured: boolean;
  archetype: string;
}

export interface DepthChartRationaleItem {
  slot: DepthChartSlotId;
  headline: string;
  detail: string;
  playerKeys: number[];
}

export type DepthChartAiSource = "grok" | "deterministic";
export type DepthChartPreviousReason = "ai_optimize" | "reset" | "revert";

export interface DepthChartPreviousOrderInfo {
  available: boolean;
  savedAt: string | null;
  reason: DepthChartPreviousReason | null;
  wasCustomEdited: boolean;
}
export type DepthChartOptimizeSource = "grok" | "deterministic" | "cache";

export type DepthChartRunStatus =
  | "ok"
  | "fallback_invalid_output"
  | "fallback_error"
  | "fallback_timeout"
  | "rate_limited"
  | "deterministic_only";

export interface DepthChartRateLimitInfo {
  hourlyRemaining: number;
  dailyRemaining: number;
  retryAfterSeconds: number;
}

export interface DepthChartRecord {
  id: number;
  dynastyId: string;
  seasonNumber: number;
  teamKey: number;
  discordUserId: string;
  activeStrategy: DepthChartStrategy;
  rosterHash: string | null;
  slotsJson: Partial<Record<string, number[]>>;
  aiSlotsJson: Partial<Record<string, number[]>> | null;
  aiRationaleJson: DepthChartRationaleItem[] | null;
  aiSummary: string | null;
  aiSource: DepthChartAiSource | null;
  aiRosterHash: string | null;
  isCustomEdited: boolean;
  version: number;
  aiGeneratedAt: string | null;
  previousSlotsJson: Partial<Record<string, number[]>> | null;
  previousIsCustomEdited: boolean | null;
  previousStrategy: DepthChartStrategy | null;
  previousReason: DepthChartPreviousReason | null;
  previousSavedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DepthChartAiRunRecord {
  id?: number;
  dynastyId: string;
  seasonNumber: number;
  discordUserId: string;
  teamKey: number;
  strategy: DepthChartStrategy;
  rosterHash: string;
  cacheHit: boolean;
  forceRegenerate: boolean;
  status: DepthChartRunStatus;
  model: string | null;
  promptTokens: number | null;
  completionTokens: number | null;
  latencyMs: number | null;
  validationErrors: string[];
  createdAt: string;
}

export interface DepthChartResponsePayload {
  seasonNumber: number;
  seasonYear: number;
  team: {
    teamKey: number;
    teamName: string;
    coachDisplayName: string;
  };
  roster: DepthChartApiPlayer[];
  unassignedPlayerKeys: number[];
  slots: DepthChartSlots;
  aiSlots: DepthChartSlots | null;
  strategy: DepthChartStrategy;
  rationale: DepthChartRationaleItem[];
  summary: string | null;
  aiSource: DepthChartAiSource | null;
  isCustomEdited: boolean;
  version: number;
  rosterHash: string;
  aiStale: boolean;
  rateLimit: DepthChartRateLimitInfo;
  readOnly: boolean;
  previousOrder: DepthChartPreviousOrderInfo | null;
}
