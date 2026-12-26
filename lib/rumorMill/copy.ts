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

import {
  findRumorVarietyConflict,
  rumorSkeleton,
  rumorOpener,
  type RecentRumorPhrase,
  type RumorEntityNames,
} from "./variety";

export type RumorAngle =
  | "visit_buzz"
  | "camp_worry"
  | "rival_surge"
  | "flip_watch"
  | "commitment_wobble";

export const RUMOR_ANGLES: readonly RumorAngle[] = [
  "visit_buzz",
  "camp_worry",
  "rival_surge",
  "flip_watch",
  "commitment_wobble",
];

const ANGLE_BRIEFS: Readonly<Record<RumorAngle, string>> = Object.freeze({
  visit_buzz:
    "Visit buzz: talk centers on upcoming or recent visits, who is hosting him, and which staff is making the trip count.",
  camp_worry:
    "Camp worry: people close to the recruit are quietly uneasy about how things are trending at the school.",
  rival_surge:
    "Rival surge: a rival school is gaining real momentum and pushing hard for him.",
  flip_watch:
    "Flip watch: the recruitment feels fluid and other staffs believe there is an opening.",
  commitment_wobble:
    "Commitment wobble: his standing with the school looks shakier than it did, and the race is tightening.",
});

const PERSONA_STYLE: Readonly<Record<string, string>> = Object.freeze({
  pete_thamel:
    "Pete Thamel: crisp ESPN insider breaking news. Short declarative sentences, confident sourcing, no theatrics.",
  bruce_feldman:
    "Bruce Feldman: notebook from the recruiting trail. Observational, a little wry, mentions what coaches and camps are saying on the road.",
  josh_pate:
    "Josh Pate: conversational show-host cadence, talks straight to the audience, big picture recruiting pulse, plain spoken.",
  paul_finebaum:
    "Paul Finebaum: dramatic Southern radio theater, provocative and punchy, loves a little tension, can ask a pointed question.",
  mel_kiper:
    "Mel Kiper Jr.: rapid fire draft board cadence, ties the buzz to the recruit's pro upside.",
  todd_mcshay:
    "Todd McShay: scout tone, measured, focused on traits and how the staff develops talent.",
});

