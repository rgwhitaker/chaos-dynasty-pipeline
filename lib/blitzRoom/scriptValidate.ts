import { hasDisallowedDash, normalizeDisallowedDashes } from "@/lib/commentary/validateCopy";
import { AI_DISCLOSURE_TEXT } from "./disclosure";
import { stripAllSpeechTags } from "./speechTags";
import { MODE_BUDGETS, maxSpokenCharsForMode } from "./scriptPrompt";
import type { BlitzEpisodePacket, BlitzScript, BlitzScriptTurn, BlitzSpeaker } from "./types";

const VALID_SPEAKERS = new Set<BlitzSpeaker>(["moe", "ice", "vinny", "dev"]);
const RAW_API_WEEK_RE = /\b(?:PRE|REG|POST)\s*Wk\b/i;
const SYNC_ACCOUNT_RE = /\bpc-sync-01\b/i;
const MENTION_OR_URL_RE = /<[@#]&?!?d+>|https?:\/\/\S+|www\.\S+|(^|\s)#[A-Za-z0-9_]+/i;
const SCORE_PAIR_RE = /\b\d{1,2}\s*(?:to|-)\s*\d{1,2}\b/i;

export function countWords(text: string): number {
  const trimmed = stripAllSpeechTags(text).trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1].trim() : trimmed;
}

export function parseBlitzScriptJson(raw: string): BlitzScript | null {
  try {
    const cleaned = stripCodeFences(raw);
    const parsed = JSON.parse(cleaned) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return null;
    if (typeof parsed.title !== "string" || typeof parsed.summary !== "string") return null;
    if (!Array.isArray(parsed.showNotes) || !Array.isArray(parsed.turns)) return null;

    const turns: BlitzScriptTurn[] = [];
    for (const item of parsed.turns) {
      if (!item || typeof item !== "object") return null;
      const t = item as Record<string, unknown>;
      const speaker = t.speaker as BlitzSpeaker;
      if (!VALID_SPEAKERS.has(speaker) || typeof t.text !== "string") return null;
      const turn: BlitzScriptTurn = {
        speaker,
        text: t.text.trim(),
      };
      if (typeof t.pause_after_ms === "number" && Number.isFinite(t.pause_after_ms)) {
        turn.pause_after_ms = Math.max(0, Math.min(2000, Math.round(t.pause_after_ms)));
      }
      if (typeof t.sectionKey === "string" && t.sectionKey.trim().length > 0) {
        turn.sectionKey = t.sectionKey.trim();
      }
      if (typeof t.agendaSegmentId === "string" && t.agendaSegmentId.trim().length > 0) {
        turn.agendaSegmentId = t.agendaSegmentId.trim();
      }
      if (
        t.segment === "intro" ||
        t.segment === "cold_open" ||
        t.segment === "rounds" ||
        t.segment === "vinny" ||
        t.segment === "close" ||
        t.segment === "disclosure"
      ) {
        turn.segment = t.segment;
      }
      turns.push(turn);
    }

    return {
      title: parsed.title.trim(),
      summary: parsed.summary.trim(),
      showNotes: parsed.showNotes
        .filter((n): n is string => typeof n === "string" && n.trim().length > 0)
        .map((n) => n.trim()),
      turns,
    };
  } catch {
    return null;
  }
}

export function normalizeScriptDashes(script: BlitzScript): { script: BlitzScript; normalizedAny: boolean } {
  let normalizedAny = false;
  const clean = (s: string): string => {
    if (hasDisallowedDash(s)) {
      normalizedAny = true;
      return normalizeDisallowedDashes(s);
    }
    return s;
  };
  return {
    normalizedAny,
    script: {
      title: clean(script.title),
      summary: clean(script.summary),
      showNotes: script.showNotes.map(clean),
      turns: script.turns.map((t) => ({ ...t, text: clean(t.text) })),
    },
  };
}

export interface ScriptValidationFailure {
  code: string;
  turnIndex?: number;
  detail: string;
}

export interface ScriptValidationResult {
  valid: boolean;
  script: BlitzScript;
  failures: ScriptValidationFailure[];
}

