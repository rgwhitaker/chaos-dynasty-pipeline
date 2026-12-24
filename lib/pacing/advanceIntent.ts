/* Pure intent parser for @Chaos Dynasty Bot advance mentions (DBM-35 Section 1.1). */

const MAX_PROMPT_LENGTH = 120;

const POSITIVE_PATTERNS: readonly RegExp[] = [
  /\bweek\s+advanced\b/,
  /\bweek\s+has\s+advanced\b/,
  /\bwe\s+advanced\b/,
  /\bwe\s+just\s+advanced\b/,
  /\bdynasty\s+advanced\b/,
  /\bleague\s+advanced\b/,
  /\bsync\s+new\s+week\b/,
  /\bsync\s+the\s+new\s+week\b/,
  /\bcheck\s+for\s+new\s+week\b/,
  /\bcheck\s+the\s+new\s+week\b/,
  /\bnew\s+week\s+is\s+up\b/,
  /\badvanced\s+to\s+the\s+next\s+week\b/,
];

const NEGATIVE_PATTERNS: readonly RegExp[] = [
  /^(?:did|has|when|will|is|are)\b/,
  /\b(?:did|has|when|will|is|are)\s+(?:the\s+)?(?:week|we|dynasty|league)\b/,
  /\bwill\s+advance\b/,
  /\babout\s+to\b/,
  /\bgoing\s+to\b/,
  /\bshould\b/,
  /\bbefore\s+we\s+advance\b/,
  /\bonce\s+we\s+advance\b/,
  /\bif\s+we\s+advance\b/,
  /\bnot\s+advanced\b/,
  /\bhasn't\s+advanced\b/,
  /\bhaven't\s+advanced\b/,
  /\bdidn't\s+advance\b/,
  /\badvance\s+deadline\b/,
  /\bforce\s+advance\b/,
];

export function normalizeAdvancePrompt(raw: string): string {
  return raw
    .replace(/<@!?\d+>/g, " ")
    .toLowerCase()
    .replace(/[^a-z0-9'\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseAdvanceIntent(prompt: string): boolean {
  const trimmed = prompt.replace(/<@!?\d+>/g, " ").trim();
  if (!trimmed) return false;
  if (trimmed.endsWith("?")) return false;

  const normalized = normalizeAdvancePrompt(trimmed);
  if (!normalized || normalized.length > MAX_PROMPT_LENGTH) return false;

  for (const neg of NEGATIVE_PATTERNS) {
    if (neg.test(normalized)) return false;
  }

  for (const pos of POSITIVE_PATTERNS) {
    if (pos.test(normalized)) return true;
  }

  return false;
}
