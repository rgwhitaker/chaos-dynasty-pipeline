import { compatibilityScoreBonus } from "./compatibility";
import type {
  DealbreakerCompatibility,
  NilBudgetFitTier,
  PortalFitResult,
  PortalLeaderboardKey,
  PortalProspect,
  PortalScoutFilters,
  PortalScoutMode,
  PositionNeedSummary,
} from "./types";

export interface SimpleRosterPlayer {
  position: string;
  archetype?: string;
  overall: number;
  classYear: string;
  devTrait?: string;
}

const POSITION_GROUP_MAP: Readonly<Record<string, string>> = Object.freeze({
  QB: "QB",
  HB: "HB",
  RB: "HB",
  FB: "HB",
  WR: "WR",
  TE: "TE",
  LT: "OL",
  LG: "OL",
  C: "OL",
  RG: "OL",
  RT: "OL",
  OT: "OL",
  OG: "OL",
  G: "OL",
  OL: "OL",
  LE: "EDGE",
  RE: "EDGE",
  LEDG: "EDGE",
  REDG: "EDGE",
  EDGE: "EDGE",
  DE: "EDGE",
  DT: "DT",
  NT: "DT",
  LOLB: "LB",
  MLB: "LB",
  ROLB: "LB",
  MIKE: "LB",
  SAM: "LB",
  WILL: "LB",
  OLB: "LB",
  LB: "LB",
  CB: "CB",
  FS: "S",
  SS: "S",
  S: "S",
  K: "K",
  P: "P",
  ATH: "ATH",
});

const TARGET_DEPTH_BY_GROUP: Readonly<Record<string, { starters: number; targetDepth: number }>> =
  Object.freeze({
    QB: { starters: 1, targetDepth: 3 },
    HB: { starters: 2, targetDepth: 5 },
    WR: { starters: 3, targetDepth: 8 },
    TE: { starters: 1, targetDepth: 4 },
    OL: { starters: 5, targetDepth: 12 },
    EDGE: { starters: 2, targetDepth: 6 },
    DT: { starters: 2, targetDepth: 5 },
    LB: { starters: 3, targetDepth: 7 },
    CB: { starters: 3, targetDepth: 7 },
    S: { starters: 2, targetDepth: 5 },
    K: { starters: 1, targetDepth: 2 },
    P: { starters: 1, targetDepth: 2 },
  });

const POSITION_NIL_MULTIPLIER: Readonly<Record<string, number>> = Object.freeze({
  QB: 1.35,
  WR: 1.15,
  EDGE: 1.18,
  CB: 1.12,
  OL: 1.05,
  HB: 1.02,
  DT: 1.0,
  LB: 0.96,
  S: 0.95,
  TE: 0.92,
  K: 0.55,
  P: 0.5,
  ATH: 1.08,
});

export function toPositionGroup(position: string): string {
  const upper = String(position ?? "").trim().toUpperCase();
  return POSITION_GROUP_MAP[upper] ?? (upper || "ATH");
}

export function parseClassYearAndEligibility(rawClass?: string | null): {
  classYear: PortalProspect["classYear"];
  yearsOfEligibility: number;
} {
  const upper = String(rawClass ?? "").trim().toUpperCase();
  if (upper.includes("SR")) return { classYear: "SR", yearsOfEligibility: 1 };
  if (upper.includes("JR")) return { classYear: "JR", yearsOfEligibility: 2 };
  if (upper.includes("SO")) return { classYear: "SO", yearsOfEligibility: 3 };
  if (upper.includes("FR")) return { classYear: "FR", yearsOfEligibility: 4 };
  return { classYear: "HS", yearsOfEligibility: 4 };
}

export function upsideWeightToMode(upsideWeight: number): PortalScoutMode {
  const clamped = Math.max(0, Math.min(100, Math.round(upsideWeight)));
  if (clamped <= 35) return "win_now";
  if (clamped >= 65) return "development";
  return "balanced";
}

