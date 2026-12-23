import { ANTI_SLOP_PHRASES, formatCharacterBibleForPrompt } from "./characterBible";
import type { BlitzEpisodePacket, BlitzMode, QualityGateFailure } from "./types";

export interface ModeBudget {
  minTurns: number;
  maxTurns: number;
  minWords: number;
  maxWords: number;
  minTurnsPerSpeaker: number;
  minDurationSec: number;
  maxDurationSec: number;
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
    maxTurns: 28,
    minWords: 380,
    maxWords: 540,
    minTurnsPerSpeaker: 3,
    minDurationSec: 135,
    maxDurationSec: 240,
  }),
});

export const MAX_SPOKEN_CHARS = 4_200;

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
    "6. Keep within the turn and word budgets for mode " + packet.mode + ": " + budget.minTurns + " to " + budget.maxTurns + " turns, " + budget.minWords + " to " + budget.maxWords + " words, max " + MAX_SPOKEN_CHARS + " spoken characters, and at least " + budget.minTurnsPerSpeaker + " turns per host with no host over 45 percent of words.",
    "7. Lines and picks in Vinny's segment must match packet.vinny exactly.",
    "8. If lastWeek.completedGames is 0, do not mention any past scores.",
    "9. The hosts are fictional characters. Never write lines that claim a host is a real broadcaster, and never imitate or name real media personalities as speakers.",
    "10. Do not write the AI disclosure line yourself; the pipeline appends the fixed disclosure turn.",
    "11. Stay strictly in character per the character bible below for each host, including cadence, worldview, blind spots, banter dynamics, mannerisms, and never says lists.",
    "12. Never use any phrase from the anti-slop blacklist below, or close variants.",
    "13. Use the memory block for callbacks to prior episodes, running jokes, grudges, host takes, and Vinny's ledger. Callbacks must match memory exactly; never invent past events or quotes.",
    "14. Write natural banter: hosts interrupt, react, and push back. Avoid polite turn-taking monologues.",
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
    'Return only JSON matching: {"title": string, "summary": string, "showNotes": string[], "turns": [{"speaker": "moe"|"ice"|"vinny"|"dev", "text": string, "pause_after_ms"?: number, "segment"?: "intro"|"cold_open"|"rounds"|"vinny"|"close"}]}',
  ].join("\n");
}

export function buildBlitzScriptUserPrompt(
  packet: BlitzEpisodePacket,
  priorFailures?: readonly QualityGateFailure[],
): string {
  const lines = [
    "Write the " + packet.mode + " episode for " + packet.weekLabel + " (" + packet.seasonYear + ").",
    "Packet JSON:",
    JSON.stringify(packet),
  ];
  if (priorFailures && priorFailures.length > 0) {
    lines.push(
      "",
      "The previous draft failed the quality gate. Fix EVERY issue below while keeping all rules intact:",
      ...priorFailures.map((f, i) =>
        (i + 1) + ". [" + f.code + "]" + (f.turnIndex !== undefined ? " (turn " + f.turnIndex + ")" : "") + ": " + f.detail,
      ),
    );
  }
  return lines.join("\n");
}
