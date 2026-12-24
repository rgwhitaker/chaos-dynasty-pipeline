import type { RumorSeverityTier } from "./types";

/**
 * Tunable severity configuration for the Recruiting Rumor Mill.
 *
 * The Dynasty API exposes each school's actual letter grade per category,
 * but does not yet expose the recruit's required minimum grade.
 * This config approximates the required-vs-actual gap from the school's
 * letter grade, weighted by recruit star rating, recruiting stage, race
 * position/influence, and week-over-week movement.
 *
 * When a future API version exposes recruit.required_grade, swap the
 * letterToBaseTier / letterToGapScore lookup for a direct required-vs-actual
 * step delta without changing the downstream pipeline.
 */
export interface RumorSeverityConfig {
  /** Base tier assigned by a school's letter grade in the recruit's motivation category. */
  letterToBaseTier: Readonly<Record<string, RumorSeverityTier>>;
  /** Numeric base heat score (0 to 100) by letter grade. Higher means bigger crash out. */
  letterToBaseHeat: Readonly<Record<string, number>>;
  /** Ordered letter grade scale (higher index = better grade) for week-over-week drop math. */
  letterRankOrder: Readonly<Record<string, number>>;
  /** Additive heat bonus by recruit star rating. */
  starBonus: Readonly<Record<number, number>>;
  /** Additive heat bonus by recruiting stage. */
  stageBonus: Readonly<Record<string, number>>;
  /** Additive heat bonus by school position in the recruit's top_schools race (1 = leader). */
  raceRankBonus: Readonly<Record<number, number>>;
  /** Bonus when a school has meaningful invested influence (>= threshold). */
  highInfluenceThreshold: number;
  highInfluenceBonus: number;
  /** Bonus when a rival school is outgaining the subject school this week. */
  rivalSurgeBonus: number;
  /** Week-over-week diff bonuses. */
  gradeDropStepBonus: number;
  influenceDropBonus: number;
  decommitBonus: number;
  flipAwayBonus: number;
  /** Categories not exposed by any Dynasty API school-grade endpoint today. */
  unexposedCategories: ReadonlySet<string>;
  /** Minimum heat score required to emit a rumor (filters out calm A-range noise). */
  minEmitHeatScore: number;
  /** Thresholds to map final heatScore (0..100) to severityTier. */
  tierThresholds: {
    crashOut: number;
    frustrated: number;
    uneasy: number;
  };
  /** Max rumors persisted per period, and max per coach per period for variety. */
  maxRumorsPerPeriod: number;
  maxRumorsPerCoachPerPeriod: number;
}

export const RUMOR_SEVERITY_CONFIG: RumorSeverityConfig = Object.freeze({
  letterToBaseTier: Object.freeze({
    "A+": "calm",
    A: "calm",
    "A-": "calm",
    "B+": "uneasy",
    B: "uneasy",
    "B-": "uneasy",
    "C+": "frustrated",
    C: "frustrated",
    "C-": "frustrated",
    "D+": "crash_out",
    D: "crash_out",
    "D-": "crash_out",
    F: "crash_out",
  }),
  letterToBaseHeat: Object.freeze({
    "A+": 6,
    A: 10,
    "A-": 15,
    "B+": 30,
    B: 38,
    "B-": 46,
    "C+": 56,
    C: 64,
    "C-": 72,
    "D+": 80,
    D: 86,
    "D-": 92,
    F: 96,
  }),
  letterRankOrder: Object.freeze({
    F: 1,
    "D-": 2,
    D: 3,
    "D+": 4,
    "C-": 5,
    C: 6,
    "C+": 7,
    "B-": 8,
    B: 9,
    "B+": 10,
    "A-": 11,
    A: 12,
    "A+": 13,
  }),
  starBonus: Object.freeze({
    5: 12,
    4: 7,
    3: 2,
    2: 0,
    1: 0,
  }),
  stageBonus: Object.freeze({
    open: 0,
    "top 8": 3,
    "top 5": 8,
    "top 3": 14,
    battle: 18,
    verbal: 20,
    committed: 22,
  }),
  raceRankBonus: Object.freeze({
    1: 8,
    2: 5,
    3: 3,
    4: 1,
    5: 0,
  }),
  highInfluenceThreshold: 100,
  highInfluenceBonus: 5,
  rivalSurgeBonus: 5,
  gradeDropStepBonus: 10,
  influenceDropBonus: 8,
  decommitBonus: 30,
  flipAwayBonus: 26,
  unexposedCategories: new Set(["playing time", "proximity to home"]),
  minEmitHeatScore: 34,
  tierThresholds: {
    crashOut: 78,
    frustrated: 56,
    uneasy: 34,
  },
  maxRumorsPerPeriod: 8,
  maxRumorsPerCoachPerPeriod: 2,
});

export const SEVERITY_HEAT_LABELS: Readonly<Record<RumorSeverityTier, string>> = Object.freeze({
  calm: "Quiet Buzz",
  uneasy: "Uneasy Camp",
  frustrated: "Growing Frustration",
  crash_out: "Full Crash Out",
});

export const SEVERITY_HEAT_LEVELS: Readonly<Record<RumorSeverityTier, number>> = Object.freeze({
  calm: 1,
  uneasy: 2,
  frustrated: 3,
  crash_out: 4,
});
