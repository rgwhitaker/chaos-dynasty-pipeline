import { ANTI_SLOP_PHRASES, formatCharacterBibleForPrompt } from "./characterBible";
import { AI_DISCLOSURE_TEXT } from "./disclosure";
import { stripCodeFences } from "./scriptValidate";
import {
  MAX_SPEECH_TAGS_PER_EPISODE,
  MIN_SPEECH_TAGS_PER_EPISODE,
  stripAllSpeechTags,
} from "./speechTags";
import type { BlitzEpisodePacket, BlitzMode, BlitzScript, QualityGateFailure } from "./types";

export interface ModeBudget {
  minTurns: number;
  maxTurns: number;
  minWords: number;
  maxWords: number;
  minTurnsPerSpeaker: number;
  minDurationSec: number;
  maxDurationSec: number;
  /** Optional per mode spoken character cap; defaults to MAX_SPOKEN_CHARS. */
  maxSpokenChars?: number;
}

/**
 * Length guardrails per mode. Turn counts are kept for reference only; the gate
 * no longer enforces turn quotas, per host turn floors, or per host word caps.
 */
export const MODE_BUDGETS: Readonly<Record<BlitzMode, ModeBudget>> = Object.freeze({
  regular: Object.freeze({
    minTurns: 18,
    maxTurns: 32,
    minWords: 380,
    maxWords: 620,
    minTurnsPerSpeaker: 3,
    minDurationSec: 135,
    maxDurationSec: 270,
  }),
  postseason: Object.freeze({
    minTurns: 18,
    maxTurns: 32,
    minWords: 380,
    maxWords: 620,
    minTurnsPerSpeaker: 3,
    minDurationSec: 135,
    maxDurationSec: 270,
  }),
  preseason: Object.freeze({
    minTurns: 12,
    maxTurns: 20,
    minWords: 230,
    maxWords: 380,
    minTurnsPerSpeaker: 2,
    minDurationSec: 80,
    maxDurationSec: 180,
  }),
  preseason_pilot: Object.freeze({
    minTurns: 16,
    maxTurns: 48,
    minWords: 350,
    maxWords: 720,
    minTurnsPerSpeaker: 3,
    minDurationSec: 120,
    maxDurationSec: 310,
    maxSpokenChars: 6_000,
  }),
});

export const MAX_SPOKEN_CHARS = 4_200;

/** Spoken character cap for a mode: the mode override, otherwise the shared cap. */
export function maxSpokenCharsForMode(mode: BlitzMode): number {
  return MODE_BUDGETS[mode].maxSpokenChars ?? MAX_SPOKEN_CHARS;
}

export const MIN_SHOW_NOTES = 3;
export const MAX_SHOW_NOTES = 5;

export interface SegmentPlanEntry {
  segment: "intro" | "cold_open" | "rounds" | "vinny" | "close";
  label: string;
}

export interface ModeWritingTarget {
  /** Sweet spot the writer should aim for, safely inside the gate window. */
  targetMinWords: number;
  targetMaxWords: number;
  segments: readonly SegmentPlanEntry[];
}

export const MODE_WRITING_TARGETS: Readonly<Record<BlitzMode, ModeWritingTarget>> = Object.freeze({
  preseason_pilot: Object.freeze({
    targetMinWords: 450,
    targetMaxWords: 550,
    segments: Object.freeze([
      Object.freeze({ segment: "intro", label: "the show open: Moe welcomes listeners, introduces himself and Ice, tees up Vinny and Dev, previews the storylines, then hands off to Ice" }),
      Object.freeze({ segment: "rounds", label: "Moe and Ice talk through the outline storylines, staying on each topic for several back and forth turns, with Dev pulled in when one of them asks" }),
      Object.freeze({ segment: "vinny", label: "Vinny's dedicated corner: Moe or Ice introduce Vinny's odds and picks, riff with him for a few natural exchanges, then wrap his segment" }),
      Object.freeze({ segment: "close", label: "Moe and Ice wrap the conversation naturally" }),
    ] as const),
  }),
  regular: Object.freeze({
    targetMinWords: 440,
    targetMaxWords: 560,
    segments: Object.freeze([
      Object.freeze({ segment: "cold_open", label: "the show open: Moe welcomes listeners, introduces himself and Ice, tees up Vinny and Dev, previews the storylines, then hands off to Ice for the week's biggest storyline" }),
      Object.freeze({ segment: "rounds", label: "Moe and Ice talk through the outline storylines, staying on each topic for several back and forth turns, with Dev pulled in when one of them asks" }),
      Object.freeze({ segment: "vinny", label: "Vinny's dedicated PvP Betting Board corner: Moe or Ice introduce it, riff with Vinny, then wrap his segment" }),
      Object.freeze({ segment: "close", label: "Moe and Ice close with their thoughts on the upcoming slate" }),
    ] as const),
  }),
  postseason: Object.freeze({
    targetMinWords: 440,
    targetMaxWords: 560,
    segments: Object.freeze([
      Object.freeze({ segment: "cold_open", label: "the show open: Moe welcomes listeners, introduces himself and Ice, tees up Vinny and Dev, previews the storylines, then hands off to Ice for the biggest postseason storyline" }),
      Object.freeze({ segment: "rounds", label: "Moe and Ice talk through the outline storylines on bowl and championship stakes, with Dev pulled in when one of them asks" }),
      Object.freeze({ segment: "vinny", label: "Vinny's dedicated PvP Betting Board corner: Moe or Ice introduce it, riff with Vinny, then wrap his segment" }),
      Object.freeze({ segment: "close", label: "Moe and Ice close with their thoughts on what comes next" }),
    ] as const),
  }),
  preseason: Object.freeze({
    targetMinWords: 290,
    targetMaxWords: 350,
    segments: Object.freeze([
      Object.freeze({ segment: "intro", label: "the show open: Moe welcomes listeners, introduces himself and Ice, tees up Vinny and Dev, previews the storylines, then hands off to Ice" }),
      Object.freeze({ segment: "rounds", label: "Moe and Ice talk through the preseason storylines, with Dev pulled in when one of them asks" }),
      Object.freeze({ segment: "vinny", label: "Vinny's dedicated corner: lookahead board or opening futures" }),
      Object.freeze({ segment: "close", label: "Moe and Ice wrap up" }),
    ] as const),
  }),
});

