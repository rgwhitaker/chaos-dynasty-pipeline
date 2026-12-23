import {
  BANNED_GENERIC_PATTERNS,
  CHARACTER_BIBLE,
} from "./characterBible";
import { AI_DISCLOSURE_TEXT, hasValidDisclosureTurn } from "./disclosure";
import { MODE_BUDGETS } from "./scriptPrompt";
import { countWords, validateBlitzScript } from "./scriptValidate";
import {
  findAntiSlopMatch,
  hasDisallowedDash,
  normalizeApostrophes,
} from "@/lib/commentary/validateCopy";
import type {
  BlitzEpisodePacket,
  BlitzScript,
  BlitzSpeaker,
  QualityGateFailure,
} from "./types";

const ALL_SPEAKERS: readonly BlitzSpeaker[] = ["moe", "ice", "vinny", "dev"];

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
        pauseMs += 600;
      } else if (turn.speaker !== prev.speaker) {
        pauseMs += turn.pause_after_ms ?? 220;
      } else {
        pauseMs += turn.pause_after_ms ?? 120;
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
  const speakerTurns: Record<BlitzSpeaker, number> = { moe: 0, ice: 0, vinny: 0, dev: 0 };
  const speakerWords: Record<BlitzSpeaker, number> = { moe: 0, ice: 0, vinny: 0, dev: 0 };
  let totalContentWords = 0;

  script.turns.forEach((turn, idx) => {
    const isDisclosure = turn.segment === "disclosure" || turn.text.trim() === AI_DISCLOSURE_TEXT;
    if (isDisclosure) return;

    const words = countWords(turn.text);
    speakerTurns[turn.speaker] += 1;
    speakerWords[turn.speaker] += words;
    totalContentWords += words;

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

    if (idx > 1 && idx < script.turns.length - 2 && /the chaos blitz room/i.test(turn.text)) {
      failures.push({
        code: "mid_episode_title_restatement",
        stage: "stage_a",
        turnIndex: idx,
        speaker: turn.speaker,
        detail: "Restated show title mid-episode.",
      });
    }
  });

  for (const speaker of ALL_SPEAKERS) {
    if (speakerTurns[speaker] < budget.minTurnsPerSpeaker) {
      failures.push({
        code: "speaker_turn_floor",
        stage: "stage_a",
        speaker,
        detail:
          speaker +
          " has " +
          speakerTurns[speaker] +
          " turns; minimum is " +
          budget.minTurnsPerSpeaker +
          ".",
      });
    }
    if (totalContentWords > 0) {
      const share = speakerWords[speaker] / totalContentWords;
      if (share > 0.45) {
        failures.push({
          code: "speaker_word_cap",
          stage: "stage_a",
          speaker,
          detail:
            speaker +
            " has " +
            Math.round(share * 100) +
            "% of spoken words (cap is 45%).",
        });
      }
    }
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
