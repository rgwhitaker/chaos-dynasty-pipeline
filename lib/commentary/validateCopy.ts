import { ANTI_SLOP_PHRASES, CHARACTER_BIBLE } from "@/lib/blitzRoom/characterBible";
import type { BlitzSpeakerId } from "./personalities";

const EM_DASH_RE = /\u2014/g;
const EN_DASH_BETWEEN_WORDS_RE = /(\S)\s*\u2013\s*(\S)/g;
const DOUBLE_HYPHEN_RE = /-{2,}/g;
const RAW_API_WEEK_RE = /\b(?:PRE|REG|POST)\s*Wk\b/i;
const SYNC_ACCOUNT_RE = /\bpc-sync-01\b/i;
const MENTION_OR_TAG_RE = /<[@#]&?!?d+>|(^|\s)[@#][A-Za-z0-9_]+/;
const URL_RE = /https?:\/\/\S+|www\.\S+/i;

export function normalizeDisallowedDashes(text: string): string {
  return text
    .replace(/\s*\u2014\s*/g, ", ")
    .replace(/\s*-{2,}\s*/g, ", ")
    .replace(EN_DASH_BETWEEN_WORDS_RE, "$1, $2")
    .replace(/,\s*,+/g, ", ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function hasDisallowedDash(text: string): boolean {
  EM_DASH_RE.lastIndex = 0;
  DOUBLE_HYPHEN_RE.lastIndex = 0;
  EN_DASH_BETWEEN_WORDS_RE.lastIndex = 0;
  return (
    EM_DASH_RE.test(text) ||
    DOUBLE_HYPHEN_RE.test(text) ||
    EN_DASH_BETWEEN_WORDS_RE.test(text)
  );
}

export function normalizeApostrophes(text: string): string {
  return text.replace(/[\u2018\u2019]/g, "'");
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function findAntiSlopMatch(text: string): string | undefined {
  const normalized = normalizeApostrophes(text).toLowerCase();
  for (const phrase of ANTI_SLOP_PHRASES) {
    const pattern = new RegExp("(^|\\W)" + escapeRegExp(phrase.toLowerCase()) + "($|\\W)");
    if (pattern.test(normalized)) {
      return phrase;
    }
  }
  return undefined;
}

export interface ValidateCommentaryCopyOptions {
  maxLength?: number;
  maxLines?: number;
  speakerId?: BlitzSpeakerId;
  allowedNumbers?: readonly string[];
  requiredNames?: readonly string[];
}

export interface ValidateCommentaryCopyResult {
  valid: boolean;
  text: string;
  reason?: string;
}

export function validateCommentaryCopy(
  rawText: string,
  options: ValidateCommentaryCopyOptions = {},
): ValidateCommentaryCopyResult {
  const maxLength = options.maxLength ?? 240;
  const maxLines = options.maxLines ?? 4;

  let text = rawText.trim();
  if (hasDisallowedDash(text)) {
    text = normalizeDisallowedDashes(text);
  }
  if (hasDisallowedDash(text)) {
    return { valid: false, text, reason: "contains disallowed dash after normalization" };
  }
  if (!text) {
    return { valid: false, text, reason: "empty copy" };
  }
  if (text.length > maxLength) {
    return { valid: false, text, reason: "exceeds max length " + maxLength };
  }
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length > maxLines) {
    return { valid: false, text, reason: "exceeds max lines " + maxLines };
  }
  if (RAW_API_WEEK_RE.test(text)) {
    return { valid: false, text, reason: "contains raw API week label" };
  }
  if (SYNC_ACCOUNT_RE.test(text)) {
    return { valid: false, text, reason: "contains pc-sync-01" };
  }
  if (MENTION_OR_TAG_RE.test(text)) {
    return { valid: false, text, reason: "contains mention or hashtag" };
  }
  if (URL_RE.test(text)) {
    return { valid: false, text, reason: "contains URL" };
  }

  if (options.speakerId) {
    const slop = findAntiSlopMatch(text);
    if (slop) {
      return { valid: false, text, reason: "contains anti-slop phrase: " + slop };
    }
    const bible = CHARACTER_BIBLE[options.speakerId];
    const lower = normalizeApostrophes(text).toLowerCase();
    for (const forbidden of bible.neverSays) {
      const fLower = normalizeApostrophes(forbidden).toLowerCase();
      if (fLower.length >= 4 && lower.includes(fLower)) {
        return { valid: false, text, reason: "violates character never-says: " + forbidden };
      }
    }
  }

  if (options.allowedNumbers && options.allowedNumbers.length > 0) {
    const allowedSet = new Set(options.allowedNumbers.map((n) => n.replace(/,/g, "")));
    const matches = text.match(/\b\d+(?:,\d{3})*(?:\.\d+)?\b/g) ?? [];
    for (const token of matches) {
      const clean = token.replace(/,/g, "");
      if (!allowedSet.has(clean)) {
        return { valid: false, text, reason: "ungrounded number: " + token };
      }
    }
  }

  if (options.requiredNames && options.requiredNames.length > 0) {
    const lower = text.toLowerCase();
    const hasOne = options.requiredNames.some((n) => n.trim() && lower.includes(n.toLowerCase()));
    if (!hasOne) {
      return { valid: false, text, reason: "missing grounded subject name" };
    }
  }

  return { valid: true, text };
}
