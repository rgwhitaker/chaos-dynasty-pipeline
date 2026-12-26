import { lookupSchoolGradeForRecruit } from "@/lib/rumorMill/severity";
import type { PeriodRecruitingSnapshots, RawRecruitSnapshotItem } from "@/lib/rumorMill/types";
import type { CompatibilityTier, DealbreakerCompatibility } from "./types";

const PLAIN_MOTIVATION_LABELS: Readonly<Record<string, string>> = Object.freeze({
  "championship contender": "Championship Contender",
  "pro potential": "NFL Draft Track Record",
  "playing time": "Immediate Snaps",
  "playing style": "Scheme & Usage Fit",
  "brand exposure": "National Spotlight",
  "coach prestige": "Coach Track Record",
  "coach stability": "Coaching Stability",
  "program tradition": "Program Prestige",
  "conference prestige": "Conference Strength",
  "stadium atmosphere": "Home Atmosphere",
  "athletic facilities": "Training Facilities",
  "campus lifestyle": "Campus Life",
  "academic prestige": "Academics",
  "proximity to home": "Close to Home",
});

const UNEXPOSED_CATEGORIES = new Set(["playing time", "proximity to home"]);

export function formatMotivationLabel(category: string): string {
  const normalized = category.trim().toLowerCase();
  if (!normalized) return "No listed priority";
  return PLAIN_MOTIVATION_LABELS[normalized] ?? category.trim();
}

export function mapGradeToCompatibilityTier(letter: string | null): CompatibilityTier {
  if (!letter) return "unknown";
  const cleaned = letter.trim().toUpperCase();
  if (cleaned === "A+" || cleaned === "A" || cleaned === "A-" || cleaned === "B+") {
    return "great_fit";
  }
  if (cleaned === "B" || cleaned === "B-") {
    return "solid_fit";
  }
  if (cleaned === "C+" || cleaned === "C" || cleaned === "C-") {
    return "risky";
  }
  if (cleaned === "D+" || cleaned === "D" || cleaned === "D-" || cleaned === "F") {
    return "likely_lockout";
  }
  return "unknown";
}

export function compatibilityBadgeLabel(tier: CompatibilityTier): string {
  switch (tier) {
    case "great_fit":
      return "Great fit";
    case "solid_fit":
      return "Solid fit";
    case "risky":
      return "Risky";
    case "likely_lockout":
      return "Likely locks you out";
    default:
      return "Open check";
  }
}

export function compatibilityScoreBonus(tier: CompatibilityTier): number {
  switch (tier) {
    case "great_fit":
      return 14;
    case "solid_fit":
      return 6;
    case "risky":
      return -10;
    case "likely_lockout":
      return -24;
    default:
      return 0;
  }
}

export function evaluateDealbreakerCompatibility(input: {
  dealbreaker: string;
  position: string;
  archetype: string;
  teamKey: number;
  teamName: string;
  conference?: string | null;
  snapshots: PeriodRecruitingSnapshots;
}): DealbreakerCompatibility {
  const rawCategory = (input.dealbreaker ?? "").trim();
  const normalized = rawCategory.toLowerCase();
  const plainLabel = formatMotivationLabel(rawCategory);

  if (!normalized) {
    return {
      category: "",
      plainLabel: "No major blocker",
      schoolGrade: null,
      schoolRank: null,
      tier: "great_fit",
      badgeLabel: "Great fit",
      explanation: "No hard priority listed for this player.",
      isGradeExposed: false,
    };
  }

  if (UNEXPOSED_CATEGORIES.has(normalized)) {
    return {
      category: rawCategory,
      plainLabel,
      schoolGrade: null,
      schoolRank: null,
      tier: "unknown",
      badgeLabel: "Check in game",
      explanation: `Cares most about ${plainLabel}. Check your in-game board for his exact threshold.`,
      isGradeExposed: false,
    };
  }

  const recruitStub: RawRecruitSnapshotItem = {
    dealbreaker: rawCategory,
    position: input.position,
    archetype: input.archetype,
  };

  const gradeInfo = lookupSchoolGradeForRecruit({
    recruit: recruitStub,
    teamKey: input.teamKey,
    teamName: input.teamName,
    conference: input.conference,
    snapshots: input.snapshots,
  });

  if (!gradeInfo.letter) {
    return {
      category: rawCategory,
      plainLabel,
      schoolGrade: null,
      schoolRank: null,
      tier: "unknown",
      badgeLabel: "Check in game",
      explanation: `Cares most about ${plainLabel}. School grade is not yet available in this snapshot.`,
      isGradeExposed: false,
    };
  }

  const tier = mapGradeToCompatibilityTier(gradeInfo.letter);
  const rankNote = gradeInfo.rank ? ` (#${gradeInfo.rank})` : "";
  let explanation: string;
  if (tier === "great_fit") {
    explanation = `Your ${plainLabel} grade is ${gradeInfo.letter}${rankNote}, which clears his bar comfortably.`;
  } else if (tier === "solid_fit") {
    explanation = `Your ${plainLabel} grade is ${gradeInfo.letter}${rankNote}, a workable fit for most targets.`;
  } else if (tier === "risky") {
    explanation = `Your ${plainLabel} grade is ${gradeInfo.letter}${rankNote}. He may be hesitant or cool off late.`;
  } else {
    explanation = `Your ${plainLabel} grade is ${gradeInfo.letter}${rankNote}, which likely locks you out in game.`;
  }

  return {
    category: rawCategory,
    plainLabel,
    schoolGrade: gradeInfo.letter,
    schoolRank: gradeInfo.rank,
    tier,
    badgeLabel: compatibilityBadgeLabel(tier),
    explanation,
    isGradeExposed: true,
  };
}