export function modeToDefaultUpsideWeight(mode: PortalScoutMode): number {
  if (mode === "win_now") return 15;
  if (mode === "development") return 85;
  return 50;
}

export function computeExpectedNil(input: {
  stars: number;
  overall: number | null;
  positionGroup: string;
  classYear: PortalProspect["classYear"];
  transfer: boolean;
}): number {
  const starBase: Record<number, number> = {
    5: 620,
    4: 360,
    3: 175,
    2: 85,
    1: 45,
  };
  let base = starBase[Math.max(1, Math.min(5, Math.round(input.stars || 3)))] ?? 175;
  if (input.overall !== null && input.overall > 0) {
    const ovrFactor = Math.max(0.65, Math.min(1.65, 1 + (input.overall - 80) * 0.045));
    base = base * 0.55 + base * ovrFactor * 0.45;
  }
  const posMult = POSITION_NIL_MULTIPLIER[input.positionGroup] ?? 1.0;
  const classMult =
    input.classYear === "SO" || input.classYear === "JR"
      ? 1.06
      : input.classYear === "FR"
        ? 1.02
        : 0.96;
  const transferMult = input.transfer ? 1.08 : 0.92;
  return Math.max(25, Math.round((base * posMult * classMult * transferMult) / 5) * 5);
}

export function evaluateNilBudgetFit(
  desiredNil: number,
  expectedNil: number,
): { tier: NilBudgetFitTier; label: string; scoreDelta: number } {
  if (!desiredNil || desiredNil <= 0 || !expectedNil || expectedNil <= 0) {
    return { tier: "unlisted", label: "NIL Unlisted", scoreDelta: 0 };
  }
  const ratio = desiredNil / expectedNil;
  if (ratio <= 0.85) {
    return { tier: "bargain", label: "Bargain NIL", scoreDelta: 10 };
  }
  if (ratio <= 1.15) {
    return { tier: "fair", label: "Fair NIL", scoreDelta: 3 };
  }
  return { tier: "premium", label: "Premium NIL", scoreDelta: -8 };
}

export function analyzeRosterNeeds(
  roster: readonly SimpleRosterPlayer[],
): PositionNeedSummary[] {
  const byGroup = new Map<string, SimpleRosterPlayer[]>();
  for (const group of Object.keys(TARGET_DEPTH_BY_GROUP)) {
    byGroup.set(group, []);
  }

  for (const player of roster) {
    const group = toPositionGroup(player.position);
    const list = byGroup.get(group) ?? [];
    list.push(player);
    byGroup.set(group, list);
  }

  const summaries: PositionNeedSummary[] = [];

  for (const [group, players] of byGroup.entries()) {
    const spec = TARGET_DEPTH_BY_GROUP[group] ?? { starters: 2, targetDepth: 5 };
    const sorted = [...players].sort((a, b) => b.overall - a.overall);
    const starters = sorted.slice(0, spec.starters);
    const starterAvgOverall =
      starters.length > 0
        ? Math.round(starters.reduce((sum, p) => sum + p.overall, 0) / starters.length)
        : 0;
    const topOverall = sorted[0]?.overall ?? 0;
    const seniorsCount = players.filter((p) => p.classYear.toUpperCase().includes("SR")).length;
    const juniorsCount = players.filter((p) => p.classYear.toUpperCase().includes("JR")).length;
    const underclassmenCount = Math.max(0, players.length - seniorsCount - juniorsCount);

    const depthDeficit = Math.max(0, spec.targetDepth - players.length);
    const starterGap = starters.length < spec.starters ? 26 : Math.max(0, 86 - starterAvgOverall) * 2.1;
    const graduationPressure = Math.min(24, seniorsCount * 9 + Math.max(0, juniorsCount - 1) * 3);
    const depthPressure = Math.min(28, depthDeficit * 8);

    const needScore = Math.max(
      12,
      Math.min(100, Math.round(20 + starterGap + graduationPressure + depthPressure)),
    );

    let needLabel: PositionNeedSummary["needLabel"];
    if (needScore >= 76) needLabel = "Critical Need";
    else if (needScore >= 58) needLabel = "High Need";
    else if (needScore >= 40) needLabel = "Moderate Need";
    else needLabel = "Depth Only";

    const notes: string[] = [];
    if (starters.length === 0) {
      notes.push("No rostered starter");
    } else {
      notes.push(`Starter avg ${starterAvgOverall} OVR`);
    }
    if (seniorsCount > 0) {
      notes.push(`${seniorsCount} SR graduating`);
    }
    if (depthDeficit > 0) {
      notes.push(`${depthDeficit} below target depth`);
    }

    const archCounts = new Map<string, number>();
    for (const p of starters) {
      const arch = (p.archetype ?? "").trim();
      if (arch) archCounts.set(arch, (archCounts.get(arch) ?? 0) + 1);
    }
    const topArchetypes = [...archCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 2)
      .map(([a]) => a);

    summaries.push({
      positionGroup: group,
      totalPlayers: players.length,
      targetDepth: spec.targetDepth,
      starterAvgOverall,
      topOverall,
      seniorsCount,
      juniorsCount,
      underclassmenCount,
      needScore,
      needLabel,
      depthGapNote: notes.join(", "),
      topArchetypes,
    });
  }

  return summaries.sort((a, b) => b.needScore - a.needScore);
}

