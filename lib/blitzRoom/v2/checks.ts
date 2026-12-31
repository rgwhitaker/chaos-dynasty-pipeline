import { hasDisallowedDash, normalizeDisallowedDashes } from "@/lib/commentary/validateCopy";
import { appendDisclosureTurn } from "../disclosure";
import { countWords, normalizeScriptDashes } from "../scriptValidate";
import { findDisallowedSpeechTags } from "../speechTags";
import type { BlitzScript, BlitzSegment, BlitzSpeaker } from "../types";
import type { BlitzV2Mode, KeepCheckIssue } from "./types";

const VALID_SPEAKERS = new Set<BlitzSpeaker>(["moe", "ice", "vinny", "dev"]);
const VALID_SEGMENTS = new Set<BlitzSegment>(["intro", "cold_open", "rounds", "vinny", "close", "disclosure"]);
const RAW_API_WEEK_RE = /\b(?:PRE|REG|POST)\s*Wk\b/i;
const SYNC_ACCOUNT_RE = /\bpc-sync-01\b/i;
const MENTION_OR_URL_RE = /<[@#]&?!?\d+>|https?:\/\/\S+|www\.\S+|(^|\s)#[A-Za-z0-9_]+/i;
const ANY_DISALLOWED_DASH_RE = new RegExp("-{2,}|" + String.fromCharCode(0x2014) + "|" + String.fromCharCode(0x2013));
const SLUR_RE = /\b(?:nigger|faggot|kike|spic|chink|wetback|retard|tranny)\b/i;

export const LENGTH_BANDS: Readonly<Record<BlitzV2Mode, { minWords: number; maxWords: number }>> = {
  week: { minWords: 850, maxWords: 1150 },
  showcase: { minWords: 1600, maxWords: 3000 },
};

export function hasAnyDisallowedDash(text: string): boolean {
  return hasDisallowedDash(text) || ANY_DISALLOWED_DASH_RE.test(text);
}

export function sanitizeAllDashes(text: string): string {
  return normalizeDisallowedDashes(text.replace(new RegExp(String.fromCharCode(0x2013), "g"), ", "));
}

export function sanitizeScriptDashesStrict(script: BlitzScript): { script: BlitzScript; normalizedAny: boolean } {
  const first = normalizeScriptDashes(script);
  let normalizedAny = first.normalizedAny;
  const clean = (s: string): string => {
    if (hasAnyDisallowedDash(s)) {
      normalizedAny = true;
      return sanitizeAllDashes(s);
    }
    return s;
  };
  return {
    normalizedAny,
    script: {
      title: clean(first.script.title),
      summary: clean(first.script.summary),
      showNotes: first.script.showNotes.map(clean),
      turns: first.script.turns.map((t) => ({ ...t, text: clean(t.text) })),
    },
  };
}

export function countSpokenWordsExcludingDisclosure(script: BlitzScript): number {
  let total = 0;
  for (const t of script.turns) {
    if (t.segment === "disclosure") continue;
    total += countWords(t.text);
  }
  return total;
}

export function runKeptChecks(
  rawScript: BlitzScript,
  mode: BlitzV2Mode,
): {
  script: BlitzScript;
  wordCount: number;
  hardIssues: KeepCheckIssue[];
  softIssues: KeepCheckIssue[];
} {
  const { script } = sanitizeScriptDashesStrict(rawScript);
  const hardIssues: KeepCheckIssue[] = [];
  const softIssues: KeepCheckIssue[] = [];

  if (!script.title || !script.title.trim()) {
    hardIssues.push({ code: "missing_title", severity: "hard", turnIndex: null, detail: "Title is empty" });
  }
  if (!script.summary || !script.summary.trim()) {
    hardIssues.push({ code: "missing_summary", severity: "hard", turnIndex: null, detail: "Summary is empty" });
  }
  if (!Array.isArray(script.turns) || script.turns.length === 0) {
    hardIssues.push({ code: "empty_turns", severity: "hard", turnIndex: null, detail: "Turns array is empty" });
  }

  let hasVinnySegment = false;
  const metaFields: Array<[string, string]> = [
    ["title", script.title],
    ["summary", script.summary],
    ...script.showNotes.map((n, i): [string, string] => ["showNotes[" + i + "]", n]),
  ];
  for (const [label, val] of metaFields) {
    if (hasAnyDisallowedDash(val)) {
      hardIssues.push({ code: "disallowed_dash", severity: "hard", turnIndex: null, detail: label + " contains a disallowed dash" });
    }
    if (SYNC_ACCOUNT_RE.test(val)) {
      hardIssues.push({ code: "sync_account", severity: "hard", turnIndex: null, detail: label + " mentions pc-sync-01" });
    }
    if (RAW_API_WEEK_RE.test(val)) {
      hardIssues.push({ code: "raw_week_label", severity: "hard", turnIndex: null, detail: label + " contains a raw API week label" });
    }
    if (MENTION_OR_URL_RE.test(val)) {
      hardIssues.push({ code: "mention_or_url", severity: "hard", turnIndex: null, detail: label + " contains a mention, hashtag, or URL" });
    }
    if (SLUR_RE.test(val)) {
      hardIssues.push({ code: "safety_slur", severity: "hard", turnIndex: null, detail: label + " triggered slur screen" });
    }
  }

  script.turns.forEach((turn, idx) => {
    if (!VALID_SPEAKERS.has(turn.speaker)) {
      hardIssues.push({ code: "invalid_speaker", severity: "hard", turnIndex: idx, detail: "Invalid speaker: " + String(turn.speaker) });
    }
    if (!turn.text || !turn.text.trim()) {
      hardIssues.push({ code: "empty_turn", severity: "hard", turnIndex: idx, detail: "Turn text is empty" });
    }
    if (turn.segment && !VALID_SEGMENTS.has(turn.segment)) {
      hardIssues.push({ code: "invalid_segment", severity: "hard", turnIndex: idx, detail: "Invalid segment: " + String(turn.segment) });
    }
    if (turn.segment === "vinny") {
      hasVinnySegment = true;
    }
    const badTags = findDisallowedSpeechTags(turn.text);
    if (badTags.length > 0) {
      hardIssues.push({
        code: "disallowed_speech_tag",
        severity: "hard",
        turnIndex: idx,
        detail: "Disallowed speech tags: " + badTags.join(", "),
      });
    }
    if (hasAnyDisallowedDash(turn.text)) {
      hardIssues.push({ code: "disallowed_dash", severity: "hard", turnIndex: idx, detail: "Turn contains disallowed dash" });
    }
    if (SYNC_ACCOUNT_RE.test(turn.text)) {
      hardIssues.push({ code: "sync_account", severity: "hard", turnIndex: idx, detail: "Turn mentions pc-sync-01" });
    }
    if (RAW_API_WEEK_RE.test(turn.text)) {
      hardIssues.push({ code: "raw_week_label", severity: "hard", turnIndex: idx, detail: "Turn contains raw API week label" });
    }
    if (MENTION_OR_URL_RE.test(turn.text)) {
      hardIssues.push({ code: "mention_or_url", severity: "hard", turnIndex: idx, detail: "Turn contains mention, hashtag, or URL" });
    }
    if (SLUR_RE.test(turn.text)) {
      hardIssues.push({ code: "safety_slur", severity: "hard", turnIndex: idx, detail: "Turn triggered slur screen" });
    }
  });

  if (!hasVinnySegment) {
    hardIssues.push({ code: "missing_vinny_segment", severity: "hard", turnIndex: null, detail: "Script has no vinny segment for sting" });
  }

  const wordCount = countSpokenWordsExcludingDisclosure(script);
  const band = LENGTH_BANDS[mode];
  if (wordCount < band.minWords || wordCount > band.maxWords) {
    softIssues.push({
      code: "length_band",
      severity: "soft",
      turnIndex: null,
      detail:
        "Word count " +
        wordCount +
        " is outside " +
        mode +
        " band (" +
        band.minWords +
        " to " +
        band.maxWords +
        " words)",
    });
  }

  return { script, wordCount, hardIssues, softIssues };
}

export function finalizeWithDisclosure(script: BlitzScript): BlitzScript {
  return appendDisclosureTurn(script);
}
