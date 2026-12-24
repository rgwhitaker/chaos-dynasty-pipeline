import {
  CFB_MEDIA_PERSONALITIES,
  getCommentaryPersonalityById,
  type CommentaryPersonality,
} from "@/lib/commentary/personalities";
import { selectPersonality } from "@/lib/commentary/rotation";
import { generateNarrative } from "@/lib/grok/client";
import { sanitizeNoDashes } from "@/lib/text/noDashes";
import type { EvaluatedRumorCandidate, RumorSeverityTier } from "./types";
import { validateRumorCopy } from "./validate";

export const RUMOR_MILL_HEADER_PILL = "CHAOS RUMOR MILL  ·  RECRUITING BUZZ";

const INSIDER_POOL_IDS = ["pete_thamel", "bruce_feldman", "josh_pate", "paul_finebaum"] as const;
const DRAFT_INSIDER_IDS = ["pete_thamel", "bruce_feldman", "mel_kiper", "todd_mcshay"] as const;

/**
 * Route exclusively to real CFB broadcaster/insider personalities (never Blitz Room hosts).
 */
export function routeRumorPersonality(options: {
  categoryKey: string;
  severityTier: RumorSeverityTier;
  seed: string;
  recentIds?: readonly string[];
  usedIds?: ReadonlySet<string>;
}): CommentaryPersonality {
  const cat = options.categoryKey.trim().toLowerCase();
  const ids =
    cat === "pro potential"
      ? DRAFT_INSIDER_IDS
      : options.severityTier === "crash_out"
        ? (["pete_thamel", "paul_finebaum", "bruce_feldman", "josh_pate"] as const)
        : INSIDER_POOL_IDS;

  const pool = ids
    .map((id) => getCommentaryPersonalityById(id))
    .filter((p): p is CommentaryPersonality => Boolean(p && p.group === "cfb_media"));

  return selectPersonality({
    pool: pool.length > 0 ? pool : CFB_MEDIA_PERSONALITIES,
    recentIds: options.recentIds,
    usedIds: options.usedIds,
    seed: options.seed,
  });
}

function narrativeAngleForCategory(categoryKey: string, severityTier: RumorSeverityTier): string {
  const cat = categoryKey.trim().toLowerCase();
  if (cat === "playing style") {
    if (severityTier === "crash_out") return "not feeling the scheme fit at all and questioning how he would be used";
    if (severityTier === "frustrated") return "growing uneasy about how his role fits that scheme";
    return "still weighing whether the on-field fit matches what he wants";
  }
  if (cat === "championship contender") {
    if (severityTier === "crash_out") return "seriously doubting the title timeline and looking for a faster path to rings";
    if (severityTier === "frustrated") return "hearing doubts inside his camp about whether that program can contend soon";
    return "quietly checking whether the roster is ready to chase a title";
  }
  if (cat === "pro potential") {
    if (severityTier === "crash_out") return "worried that pipeline will stall his path to Sunday and eyeing the exits";
    if (severityTier === "frustrated") return "questioning how well that staff develops his spot for the next level";
    return "comparing how that staff puts his position in the draft";
  }
  if (cat === "coach prestige" || cat === "coach stability") {
    if (severityTier === "crash_out") return "losing faith in the staff momentum and keeping his options wide open";
    return "watching closely to see if the coaching staff can hold steady";
  }
  if (cat === "brand exposure" || cat === "stadium atmosphere" || cat === "program tradition") {
    if (severityTier === "crash_out") return "not feeling the spotlight or buzz there and listening to other pitches";
    return "wondering if the stage is big enough for what his camp wants";
  }
  if (cat === "academic prestige" || cat === "campus lifestyle" || cat === "athletic facilities") {
    if (severityTier === "crash_out") return "cooling fast on the off-field vibe and campus fit";
    return "taking a harder look at the day-to-day fit away from the field";
  }
  return severityTier === "crash_out"
    ? "cooling fast on the vibe and actively listening to other staffs"
    : "having second thoughts behind the scenes";
}

export function buildFallbackRumorHeadline(candidate: EvaluatedRumorCandidate): string {
  const starTag = candidate.recruitStars + "-star " + candidate.recruitPosition;
  if (candidate.diff.decommitted || candidate.diff.flippedAway) {
    return sanitizeNoDashes(
      starTag + " " + candidate.recruitName + " shakes up " + candidate.subjectTeamName + " board",
    );
  }
  if (candidate.severityTier === "crash_out") {
    return sanitizeNoDashes(
      "Major friction between " + starTag + " " + candidate.recruitName + " and " + candidate.subjectTeamName,
    );
  }
  if (candidate.severityTier === "frustrated") {
    return sanitizeNoDashes(
      starTag + " " + candidate.recruitName + " camp uneasy with " + candidate.subjectTeamName,
    );
  }
  return sanitizeNoDashes(
    "Whispers around " + starTag + " " + candidate.recruitName + " and " + candidate.subjectTeamName,
  );
}

