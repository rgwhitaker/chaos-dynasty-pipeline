/**
 * CFB 27 online dynasty meta scouting rules (Speed Is King).
 *
 * Implements Sections 3.4, 4.5, 4.6, and 4.7 of the DBM-38 spec:
 * - All 53 observed Dynasty API rating keys
 * - 6 deterministic SpeedGapTier verdicts with attacker-favorable tie resolution
 * - Banned downplaying phrases on 4+ speed gaps and required mismatch language
 * - Position-by-position needle-mover vs OVR-fluff tables
 * - QB Throw Power, QB mobility, WR speed, and LB speed bands
 */

export const SCOUTED_RATING_KEYS = [
  "acceleration",
  "agility",
  "awareness",
  "ballCarrierVision",
  "blockShedding",
  "breakSack",
  "breakTackle",
  "carrying",
  "catchInTraffic",
  "catching",
  "changeOfDirection",
  "finesseMoves",
  "hitPower",
  "impactBlocking",
  "injury",
  "jukeMove",
  "jumping",
  "kickAccuracy",
  "kickPower",
  "kickReturn",
  "leadBlock",
  "manCoverage",
  "passBlock",
  "passBlockFinesse",
  "passBlockPower",
  "playAction",
  "playRecognition",
  "powerMoves",
  "press",
  "pursuit",
  "release",
  "routeRunningDeep",
  "routeRunningMed",
  "routeRunningShort",
  "runBlock",
  "runBlockFinesse",
  "runBlockPower",
  "spectacularCatch",
  "speed",
  "spinMove",
  "stamina",
  "stiffArm",
  "strength",
  "tackle",
  "throwAccuracyDeep",
  "throwAccuracyMid",
  "throwAccuracyShort",
  "throwOnTheRun",
  "throwPower",
  "throwUnderPressure",
  "toughness",
  "trucking",
  "zoneCoverage",
] as const;

export type ScoutedRatingKey = (typeof SCOUTED_RATING_KEYS)[number];

export const SCOUTED_RATING_KEY_SET: ReadonlySet<string> = new Set(SCOUTED_RATING_KEYS);

export type SpeedGapTier =
  | "cooked"
  | "mismatch"
  | "edge"
  | "even"
  | "defender_edge"
  | "speed_neutralized";

export type SpeedMatchupKind =
  | "wr_vs_cb"
  | "wr_vs_safety"
  | "rb_vs_lb"
  | "rb_vs_safety"
  | "qb_scramble_vs_spy"
  | "te_vs_lb_or_safety";

export interface SpeedGapVerdict {
  comparisonId: string;
  matchupKind: SpeedMatchupKind;
  attackerName: string;
  attackerSpeed: number;
  defenderNames: string[];
  defenderSpeeds: number[];
  gap: number;
  unitAverageGap: number | null;
  tier: SpeedGapTier;
  requiredVerdict: string;
  mismatchLanguageRequired: boolean;
  accelerationTiebreak: string | null;
  schematicCounters: string[];
}

export type ThrowPowerBand = "cannon" | "real_arm" | "adequate" | "limited_arm";
export type QbMobilityBand = "dual_threat" | "scrambler" | "pocket_passer";
export type WrSpeedBand = "elite" | "strong" | "solid" | "needs_traits";
export type LbSpeedBand = "sideline_to_sideline" | "adequate" | "coverage_liability";

export interface QbMetaProfile {
  playerKey: number;
  name: string;
  throwPower: number | null;
  throwPowerBand: ThrowPowerBand | null;
  throwPowerFraming: string | null;
  speed: number | null;
  mobilityBand: QbMobilityBand | null;
  heavyFeetInPocket: boolean;
}

export type MetaPositionGroup =
  | "QB"
  | "RB"
  | "WR"
  | "TE"
  | "OL"
  | "EDGE_DL"
  | "LB"
  | "CB"
  | "S";

export interface PositionMetaPriority {
  group: MetaPositionGroup;
  needleMovers: readonly ScoutedRatingKey[];
  ovrFluff: readonly string[];
}

