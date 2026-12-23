import {
  BANNED_GENERIC_PATTERNS,
  CHARACTER_BIBLE,
} from "./characterBible";
import { AI_DISCLOSURE_TEXT, hasValidDisclosureTurn } from "./disclosure";
import { ESTIMATE_SEGMENT_GAP_MS, ESTIMATE_STANDARD_GAP_MS, MODE_BUDGETS } from "./scriptPrompt";
import { countWords, validateBlitzScript } from "./scriptValidate";

import {
  MAX_SPEECH_TAGS_PER_EPISODE,
  countAllowedSpeechTags,
  findDisallowedSpeechTags,
} from "./speechTags";
import {
  findAntiSlopMatch,
  hasDisallowedDash,
  normalizeApostrophes,
} from "@/lib/commentary/validateCopy";
import type {
  BlitzEpisodePacket,
  BlitzScript,
  QualityGateFailure,
} from "./types";

const ROBOTIC_LABEL_PHRASES = new Set([
  "bold take",
  "hot take",
  "sleeper value",
  "favorite i trust",
  "preseason pilot",
  "relative to",
  "interesting spot",
  "receipts coming later",
  "clean 96 across the board",
]);

export interface DeterministicGateResult {
  passed: boolean;
  script: BlitzScript;
  failures: QualityGateFailure[];
  estimatedDurationSec: number;
}

export function estimateEpisodeDurationSec(script: BlitzScript, hasIntro = false): number {
  let words = 0;
  let pauseMs = 0;
  for (let i = 0; i < script.turns.length; i += 1) {
    const turn = script.turns[i];
    words += countWords(turn.text);
    const prev = i > 0 ? script.turns[i - 1] : null;
    if (prev) {
      if (turn.segment && prev.segment && turn.segment !== prev.segment) {
        pauseMs += ESTIMATE_SEGMENT_GAP_MS;
      } else if (turn.speaker !== prev.speaker) {
        pauseMs += ESTIMATE_STANDARD_GAP_MS;
      } else {
        pauseMs += ESTIMATE_STANDARD_GAP_MS;
      }
    }
  }
  const speechSec = (words / 155) * 60;
  const introSec = hasIntro ? 5.5 : 0;
  return Math.round(speechSec + pauseMs / 1000 + introSec);
}

/**
 * Stage A deterministic pre-publish quality gate (Section 19.1).
 */