export function buildFallbackRumorCopy(
  candidate: EvaluatedRumorCandidate,
  personality: CommentaryPersonality,
): string {
  const angle = narrativeAngleForCategory(candidate.categoryKey, candidate.severityTier);
  const lead = personality.id === "pete_thamel" ? "Sources:" : personality.id === "bruce_feldman" ? "Word from the trail:" : "Sources tell me:";
  const rivalClause = candidate.rivalTeamName
    ? " " + candidate.rivalTeamName + " is lurking."
    : " Other staffs are circling.";

  let body: string;
  if (candidate.diff.decommitted) {
    body =
      lead +
      " " +
      candidate.recruitStars +
      "-star " +
      candidate.recruitPosition +
      " " +
      candidate.recruitName +
      " backed off " +
      candidate.subjectCoachName +
      " and " +
      candidate.subjectTeamName +
      " after " +
      angle +
      "." +
      rivalClause;
  } else if (candidate.severityTier === "crash_out") {
    body =
      lead +
      " " +
      candidate.recruitStars +
      "-star " +
      candidate.recruitPosition +
      " " +
      candidate.recruitName +
      " is " +
      angle +
      " with " +
      candidate.subjectCoachName +
      " at " +
      candidate.subjectTeamName +
      "." +
      rivalClause;
  } else {
    body =
      lead +
      " " +
      candidate.recruitStars +
      "-star " +
      candidate.recruitPosition +
      " " +
      candidate.recruitName +
      " is " +
      angle +
      " at " +
      candidate.subjectTeamName +
      " under " +
      candidate.subjectCoachName +
      "." +
      rivalClause;
  }

  const normalized = sanitizeNoDashes(body).replace(/\s+/g, " ").trim();
  if (normalized.length <= 220) return normalized;
  return normalized.slice(0, 217).replace(/\s+\S*$/, "") + "...";
}

export async function generateRumorCopy(
  candidate: EvaluatedRumorCandidate,
  personality: CommentaryPersonality,
  options: { useLlm?: boolean } = {},
): Promise<{ headline: string; rumorText: string; usedFallback: boolean }> {
  const headline = buildFallbackRumorHeadline(candidate);
  const fallbackText = buildFallbackRumorCopy(candidate, personality);

  if (options.useLlm === false || !process.env.XAI_API_KEY) {
    return { headline, rumorText: fallbackText, usedFallback: true };
  }

  const toneGuide =
    candidate.severityTier === "crash_out"
      ? "High-drama crash out: the recruit's camp is genuinely upset, cooling fast, and ready to walk."
      : candidate.severityTier === "frustrated"
        ? "Clear frustration: real doubts in the recruit's camp, rival staffs sensing an opening."
        : "Subtle recruiting whispers: mild unease, worth watching as the race heats up.";

  const systemPrompt = [
    "You are " + personality.displayName + " (" + personality.handle + ", " + personality.showOrNetwork + ").",
    "Voice guide: " + personality.voiceGuide,
    "Write ONE short college football recruiting insider X-post (140 to 205 characters, max 220 characters).",
    "Hard rules:",
    "1. Start with an insider cadence like 'Sources:' or 'Hearing:' when natural.",
    "2. Mention the recruit's name and either the coach's name or school name.",
    "3. NEVER say 'playing style', 'deal breaker', 'dealbreaker', 'My School', 'letter grade', 'school grade', or any letter grade (A+, B-, C+, D, F) or rank number.",
    "4. Express the tension purely through recruiting narrative (vibe, scheme fit, title timeline, NFL path, campus feel).",
    "5. NEVER use double hyphens (--) or em dashes. Use periods, commas, or colons.",
    "6. No hashtags, no @mentions, no URLs, no emojis.",
    "Return ONLY the post text, nothing else.",
  ].join("\n");

  const userPrompt = JSON.stringify({
    recruit: candidate.recruitStars + "-star " + candidate.recruitPosition + " " + candidate.recruitName,
    stage: candidate.recruitStage,
    subjectCoach: candidate.subjectCoachName,
    subjectSchool: candidate.subjectTeamName,
    rivalSchool: candidate.rivalTeamName,
    narrativeAngle: narrativeAngleForCategory(candidate.categoryKey, candidate.severityTier),
    severityTone: toneGuide,
    decommitted: candidate.diff.decommitted,
    flippedAway: candidate.diff.flippedAway,
  });

  try {
    const raw = await generateNarrative(userPrompt, systemPrompt, { temperature: 0.75, timeoutMs: 20_000 });
    const cleaned = raw.replace(/^["']|["']$/g, "").trim();
    const checked = validateRumorCopy(cleaned, {
      maxChars: 225,
      requiredRecruitName: candidate.recruitName,
      requiredSubjectNames: [candidate.subjectCoachName, candidate.subjectTeamName],
    });
    if (checked.valid) {
      return { headline, rumorText: checked.text, usedFallback: false };
    }
  } catch {
    /* Fall through to deterministic grounded copy. */
  }

  return { headline, rumorText: fallbackText, usedFallback: true };
}