export const HUMAN_IDIOSYNCRASY_GUIDANCE =
  "Sound alive: weave in real human conversational habits the way friends on a sports show talk. Use natural spoken laughs and reactions such as 'Ha, come on' or 'Wait, are you serious?', casual hesitations such as 'I mean...' or 'look, honestly...', light self corrections where a host starts a thought and fixes it, and hosts teasing each other's takes. Keep these natural and spread through the conversation, never stacked or forced.";

export const SPEECH_TAG_GUIDANCE =
  "Speech tags: the voice engine understands a few inline tags. You may use only [laugh], [chuckle], [sigh], and [pause], and only " +
  MIN_SPEECH_TAGS_PER_EPISODE + " to " + MAX_SPEECH_TAGS_PER_EPISODE + " times in the whole episode, placed where something is genuinely funny or a beat needs to land, for example 'Oh come on, Moe. [laugh]'. Never use any other bracket or angle tag, such as [applause], [music], or whisper tags, because anything else would be read aloud or rejected. Spoken cues like 'Ha' are always fine instead.";

export const SHOW_OPEN_GUIDANCE =
  "Show open: start every episode with a real podcast and radio style open, not a cold jump into stat arguments. Big Moe opens by welcoming listeners to The Chaos Blitz Room, introduces himself and his cohost Dana Ice Reyes, and tees up that Vinny will join later for his segment and that Dev is in the booth. Moe briefly previews the 2 or 3 outline storylines they are covering today, for example saying they have a great show today and naming what they are getting into, and then naturally hands off or transitions into the first topic with Ice. A natural welcome like this is expected and allowed.";

export const VINNY_CORNER_GUIDANCE =
  "Vinny's corner: Vinny never dumps a list of odds or rattles off a string of numbers, and never runs through several teams' futures odds and win totals back to back. Instead Vinny picks just 2 or 3 sharp conversational angles, for example one favorite he trusts or wants to fade, one sleeper value he actually likes, and one bold take, and talks about them like a human bettor while Moe and Ice react or push back. Across the whole segment Vinny uses only a few numbers at most, woven naturally into his opinions, and every number must still match packet.vinny.";

export const DEV_LOOKUP_GUIDANCE =
  "Dev is the producer in the booth and does not need equal airtime. Dev lookups: only bring Dev in for deeper, non obvious stats from the league packet that settle a specific claim or disagreement between Moe and Ice, for example passing defense, the roster talent gap, an Elo versus AP disconnect, a recruiting or unit rating disparity, or an efficiency split. The pattern: Moe makes a claim about a team's weakness or mismatch, Ice pushes back, for example saying he does not think it is that bad and asking Dev to pull up the numbers, Dev checks and drops the specific stat, and then one host is proven right or wrong and gets roasted or vindicated. Never ask Dev for obvious surface facts like who is number 1, who is rated highest, or basic standings everyone already knows. Dev sounds like he is actually pulling it up in the booth: he opens with a brief natural lookup cadence such as 'Give me a sec... alright, yeah, got it right here', or Moe and Ice trade a quick beat while Dev checks.";