function devTraitScore(devTrait: string | null): number {
  const norm = String(devTrait ?? "").trim().toLowerCase();
  if (norm === "elite") return 98;
  if (norm === "star") return 84;
  if (norm === "impact") return 68;
  if (norm === "normal") return 48;
  return 56;
}

export function computeScoutScore(prospect: PortalProspect): number {
  const starProxy = Math.min(99, 54 + prospect.stars * 8.5);
  const rankBonus =
    prospect.nationalRank && prospect.nationalRank > 0
      ? Math.max(0, 14 - Math.log10(prospect.nationalRank) * 4.5)
      : 4;
  const talentBase =
    prospect.overall !== null && prospect.overall > 0
      ? Math.min(99, prospect.overall * 0.92 + starProxy * 0.08)
      : Math.min(95, starProxy + rankBonus);

  const dev = devTraitScore(prospect.devTrait);
  const platinumCount = prospect.abilities.filter((a) => a.tier === "Platinum").length;
  const goldCount = prospect.abilities.filter((a) => a.tier === "Gold").length;
  const abilityBonus = Math.min(8, platinumCount * 3.5 + goldCount * 1.5);
  const speed = prospect.ratings.speed ?? prospect.ratings.SPD ?? 0;
  const speedBonus = speed >= 95 ? 4 : speed >= 91 ? 2 : 0;

  return Math.max(
    25,
    Math.min(99, Math.round(talentBase * 0.66 + dev * 0.24 + abilityBonus + speedBonus)),
  );
}