function hashSeed(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function entitiesOf(candidate: EvaluatedRumorCandidate): RumorEntityNames {
  return {
    recruitName: candidate.recruitName,
    subjectTeamName: candidate.subjectTeamName,
    subjectCoachName: candidate.subjectCoachName,
    rivalTeamName: candidate.rivalTeamName,
  };
}

function categoryTheme(categoryKey: string): string {
  const cat = categoryKey.trim().toLowerCase();
  if (cat === "playing style") return "how he would be used on the field and whether the scheme suits his game";
  if (cat === "championship contender") return "whether the program can contend for titles soon";
  if (cat === "pro potential") return "how well the staff sends players at his spot to the next level";
  if (cat === "coach prestige" || cat === "coach stability") return "the direction and steadiness of the coaching staff";
  if (cat === "brand exposure" || cat === "stadium atmosphere" || cat === "program tradition") {
    return "whether the stage and spotlight there match what his camp wants";
  }
  if (cat === "academic prestige" || cat === "campus lifestyle" || cat === "athletic facilities") {
    return "the day to day fit away from the field";
  }
  return "how things are trending there";
}

/** Pick the story angle from real signals, rotating ties by seed so a week mixes angles. */
export function chooseRumorAngle(
  candidate: EvaluatedRumorCandidate,
  usedAngles: readonly RumorAngle[] = [],
): RumorAngle {
  const preferred: RumorAngle[] = [];
  if (candidate.diff.decommitted) preferred.push("commitment_wobble", "flip_watch");
  if (candidate.diff.flippedAway) preferred.push("flip_watch", "commitment_wobble");
  if (candidate.diff.surgingRivalName || candidate.signals?.rivalOutgaining === true) {
    preferred.push("rival_surge", "flip_watch");
  }
  if (candidate.severityTier === "crash_out") preferred.push("camp_worry", "commitment_wobble", "flip_watch");
  if (candidate.severityTier === "frustrated") preferred.push("camp_worry", "visit_buzz", "rival_surge");
  preferred.push("visit_buzz", "camp_worry", "rival_surge", "flip_watch", "commitment_wobble");

  const groundedCount = preferred.length - RUMOR_ANGLES.length;
  const grounded = preferred.slice(0, groundedCount).filter((a, i, arr) => arr.indexOf(a) === i);
  // Rotate the remaining angles by seed so recruits with the same signals still spread out.
  const start = hashSeed(candidate.dedupeKey + ":" + candidate.recruitName) % RUMOR_ANGLES.length;
  const rest = RUMOR_ANGLES.slice(start).concat(RUMOR_ANGLES.slice(0, start));
  const pool = grounded.concat(rest.filter((a) => !grounded.includes(a)));

  // Prefer an angle that has not been used yet in this batch.
  const unused = pool.find((a) => !usedAngles.includes(a));
  return unused ?? pool[0];
}

interface TemplateSlots {
  recruit: string;
  name: string;
  last: string;
  school: string;
  coach: string;
  rival: string;
  stage: string;
}

function slotsFor(candidate: EvaluatedRumorCandidate): TemplateSlots {
  const parts = candidate.recruitName.trim().split(/\s+/);
  return {
    recruit: candidate.recruitStars + "-star " + candidate.recruitPosition + " " + candidate.recruitName,
    name: candidate.recruitName,
    last: parts[parts.length - 1] ?? candidate.recruitName,
    school: candidate.subjectTeamName,
    coach: candidate.subjectCoachName,
    rival: candidate.rivalTeamName ?? "",
    stage: candidate.recruitStage,
  };
}

function fillSlots(template: string, slots: TemplateSlots): string {
  return template.replace(/\{(recruit|name|last|school|coach|rival|stage)\}/g, (_m, key: keyof TemplateSlots) => slots[key]);
}

type TemplateBank = Readonly<Record<RumorAngle, readonly string[]>>;

/*
 * Fallback templates, grouped by persona and angle. Each one has its own opener
 * and sentence shape. Templates containing {rival} are only used when a rival
 * school is known.
 */
const FALLBACK_TEMPLATES: Readonly<Record<string, TemplateBank>> = {
  pete_thamel: {
    visit_buzz: [
      "Hearing {school} is working to lock in another visit with {recruit}, though {coach}'s staff knows the recruitment is far from settled.",
      "Visit plans are the story with {name}. {school} wants {recruit} back on campus, and the next trip could say a lot.",
      "Keep an eye on the visit calendar for {recruit}. {coach} and {school} are pushing for face time.",
    ],
    camp_worry: [
      "I'm told there is real unease around {recruit} and {school}, where {coach} is trying to calm things down.",
      "The chatter around {name} has cooled. People close to the {recruit} are asking hard questions about {school}.",
      "Sources close to {recruit} describe a camp that is less comfortable with {school} than it was a few weeks ago.",
    ],
    rival_surge: [
      "{rival} is making a serious push for {recruit}, and {school} under {coach} can feel it.",
      "Momentum watch: {rival} keeps gaining ground on {school} for {recruit}.",
      "Don't sleep on {rival} in the {name} sweepstakes. {coach}'s {school} staff is hearing the same thing.",
    ],
    flip_watch: [
      "Flip watch on {recruit}. {school} still has a real shot, but {coach} is not in a comfortable spot.",
      "The {name} recruitment is fluid. {school} leads the conversation for now, yet nothing feels locked with {coach}.",
      "Is {recruit} gettable? Rival staffs think so, and {school} knows it.",
    ],
    commitment_wobble: [
      "Things are shakier than they look between {recruit} and {school}, per people familiar with the recruitment.",
      "{coach} has work to do. {recruit} is taking a fresh look at where {school} stands.",
      "Not settled: {name} and {school}. The {recruit} is weighing every option again.",
    ],
  },
  bruce_feldman: {
    visit_buzz: [
      "Notebook item on {recruit}: {school} is angling to get him back on campus, and {coach} wants that visit to land.",
      "From the trail, {name} has visits on his mind. {school} is one of the staffs working the phones hardest.",
      "Trail notes: coaches expect {recruit} to take more visits, and {coach}'s {school} staff is lobbying for one.",
    ],
    camp_worry: [
      "Word from the trail is that {name}'s camp has grown quieter about {school}, and {coach} is trying to reengage.",
      "People around {recruit} sound less certain about {school} these days. That is the buzz on the trail.",
      "One thing I keep hearing on the road: {recruit} wants more reassurance from {coach} at {school}.",
    ],
    rival_surge: [
      "Trail buzz has {rival} closing the gap on {school} for {recruit}. Coaches have noticed.",
      "Keep tabs on {rival} here. The staff there has been relentless with {recruit}, and {coach} knows it.",
      "On the recruiting trail, {rival} comes up again and again when {name} is the topic. {school} is paying attention.",
    ],
    flip_watch: [
      "A few coaches on the trail think {recruit} could still move. {school} and {coach} are not taking anything for granted.",
      "The notebook says {name} remains open minded. For {school}, that cuts both ways.",
      "Nobody on the trail is calling {recruit} a lock for {school}, and rival staffs are acting accordingly.",
    ],
    commitment_wobble: [
      "From what I'm hearing, {name}'s standing with {school} is less firm than it looked, and {coach} is working to steady it.",
      "Trail chatter suggests {recruit} is reassessing {school}. {coach} has some convincing to do.",
      "Something to monitor: {recruit} and {school}. The vibe around that recruitment has shifted.",
    ],
  },
  josh_pate: {
    visit_buzz: [
      "Folks, watch the visits with {recruit}. {school} wants him on campus again, and {coach} knows why it matters.",
      "Here's the thing about {name}: the next visit could swing this. {school} is trying to make sure it hosts.",
      "Let's talk about {recruit}. Visits are where this one gets decided, and {coach}'s {school} staff is pushing hard.",
    ],
    camp_worry: [
      "If you're wondering about {recruit} and {school}, the people around him sound uneasy right now.",
      "Real talk on {name}: his camp wants to see more from {coach} and {school} before anyone relaxes.",
      "There's a reason {school} is working overtime on {recruit}. The comfort level just isn't there yet.",
    ],
    rival_surge: [
      "Pay attention to {rival}. They are coming on strong for {recruit}, and {school} under {coach} feels the pressure.",
      "This is a race now. {rival} is pushing {school} for {recruit}, and it's getting interesting.",
      "You want a recruiting battle? Look at {name}. {rival} is making {coach}'s {school} staff sweat.",
    ],
    flip_watch: [
      "Don't pencil in {recruit} anywhere yet. {school} is in the mix, but this recruitment is wide open.",
      "Big picture on {name}: nothing is settled, and {coach} at {school} has to keep recruiting him every week.",
      "The {name} recruitment is one to watch. {school} has a chance, and so do the schools chasing him.",
    ],
    commitment_wobble: [
      "Something has shifted with {recruit} and {school}. {coach} needs to shore this up.",
      "Look, {name} is taking a step back to reassess {school}. That's where this stands right now.",
      "Here's what I'd watch: whether {coach} can steady things with {recruit} at {school}.",
    ],
  },
  paul_finebaum: {
    visit_buzz: [
      "Who gets the next visit from {recruit}? {school} is fighting for it, and {coach} cannot afford to lose that battle.",
      "The visit game is on for {name}, and {coach}'s {school} staff is pulling out every stop.",
      "Mark my words, the next trip {recruit} takes will tell us plenty about {school}.",
    ],
    camp_worry: [
      "Trouble brewing? {recruit}'s camp is asking tough questions about {school}, and {coach} is hearing them.",
      "Oh, this is getting interesting. {name} is not exactly thrilled with how things are going at {school}.",
      "The phones are buzzing about {recruit}. Is {school} losing its grip? {coach} sure hopes not.",
    ],
    rival_surge: [
      "Here comes {rival}! The push for {recruit} is real, and {school} under {coach} should be nervous.",
      "Can {coach} hold off {rival} for {recruit}? That is the question hanging over {school}.",
      "{rival} smells blood in the water with {recruit}. {school} had better respond.",
    ],
    flip_watch: [
      "Could {recruit} slip away from {school}? Rival staffs certainly think there's a chance, and {coach} knows it.",
      "Drama alert: {name} is keeping everyone guessing, and {school} is right in the middle of it.",
      "Nobody should feel safe here. {recruit} has options, and {coach}'s {school} staff is feeling the heat.",
    ],
    commitment_wobble: [
      "Is the ground shifting under {school}? {recruit} is rethinking things, and {coach} has some explaining to do.",
      "Whoa. {name} and {school} are not on the same page they were, and people are starting to talk.",
      "Hold on a second. {recruit} is taking another look at {school}, and that is not what {coach} wanted to hear.",
    ],
  },
};

const GENERIC_TEMPLATES: TemplateBank = FALLBACK_TEMPLATES.pete_thamel;

function templatesFor(personality: CommentaryPersonality, angle: RumorAngle, hasRival: boolean): string[] {
  const bank = FALLBACK_TEMPLATES[personality.id] ?? GENERIC_TEMPLATES;
  const list = [...bank[angle]];
  // Borrow from other angles of the same persona so there are always plenty of distinct shapes.
  for (const other of RUMOR_ANGLES) {
    if (other !== angle) list.push(...bank[other]);
  }
  return list.filter((t) => hasRival || !t.includes("{rival}"));
}

function cleanCopy(text: string, maxChars = 220): string {
  const normalized = sanitizeNoDashes(text).replace(/\s+/g, " ").trim();
  if (normalized.length <= maxChars) return normalized;
  return normalized.slice(0, maxChars - 3).replace(/\s+\S*$/, "") + "...";
}

const HEADLINE_TEMPLATES: Readonly<Record<RumorAngle, readonly string[]>> = Object.freeze({
  visit_buzz: [
    "Visit watch: {recruit} {name} and {school}",
    "{school} pushes for more face time with {name}",
    "All eyes on {name}'s next visit",
  ],
  camp_worry: [
    "{recruit} {name} camp uneasy with {school}",
    "Questions growing around {name} and {school}",
    "{name}'s camp wants answers from {coach}",
  ],
  rival_surge: [
    "{rival} gaining ground on {school} for {name}",
    "{rival} makes its move for {recruit} {name}",
    "Recruiting battle heats up for {name}",
  ],
  flip_watch: [
    "Flip watch: {recruit} {name} and {school}",
    "Is {name} still gettable? {school} keeps recruiting",
    "Nothing settled yet for {name}",
  ],
  commitment_wobble: [
    "{recruit} {name} takes another look at {school}",
    "{school} working to steady things with {name}",
    "{name} and {school}: shakier than it looks",
  ],
});

export function buildFallbackRumorHeadline(
  candidate: EvaluatedRumorCandidate,
  options: { angle?: RumorAngle; recentHeadlines?: readonly string[] } = {},
): string {
  const starTag = candidate.recruitStars + "-star " + candidate.recruitPosition;
  if (candidate.diff.decommitted || candidate.diff.flippedAway) {
    return sanitizeNoDashes(
      starTag + " " + candidate.recruitName + " shakes up " + candidate.subjectTeamName + " board",
    );
  }
  const angle = options.angle ?? chooseRumorAngle(candidate);
  const slots = slotsFor(candidate);
  const templates = HEADLINE_TEMPLATES[angle].filter((h) => slots.rival || !h.includes("{rival}"));
  const recent = options.recentHeadlines ?? [];
  const start = hashSeed(candidate.dedupeKey + ":headline") % templates.length;
  for (let i = 0; i < templates.length; i += 1) {
    const headline = sanitizeNoDashes(fillSlots(templates[(start + i) % templates.length], slots));
    const shape = (h: string) =>
      rumorSkeleton(h, {
        recruitName: candidate.recruitName,
        subjectTeamName: candidate.subjectTeamName,
        subjectCoachName: candidate.subjectCoachName,
        rivalTeamName: candidate.rivalTeamName,
      });
    if (!recent.some((prev) => shape(prev) === shape(headline))) return headline;
  }
  return sanitizeNoDashes(fillSlots(templates[start], slots));
}

export interface FallbackRumorOptions {
  angle?: RumorAngle;
  recent?: readonly RecentRumorPhrase[];
  seed?: string;
}

/**
 * Deterministic fallback copy. Picks a persona and angle specific template that
 * does not repeat an opener or sentence skeleton from recent rumors.
 */
export function buildFallbackRumorCopy(
  candidate: EvaluatedRumorCandidate,
  personality: CommentaryPersonality,
  options: FallbackRumorOptions = {},
): string {
  const angle = options.angle ?? chooseRumorAngle(candidate);
  const slots = slotsFor(candidate);
  const templates = templatesFor(personality, angle, Boolean(slots.rival));
  const recent = options.recent ?? [];
  const entities = entitiesOf(candidate);
  const start = hashSeed((options.seed ?? candidate.dedupeKey) + ":" + personality.id) % templates.length;

  let firstValid: string | null = null;
  let leastBad: { text: string; score: number } | null = null;
  for (let i = 0; i < templates.length; i += 1) {
    const template = templates[(start + i) % templates.length];
    const text = cleanCopy(fillSlots(template, slots));
    const checked = validateRumorCopy(text, {
      maxChars: 225,
      requiredRecruitName: candidate.recruitName,
      requiredSubjectNames: [candidate.subjectCoachName, candidate.subjectTeamName],
    });
    if (!checked.valid) continue;
    if (firstValid === null) firstValid = checked.text;
    const conflict = findRumorVarietyConflict(checked.text, entities, recent);
    if (!conflict) return checked.text;
    const score = conflict.kind === "similar" ? 1 : 2;
    if (!leastBad || score < leastBad.score) leastBad = { text: checked.text, score };
  }
  return leastBad?.text ?? firstValid ?? cleanCopy(fillSlots(templates[0], slots));
}

export interface GenerateRumorCopyOptions {
  useLlm?: boolean;
  /** Recent rumor texts (this week first) used to avoid repeated openers and scripts. */
  recent?: readonly RecentRumorPhrase[];
  angle?: RumorAngle;
  /** Injectable generator for tests. Defaults to the Grok client. */
  generate?: (prompt: string, systemPrompt: string) => Promise<string>;
  log?: (message: string) => void;
}

export interface GeneratedRumorCopy {
  headline: string;
  rumorText: string;
  usedFallback: boolean;
  angle: RumorAngle;
  fallbackReason?: string;
}

function severityTone(tier: RumorSeverityTier): string {
  if (tier === "crash_out") return "High drama: the recruit's camp is genuinely upset, cooling fast, and ready to walk.";
  if (tier === "frustrated") return "Clear frustration: real doubts in the recruit's camp, rival staffs sensing an opening.";
  return "Subtle recruiting whispers: mild unease, worth watching as the race heats up.";
}

export async function generateRumorCopy(
  candidate: EvaluatedRumorCandidate,
  personality: CommentaryPersonality,
  options: GenerateRumorCopyOptions = {},
): Promise<GeneratedRumorCopy> {
  const recent = options.recent ?? [];
  const angle = options.angle ?? chooseRumorAngle(candidate);
  const headline = buildFallbackRumorHeadline(candidate, { angle });
  const fallback = (reason: string): GeneratedRumorCopy => ({
    headline,
    rumorText: buildFallbackRumorCopy(candidate, personality, { angle, recent }),
    usedFallback: true,
    angle,
    fallbackReason: reason,
  });

  const generator =
    options.generate ??
    ((prompt: string, systemPrompt: string) =>
      generateNarrative(prompt, systemPrompt, { temperature: 0.95, timeoutMs: 20_000 }));

  if (options.useLlm === false) return fallback("llm disabled");
  if (!options.generate && !process.env.XAI_API_KEY) return fallback("missing XAI_API_KEY");

  const entities = entitiesOf(candidate);
  const recentTexts = recent.map((r) => r.text).filter(Boolean).slice(0, 16);
  const usedOpeners = [...new Set(recentTexts.map((t) => rumorOpener(t)).filter(Boolean))];

  const systemPrompt = [
    "You are " + personality.displayName + " (" + personality.handle + ", " + personality.showOrNetwork + ").",
    "Voice guide: " + personality.voiceGuide,
    "Style: " + (PERSONA_STYLE[personality.id] ?? personality.voiceGuide),
    "Write ONE short college football recruiting insider X post, between 90 and 210 characters.",
    "Story angle for this post: " + ANGLE_BRIEFS[angle],
    "Hard rules:",
    "1. Sound like this specific personality. Vary the structure: it can open with the rival school, a question, the recruit's last name, a short punchy fragment, or an insider phrase. Do not default to 'Sources:' every time.",
    "2. Mention the recruit by name and either the coach's preferred name or the school name.",
    "3. Only mention schools and people given in the facts. Do not invent visits, offers, quotes, or commitments that are not implied by the angle.",
    "4. NEVER say 'playing style', 'deal breaker', 'dealbreaker', 'My School', 'letter grade', 'school grade', or any letter grade (A+, B-, C+, D, F) or rank number.",
    "5. Express the tension purely through recruiting narrative (vibe, fit, title hopes, NFL path, campus feel, visits, momentum).",
    "6. NEVER use double hyphens or em dashes. Use periods, commas, or colons.",
    "7. No hashtags, no @mentions, no URLs, no emojis.",
    "8. Do not reuse the opener, sentence pattern, or distinctive phrases of any recent post listed in the facts. Phrases already used are off limits, including 'scheme fit', 'real momentum', and 'senses an opening' if they appear in recent posts.",
    "Return ONLY the post text, nothing else.",
  ].join("\n");

  const facts = {
    recruit: candidate.recruitStars + "-star " + candidate.recruitPosition + " " + candidate.recruitName,
    stage: candidate.recruitStage,
    subjectCoach: candidate.subjectCoachName,
    subjectSchool: candidate.subjectTeamName,
    rivalSchool: candidate.rivalTeamName,
    theme: categoryTheme(candidate.categoryKey),
    severityTone: severityTone(candidate.severityTier),
    decommitted: candidate.diff.decommitted,
    flippedAway: candidate.diff.flippedAway,
    recentPostsToDifferFrom: recentTexts,
    openersAlreadyUsed: usedOpeners,
  };

  let lastReason = "unknown";
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const userPrompt =
      JSON.stringify(facts) +
      (attempt > 0
        ? "\nAttempt " + (attempt + 1) + ": the previous draft repeated a recent post's opener or structure (" + lastReason + "). Use a completely different opening and sentence shape."
        : "");
    try {
      const raw = await generator(userPrompt, systemPrompt);
      const cleaned = raw.replace(/^["'`\s]+|["'`\s]+$/g, "").trim();
      const checked = validateRumorCopy(cleaned, {
        maxChars: 225,
        requiredRecruitName: candidate.recruitName,
        requiredSubjectNames: [candidate.subjectCoachName, candidate.subjectTeamName],
      });
      if (!checked.valid) {
        lastReason = "validation: " + (checked.reason ?? "invalid");
        continue;
      }
      const conflict = findRumorVarietyConflict(checked.text, entities, recent);
      if (conflict) {
        lastReason =
          "repeated " + conflict.kind + (conflict.phrase ? " '" + conflict.phrase + "'" : "");
        continue;
      }
      return { headline, rumorText: checked.text, usedFallback: false, angle };
    } catch (error) {
      lastReason = "grok error: " + (error instanceof Error ? error.message.slice(0, 160) : String(error).slice(0, 160));
      break;
    }
  }

  options.log?.("Rumor Mill copy fell back to templates for " + candidate.recruitName + " (" + personality.displayName + "): " + lastReason);
  return fallback(lastReason);
}