export const HOST_ROLES_GUIDANCE: readonly string[] = Object.freeze([
  "Host roles, like a real sports talk show:",
  "Big Moe and Ice are the two main cohosts carrying the show, naturally most of the conversation. They actually talk to each other, stay on a topic for several back and forth turns, react directly to what the other just said, and mention a stat casually only when it supports a point. They do not read ratings like a spreadsheet.",
  "Vinny has his own dedicated segment marked segment vinny. Moe or Ice introduce Vinny's odds and picks corner, riff with him for a few natural exchanges, then wrap his segment. Vinny does not need to appear all through the show.",
  VINNY_CORNER_GUIDANCE,
  DEV_LOOKUP_GUIDANCE,
  "Write it like real people talking: natural turn lengths, real reactions, follow up questions, and disagreement. No rigid rotation where every host speaks in turn, and no forced rapid fire.",
]);

function formatSegmentPlan(mode: BlitzMode): string[] {
  const target = MODE_WRITING_TARGETS[mode];
  const budget = MODE_BUDGETS[mode];
  const lines = [
    "Show flow for " + mode + " (label each turn with its segment; the pipeline appends the disclosure turn itself):",
  ];
  target.segments.forEach((s, i) => {
    lines.push((i + 1) + '. segment "' + s.segment + '": ' + s.label + ".");
  });
  lines.push(
    "Length: aim for " + target.targetMinWords + " to " + target.targetMaxWords + " spoken words. Hard gate window: " + budget.minWords + " to " + budget.maxWords + " words and about " + budget.minDurationSec + "s to " + budget.maxDurationSec + "s.",
    "Show notes: return " + MIN_SHOW_NOTES + " to " + MAX_SHOW_NOTES + " show notes in showNotes, never fewer than " + MIN_SHOW_NOTES + " and never more than " + MAX_SHOW_NOTES + ". Each note is one short factual bullet grounded in the packet.",
  );
  return lines;
}

/* Step 1: show outline                                                                        */

export interface BlitzShowOutline {
  /** 2 to 3 real storylines worth talking about. */
  storylines: string[];
  /** What Big Moe and Ice genuinely disagree on. */
  moeIceDisagreement: string;
  /** What Vinny covers in his dedicated segment. */
  vinnySegment: string;
  /** 1 to 2 moments where Moe or Ice ask Dev to pull up a fact or number. */
  devLookupMoments: string[];
  /** How Moe opens the show: welcome, introductions, and storyline preview. */
  showOpen: string;
  source: "model" | "fallback";
}

export function buildBlitzOutlineSystemPrompt(packet: BlitzEpisodePacket): string {
  return [
    'You are the show planner for "The Chaos Blitz Room", a college football dynasty audio show.',
    "Big Moe and Ice are the two main cohosts, Vinny has a dedicated odds and picks segment, and Dev is the booth producer who looks facts up when asked.",
    "Plan the " + packet.mode + " episode for " + packet.weekLabel + " (" + packet.seasonYear + ").",
    "Rules:",
    "1. Use ONLY facts, names, ratings, and records present in the packet. Never invent anything.",
    "2. Pick 2 to 3 real storylines worth talking about. Do not list every coach's ratings like a spreadsheet.",
    "3. Name what Big Moe and Ice would genuinely disagree on, based on their personalities: Moe trusts toughness and gut, Ice trusts Elo and numbers.",
    "4. Plan Vinny's dedicated segment as 2 or 3 sharp conversational angles from packet.vinny, for example one favorite he trusts or wants to fade, one sleeper value he likes, and one bold take. Never plan a list of odds or a run of several teams' numbers.",
    "5. Give 1 to 2 specific moments where Moe and Ice disagree on a claim and ask Dev to settle it with a deeper, non obvious stat from the packet, such as passing defense, roster talent gap, Elo versus AP disconnect, recruiting or unit rating disparity, or efficiency split. Never plan a Dev lookup for obvious surface facts like who is number 1 or basic standings.",
    "5b. Plan the show open: Moe welcomes listeners to The Chaos Blitz Room, introduces himself and cohost Dana Ice Reyes, tees up Vinny's later segment and Dev in the booth, previews the storylines, and hands off to Ice.",
    "6. Use coach names exactly as given in the packet. Never mention pc-sync-01. Use only in-game week labels.",
    "7. Never use em dashes or double hyphens, and never use folks or anti-slop phrases.",
    "8. If lastWeek.completedGames is 0, do not plan any past scores.",
    "",
    'Return only JSON matching: {"storylines": string[] (2 to 3 items), "moeIceDisagreement": string, "vinnySegment": string, "devLookupMoments": string[] (1 to 2 items), "showOpen": string}',
  ].join("\n");
}