export function computePortalFit(input: {
  prospect: PortalProspect;
  positionNeeds: readonly PositionNeedSummary[];
  compatibility: DealbreakerCompatibility;
  upsideWeight: number;
  coachTeamKey: number;
}): PortalFitResult {
  const { prospect, compatibility, coachTeamKey } = input;
  const upsideRatio = Math.max(0, Math.min(1, input.upsideWeight / 100));
  const winNowRatio = 1 - upsideRatio;

  const need =
    input.positionNeeds.find((n) => n.positionGroup === prospect.positionGroup) ??
    input.positionNeeds.find((n) => n.positionGroup === "WR") ?? {
      positionGroup: prospect.positionGroup,
      totalPlayers: 3,
      targetDepth: 5,
      starterAvgOverall: 80,
      topOverall: 83,
      seniorsCount: 1,
      juniorsCount: 1,
      underclassmenCount: 1,
      needScore: 52,
      needLabel: "Moderate Need" as const,
      depthGapNote: "Standard rotation depth",
      topArchetypes: [],
    };

  const scoutScore = computeScoutScore(prospect);

  /* Win-now component: current overall (or star proxy), immediate upgrade over starter, upperclassmen readiness. */
  const effectiveOvr =
    prospect.overall !== null && prospect.overall > 0
      ? prospect.overall
      : Math.round(67 + prospect.stars * 4.4);
  const starterUpgradeDelta = Math.max(-8, Math.min(14, effectiveOvr - (need.starterAvgOverall || 78)));
  const readinessBonus =
    prospect.classYear === "SR"
      ? 9
      : prospect.classYear === "JR"
        ? 7
        : prospect.classYear === "SO"
          ? 3
          : -2;
  const winNowRaw = Math.max(
    20,
    Math.min(100, Math.round(effectiveOvr * 0.85 + starterUpgradeDelta * 1.4 + readinessBonus)),
  );

  /* Development / Future Upside component: dev trait, years of eligibility, star ceiling, cap headroom. */
  const dev = devTraitScore(prospect.devTrait);
  const eligibilityScore = prospect.yearsOfEligibility * 22;
  const capBonus =
    prospect.skillCapHeadroom !== null ? Math.min(12, Math.round(prospect.skillCapHeadroom * 0.6)) : 4;
  const starCeiling = Math.min(96, 52 + prospect.stars * 8.8);
  const upsideRaw = Math.max(
    20,
    Math.min(100, Math.round(dev * 0.42 + eligibilityScore * 0.32 + starCeiling * 0.22 + capBonus)),
  );

  const blendedTalent = Math.round(winNowRaw * winNowRatio + upsideRaw * upsideRatio);

  /* Archetype fit against current starters at the position. */
  let archetypeFitLabel: PortalFitResult["archetypeFitLabel"] = "Versatile Fit";
  let archetypeBonus = 0;
  if (
    prospect.archetype &&
    need.topArchetypes.some(
      (a) => a.toLowerCase() === prospect.archetype.trim().toLowerCase(),
    )
  ) {
    archetypeFitLabel = "Scheme Match";
    archetypeBonus = 4;
  } else if (need.topArchetypes.length > 0 && prospect.archetype) {
    archetypeFitLabel = "Different Archetype";
  }

  const compatBonus = compatibilityScoreBonus(compatibility.tier);

  /* Opportunity score: roster need + compatibility + competition in top_schools. */
  const otherMembersInRace = prospect.memberSchoolsInRace.filter(
    (m) => m.teamKey !== coachTeamKey,
  ).length;
  const coachAlreadyInRace = prospect.memberSchoolsInRace.some(
    (m) => m.teamKey === coachTeamKey,
  );
  const stageOpenBonus =
    prospect.committed || prospect.signed
      ? -28
      : prospect.stage === "Open"
        ? 8
        : prospect.stage === "Top 5"
          ? 4
          : -2;
  const competitionDelta =
    (coachAlreadyInRace ? 10 : 0) - otherMembersInRace * 8 + stageOpenBonus;
  const opportunityScore = Math.max(
    10,
    Math.min(100, Math.round(need.needScore * 0.58 + 30 + compatBonus * 0.8 + competitionDelta)),
  );

  const fitScore = Math.max(
    10,
    Math.min(
      99,
      Math.round(blendedTalent * 0.55 + need.needScore * 0.33 + compatBonus * 0.65 + archetypeBonus),
    ),
  );

  const nilEval = evaluateNilBudgetFit(prospect.desiredNil, prospect.expectedNil);
  const valueScore = Math.max(
    10,
    Math.min(
      99,
      Math.round(fitScore * 0.65 + opportunityScore * 0.25 + nilEval.scoreDelta + 4),
    ),
  );

  const reasons: string[] = [];
  if (need.needScore >= 60) {
    reasons.push(`${need.needLabel} at ${prospect.positionGroup} (${need.depthGapNote})`);
  }
  if (winNowRatio >= 0.6 && effectiveOvr >= (need.starterAvgOverall || 78)) {
    reasons.push(
      prospect.overall
        ? `Immediate impact at ${prospect.overall} OVR`
        : `${prospect.stars}-star ready-now profile`,
    );
  }
  if (upsideRatio >= 0.6 && (prospect.devTrait === "Elite" || prospect.devTrait === "Star")) {
    reasons.push(`${prospect.devTrait} dev with ${prospect.yearsOfEligibility} yrs eligibility`);
  } else if (upsideRatio >= 0.6 && prospect.yearsOfEligibility >= 3) {
    reasons.push(`${prospect.yearsOfEligibility} years of eligibility left`);
  }
  if (nilEval.tier === "bargain") {
    reasons.push("Bargain NIL asking price for his tier");
  }
  if (compatibility.tier === "great_fit") {
    reasons.push(`Great fit on ${compatibility.plainLabel}`);
  } else if (compatibility.tier === "likely_lockout") {
    reasons.push(`Lockout risk on ${compatibility.plainLabel}`);
  }

  return {
    scoutScore,
    valueScore,
    opportunityScore,
    fitScore,
    rosterNeedScore: need.needScore,
    archetypeFitLabel,
    compatibility,
    needLabel: need.needLabel,
    reasons: reasons.slice(0, 3),
  };
}

