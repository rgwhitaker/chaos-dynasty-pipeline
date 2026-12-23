import { ANTI_SLOP_PHRASES, formatCharacterBibleForPrompt } from "./characterBible";
import { AI_DISCLOSURE_TEXT } from "./disclosure";
import type { BlitzEpisodePacket, BlitzMode, BlitzScript, BlitzSpeaker, QualityGateFailure } from "./types";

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

export const BANTER_STRUCTURE_RULE =
  "Banter structure: never use a rigid round robin turn order. Do not cycle moe, ice, vinny, dev in a fixed loop, and do not give every host an identical turn cadence. Instead write real two host rapid back and forth exchanges, for example moe, then vinny, then moe again, then ice jumps in. Hosts push back on each other directly and by name, for example Ice answering Moe by name. Sprinkle punchy 2 to 6 word cut ins and pile ons, such as 'Hold on, stop right there.', 'No chance, Moe.', or 'Wait, what?', so the desk sounds like a lively sports talk show where hosts cut each other off.";

export const HOST_WORD_SHARE_RULE =
  "Host word share: no single host may exceed 40 percent of total spoken words (the gate rejects any host over 45 percent). Target roughly Moe 30 to 35 percent, Ice 22 to 25 percent, Vinny 22 to 25 percent, and Dev 18 to 22 percent. Ice, Vinny, and Dev must each get real 2 sentence takes of their own, not just Moe doing long takes while the other three only give short reactions.";

export const MIN_SHOW_NOTES = 3;
export const MAX_SHOW_NOTES = 5;

export interface SegmentPlanEntry {
  segment: "intro" | "cold_open" | "rounds" | "vinny" | "close";
  label: string;
  minTurns: number;
  maxTurns: number;
  minWords: number;
  maxWords: number;
}

export interface ModeWritingTarget {
  /** Sweet spot the writer should aim for, safely inside the gate window. */
  targetMinWords: number;
  targetMaxWords: number;
  targetMinTurns: number;
  targetMaxTurns: number;
  avgWordsPerTurnMin: number;
  avgWordsPerTurnMax: number;
  /** Optional mode specific style line; defaults to the short punchy banter line. */
  styleLine?: string;
  segments: readonly SegmentPlanEntry[];
}