export function validateBlitzScript(
  rawScript: BlitzScript,
  packet: BlitzEpisodePacket,
): ScriptValidationResult {
  const { script } = normalizeScriptDashes(rawScript);
  const failures: ScriptValidationFailure[] = [];
  const budget = MODE_BUDGETS[packet.mode];

  if (packet.mode === "preseason_pilot" || packet.mode === "preseason") {
    const eloFields: Array<{ label: string; text: string; turnIndex?: number }> = [
      { label: "title", text: script.title },
      { label: "summary", text: script.summary },
      ...script.showNotes.map((n, i) => ({ label: "show note " + (i + 1), text: n })),
      ...script.turns.map((t, i) => ({ label: "turn " + i, text: t.text, turnIndex: i })),
    ];
    for (const f of eloFields) {
      if (/\belo\b/i.test(f.text)) {
        failures.push({
          code: "preseason_elo_mention",
          turnIndex: f.turnIndex,
          detail: "Preseason episodes must never mention Elo (" + f.label + "). Everyone starts a new dynasty with zero games played.",
        });
      }
    }
  }

  if (!script.title) failures.push({ code: "empty_title", detail: "Title is required." });
  if (!script.summary) failures.push({ code: "empty_summary", detail: "Summary is required." });
  if (script.showNotes.length < 3 || script.showNotes.length > 5) {
    failures.push({ code: "show_notes_count", detail: "Show notes should contain 3 to 5 bullets." });
  }

  const allTextFields = [script.title, script.summary, ...script.showNotes];
  for (const field of allTextFields) {
    if (hasDisallowedDash(field)) {
      failures.push({ code: "disallowed_dash", detail: "Disallowed dash remained in metadata." });
    }
    if (RAW_API_WEEK_RE.test(field)) {
      failures.push({ code: "raw_api_week", detail: "Raw API week label found in metadata." });
    }
    if (SYNC_ACCOUNT_RE.test(field)) {
      failures.push({ code: "sync_account", detail: "pc-sync-01 found in metadata." });
    }
  }

  // Turn count quotas are intentionally not enforced; length is guarded by words, duration, and characters.

  let totalWords = 0;
  let totalChars = 0;
  const allowedNumbers = new Set(packet.allowedNumbers.map((n) => n.replace(/,/g, "")));

  script.turns.forEach((turn, idx) => {
    if (!VALID_SPEAKERS.has(turn.speaker)) {
      failures.push({ code: "invalid_speaker", turnIndex: idx, detail: "Invalid speaker: " + String(turn.speaker) });
    }
    if (!turn.text) {
      failures.push({ code: "empty_turn", turnIndex: idx, detail: "Turn text is empty." });
    }
    if (hasDisallowedDash(turn.text)) {
      failures.push({ code: "disallowed_dash", turnIndex: idx, detail: "Disallowed dash remained after normalization." });
    }
    if (RAW_API_WEEK_RE.test(turn.text)) {
      failures.push({ code: "raw_api_week", turnIndex: idx, detail: "Raw API week label found in turn." });
    }
    if (SYNC_ACCOUNT_RE.test(turn.text)) {
      failures.push({ code: "sync_account", turnIndex: idx, detail: "pc-sync-01 referenced in turn." });
    }
    if (MENTION_OR_URL_RE.test(turn.text)) {
      failures.push({ code: "mention_or_url", turnIndex: idx, detail: "Mention, hashtag, or URL found in turn." });
    }
    if (packet.lastWeek.completedGames === 0 && SCORE_PAIR_RE.test(turn.text) && !turn.text.toLowerCase().includes("record")) {
      const pair = turn.text.match(SCORE_PAIR_RE)?.[0] ?? "";
      const parts = pair.match(/\d+/g) ?? [];
      const bothAllowed = parts.length === 2 && parts.every((p) => allowedNumbers.has(p));
      if (!bothAllowed) {
        failures.push({
          code: "invented_past_score",
          turnIndex: idx,
          detail: "Past scoreline referenced while completedGames is 0: " + pair,
        });
      }
    }

    const numTokens = turn.text.match(/\b\d+(?:,\d{3})*(?:\.\d+)?\b/g) ?? [];
    for (const token of numTokens) {
      const clean = token.replace(/,/g, "");
      if (!allowedNumbers.has(clean)) {
        failures.push({
          code: "ungrounded_number",
          turnIndex: idx,
          detail: "Number " + token + " is not grounded in packet.allowedNumbers.",
        });
      }
    }

    if (turn.segment !== "disclosure" && turn.text.trim() !== AI_DISCLOSURE_TEXT) {
      totalWords += countWords(turn.text);
    }
    totalChars += turn.text.length;
  });

  if (totalWords < budget.minWords || totalWords > budget.maxWords) {
    failures.push({
      code: "word_budget",
      detail: "Word count " + totalWords + " outside " + budget.minWords + " to " + budget.maxWords + ".",
    });
  }
  const maxSpokenChars = maxSpokenCharsForMode(packet.mode);
  if (totalChars > maxSpokenChars) {
    failures.push({
      code: "char_cap",
      detail: "Total spoken characters " + totalChars + " exceeds cap " + maxSpokenChars + ".",
    });
  }

  return {
    valid: failures.length === 0,
    script,
    failures,
  };
}