export function runDeterministicQualityGate(
  rawScript: BlitzScript,
  packet: BlitzEpisodePacket,
  options?: { hasIntro?: boolean },
): DeterministicGateResult {
  const baseValidation = validateBlitzScript(rawScript, packet);
  const script = baseValidation.script;
  const failures: QualityGateFailure[] = baseValidation.failures.map((f) => ({
    code: f.code,
    stage: "stage_a",
    turnIndex: f.turnIndex,
    detail: f.detail,
  }));

  if (!hasValidDisclosureTurn(script.turns)) {
    failures.push({
      code: "missing_disclosure",
      stage: "stage_a",
      detail: "Script must end with exactly one verbatim Dev AI disclosure turn.",
    });
  }

  const budget = MODE_BUDGETS[packet.mode];
  const roleTurns = { moe: 0, ice: 0, vinnyInSegment: 0, dev: 0 };

  script.turns.forEach((turn, idx) => {
    const isDisclosure = turn.segment === "disclosure" || turn.text.trim() === AI_DISCLOSURE_TEXT;
    if (isDisclosure) return;

    if (turn.speaker === "moe") roleTurns.moe += 1;
    if (turn.speaker === "ice") roleTurns.ice += 1;
    if (turn.speaker === "dev") roleTurns.dev += 1;
    if (turn.speaker === "vinny" && turn.segment === "vinny") roleTurns.vinnyInSegment += 1;

    if (hasDisallowedDash(turn.text)) {
      failures.push({
        code: "disallowed_dash",
        stage: "stage_a",
        turnIndex: idx,
        speaker: turn.speaker,
        detail: "Turn contains disallowed dash.",
      });
    }

    const slop = findAntiSlopMatch(turn.text);
    if (slop) {
      failures.push({
        code: "anti_slop",
        stage: "stage_a",
        turnIndex: idx,
        speaker: turn.speaker,
        detail: "Contains anti-slop phrase: " + slop,
      });
    }

    for (const pattern of BANNED_GENERIC_PATTERNS) {
      if (pattern.test(turn.text)) {
        failures.push({
          code: "banned_generic_greeting",
          stage: "stage_a",
          turnIndex: idx,
          speaker: turn.speaker,
          detail: "Contains banned generic greeting matching " + pattern.source,
        });
      }
    }

    const bible = CHARACTER_BIBLE[turn.speaker];
    const normalizedTurn = normalizeApostrophes(turn.text).toLowerCase();
    for (const forbidden of bible.neverSays) {
      const fLower = normalizeApostrophes(forbidden).toLowerCase();
      const pattern = new RegExp("(^|\\W)" + fLower.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "($|\\W)");
      if (pattern.test(normalizedTurn)) {
        failures.push({
          code: "character_never_says",
          stage: "stage_a",
          turnIndex: idx,
          speaker: turn.speaker,
          detail: turn.speaker + " used forbidden phrase: " + forbidden,
        });
      }
    }

    const isShowOpenTurn = idx <= 3 || turn.segment === "intro" || turn.segment === "cold_open";
    if (!isShowOpenTurn && idx < script.turns.length - 2 && /the chaos blitz room/i.test(turn.text)) {
      failures.push({
        code: "mid_episode_title_restatement",
        stage: "stage_a",
        turnIndex: idx,
        speaker: turn.speaker,
        detail: "Restated show title mid-episode.",
      });
    }
  });

  // Speech tags: only the allowlisted xAI inline tags may appear, and no more than the per episode maximum.
  let allowedTagCount = 0;
  script.turns.forEach((turn, idx) => {
    if (turn.segment === "disclosure" || turn.text.trim() === AI_DISCLOSURE_TEXT) return;
    const bad = findDisallowedSpeechTags(turn.text);
    if (bad.length > 0) {
      failures.push({
        code: "undocumented_speech_tag",
        stage: "stage_a",
        turnIndex: idx,
        speaker: turn.speaker,
        detail: "Turn contains speech tags that are not allowed: " + bad.join(", ") + ". Only [laugh], [chuckle], [sigh], and [pause] are allowed.",
      });
    }
    allowedTagCount += countAllowedSpeechTags(turn.text);
  });
  if (allowedTagCount > MAX_SPEECH_TAGS_PER_EPISODE) {
    failures.push({
      code: "speech_tag_overuse",
      stage: "stage_a",
      detail: "Episode uses " + allowedTagCount + " speech tags; use at most " + MAX_SPEECH_TAGS_PER_EPISODE + ", only where genuinely funny.",
    });
  }

  // Robotic prompt labels must never appear in the title, summary, or show notes either.
  for (const [label, text] of [["title", script.title], ["summary", script.summary], ...script.showNotes.map((n, i) => ["show note " + (i + 1), n])] as Array<[string, string]>) {
    const slop = findAntiSlopMatch(text);
    if (slop && ROBOTIC_LABEL_PHRASES.has(slop)) {
      failures.push({
        code: "anti_slop",
        stage: "stage_a",
        detail: "Robotic prompt label in " + label + ": " + slop,
      });
    }
  }

  // Role presence: Moe and Ice both speak, Vinny appears in his vinny segment, and Dev appears at least once.
  const missingRoles: string[] = [];
  if (roleTurns.moe === 0) missingRoles.push("Moe never speaks");
  if (roleTurns.ice === 0) missingRoles.push("Ice never speaks");
  if (roleTurns.vinnyInSegment === 0) missingRoles.push("Vinny does not appear in his vinny segment");
  if (roleTurns.dev === 0) missingRoles.push("Dev never appears");
  if (missingRoles.length > 0) {
    failures.push({
      code: "role_presence",
      stage: "stage_a",
      detail: "Role presence failed: " + missingRoles.join("; ") + ".",
    });
  }

  const estimatedDurationSec = estimateEpisodeDurationSec(script, options?.hasIntro);
  if (
    estimatedDurationSec < budget.minDurationSec ||
    estimatedDurationSec > budget.maxDurationSec
  ) {
    failures.push({
      code: "duration_bounds",
      stage: "stage_a",
      detail:
        "Estimated duration " +
        estimatedDurationSec +
        "s outside " +
        budget.minDurationSec +
        "s to " +
        budget.maxDurationSec +
        "s.",
    });
  }

  return {
    passed: failures.length === 0,
    script,
    failures,
    estimatedDurationSec,
  };
}
