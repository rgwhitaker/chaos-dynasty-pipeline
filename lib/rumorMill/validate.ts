import { hasDisallowedDash, sanitizeNoDashes } from "@/lib/text/noDashes";

const BANNED_RUMOR_TERMS: readonly RegExp[] = [
  /\bplaying\s*[-\s]?style\b/i,
  /\bdeal\s*[-\s]?breaker\b/i,
  /\bmy\s+school\b/i,
  /\bletter\s+grade\b/i,
  /\bschool\s+grade\b/i,
  /\bgraded\s+[A-DF][+-]?\b/i,
  /\bgrade\s+(?:of\s+)?[A-DF][+-]?\b/i,
  /(?<![A-Za-z0-9])(?:A\+|A-|B\+|B-|C\+|C-|D\+|D-)(?![A-Za-z0-9])/,
  /\b(?:ranked|rank)\s*#?\d+\b/i,
  /\bpc-sync-01\b/i,
  /\b(?:PRE|REG|POST|OFF)\s+Wk\s+\d+\b/i,
  /\b(?:stage_index|team_key|prospect_key|influence_this_week)\b/i,
  /https?:\/\//i,
  /(?:^|\s)[@#][A-Za-z0-9_]+/,
  /@everyone|@here|<@!?\d+>|<@&\d+>/i,
];

export interface ValidateRumorCopyOptions {
  maxChars?: number;
  requiredRecruitName: string;
  requiredSubjectNames: readonly string[];
}

export interface ValidateRumorCopyResult {
  valid: boolean;
  text: string;
  reason?: string;
}

export function validateRumorCopy(
  rawText: string,
  options: ValidateRumorCopyOptions,
): ValidateRumorCopyResult {
  const maxChars = options.maxChars ?? 230;
  const text = sanitizeNoDashes(rawText).replace(/\s+/g, " ").trim();

  if (!text) {
    return { valid: false, text, reason: "empty copy" };
  }
  if (hasDisallowedDash(rawText)) {
    return { valid: false, text, reason: "contains disallowed dash" };
  }
  if (text.length > maxChars) {
    return { valid: false, text, reason: "exceeds max chars " + maxChars };
  }
  for (const pattern of BANNED_RUMOR_TERMS) {
    if (pattern.test(text)) {
      return { valid: false, text, reason: "matches banned rumor term: " + pattern.source };
    }
  }

  const lower = text.toLowerCase();
  const recruitParts = options.requiredRecruitName
    .split(/\s+/)
    .map((p) => p.replace(/[^a-z0-9]/gi, "").toLowerCase())
    .filter((p) => p.length >= 3);
  const lastName = recruitParts[recruitParts.length - 1] ?? "";
  if (lastName && !lower.includes(lastName)) {
    return { valid: false, text, reason: "missing recruit name" };
  }

  const hasSubject = options.requiredSubjectNames.some(
    (n) => n.trim().length > 0 && lower.includes(n.trim().toLowerCase()),
  );
  if (!hasSubject) {
    return { valid: false, text, reason: "missing subject coach or school" };
  }

  return { valid: true, text };
}