export function buildBlitzOutlineUserPrompt(packet: BlitzEpisodePacket): string {
  return ["League packet JSON:", JSON.stringify(packet)].join("\n");
}

function defaultShowOpen(storylines: readonly string[]): string {
  return "Moe welcomes listeners to The Chaos Blitz Room, introduces himself and Dana Ice Reyes, tees up Vinny's segment and Dev in the booth, previews " + storylines.join("; ") + ", and hands off to Ice.";
}

function cleanOutlineStrings(value: unknown, max: number): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
    .map((x) => x.trim())
    .slice(0, max);
}

export function parseBlitzOutlineJson(raw: string | null | undefined): BlitzShowOutline | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(stripCodeFences(raw)) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return null;
    const storylines = cleanOutlineStrings(parsed.storylines, 3);
    const devLookupMoments = cleanOutlineStrings(parsed.devLookupMoments, 2);
    const moeIceDisagreement = typeof parsed.moeIceDisagreement === "string" ? parsed.moeIceDisagreement.trim() : "";
    const vinnySegment = typeof parsed.vinnySegment === "string" ? parsed.vinnySegment.trim() : "";
    if (storylines.length < 2 || devLookupMoments.length < 1 || !moeIceDisagreement || !vinnySegment) return null;
    const showOpen = typeof parsed.showOpen === "string" && parsed.showOpen.trim()
      ? parsed.showOpen.trim()
      : defaultShowOpen(storylines);
    return { storylines, moeIceDisagreement, vinnySegment, devLookupMoments, showOpen, source: "model" };
  } catch {
    return null;
  }
}

function coachLabel(c: BlitzEpisodePacket["coaches"][number]): string {
  return c.name + " and " + c.team;
}

/** Deterministic outline built only from packet facts, used when the outline call fails or is unavailable. */
export function buildFallbackBlitzOutline(packet: BlitzEpisodePacket): BlitzShowOutline {
  const coaches = packet.coaches;
  const byElo = coaches.slice().sort((a, b) => (b.elo ?? 0) - (a.elo ?? 0));
  const byOvr = coaches.slice().sort((a, b) => (b.ovr ?? 0) - (a.ovr ?? 0));
  const storylines: string[] = [];

  const swing = packet.lastWeek.biggestSwing;
  if (packet.lastWeek.completedGames > 0 && swing) {
    storylines.push("The biggest swing of " + (packet.previousWeekLabel ?? "last week") + ": " + swing.headline);
  } else if (packet.lastWeek.completedGames > 0 && packet.lastWeek.results[0]) {
    const g = packet.lastWeek.results[0];
    storylines.push("What " + g.awayTeam + " at " + g.homeTeam + " told us about " + (packet.previousWeekLabel ?? "last week") + ".");
  }

  if (byElo[0] && byElo[0].elo != null) {
    storylines.push("Whether " + coachLabel(byElo[0]) + ", sitting at the top of the Elo table, is really the team to beat.");
  }
  if (byOvr[0] && byOvr[0] !== byElo[0] && byOvr[0].ovr != null) {
    storylines.push("Whether the roster talent of " + coachLabel(byOvr[0]) + " will show up once games start.");
  }
  if (storylines.length < 2 && packet.recruiting[0]) {
    storylines.push("The recruiting picture: " + packet.recruiting[0].fact);
  }
  if (storylines.length < 2 && coaches[1]) {
    storylines.push("Which coach is being overlooked heading into " + packet.weekLabel + ".");
  }
  if (storylines.length < 2) {
    storylines.push("What each coach needs to prove in " + packet.seasonYear + ".");
  }

  const lead = byElo[0] ? coachLabel(byElo[0]) : "the early favorite";
  const moeIceDisagreement =
    "Moe thinks heart, toughness, and coaching decide who wins, while Ice thinks the Elo and roster numbers around " + lead + " tell the real story.";

  const firstPvp = packet.vinny.upcomingPvp[0];
  const future = packet.vinny.futures?.[0];
  const spotlight = packet.vinny.cpuSpotlight;
  const vinnyAngles = " Vinny picks just 2 or 3 sharp angles, such as a favorite he trusts or wants to fade, a sleeper value he likes, and a bold take, uses only a few numbers, and Moe and Ice react.";
  const vinnySegment = (firstPvp
    ? "Vinny lays out his board for " + firstPvp.awayTeamName + " at " + firstPvp.homeTeamName + " with " + firstPvp.spokenSpread + "."
    : future
      ? "Vinny opens his futures board, starting with " + future.coach + " and " + future.team + " at " + future.titleOddsLabel + "."
      : spotlight
        ? "Vinny spotlights the CPU trap game for " + spotlight.coachName + " against " + spotlight.cpuTeamName + "."
        : "Vinny gives his read on the opening board for " + packet.seasonYear + ".") + vinnyAngles;

  const devLookupMoments: string[] = [];
  if (packet.recruiting[0]) {
    devLookupMoments.push("Moe and Ice disagree on whether the recruiting gap matters, and Ice asks Dev to pull up the deeper recruiting numbers behind: " + packet.recruiting[0].fact);
  }
  const rated = byOvr[0];
  const topElo = byElo[0];
  if (rated && rated.ovr != null && topElo && rated !== topElo) {
    devLookupMoments.push("Moe claims " + coachLabel(topElo) + " is overrated, Ice pushes back, and Dev pulls up the roster talent gap between " + coachLabel(topElo) + " and " + coachLabel(rated) + " to settle it.");
  } else if (rated && rated.ovr != null && coaches[1]) {
    devLookupMoments.push("Moe claims a weakness in " + coachLabel(rated) + ", Ice says it is not that bad and asks Dev to pull up the roster talent gap against " + coachLabel(coaches[1]) + " to settle it.");
  }
  if (devLookupMoments.length === 0) {
    devLookupMoments.push("Moe and Ice disagree on a team's hidden weakness, and Dev pulls up the deeper roster and Elo numbers to settle which cohost is right.");
  }

  return {
    storylines: storylines.slice(0, 3),
    moeIceDisagreement,
    vinnySegment,
    devLookupMoments: devLookupMoments.slice(0, 2),
    showOpen: defaultShowOpen(storylines.slice(0, 3)),
    source: "fallback",
  };
}