export const MODE_WRITING_TARGETS: Readonly<Record<BlitzMode, ModeWritingTarget>> = Object.freeze({
  preseason_pilot: Object.freeze({
    targetMinWords: 450,
    targetMaxWords: 550,
    targetMinTurns: 28,
    targetMaxTurns: 36,
    avgWordsPerTurnMin: 13,
    avgWordsPerTurnMax: 16,
    styleLine: "Style: lively back and forth banter, in the spirit of a sports talk radio show. Each main host take is 2 full conversational sentences of 20 to 30 words, and those takes are interspersed with snappy 5 to 10 word reactions, interruptions, and pile ons where two or three hosts jump on one take. Do not write the whole script as ultra short turns of about 7 words, and do not write padded monologues. Across the mix, turns average about 13 to 16 words, which lands 450 to 550 spoken words in 28 to 36 turns.",
    segments: Object.freeze([
      Object.freeze({ segment: "intro", label: "persona introductions in character, each host with their signature bit, followed by quick reactions", minTurns: 6, maxTurns: 8, minWords: 95, maxWords: 115 }),
      Object.freeze({ segment: "rounds", label: "league preview: preseason Elo, AP ranks, OVR tiers, and storylines, with 2 sentence takes and quick pushback between hosts", minTurns: 10, maxTurns: 13, minWords: 165, maxWords: 200 }),
      Object.freeze({ segment: "vinny", label: "Vinny's opening board: opening futures and Week 1 lookahead if synced, with the others reacting and piling on", minTurns: 7, maxTurns: 9, minWords: 110, maxWords: 135 }),
      Object.freeze({ segment: "close", label: "Dev's receipts on roster, recruiting, and OVR facts, then a rapid fire close", minTurns: 5, maxTurns: 6, minWords: 80, maxWords: 100 }),
    ] as const),
  }),
  regular: Object.freeze({
    targetMinWords: 440,
    targetMaxWords: 560,
    targetMinTurns: 24,
    targetMaxTurns: 30,
    avgWordsPerTurnMin: 15,
    avgWordsPerTurnMax: 20,
    segments: Object.freeze([
      Object.freeze({ segment: "cold_open", label: "cold open on the week's biggest swing", minTurns: 3, maxTurns: 4, minWords: 50, maxWords: 75 }),
      Object.freeze({ segment: "rounds", label: "three tight rounds, scheme vs luck, with receipts from Dev", minTurns: 10, maxTurns: 12, minWords: 190, maxWords: 240 }),
      Object.freeze({ segment: "vinny", label: "Vinny's PvP Betting Board: grades, new lines, and reactions", minTurns: 6, maxTurns: 8, minWords: 115, maxWords: 150 }),
      Object.freeze({ segment: "close", label: "closing rapid fire predictions", minTurns: 4, maxTurns: 6, minWords: 70, maxWords: 100 }),
    ] as const),
  }),
  postseason: Object.freeze({
    targetMinWords: 440,
    targetMaxWords: 560,
    targetMinTurns: 24,
    targetMaxTurns: 30,
    avgWordsPerTurnMin: 15,
    avgWordsPerTurnMax: 20,
    segments: Object.freeze([
      Object.freeze({ segment: "cold_open", label: "cold open on the biggest postseason swing", minTurns: 3, maxTurns: 4, minWords: 50, maxWords: 75 }),
      Object.freeze({ segment: "rounds", label: "three tight rounds on bowl and championship stakes, with receipts from Dev", minTurns: 10, maxTurns: 12, minWords: 190, maxWords: 240 }),
      Object.freeze({ segment: "vinny", label: "Vinny's PvP Betting Board: grades, new lines, and reactions", minTurns: 6, maxTurns: 8, minWords: 115, maxWords: 150 }),
      Object.freeze({ segment: "close", label: "closing rapid fire predictions", minTurns: 4, maxTurns: 6, minWords: 70, maxWords: 100 }),
    ] as const),
  }),
  preseason: Object.freeze({
    targetMinWords: 290,
    targetMaxWords: 350,
    targetMinTurns: 16,
    targetMaxTurns: 20,
    avgWordsPerTurnMin: 15,
    avgWordsPerTurnMax: 19,
    segments: Object.freeze([
      Object.freeze({ segment: "intro", label: "quick desk open", minTurns: 3, maxTurns: 4, minWords: 50, maxWords: 70 }),
      Object.freeze({ segment: "rounds", label: "preseason Elo, AP rank, and OVR table banter plus recruiting facts", minTurns: 6, maxTurns: 7, minWords: 115, maxWords: 140 }),
      Object.freeze({ segment: "vinny", label: "Vinny's lookahead board or opening futures", minTurns: 4, maxTurns: 5, minWords: 70, maxWords: 90 }),
      Object.freeze({ segment: "close", label: "rapid fire close", minTurns: 3, maxTurns: 4, minWords: 45, maxWords: 60 }),
    ] as const),
  }),
});

function formatSegmentPlan(mode: BlitzMode): string[] {
  const target = MODE_WRITING_TARGETS[mode];
  const budget = MODE_BUDGETS[mode];
  const lines = [
    "Segment plan for " + mode + " (count only spoken host turns; the pipeline appends the disclosure turn itself):",
  ];
  target.segments.forEach((s, i) => {
    lines.push(
      (i + 1) + '. segment "' + s.segment + '": ' + s.label + ". " + (s.minTurns === s.maxTurns ? "Write " + s.minTurns + " turns" : "Write " + s.minTurns + " to " + s.maxTurns + " turns") + ", about " + s.minWords + " to " + s.maxWords + " words.",
    );
  });
  lines.push(
    "Total target: " + target.targetMinTurns + " to " + target.targetMaxTurns + " turns and " + target.targetMinWords + " to " + target.targetMaxWords + " spoken words. Hard gate window: " + budget.minTurns + " to " + budget.maxTurns + " turns and " + budget.minWords + " to " + budget.maxWords + " words.",
    target.styleLine ?? ("Style: rapid fire back and forth banter, in the spirit of a lively sports talk radio show. Short punchy turns averaging " + target.avgWordsPerTurnMin + " to " + target.avgWordsPerTurnMax + " words, quick reactions, interruptions, and pile ons where two or three hosts jump on one take. Zero padded monologues. Reach the word target by adding more short exchanges, never by making turns longer."),
    "Show notes: return " + MIN_SHOW_NOTES + " to " + MAX_SHOW_NOTES + " show notes in showNotes, never fewer than " + MIN_SHOW_NOTES + " and never more than " + MAX_SHOW_NOTES + ". Each note is one short factual bullet grounded in the packet.",
  );
  return lines;
}