export function matchesLeaderboard(
  prospect: PortalProspect,
  fit: PortalFitResult | undefined,
  leaderboard: PortalLeaderboardKey,
): boolean {
  switch (leaderboard) {
    case "all":
      return true;
    case "top_value":
      return fit ? fit.valueScore >= 70 : prospect.stars >= 4;
    case "blazing_speed":
      return (prospect.ratings.speed ?? 0) >= 92;
    case "elite_dev":
      return prospect.devTrait === "Elite" || prospect.devTrait === "Star";
    case "platinum_abilities":
      return prospect.abilities.some((a) => a.tier === "Platinum" || a.tier === "Gold");
    case "buy_low_gems":
      return (
        prospect.nilBudgetFit === "bargain" ||
        ((prospect.devTrait === "Elite" || prospect.devTrait === "Star") && prospect.stars <= 4)
      );
    case "instant_starters":
      return (prospect.overall ?? 0) >= 84 || prospect.stars >= 4;
    default:
      return true;
  }
}

export function filterAndSortProspects(
  prospects: readonly PortalProspect[],
  filters: PortalScoutFilters,
  fitByKey: Readonly<Record<string, PortalFitResult>>,
  shortlistedKeys: ReadonlySet<number>,
): PortalProspect[] {
  const q = (filters.query ?? "").trim().toLowerCase();
  const leaderboard = filters.leaderboard ?? "all";

  const filtered = prospects.filter((p) => {
    const fit = fitByKey[String(p.prospectKey)];

    if (!matchesLeaderboard(p, fit, leaderboard)) return false;

    if (q) {
      const hay = [
        p.name,
        p.position,
        p.archetype,
        p.hometown,
        p.state,
        p.transferFrom ?? "",
        p.dealbreaker,
      ]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }

    if (filters.position && filters.position !== "ALL") {
      if (p.position !== filters.position && p.positionGroup !== filters.position) return false;
    }
    if (filters.archetype && filters.archetype !== "ALL") {
      if (p.archetype.toLowerCase() !== filters.archetype.toLowerCase()) return false;
    }
    if (filters.minStars && filters.minStars > 0) {
      if (p.stars < filters.minStars) return false;
    }
    if (filters.minOverall && filters.minOverall > 0) {
      if (p.overall === null || p.overall < filters.minOverall) return false;
    }
    if (filters.classYear && filters.classYear !== "ALL") {
      if (p.classYear !== filters.classYear) return false;
    }
    if (filters.devTrait && filters.devTrait !== "ALL") {
      if ((p.devTrait ?? "").toLowerCase() !== filters.devTrait.toLowerCase()) return false;
    }
    if (filters.transferFrom && filters.transferFrom !== "ALL") {
      if ((p.transferFrom ?? "").toLowerCase() !== filters.transferFrom.toLowerCase()) return false;
    }
    if (filters.stage && filters.stage !== "ALL") {
      if (p.stage.toLowerCase() !== filters.stage.toLowerCase()) return false;
    }
    if (filters.state && filters.state !== "ALL") {
      if (p.state.toLowerCase() !== filters.state.toLowerCase()) return false;
    }
    if (filters.memberInTopSchools === "yes" && p.memberSchoolsInRace.length === 0) return false;
    if (filters.memberInTopSchools === "no" && p.memberSchoolsInRace.length > 0) return false;

    if (filters.compatibility && filters.compatibility !== "all" && fit) {
      if (fit.compatibility.tier !== filters.compatibility) return false;
    }

    if (filters.onlyShortlisted && !shortlistedKeys.has(p.prospectKey)) return false;

    return true;
  });

  const sortBy = filters.sortBy ?? (Object.keys(fitByKey).length > 0 ? "value" : "stars");

  return [...filtered].sort((a, b) => {
    const fa = fitByKey[String(a.prospectKey)];
    const fb = fitByKey[String(b.prospectKey)];

    if (leaderboard === "blazing_speed") {
      const diff = (b.ratings.speed ?? 0) - (a.ratings.speed ?? 0);
      if (diff !== 0) return diff;
    }

    switch (sortBy) {
      case "value": {
        const diff = (fb?.valueScore ?? 0) - (fa?.valueScore ?? 0);
        if (diff !== 0) return diff;
        return (b.stars ?? 0) - (a.stars ?? 0);
      }
      case "fit": {
        const diff = (fb?.fitScore ?? 0) - (fa?.fitScore ?? 0);
        if (diff !== 0) return diff;
        return (fb?.valueScore ?? 0) - (fa?.valueScore ?? 0);
      }
      case "scout_score": {
        const diff = (fb?.scoutScore ?? computeScoutScore(b)) - (fa?.scoutScore ?? computeScoutScore(a));
        if (diff !== 0) return diff;
        return (b.stars ?? 0) - (a.stars ?? 0);
      }
      case "opportunity": {
        const diff = (fb?.opportunityScore ?? 0) - (fa?.opportunityScore ?? 0);
        if (diff !== 0) return diff;
        return (fb?.valueScore ?? 0) - (fa?.valueScore ?? 0);
      }
      case "overall": {
        const diff = (b.overall ?? -1) - (a.overall ?? -1);
        if (diff !== 0) return diff;
        return b.stars - a.stars;
      }
      case "desired_nil": {
        const an = a.desiredNil > 0 ? a.desiredNil : Number.MAX_SAFE_INTEGER;
        const bn = b.desiredNil > 0 ? b.desiredNil : Number.MAX_SAFE_INTEGER;
        if (an !== bn) return an - bn;
        return b.stars - a.stars;
      }
      case "national_rank": {
        const ar = a.nationalRank ?? Number.MAX_SAFE_INTEGER;
        const br = b.nationalRank ?? Number.MAX_SAFE_INTEGER;
        if (ar !== br) return ar - br;
        return b.stars - a.stars;
      }
      case "name":
        return a.name.localeCompare(b.name);
      case "stars":
      default: {
        if (b.stars !== a.stars) return b.stars - a.stars;
        const ar = a.nationalRank ?? Number.MAX_SAFE_INTEGER;
        const br = b.nationalRank ?? Number.MAX_SAFE_INTEGER;
        return ar - br;
      }
    }
  });
}