export function formatOutlineForPrompt(outline: BlitzShowOutline): string[] {
  return [
    "[SHOW OUTLINE]",
    "Write the episode from this outline so it is one cohesive conversation.",
    "Storylines:",
    ...outline.storylines.map((s, i) => (i + 1) + ". " + s),
    "What Moe and Ice disagree on: " + outline.moeIceDisagreement,
    "Vinny's dedicated segment: " + outline.vinnySegment,
    "Dev lookup moments:",
    ...outline.devLookupMoments.map((s, i) => (i + 1) + ". " + s),
    "Show open: " + outline.showOpen,
  ];
}

/* Step 2: script                                                                              */

export function buildBlitzScriptSystemPrompt(packet: BlitzEpisodePacket): string {
  return [
    'You are the head writer for "The Chaos Blitz Room", a weekly college football dynasty audio show with four hosts:',
    '- moe: Marcus "Big Moe" Tolliver, loud former coach who thinks every close loss is a robbery. Main cohost.',
    '- ice: Dana "Ice" Reyes, cool-headed numbers host who answers rants with Elo and stats. Main cohost.',
    "- vinny: Vinny Castellano (no nickname), sharp former Vegas trader who grades his own picks and sets lines. Hosts his own dedicated segment.",
    '- dev: Devon "Dev" Brooks, deadpan booth producer who pulls exact receipts when a cohost asks.',
    "",
    "Rules:",
    "1. Use ONLY facts, names, scores, ratings, spreads, totals, and records present in the JSON packet. Never invent a game, score, stat, line, or record.",
    "2. Use coach names exactly as given in the packet. Never mention pc-sync-01.",
    "3. Use only the in-game week labels given in the packet.",
    "4. Never use em dashes or double hyphens. Use commas, periods, colons, or rewrite the sentence.",
    "5. Never include Discord mentions, hashtags, URLs, stage directions, or sound effect notes in turn text. The only exception is the small set of allowed speech tags described below.",
    "6. Keep the length for mode " + packet.mode + " inside " + MODE_BUDGETS[packet.mode].minWords + " to " + MODE_BUDGETS[packet.mode].maxWords + " spoken words, max " + maxSpokenCharsForMode(packet.mode) + " spoken characters.",
    "7. Lines and picks in Vinny's segment must match packet.vinny exactly.",
    "8. If lastWeek.completedGames is 0, do not mention any past scores.",
    "9. The hosts are fictional characters. Never write lines that claim a host is a real broadcaster, and never imitate or name real media personalities as speakers.",
    "10. Do not write the AI disclosure line yourself; the pipeline appends the fixed disclosure turn.",
    "11. Stay strictly in character per the character bible below for each host, including cadence, worldview, blind spots, banter dynamics, mannerisms, and never says lists.",
    "12. Never use any phrase from the anti-slop blacklist below, or close variants. Never use the word folks anywhere, in any host's lines, show notes, title, or summary. This applies especially to Moe's opener: do not open with Listen up, folks or similar crowd greetings.",
    "13. Use the memory block for callbacks to prior episodes, running jokes, grudges, host takes, and Vinny's ledger. Callbacks must match memory exactly; never invent past events or quotes.",
    "14. Moe and Ice must both speak, Vinny must speak in his segment marked vinny, and Dev must speak at least once when Moe or Ice ask him to look something up.",
    "15. Follow the show outline and the show flow below, and always return " + MIN_SHOW_NOTES + " to " + MAX_SHOW_NOTES + " show notes.",
    "",
    HUMAN_IDIOSYNCRASY_GUIDANCE,
    "",
    SPEECH_TAG_GUIDANCE,
    "",
    SHOW_OPEN_GUIDANCE,
    "",
    ...HOST_ROLES_GUIDANCE,
    "",
    "[SHOW FLOW]",
    ...formatSegmentPlan(packet.mode),
    "",
    "[CHARACTER BIBLE]",
    formatCharacterBibleForPrompt(),
    "",
    "[ANTI-SLOP BLACKLIST]",
    ANTI_SLOP_PHRASES.join(", "),
    "",
    "[MEMORY]",
    JSON.stringify(packet.memory),
    "",
    'Return only JSON matching: {"title": string, "summary": string, "showNotes": string[] (' + MIN_SHOW_NOTES + " to " + MAX_SHOW_NOTES + ' bullets), "turns": [{"speaker": "moe"|"ice"|"vinny"|"dev", "text": string, "pause_after_ms"?: number, "segment"?: "intro"|"cold_open"|"rounds"|"vinny"|"close"}]}',
  ].join("\n");
}