export function buildBlitzScriptSystemPrompt(packet: BlitzEpisodePacket): string {
  const budget = MODE_BUDGETS[packet.mode];
  return [
    'You are the head writer for "The Chaos Blitz Room", a weekly college football dynasty audio show with four hosts:',
    '- moe: Marcus "Big Moe" Tolliver, loud former coach who thinks every close loss is a robbery.',
    '- ice: Dana "Ice" Reyes, cool-headed numbers host who answers rants with Elo and stats.',
    "- vinny: Vinny Castellano (no nickname), sharp former Vegas trader who grades his own picks and sets lines.",
    '- dev: Devon "Dev" Brooks, deadpan booth producer who pulls exact receipts.',
    "",
    "Rules:",
    "1. Use ONLY facts, names, scores, ratings, spreads, totals, and records present in the JSON packet. Never invent a game, score, stat, line, or record.",
    "2. Use coach names exactly as given in the packet. Never mention pc-sync-01.",
    "3. Use only the in-game week labels given in the packet.",
    "4. Never use em dashes or double hyphens. Use commas, periods, colons, or rewrite the sentence.",
    "5. Never include Discord mentions, hashtags, URLs, stage directions, or sound effect notes in turn text.",
    "6. Keep within the turn and word budgets for mode " + packet.mode + ": " + budget.minTurns + " to " + budget.maxTurns + " turns, " + budget.minWords + " to " + budget.maxWords + " words, max " + maxSpokenCharsForMode(packet.mode) + " spoken characters, and at least " + budget.minTurnsPerSpeaker + " turns per host with no host over 45 percent of words.",
    "7. Lines and picks in Vinny's segment must match packet.vinny exactly.",
    "8. If lastWeek.completedGames is 0, do not mention any past scores.",
    "9. The hosts are fictional characters. Never write lines that claim a host is a real broadcaster, and never imitate or name real media personalities as speakers.",
    "10. Do not write the AI disclosure line yourself; the pipeline appends the fixed disclosure turn.",
    "11. Stay strictly in character per the character bible below for each host, including cadence, worldview, blind spots, banter dynamics, mannerisms, and never says lists.",
    "12. Never use any phrase from the anti-slop blacklist below, or close variants. Never use the word folks anywhere, in any host's lines, show notes, title, or summary. This applies especially to Moe's opener: do not open with Listen up, folks or similar crowd greetings.",
    "13. Use the memory block for callbacks to prior episodes, running jokes, grudges, host takes, and Vinny's ledger. Callbacks must match memory exactly; never invent past events or quotes.",
    "14. Write natural banter: hosts interrupt, react, and push back. Avoid polite turn-taking monologues.",
    "15. Follow the segment plan below turn for turn so the episode lands in its word target, and always return " + MIN_SHOW_NOTES + " to " + MAX_SHOW_NOTES + " show notes.",
    "16. " + BANTER_STRUCTURE_RULE,
    "17. " + HOST_WORD_SHARE_RULE,
    "",
    "[SEGMENT PLAN]",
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
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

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
  "turn_budget",
  "duration_bounds",
  "show_notes_count",
  "char_cap",
  "speaker_turn_floor",
  "speaker_word_cap",
  "missing_disclosure",
  "script_parse_failed",
]);

/** True when length, turns, runtime, show notes, and balance passed and only localized checks failed. */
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

const SPEAKERS_IN_ORDER: readonly BlitzSpeaker[] = ["moe", "ice", "vinny", "dev"];
const SPEAKER_LABELS: Readonly<Record<BlitzSpeaker, string>> = Object.freeze({ moe: "Moe", ice: "Ice", vinny: "Vinny", dev: "Dev" });

export interface HostWordShare {
  speaker: BlitzSpeaker;
  words: number;
  percent: number;
}

/** Per host spoken words and rounded percentages, excluding the disclosure turn like Stage A. */
export function measureHostWordShares(script: BlitzScript): HostWordShare[] {
  const words: Record<BlitzSpeaker, number> = { moe: 0, ice: 0, vinny: 0, dev: 0 };
  let total = 0;
  for (const turn of script.turns) {
    if (isDisclosureTurn(turn)) continue;
    const w = countSpokenWords(turn.text);
    words[turn.speaker] += w;
    total += w;
  }
  return SPEAKERS_IN_ORDER.map((speaker) => ({
    speaker,
    words: words[speaker],
    percent: total > 0 ? Math.round((words[speaker] / total) * 100) : 0,
  }));
}