export const POSITION_META_PRIORITY: Readonly<Record<MetaPositionGroup, PositionMetaPriority>> = {
  QB: {
    group: "QB",
    needleMovers: [
      "throwPower",
      "throwAccuracyMid",
      "throwAccuracyDeep",
      "throwAccuracyShort",
      "speed",
      "acceleration",
      "changeOfDirection",
      "throwUnderPressure",
      "throwOnTheRun",
      "breakSack",
    ],
    ovrFluff: ["awareness", "playAction", "toughness", "stamina"],
  },
  RB: {
    group: "RB",
    needleMovers: [
      "speed",
      "acceleration",
      "changeOfDirection",
      "agility",
      "breakTackle",
      "trucking",
      "stiffArm",
      "jukeMove",
      "spinMove",
      "carrying",
      "catching",
    ],
    ovrFluff: ["awareness", "ballCarrierVision", "toughness"],
  },
  WR: {
    group: "WR",
    needleMovers: [
      "speed",
      "acceleration",
      "release",
      "routeRunningShort",
      "routeRunningMed",
      "routeRunningDeep",
      "catching",
      "catchInTraffic",
      "spectacularCatch",
      "agility",
      "changeOfDirection",
      "breakTackle",
    ],
    ovrFluff: ["awareness", "runBlock"],
  },
  TE: {
    group: "TE",
    needleMovers: [
      "speed",
      "acceleration",
      "catching",
      "catchInTraffic",
      "routeRunningShort",
      "routeRunningMed",
      "runBlock",
      "passBlockPower",
      "strength",
    ],
    ovrFluff: ["awareness", "impactBlocking", "leadBlock"],
  },
  OL: {
    group: "OL",
    needleMovers: [
      "passBlockPower",
      "passBlockFinesse",
      "runBlockPower",
      "runBlockFinesse",
      "strength",
      "acceleration",
      "speed",
    ],
    ovrFluff: ["passBlock", "runBlock", "impactBlocking", "leadBlock", "awareness", "weight"],
  },
  EDGE_DL: {
    group: "EDGE_DL",
    needleMovers: [
      "finesseMoves",
      "powerMoves",
      "acceleration",
      "speed",
      "blockShedding",
      "strength",
      "pursuit",
      "tackle",
    ],
    ovrFluff: ["awareness", "playRecognition"],
  },
  LB: {
    group: "LB",
    needleMovers: [
      "speed",
      "acceleration",
      "changeOfDirection",
      "agility",
      "zoneCoverage",
      "manCoverage",
      "tackle",
      "blockShedding",
      "pursuit",
      "playRecognition",
    ],
    ovrFluff: ["awareness", "hitPower"],
  },
  CB: {
    group: "CB",
    needleMovers: [
      "speed",
      "acceleration",
      "manCoverage",
      "press",
      "zoneCoverage",
      "agility",
      "changeOfDirection",
      "playRecognition",
      "catching",
      "jumping",
    ],
    ovrFluff: ["awareness", "tackle", "hitPower"],
  },
  S: {
    group: "S",
    needleMovers: [
      "speed",
      "acceleration",
      "zoneCoverage",
      "manCoverage",
      "pursuit",
      "playRecognition",
      "tackle",
      "hitPower",
    ],
    ovrFluff: ["awareness", "strength"],
  },
};

export const BANNED_DOWNPLAYING_PATTERNS: readonly RegExp[] = [
  /\bnot a big deal\b/i,
  /\bnot much\b/i,
  /\bbasically the same\b/i,
  /\bonly a couple\b/i,
  /\bonly\s+(?:[a-z0-9]+\s+){1,4}behind\b/i,
  /\bwins on rating\b/i,
  /\bedge on rating\b/i,
  /\bslight(?:\s+edge)?\b/i,
  /\ba wash\b/i,
  /\bwash\b/i,
  /\beven\b/i,
  /\bclose\b/i,
];

export const REQUIRED_MISMATCH_PATTERNS: readonly RegExp[] = [
  /\bmismatch\b/i,
  /\bred flag\b/i,
  /\bcooked\b/i,
  /\bfried\b/i,
  /\bspeed kills\b/i,
  /\bbig problem\b/i,
  /\btorch(?:ed|ing|es)?\b/i,
  /\bburn(?:ed|ing|s)?\b/i,
  /\btouchdown waiting to happen\b/i,
  /\bchange the coverage\b/i,
];

const TIER_ATTACK_RANK: Record<SpeedGapTier, number> = {
  cooked: 5,
  mismatch: 4,
  edge: 3,
  even: 2,
  defender_edge: 1,
  speed_neutralized: 0,
};

export function classifySpeedGap(gap: number): SpeedGapTier {
  if (gap >= 6) return "cooked";
  if (gap >= 4) return "mismatch";
  if (gap >= 2) return "edge";
  if (gap >= -1) return "even";
  if (gap >= -3) return "defender_edge";
  return "speed_neutralized";
}

export function moreAttackerFavorableTier(a: SpeedGapTier, b: SpeedGapTier): SpeedGapTier {
  return TIER_ATTACK_RANK[a] >= TIER_ATTACK_RANK[b] ? a : b;
}

export function isMismatchOrCooked(tier: SpeedGapTier): boolean {
  return tier === "mismatch" || tier === "cooked";
}

