import { CFB_MEDIA_PERSONALITIES } from "@/lib/commentary/personalities";
import type { RecordCategory, RecordEventKind } from "./types";

export interface BroadcastPersona {
  id: string;
  displayName: string;
  handle: string;
  show: string;
  monogram: string;
  leadPhrases: readonly string[];
  voiceGuide: string;
}

export const BROADCAST_PERSONAS: readonly BroadcastPersona[] = CFB_MEDIA_PERSONALITIES.map((p) => ({
  id: p.id,
  displayName: p.displayName,
  handle: p.handle,
  show: p.showOrNetwork,
  monogram: p.monogram,
  leadPhrases: p.leadPhrases,
  voiceGuide: p.voiceGuide,
}));

export const PERSONA_BY_ID: ReadonlyMap<string, BroadcastPersona> = new Map(
  BROADCAST_PERSONAS.map((p) => [p.id, p]),
);

export const CATEGORY_PERSONA_AFFINITY: Record<RecordCategory, readonly string[]> = {
  streaks: ["pat_mcafee", "urban_meyer", "josh_pate", "rece_davis"],
  h2h: ["paul_finebaum", "lee_corso", "pat_mcafee", "urban_meyer"],
  single_game: ["kirk_herbstreit", "bruce_feldman", "desmond_howard", "joel_klatt", "pat_mcafee"],
  single_season: ["joel_klatt", "kirk_herbstreit", "todd_mcshay", "bruce_feldman"],
  career: ["rece_davis", "mel_kiper", "kirk_herbstreit", "josh_pate"],
  upsets_margins: ["lee_corso", "pat_mcafee", "paul_finebaum", "desmond_howard"],
  elo: ["rece_davis", "joel_klatt", "nick_saban", "josh_pate", "kirk_herbstreit"],
  championships_awards: ["rece_davis", "nick_saban", "desmond_howard", "urban_meyer"],
  recruiting_draft: ["mel_kiper", "todd_mcshay", "josh_pate", "pete_thamel", "bruce_feldman"],
};