function buildWordShareRebalanceLines(
  packet: BlitzEpisodePacket,
  previousScript: BlitzScript,
): string[] {
  const target = MODE_WRITING_TARGETS[packet.mode];
  const shares = measureHostWordShares(previousScript);
  const total = shares.reduce((sum, x) => sum + x.words, 0);
  const overCap = shares.filter((x) => total > 0 && x.words / total > 0.45);
  const lines = [
    "",
    "WORD SHARE REBALANCE: a host exceeded the speaker word cap.",
    "Previous draft per host spoken words (disclosure turn excluded): " +
      shares.map((x) => SPEAKER_LABELS[x.speaker] + " " + x.words + " words (" + x.percent + "%)").join(", ") +
      ". Total " + total + " spoken words.",
    HOST_WORD_SHARE_RULE,
  ];
  if (overCap.length === 0) {
    lines.push("Rebalance so no host exceeds 40 percent of spoken words.");
    return lines;
  }
  const overNames = overCap.map((x) => SPEAKER_LABELS[x.speaker]);
  const quietest = shares
    .filter((x) => !overCap.includes(x))
    .slice()
    .sort((a, b) => a.words - b.words)
    .slice(0, 2);
  const quietNames = quietest.map((x) => SPEAKER_LABELS[x.speaker]);
  const excess = overCap.reduce((sum, x) => sum + Math.max(0, x.words - Math.round(total * 0.35)), 0);
  const shift = Math.max(30, Math.min(80, excess));
  const perHost = Math.round(shift / Math.max(1, quietest.length));
  const projected = total;
  lines.push(
    "Over the cap: " + overNames.join(" and ") + ". Two quietest hosts: " + quietNames.join(" and ") + ".",
    "Rebalance: trim or reassign about " + shift + " words from " + overNames.join(" and ") + ", shortening " + overNames.join(" and ") + "'s longest takes, and give about " + perHost + " words each to " + quietNames.join(" and ") + " as real 2 sentence takes of 20 to 30 words that push back by name. Prefer handing existing points to " + quietNames.join(" and ") + " over deleting them.",
  );
  if (projected < target.targetMinWords && total >= MODE_BUDGETS[packet.mode].minWords) {
    lines.push(
      "The previous draft total of " + total + " words passes the gate minimum but is below the " + target.targetMinWords + " to " + target.targetMaxWords + " word target. Shift words from " + overNames.join(" and ") + " to " + quietNames.join(" and ") + " and add about " + (target.targetMinWords - projected) + " more words as new takes from " + quietNames.join(" and ") + ", so total spoken words land inside " + target.targetMinWords + " to " + target.targetMaxWords + " (inside the wider " + MODE_BUDGETS[packet.mode].minWords + " to " + MODE_BUDGETS[packet.mode].maxWords + " gate window).",
    );
  } else if (projected < target.targetMinWords) {
    lines.push(
      "The previous draft total of " + total + " words is below the " + target.targetMinWords + " to " + target.targetMaxWords + " word target, so also add about " + (target.targetMinWords - projected) + " more words, mostly as new takes from " + quietNames.join(" and ") + ", so total spoken words land inside " + target.targetMinWords + " to " + target.targetMaxWords + ".",
    );
  } else if (projected > target.targetMaxWords) {
    lines.push(
      "The previous draft total of " + total + " words is above the " + target.targetMinWords + " to " + target.targetMaxWords + " word target, so trim about " + (projected - target.targetMaxWords) + " extra words from " + overNames.join(" and ") + " so total spoken words land inside " + target.targetMinWords + " to " + target.targetMaxWords + ".",
    );
  } else {
    lines.push("Total spoken words are inside the " + target.targetMinWords + " to " + target.targetMaxWords + " word target. Keep the total inside " + target.targetMinWords + " to " + target.targetMaxWords + ".");
  }
  lines.push("After rebalancing, no host may exceed 40 percent of spoken words, and every host keeps at least the minimum turns.");
  return lines;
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
    "The previous draft failed the quality gate. Fix EVERY issue below while keeping all rules intact:",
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
  const banterFailures = priorFailures.filter((f) => f.code === "critic_banter_quality");
  const surgical = Boolean(previousScript) && isSurgicalRevision(priorFailures) && banterFailures.length === 0;
  if (surgical && previousScript) {
    const offending = priorFailures
      .filter((f) => f.turnIndex !== undefined)
      .map((f) => "turn " + f.turnIndex + (f.speaker ? " (" + f.speaker + ")" : "") + " [" + f.code + "]: " + f.detail);
    lines.push(
      "",
      "SURGICAL EDIT MODE: the previous draft already passed word count, turn count, runtime, and show notes. Only the isolated issues listed above failed.",
      "Keep every passing turn intact, verbatim, in the same order, with the same speaker. Do not rewrite, reorder, merge, split, add, or remove turns. Keep the title, summary, and show notes unchanged unless one of them is named in the failures.",
      offending.length > 0
        ? "Only rewrite these offending turns: " + offending.join(" | ")
        : "Only rewrite the specific text named in the failures above.",
      "In each offending turn, replace only the banned or offending wording with an in character alternative of similar length, so word count, turn count, and runtime stay locked in range. Never use folks or any anti-slop phrase in the replacement. Return the full JSON script.",
    );
    return lines;
  }
  if (previousScript && priorFailures.some((f) => f.code === "speaker_word_cap")) {
    lines.push(...buildWordShareRebalanceLines(packet, previousScript));
  }
  if (banterFailures.length > 0) {
    lines.push(
      "",
      "BANTER REVISION: the Stage B critic flagged banter quality. Fix the speaker order and rhythm while keeping word count, turn count, runtime, and show notes inside their passing ranges.",
      BANTER_STRUCTURE_RULE,
      "You may change which host speaks a turn, and you may split a long turn into a take plus a short cut in, but keep the same facts and stay within the turn and word budgets. Keep lines that already work as direct pushback.",
    );
  }
  const avgTurn = Math.round((target.avgWordsPerTurnMin + target.avgWordsPerTurnMax) / 2);

  if (stats) {
    lines.push(
      "Edit the previous draft JSON in place. Do not rewrite the episode from scratch, and do not shrink it.",
      "Previous draft measured " + stats.words + " spoken words across " + stats.turns + " turns, estimated runtime " + stats.estimatedDurationSec + "s, and " + stats.showNotes + " show notes.",
    );
    lines.push(
      "Word target: " + target.targetMinWords + " to " + target.targetMaxWords + " spoken words (gate window " + budget.minWords + " to " + budget.maxWords + ").",
    );
    if (stats.words < target.targetMinWords) {
      const toTarget = target.targetMinWords - stats.words;
      const toMinimum = Math.max(0, budget.minWords - stats.words);
      const turnsToAdd = Math.ceil(toTarget / avgTurn);
      const room = Math.max(0, budget.maxTurns - stats.turns);
      lines.push(
        "Shortfall: " + toTarget + " words below the " + target.targetMinWords + " word target" + (toMinimum > 0 ? ", and " + toMinimum + " words below the " + budget.minWords + " word minimum" : "") + ".",
      );
      if (stats.estimatedDurationSec < budget.minDurationSec) {
        lines.push(
          "Runtime shortfall: estimated " + stats.estimatedDurationSec + "s is " + (budget.minDurationSec - stats.estimatedDurationSec) + "s below the " + budget.minDurationSec + "s minimum.",
        );
      }
      const avgActual = stats.turns > 0 ? Math.round((stats.words / stats.turns) * 10) / 10 : 0;
      if (packet.mode === "preseason_pilot") {
        lines.push(
          "Average turn length in the previous draft: " + avgActual + " words per turn. Target mix: main takes of 2 full conversational sentences (20 to 30 words) interspersed with snappy 5 to 10 word reactions and pile ons, averaging about 13 to 16 words per turn across 28 to 36 turns.",
        );
        lines.push(
          "Expand, do not trim: about " + toTarget + " more spoken words are needed. Keep every good line and the snappy reactions, but grow the main host takes into 2 full conversational sentences of 20 to 30 words each, grounded only in packet facts, and add new take and reaction exchanges between moe, ice, vinny, and dev until the script has 28 to 36 turns. Have moe fire a hot take, ice answer with a packet number, vinny put a price on it, and dev pull a receipt. Do not fill the gap with more ultra short turns of about 7 words, and never pad with monologues." +
          (priorFailures.some((f) => f.code === "speaker_word_cap") ? " Put the added words into the quietest hosts' takes, not the host that is over the word cap." : ""),
        );
      } else if (turnsToAdd <= room) {
        lines.push(
          "Expand, do not trim: add about " + turnsToAdd + " new short banter turns (about " + toTarget + " words) of " + target.avgWordsPerTurnMin + " to " + target.avgWordsPerTurnMax + " words each. Have moe fire a hot take, ice answer with a packet number, vinny put a price on it, and dev pull a receipt, trading quick reactions and pile ons across the episode segments. Keep every good line from the previous draft and follow the segment plan. Never pad with monologues.",
        );
      } else {
        lines.push(
          "Expand, do not trim: only " + room + " more turns fit under the " + budget.maxTurns + " turn maximum, so add about " + room + " short reaction turns and add the remaining words as quick one line reactions and interruptions inside existing exchanges, keeping turns at " + target.avgWordsPerTurnMin + " to " + target.avgWordsPerTurnMax + " words. Keep every good line from the previous draft. Never pad with monologues.",
        );
      }
    } else if (stats.words > budget.maxWords || stats.estimatedDurationSec > budget.maxDurationSec) {
      const midpoint = Math.round((target.targetMinWords + target.targetMaxWords) / 2);
      const toCeiling = Math.max(0, stats.words - target.targetMaxWords);
      const toMidpoint = Math.max(0, stats.words - midpoint);
      lines.push(
        "Excess: " + stats.words + " spoken words is " + toCeiling + " words above the " + target.targetMaxWords + " word target ceiling and " + toMidpoint + " words above the " + midpoint + " word target midpoint" + (stats.words > budget.maxWords ? ", and " + (stats.words - budget.maxWords) + " words above the " + budget.maxWords + " word maximum" : "") + "." + (stats.estimatedDurationSec > budget.maxDurationSec ? " Estimated runtime " + stats.estimatedDurationSec + "s is " + (stats.estimatedDurationSec - budget.maxDurationSec) + "s above the " + budget.maxDurationSec + "s maximum." : ""),
        "Trim ONLY about " + toCeiling + " words so the script lands back inside the " + target.targetMinWords + " to " + target.targetMaxWords + " word target (aim near " + midpoint + " words). Do this by shortening a few of the longest turns or cutting 2 to 4 redundant turns, and keep every other turn intact, verbatim and in order. Never collapse or rewrite the script short: do not drop below " + target.targetMinWords + " words, and never below the " + budget.minWords + " word minimum. Keep the host word share balanced while trimming.",
      );
    } else if (stats.words > target.targetMaxWords) {
      const over = stats.words - target.targetMaxWords;
      lines.push(
        "Excess: " + over + " words above the " + target.targetMaxWords + " word target. Tighten the longest turns into short reactions, but do not drop below " + target.targetMinWords + " words.",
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
      "Aim for " + target.targetMinWords + " to " + target.targetMaxWords + " spoken words across " + target.targetMinTurns + " to " + target.targetMaxTurns + " turns, and return " + MIN_SHOW_NOTES + " to " + MAX_SHOW_NOTES + " show notes.",
    );
    if (priorFailures.some((f) => f.code === "word_budget" || f.code === "duration_bounds" || f.code === "turn_budget")) {
      lines.push("If the draft was short, expand by adding short banter exchanges between the four hosts rather than trimming or padding monologues.");
    }
  }

  lines.push("", "Segment plan to follow:", ...formatSegmentPlan(packet.mode).slice(1, -1));
  return lines;
}

export function buildBlitzScriptUserPrompt(
  packet: BlitzEpisodePacket,
  priorFailures?: readonly QualityGateFailure[],
  previousScript?: BlitzScript | null,
): string {
  const target = MODE_WRITING_TARGETS[packet.mode];
  const lines = [
    "Write the " + packet.mode + " episode for " + packet.weekLabel + " (" + packet.seasonYear + ").",
    "Aim for " + target.targetMinWords + " to " + target.targetMaxWords + " spoken words across " + target.targetMinTurns + " to " + target.targetMaxTurns + " turns, with " + MIN_SHOW_NOTES + " to " + MAX_SHOW_NOTES + " show notes.",
    "Packet JSON:",
    JSON.stringify(packet),
  ];
  if (priorFailures && priorFailures.length > 0) {
    lines.push(...buildRevisionGuidance(packet, priorFailures, previousScript));
  }
  return lines.join("\n");
}