export function requiredVerdictForTier(tier: SpeedGapTier): string {
  switch (tier) {
    case "cooked":
      return "cooked, touchdown waiting to happen";
    case "mismatch":
      return "mismatch, red flag, speed kills here";
    case "edge":
      return "real edge, a step faster";
    case "even":
      return "even on speed";
    case "defender_edge":
      return "the corner can run with him";
    case "speed_neutralized":
      return "no speed edge here, the defense can run";
  }
}

export function defaultSchematicCounters(matchupKind: SpeedMatchupKind, tier: SpeedGapTier): string[] {
  if (!isMismatchOrCooked(tier)) return [];
  switch (matchupKind) {
    case "wr_vs_cb":
    case "wr_vs_safety":
      return [
        "press or bump and run to disrupt the release",
        "safety help over the top or two high shells",
      ];
    case "rb_vs_lb":
    case "rb_vs_safety":
      return [
        "contain the edge and force cutbacks inside",
        "bring a faster safety down into the box",
      ];
    case "qb_scramble_vs_spy":
      return [
        "assign a faster defender as QB spy and keep contain",
      ];
    case "te_vs_lb_or_safety":
      return [
        "match a fast safety at Sub LB to cover the seam",
      ];
  }
}

export interface BuildSpeedGapVerdictInput {
  comparisonId: string;
  matchupKind: SpeedMatchupKind;
  attackerName: string;
  attackerSpeed: number;
  attackerAcceleration?: number | null;
  defenders: ReadonlyArray<{ name: string; speed: number; acceleration?: number | null }>;
  unitAverageGap?: number | null;
}

/**
 * Builds a deterministic SpeedGapVerdict.
 * Uses the gap from the attacker to the slower of the top defenders and also
 * the unit average gap when present; the more attacker-favorable tier wins.
 */
export function buildSpeedGapVerdict(input: BuildSpeedGapVerdictInput): SpeedGapVerdict | null {
  if (input.defenders.length === 0) return null;
  const defenderNames = input.defenders.map((d) => d.name);
  const defenderSpeeds = input.defenders.map((d) => d.speed);

  const slowestDefenderSpeed = Math.min(...defenderSpeeds);
  const gap = Math.round((input.attackerSpeed - slowestDefenderSpeed) * 10) / 10;
  const pairTier = classifySpeedGap(gap);

  let tier = pairTier;
  const unitAvgGap =
    typeof input.unitAverageGap === "number" && Number.isFinite(input.unitAverageGap)
      ? Math.round(input.unitAverageGap * 10) / 10
      : null;
  if (unitAvgGap !== null) {
    tier = moreAttackerFavorableTier(pairTier, classifySpeedGap(unitAvgGap));
  }

  let accelerationTiebreak: string | null = null;
  if (gap >= 0 && gap <= 1 && typeof input.attackerAcceleration === "number") {
    const defAccels = input.defenders
      .map((d) => d.acceleration)
      .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
    if (defAccels.length > 0) {
      const minDefAccel = Math.min(...defAccels);
      const accelGap = input.attackerAcceleration - minDefAccel;
      if (accelGap >= 3) {
        accelerationTiebreak =
          input.attackerName +
          " has a " +
          accelGap +
          " point acceleration burst edge (" +
          input.attackerAcceleration +
          " vs " +
          minDefAccel +
          ")";
      }
    }
  }

  return {
    comparisonId: input.comparisonId,
    matchupKind: input.matchupKind,
    attackerName: input.attackerName,
    attackerSpeed: input.attackerSpeed,
    defenderNames,
    defenderSpeeds,
    gap,
    unitAverageGap: unitAvgGap,
    tier,
    requiredVerdict: requiredVerdictForTier(tier),
    mismatchLanguageRequired: isMismatchOrCooked(tier),
    accelerationTiebreak,
    schematicCounters: defaultSchematicCounters(input.matchupKind, tier),
  };
}

export function classifyThrowPower(
  throwPower: number | null | undefined,
): { band: ThrowPowerBand; framing: string } | null {
  if (typeof throwPower !== "number" || !Number.isFinite(throwPower)) return null;
  if (throwPower >= 95) {
    return { band: "cannon", framing: "He can make every throw on the field" };
  }
  if (throwPower >= 91) {
    return { band: "real_arm", framing: "Legit arm, can push it outside the numbers" };
  }
  if (throwPower >= 88) {
    return { band: "adequate", framing: "Fine arm, deep outs and comebacks get tight" };
  }
  return { band: "limited_arm", framing: "Limited arm, the deep sideline is off the menu" };
}

export function classifyQbMobility(
  speed: number | null | undefined,
): { band: QbMobilityBand; framing: string } | null {
  if (typeof speed !== "number" || !Number.isFinite(speed)) return null;
  if (speed >= 88) {
    return { band: "dual_threat", framing: "Real rushing threat" };
  }
  if (speed >= 85) {
    return { band: "scrambler", framing: "Can hurt you with his legs" };
  }
  return { band: "pocket_passer", framing: "Pocket passer, never called a runner" };
}