function stableHash(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function getPersonaById(id: string | undefined): BroadcastPersona | undefined {
  return id ? PERSONA_BY_ID.get(id) : undefined;
}

/**
 * Deterministic persona selection with anti-repeat rotation across weeks
 * and within multi-card weekly bursts.
 */
export function selectPersonaForRecord(options: {
  category: RecordCategory;
  recordKey?: string;
  seed: string;
  lastPersonaId?: string;
  usedPersonaIds?: ReadonlySet<string>;
}): BroadcastPersona {
  const excluded = new Set<string>();
  if (options.lastPersonaId) excluded.add(options.lastPersonaId);
  if (options.usedPersonaIds) {
    for (const id of options.usedPersonaIds) excluded.add(id);
  }

  let poolIds = [...(CATEGORY_PERSONA_AFFINITY[options.category] ?? [])];

  /* Favor draft experts specifically on draft keys, recruiting insiders on recruiting keys */
  if (options.recordKey?.startsWith("draft_")) {
    poolIds = ["mel_kiper", "todd_mcshay", "pete_thamel", "bruce_feldman"];
  } else if (options.recordKey?.startsWith("recruiting_")) {
    poolIds = ["josh_pate", "pete_thamel", "bruce_feldman", "nick_saban"];
  }

  let eligible = poolIds
    .filter((id) => !excluded.has(id))
    .map((id) => PERSONA_BY_ID.get(id))
    .filter((p): p is BroadcastPersona => Boolean(p));

  if (eligible.length === 0) {
    eligible = BROADCAST_PERSONAS.filter((p) => !excluded.has(p.id));
  }
  if (eligible.length === 0) {
    eligible = [...BROADCAST_PERSONAS];
  }

  const idx = stableHash(options.seed) % eligible.length;
  return eligible[idx];
}

const NUMBER_WORDS: ReadonlyMap<number, string> = new Map([
  [1, "one"],
  [2, "two"],
  [3, "three"],
  [4, "four"],
  [5, "five"],
  [6, "six"],
  [7, "seven"],
  [8, "eight"],
  [9, "nine"],
  [10, "ten"],
  [11, "eleven"],
  [12, "twelve"],
  [13, "thirteen"],
  [14, "fourteen"],
  [15, "fifteen"],
  [16, "sixteen"],
  [17, "seventeen"],
  [18, "eighteen"],
  [19, "nineteen"],
  [20, "twenty"],
]);

const RAW_API_PERIOD_REGEX = /\b(?:PRE|REG|POST)\s+Wk\b/i;

function textContainsValue(text: string, value: number, displayValue?: string): boolean {
  const lower = text.toLowerCase();
  const raw = String(value);
  const rounded = String(Math.round(value));
  const formatted = Math.round(value).toLocaleString("en-US");
  if (lower.includes(raw.toLowerCase()) || lower.includes(rounded) || lower.includes(formatted)) {
    return true;
  }
  /* Percentage check for Elo upset win probability (e.g. 0.14 -> 14%) */
  if (value > 0 && value < 1) {
    const pct = String(Math.round(value * 1000) / 10);
    const pctInt = String(Math.round(value * 100));
    if (lower.includes(pct + "%") || lower.includes(pctInt + "%")) {
      return true;
    }
  }
  if (displayValue && lower.includes(displayValue.toLowerCase())) {
    return true;
  }
  const word = Number.isInteger(value) ? NUMBER_WORDS.get(value) : undefined;
  if (word && new RegExp("\\b" + word + "\\b", "i").test(lower)) {
    return true;
  }
  return false;
}

export interface RecordCopyContext {
  eventKind: RecordEventKind;
  recordLabel: string;
  newValue: number;
  newDisplayValue: string;
  previousValue?: number;
  previousDisplayValue?: string;
  holderDisplayName: string;
  holderTeamName?: string;
  holderPlayerName?: string;
  previousHolderDisplayName?: string;
  previousTeamName?: string;
  opponentDisplayName?: string;
  opponentTeamName?: string;
  weekLabel: string;
  season: number;
}

export interface CopyValidationResult {
  valid: boolean;
  reason?: string;
}

export function validateRecordCopy(
  text: string,
  ctx: RecordCopyContext,
): CopyValidationResult {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return { valid: false, reason: "empty copy" };
  if (cleaned.length > 260) return { valid: false, reason: "exceeds 260 chars" };
  if (cleaned.includes("\u2014") || cleaned.includes("--")) {
    return { valid: false, reason: "contains forbidden em dash or double hyphen" };
  }
  if (RAW_API_PERIOD_REGEX.test(cleaned)) {
    return { valid: false, reason: "contains raw API period string" };
  }
  if (!textContainsValue(cleaned, ctx.newValue, ctx.newDisplayValue)) {
    return { valid: false, reason: "missing new record value" };
  }
  if (
    ctx.eventKind === "broken" &&
    ctx.previousValue !== undefined &&
    !textContainsValue(cleaned, ctx.previousValue, ctx.previousDisplayValue)
  ) {
    return { valid: false, reason: "missing previous record value" };
  }

  const lower = cleaned.toLowerCase();
  const hasHolder =
    lower.includes(ctx.holderDisplayName.toLowerCase()) ||
    Boolean(ctx.holderTeamName && lower.includes(ctx.holderTeamName.toLowerCase())) ||
    Boolean(ctx.holderPlayerName && lower.includes(ctx.holderPlayerName.toLowerCase()));
  if (!hasHolder) {
    return { valid: false, reason: "missing holder name or team" };
  }

  return { valid: true };
}

export function buildFallbackRecordCopy(
  persona: BroadcastPersona,
  ctx: RecordCopyContext,
): { leadPhrase: string; text: string } {
  const lead = persona.leadPhrases[0] ?? "HISTORY MADE.";
  const subject = ctx.holderPlayerName
    ? ctx.holderPlayerName + " (" + ctx.holderDisplayName + ", " + (ctx.holderTeamName ?? "Chaos Dynasty") + ")"
    : ctx.holderTeamName
      ? ctx.holderDisplayName + " and " + ctx.holderTeamName
      : ctx.holderDisplayName;

  let body: string;
  if (ctx.eventKind === "broken" && ctx.previousValue !== undefined) {
    const prevMark = ctx.previousDisplayValue ?? String(ctx.previousValue);
    const prevHolder = ctx.previousHolderDisplayName
      ? " previously held by " + ctx.previousHolderDisplayName
      : "";
    body =
      lead +
      " " +
      subject +
      " just set a new Chaos Dynasty " +
      ctx.recordLabel +
      " record at " +
      ctx.newDisplayValue +
      " in " +
      ctx.weekLabel +
      ", snapping the old mark of " +
      prevMark +
      prevHolder +
      ".";
  } else if (ctx.eventKind === "extended") {
    body =
      lead +
      " " +
      subject +
      " just pushed their own Chaos Dynasty " +
      ctx.recordLabel +
      " record to " +
      ctx.newDisplayValue +
      " in " +
      ctx.weekLabel +
      ". Nobody in the league is close right now.";
  } else if (ctx.eventKind === "tied") {
    body =
      lead +
      " " +
      subject +
      " just tied the Chaos Dynasty " +
      ctx.recordLabel +
      " record at " +
      ctx.newDisplayValue +
      " in " +
      ctx.weekLabel +
      ".";
  } else {
    body =
      lead +
      " " +
      subject +
      " just set the Chaos Dynasty " +
      ctx.recordLabel +
      " benchmark at " +
      ctx.newDisplayValue +
      " in " +
      ctx.weekLabel +
      ". A historic standard for the league.";
  }

  /* Trim gracefully if ever over 260 chars */
  const trimmed = body.length <= 260 ? body : body.slice(0, 257).trimEnd() + "...";
  return { leadPhrase: lead, text: trimmed };
}