export interface PreviousDraftStats {
  words: number;
  turns: number;
  showNotes: number;
  estimatedDurationSec: number;
}

function isDisclosureTurn(turn: { segment?: string; text: string }): boolean {
  return turn.segment === "disclosure" || turn.text.trim() === AI_DISCLOSURE_TEXT;
}

function countSpokenWords(text: string): number {
  const trimmed = stripAllSpeechTags(text).trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

export const ESTIMATE_STANDARD_GAP_MS = 150;
export const ESTIMATE_SEGMENT_GAP_MS = 400;

/** Mirrors estimateEpisodeDurationSec in qualityGate.ts so revision feedback matches Stage A. */
export function estimateDraftDurationSec(script: BlitzScript, hasIntro = false): number {
  let words = 0;
  let pauseMs = 0;
  for (let i = 0; i < script.turns.length; i += 1) {
    const turn = script.turns[i];
    words += countSpokenWords(turn.text);
    const prev = i > 0 ? script.turns[i - 1] : null;
    if (prev) {
      if (turn.segment && prev.segment && turn.segment !== prev.segment) {
        pauseMs += ESTIMATE_SEGMENT_GAP_MS;
      } else {
        pauseMs += ESTIMATE_STANDARD_GAP_MS;
      }
    }
  }
  const speechSec = (words / 155) * 60;
  const introSec = hasIntro ? 5.5 : 0;
  return Math.round(speechSec + pauseMs / 1000 + introSec);
}

export function measurePreviousDraft(script: BlitzScript): PreviousDraftStats {
  const content = script.turns.filter((t) => !isDisclosureTurn(t));
  return {
    words: content.reduce((sum, t) => sum + countSpokenWords(t.text), 0),
    turns: content.length,
    showNotes: script.showNotes.length,
    estimatedDurationSec: estimateDraftDurationSec(script),
  };
}

const STRUCTURAL_FAILURE_CODES = new Set([
  "word_budget",
  "duration_bounds",
  "show_notes_count",
  "char_cap",
  "role_presence",
  "missing_disclosure",
  "script_parse_failed",
  "speech_tag_overuse",
]);

/** True when length, runtime, show notes, and role presence passed and only localized checks failed. */
export function isSurgicalRevision(priorFailures: readonly QualityGateFailure[]): boolean {
  return priorFailures.length > 0 && priorFailures.every((f) => !STRUCTURAL_FAILURE_CODES.has(f.code));
}

function previousDraftJsonLines(previousScript: BlitzScript): string[] {
  const turns = previousScript.turns
    .filter((t) => !isDisclosureTurn(t))
    .map((t) => {
      const out: Record<string, unknown> = { speaker: t.speaker, text: t.text };
      if (t.pause_after_ms !== undefined) out.pause_after_ms = t.pause_after_ms;
      if (t.segment !== undefined) out.segment = t.segment;
      return out;
    });
  return [
    "",
    "Previous draft JSON (spoken turns and show notes only; the appended AI disclosure turn is removed, so do not add one). Turn indices in the failures above refer to this turns array:",
    JSON.stringify({
      title: previousScript.title,
      summary: previousScript.summary,
      showNotes: previousScript.showNotes,
      turns,
    }),
  ];
}

function buildRevisionGuidance(
  packet: BlitzEpisodePacket,
  priorFailures: readonly QualityGateFailure[],
  previousScript: BlitzScript | null | undefined,
): string[] {
  const budget = MODE_BUDGETS[packet.mode];
  const target = MODE_WRITING_TARGETS[packet.mode];
  const lines: string[] = [
    "",
    "The previous draft failed the quality gate. Fix EVERY issue below while keeping all rules intact and staying true to the show outline:",
    ...priorFailures.map((f, i) =>
      (i + 1) + ". [" + f.code + "]" + (f.turnIndex !== undefined ? " (turn " + f.turnIndex + ")" : "") + ": " + f.detail,
    ),
    "",
    "Revision targets:",
  ];

  const stats = previousScript ? measurePreviousDraft(previousScript) : null;
  if (previousScript) {
    lines.push(...previousDraftJsonLines(previousScript));
  }
  const conversationFailures = priorFailures.filter((f) => f.code === "critic_banter_quality");
  const surgical = Boolean(previousScript) && isSurgicalRevision(priorFailures) && conversationFailures.length === 0;
  if (surgical && previousScript) {
    const offending = priorFailures
      .filter((f) => f.turnIndex !== undefined)
      .map((f) => "turn " + f.turnIndex + (f.speaker ? " (" + f.speaker + ")" : "") + " [" + f.code + "]: " + f.detail);
    lines.push(
      "",
      "SURGICAL EDIT MODE: the previous draft already passed length, runtime, show notes, and role presence. Only the isolated issues listed above failed.",
      "Keep every passing turn intact, verbatim, in the same order, with the same speaker. Do not rewrite, reorder, merge, split, add, or remove turns. Keep the title, summary, and show notes unchanged unless one of them is named in the failures.",
      offending.length > 0
        ? "Only rewrite these offending turns: " + offending.join(" | ")
        : "Only rewrite the specific text named in the failures above.",
      "In each offending turn, replace only the banned or offending wording with an in character alternative of similar length, so word count and runtime stay locked in range. Never use folks or any anti-slop phrase in the replacement. Return the full JSON script.",
    );
    return lines;
  }
  if (conversationFailures.length > 0) {
    lines.push(
      "",
      "CONVERSATION REVISION: the Stage B critic flagged how the conversation sounds. Rework the flagged parts so it sounds like two real cohosts, Moe and Ice, having one cohesive conversation, with Vinny in his dedicated segment and Dev chiming in when asked. Keep the show outline, and keep length, runtime, and show notes inside their passing ranges.",
      ...HOST_ROLES_GUIDANCE,
    );
  }
  if (priorFailures.some((f) => f.code === "undocumented_speech_tag" || f.code === "speech_tag_overuse")) {
    lines.push(
      "",
      "SPEECH TAGS: remove or replace every bracket or angle tag that is not allowed. Use only [laugh], [chuckle], [sigh], and [pause], at most " + MAX_SPEECH_TAGS_PER_EPISODE + " times in the whole episode, and use spoken cues like 'Ha, come on' everywhere else.",
    );
  }
  if (priorFailures.some((f) => f.code === "role_presence")) {
    lines.push(
      "",
      "ROLE PRESENCE: make sure Moe and Ice both speak, Vinny speaks inside his segment marked vinny, and Dev speaks at least once after Moe or Ice ask him to look something up.",
    );
  }

  if (stats) {
    lines.push(
      "Edit the previous draft JSON in place. Do not rewrite the episode from scratch, and do not shrink it.",
      "Previous draft measured " + stats.words + " spoken words across " + stats.turns + " turns, estimated runtime " + stats.estimatedDurationSec + "s, and " + stats.showNotes + " show notes.",
    );
    lines.push(
      "Word target: " + target.targetMinWords + " to " + target.targetMaxWords + " spoken words (gate window " + budget.minWords + " to " + budget.maxWords + ").",
    );
    if (stats.words < target.targetMinWords || stats.estimatedDurationSec < budget.minDurationSec) {
      const toTarget = Math.max(0, target.targetMinWords - stats.words);
      const toMinimum = Math.max(0, budget.minWords - stats.words);
      if (toTarget > 0) {
        lines.push(
          "Shortfall: " + toTarget + " words below the " + target.targetMinWords + " word target" + (toMinimum > 0 ? ", and " + toMinimum + " words below the " + budget.minWords + " word minimum" : "") + ".",
        );
      }
      if (stats.estimatedDurationSec < budget.minDurationSec) {
        lines.push(
          "Runtime shortfall: estimated " + stats.estimatedDurationSec + "s is " + (budget.minDurationSec - stats.estimatedDurationSec) + "s below the " + budget.minDurationSec + "s minimum.",
        );
      }
      lines.push(
        "Expand, do not trim: about " + toTarget + " more spoken words are needed. Keep every good line and let Moe and Ice develop the outline storylines further, with natural follow up questions, reactions, and disagreement, and keep Vinny's segment and the Dev lookup moments. Never pad with filler or repeated stats.",
      );
    } else if (stats.words > budget.maxWords || stats.estimatedDurationSec > budget.maxDurationSec) {
      const midpoint = Math.round((target.targetMinWords + target.targetMaxWords) / 2);
      const toCeiling = Math.max(0, stats.words - target.targetMaxWords);
      const toMidpoint = Math.max(0, stats.words - midpoint);
      lines.push(
        "Excess: " + stats.words + " spoken words is " + toCeiling + " words above the " + target.targetMaxWords + " word target ceiling and " + toMidpoint + " words above the " + midpoint + " word target midpoint" + (stats.words > budget.maxWords ? ", and " + (stats.words - budget.maxWords) + " words above the " + budget.maxWords + " word maximum" : "") + "." + (stats.estimatedDurationSec > budget.maxDurationSec ? " Estimated runtime " + stats.estimatedDurationSec + "s is " + (stats.estimatedDurationSec - budget.maxDurationSec) + "s above the " + budget.maxDurationSec + "s maximum." : ""),
        "Trim ONLY about " + toCeiling + " words so the script lands back inside the " + target.targetMinWords + " to " + target.targetMaxWords + " word target (aim near " + midpoint + " words). Do this by shortening a few of the longest turns or cutting a redundant aside, and keep every other turn intact, verbatim and in order. Never collapse or rewrite the script short: do not drop below " + target.targetMinWords + " words, and never below the " + budget.minWords + " word minimum.",
      );
    } else if (stats.words > target.targetMaxWords) {
      const over = stats.words - target.targetMaxWords;
      lines.push(
        "Excess: " + over + " words above the " + target.targetMaxWords + " word target. Tighten the longest turns slightly, but do not drop below " + target.targetMinWords + " words.",
      );
    } else {
      lines.push("Word count is inside the target. Keep the same length and pacing while fixing the issues above.");
    }

    if (stats.showNotes < MIN_SHOW_NOTES) {
      lines.push(
        "Show notes: previous draft had " + stats.showNotes + "; " + MIN_SHOW_NOTES + " to " + MAX_SHOW_NOTES + " are required. Add " + (MIN_SHOW_NOTES - stats.showNotes) + " more grounded bullet" + (MIN_SHOW_NOTES - stats.showNotes === 1 ? "" : "s") + ".",
      );
    } else if (stats.showNotes > MAX_SHOW_NOTES) {
      lines.push(
        "Show notes: previous draft had " + stats.showNotes + "; " + MIN_SHOW_NOTES + " to " + MAX_SHOW_NOTES + " are required. Remove " + (stats.showNotes - MAX_SHOW_NOTES) + ".",
      );
    } else {
      lines.push("Show notes: previous draft had " + stats.showNotes + ", inside the required " + MIN_SHOW_NOTES + " to " + MAX_SHOW_NOTES + ". Keep " + MIN_SHOW_NOTES + " to " + MAX_SHOW_NOTES + ".");
    }
  } else {
    lines.push(
      "Aim for " + target.targetMinWords + " to " + target.targetMaxWords + " spoken words, and return " + MIN_SHOW_NOTES + " to " + MAX_SHOW_NOTES + " show notes.",
    );
    if (priorFailures.some((f) => f.code === "word_budget" || f.code === "duration_bounds")) {
      lines.push("If the draft was short, expand by letting Moe and Ice develop the outline storylines further rather than trimming.");
    }
  }

  lines.push("", "Show flow to follow:", ...formatSegmentPlan(packet.mode));
  return lines;
}

export function buildBlitzScriptUserPrompt(
  packet: BlitzEpisodePacket,
  priorFailures?: readonly QualityGateFailure[],
  previousScript?: BlitzScript | null,
  outline?: BlitzShowOutline | null,
): string {
  const target = MODE_WRITING_TARGETS[packet.mode];
  const lines = [
    "Write the " + packet.mode + " episode for " + packet.weekLabel + " (" + packet.seasonYear + ") as a natural conversation between the hosts.",
    "Aim for " + target.targetMinWords + " to " + target.targetMaxWords + " spoken words, with " + MIN_SHOW_NOTES + " to " + MAX_SHOW_NOTES + " show notes.",
  ];
  if (outline) {
    lines.push("", ...formatOutlineForPrompt(outline));
  }
  lines.push("", "Packet JSON:", JSON.stringify(packet));
  if (priorFailures && priorFailures.length > 0) {
    lines.push(...buildRevisionGuidance(packet, priorFailures, previousScript));
  }
  return lines.join("\n");
}