export function classifyWrSpeed(
  speed: number | null | undefined,
): { band: WrSpeedBand; framing: string } | null {
  if (typeof speed !== "number" || !Number.isFinite(speed)) return null;
  if (speed >= 97) return { band: "elite", framing: "Elite speed, automatic starter regardless of overall" };
  if (speed >= 93) return { band: "strong", framing: "Strong speed consideration" };
  if (speed >= 90) return { band: "solid", framing: "Solid speed" };
  return { band: "needs_traits", framing: "Needs elite traits" };
}

export function classifyLbSpeed(
  speed: number | null | undefined,
): { band: LbSpeedBand; framing: string } | null {
  if (typeof speed !== "number" || !Number.isFinite(speed)) return null;
  if (speed >= 88) return { band: "sideline_to_sideline", framing: "Sideline to sideline range" };
  if (speed >= 84) return { band: "adequate", framing: "Adequate linebacker speed" };
  return {
    band: "coverage_liability",
    framing: "Coverage liability against fast backs, tight ends, and receivers",
  };
}

export function buildQbMetaProfile(player: {
  playerKey: number;
  name: string;
  speed: number | null;
  ratings: Partial<Record<ScoutedRatingKey, number>>;
}): QbMetaProfile {
  const thp = typeof player.ratings.throwPower === "number" ? player.ratings.throwPower : null;
  const thpClass = classifyThrowPower(thp);
  const mobClass = classifyQbMobility(player.speed);
  const cod = typeof player.ratings.changeOfDirection === "number" ? player.ratings.changeOfDirection : null;

  return {
    playerKey: player.playerKey,
    name: player.name,
    throwPower: thp,
    throwPowerBand: thpClass?.band ?? null,
    throwPowerFraming: thpClass?.framing ?? null,
    speed: player.speed,
    mobilityBand: mobClass?.band ?? null,
    heavyFeetInPocket: cod !== null && cod < 80,
  };
}

export function findBannedDownplayingMatch(text: string): string | null {
  for (const pattern of BANNED_DOWNPLAYING_PATTERNS) {
    const match = text.match(pattern);
    if (match) return match[0];
  }
  return null;
}

export function hasMismatchLanguage(text: string): boolean {
  return REQUIRED_MISMATCH_PATTERNS.some((pattern) => pattern.test(text));
}

export function buildHostMetaFramingPromptBlock(): string {
  return [
    "CFB 27 META SCOUTING RULES (SPEED IS KING):",
    "- Talk like online dynasty players on the sticks. Lead with speed and the ratings that decide the rep, then overall if useful.",
    "- Hard Rule 1: Speed is the first rating checked in any skill position or coverage matchup. Overall is context, never the verdict.",
    "- Hard Rule 2: A speed gap of 4 or more in favor of the ball carrier or receiver is a MISMATCH and a RED FLAG. A gap of 6 or more is COOKED. Say so plainly.",
    "- Hard Rule 3: Overall rating NEVER cancels a speed mismatch. A 99 overall receiver who is 4+ faster than the corners covering him is still a mismatch.",
    "- Hard Rule 4: Every speed claim names both players and both speeds.",
    "- Hard Rule 5: Acceleration is a tiebreaker only when speed gap is 0 to 1 and acceleration gap is 3+. Acceleration never downgrades a 4+ speed gap.",
    "- Hard Rule 6: manCoverage, press, or zoneCoverage never erase a 4+ speed deficit (a good cover guy who cannot run with him).",
    "- Hard Rule 7: Schematic counters (press, safety help over the top, two high shells, quick game) are legitimate counters, NEVER a reason to call a 4+ speed gap close or not a big deal.",
    "- BANNED downplaying phrases on any 4+ speed gap (tier mismatch or cooked): close, even, a wash, slight, slight edge, not much, not a big deal, basically the same, only a couple, only ... behind, wins on rating, edge on rating.",
    "- Never cite a rating not in the packet, never claim a Speed Threshold slider setting, and never cite ability tiers.",
    "- Big Moe owns the mismatch call out loud and roasts anyone who leans on overall to excuse a speed gap.",
    "- Ice explains separation, recovery angles, and schematic counters without ever softening a 4+ speed gap.",
    "- Dev lookups on skill/coverage matchups ALWAYS lead with speed and acceleration for both named sides and name the speed tier, never overall or awareness first, and never a unit average without player names.",
    "- Vinny uses speed mismatches as a betting angle on lines already on the board, never inventing lines or odds.",
  ].join("\n");
}
