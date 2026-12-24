import type { FeedbackKind } from "@/bot/store/feedbackIntakeStore";

export const MAX_FEEDBACK_CONTENT_LENGTH = 2_000;
const MIN_NON_WHITESPACE_CHARS = 3;

export type FeedbackParse =
  | { matched: false }
  | { matched: true; kind: FeedbackKind; content: string; truncated: boolean; empty: boolean };

export type IntakeIntent =
  | { matched: false }
  | {
      matched: true;
      source: "prefix";
      kind: FeedbackKind;
      content: string;
      truncated: boolean;
      empty: boolean;
    }
  | {
      matched: true;
      source: "commissioner_backlog";
      kind: FeedbackKind;
      content: string;
      approved: boolean;
    }
  | {
      matched: true;
      source: "commissioner_directive";
      kind: FeedbackKind;
      content: string;
      approved: true;
    }
  | {
      matched: true;
      source: "member_backlog";
      kind: FeedbackKind;
      content: string;
      approved: false;
    };

const INTAKE_PREFIX_REGEX =
  /^(feature\s+request|bug\s+report|suggestion|feature|feedback|bug)\s*:\s*/i;

const BACKLOG_PHRASE_PATTERNS: readonly RegExp[] = [
  /\badd\s+(?:this|it|that)\s+to\s+(?:the\s+)?(?:feature\s+)?backlog\b/gi,
  /\bput\s+(?:this|it|that)\s+(?:on|in)\s+(?:the\s+)?(?:backlog|board|feature\s+list)\b/gi,
  /\blog\s+(?:this|it|that)(?:\s+(?:as\s+a\s+)?(?:feature|bug))?\b/gi,
  /\bbacklog\s+(?:this|it|that)\b/gi,
  /\b(?:add|put)\s+(?:this|it|that)\s+on\s+the\s+board\b/gi,
  /\bqueue\s+(?:this|it|that)\b/gi,
];

const APPROVAL_PHRASE_PATTERNS: readonly RegExp[] = [
  /\bi\s+approve(?:\s+(?:it|this|that))?\b/gi,
  /\bapproved\b/gi,
  /\bapprove\s+(?:it|this|that)\b/gi,
];

const BUG_SIGNAL_REGEX = /\bbugs?\b|\bbroken\b|\bnot\s+working\b|\berror\b/i;
const NEGATION_WORD_REGEX = /\b(?:don'?t|do\s+not|never|not)\b/i;

function isNegatedBefore(text: string, matchIndex: number): boolean {
  const before = text.slice(0, matchIndex);
  /* Stop lookback at sentence boundaries so an earlier sentence cannot negate a later one. */
  const clause = before.split(/[.!?;\n]/).pop() ?? "";
  const words = clause
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const lastFour = words.slice(-4).join(" ");
  return NEGATION_WORD_REGEX.test(lastFour);
}

function findUnnegatedMatch(text: string, patterns: readonly RegExp[]): RegExpExecArray | null {
  for (const pattern of patterns) {
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) {
      if (!isNegatedBefore(text, match.index)) {
        return match;
      }
    }
  }
  return null;
}

function inferKind(prompt: string, replyParentText?: string | null): FeedbackKind {
  if (BUG_SIGNAL_REGEX.test(prompt)) return "bug";
  if (replyParentText && BUG_SIGNAL_REGEX.test(replyParentText)) return "bug";
  return "suggestion";
}

/**
 * Parse a mention stripped, trimmed prompt for an explicit feedback/bug intake prefix.
 * Longer alternatives are matched first (feature request before feature,
 * bug report before bug). Non matching prompts return { matched: false }.
 */
export function parseFeedbackIntake(prompt: string, attachmentCount = 0): FeedbackParse {
  const match = INTAKE_PREFIX_REGEX.exec(prompt);
  if (!match) {
    return { matched: false };
  }

  const normalizedPrefix = match[1].toLowerCase().replace(/\s+/g, " ");
  const kind: FeedbackKind =
    normalizedPrefix === "bug" || normalizedPrefix === "bug report"
      ? "bug"
      : "suggestion";

  const rawBody = prompt.slice(match[0].length);
  const cleaned = rawBody
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  const nonWhitespaceLength = Array.from(cleaned.replace(/\s+/g, "")).length;

  if (cleaned.length === 0) {
    if (attachmentCount > 0) {
      return {
        matched: true,
        kind,
        content: "(attachment only)",
        truncated: false,
        empty: false,
      };
    }
    return {
      matched: true,
      kind,
      content: "",
      truncated: false,
      empty: true,
    };
  }

  if (nonWhitespaceLength < MIN_NON_WHITESPACE_CHARS) {
    if (attachmentCount > 0) {
      return {
        matched: true,
        kind,
        content: cleaned,
        truncated: false,
        empty: false,
      };
    }
    return {
      matched: true,
      kind,
      content: cleaned,
      truncated: false,
      empty: true,
    };
  }

  const codePoints = Array.from(cleaned);
  if (codePoints.length > MAX_FEEDBACK_CONTENT_LENGTH) {
    const truncatedContent = `${codePoints.slice(0, MAX_FEEDBACK_CONTENT_LENGTH - 1).join("")}\u2026`;
    return {
      matched: true,
      kind,
      content: truncatedContent,
      truncated: true,
      empty: false,
    };
  }

  return {
    matched: true,
    kind,
    content: cleaned,
    truncated: false,
    empty: false,
  };
}

/* Commissioner directive detection (natural change requests that tag the bot). */

const DIRECTIVE_CHANGE_VERBS =
  "fix|change|update|remove|add|replace|rename|split|break ?up|breakup|adjust|tweak|improve|implement|build|show|display|hide|use|stop|make|ensure|switch|move|reorder|enable|disable|support|allow|include|label|solve";

const DIRECTIVE_REQUEST_PATTERNS: readonly RegExp[] = [
  /\b(?:we|you|u)\s+(?:need|have|got)\s+to\s+/g,
  /\bwe\s+should\s+/g,
  /\b(?:let'?s|lets)\s+/g,
  /\bcan\s+(?:we|you)\s+/g,
  /\bcould\s+(?:we|you)\s+/g,
  /\bplease\s+/g,
  /\bi\s+(?:want|need)\s+(?:you\s+to\s+)?/g,
  /\bthis\s+needs?\s+to\s+/g,
  /\bit\s+(?:needs|should)\s+(?:to\s+)?/g,
  /\bmake\s+sure\s+/g,
];

const DIRECTIVE_IMPERATIVE_START_REGEX = new RegExp(
  `(?:^|[.!?]\\s+|\\n\\s*)(?:please\\s+)?(?:${DIRECTIVE_CHANGE_VERBS.replace("support|allow|include|label|solve", "").replace(/\|+$/, "")})\\b`,
  "i",
);

const DIRECTIVE_CHANGE_VERB_REGEX = new RegExp(`\\b(?:${DIRECTIVE_CHANGE_VERBS})\\b`, "i");

const DIRECTIVE_DEFECT_REGEX =
  /\bstill\s+(?:says?|shows?|broken|wrong|not\s+(?:fixed|solved))\b|\bhasn'?t\s+been\s+(?:fully\s+)?(?:solved|fixed)\b|\bnot\s+(?:fully\s+)?(?:solved|fixed)\s+yet\b/i;

const DIRECTIVE_NEGATION_REGEX =
  /\b(?:don'?t|do\s+not|never|no\s+need\s+to|we\s+don'?t\s+need|not\s+going\s+to)\b|\bleave\b.*\bas\s+is\b/i;

const DIRECTIVE_BANTER_REGEX =
  /\bwhat\s+do\s+you\s+think\b|\bthoughts\s+on\b|\broast\b|\brank\b|\bpredict\b|\bwho\s+wins\b|\bgive\s+me\b|\bshow\s+me\s+(?:the\s+|my\s+|our\s+)?(?:summary|record|records|stats|standings|line|odds|schedule)\b/i;

const DIRECTIVE_GAME_TALK_REGEX =
  /\bwe\s+need\s+to\s+(?:win|advance|play|sim|beat)\b|\blet'?s\s+play\b|\bcan\s+we\s+get\s+everyone\s+ready\b|\b(?:advance|sync|ready)\b\s*(?:the\s+week|now|up)?\s*[.!]?$/i;

/* Only real override, deadline, and clock commands are excluded; feature nouns like blitz or newsletter stay eligible. */
const DIRECTIVE_COMMAND_REGEX =
  /\b(?:override\s+(?:the\s+)?(?:current\s+)?(?:week|pause|status|deadline|clock|timer)|(?:show|check)\s+(?:the\s+)?(?:current\s+)?override|clear\s+(?:the\s+)?(?:commissioner\s+)?override|undo\s+(?:the\s+)?(?:last\s+)?override|reset\s+(?:the\s+)?(?:deadline|clock|timer|override)|(?:pause|unpause|resume|extend|hold|freeze|start|restart|push)\s+(?:the\s+)?(?:(?:preseason|advance|current|week)\s+)?(?:deadline|clock|timer)|(?:set|change|move)\s+(?:the\s+)?(?:current\s+)?week\s+to|advance\s+(?:the\s+)?deadline)\b|^(?:please\s+)?(?:advance|sync|ready)(?:\s+(?:the\s+)?(?:week|now|up))?\s*[.!]?$|\bmy\s+coach\s+name\b|\bcall\s+me\b/i;

const DIRECTIVE_BUG_SIGNAL_REGEX =
  /\bbugs?\b|\bbroken\b|\bnot\s+working\b|\berror\b|\bstill\s+says?\b|\bstill\s+shows?\b|\bhasn'?t\s+been\s+(?:fully\s+)?solved\b|\bnot\s+(?:fully\s+)?fixed\b|\bwrong\b/i;

export function normalizeDirectiveText(text: string): string {
  return text
    .replace(/[\u2018\u2019\u02bc]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function hasDirectiveRequest(text: string): boolean {
  return DIRECTIVE_REQUEST_PATTERNS.some((pattern) => {
    pattern.lastIndex = 0;
    return pattern.test(text);
  });
}

function inferDirectiveKind(prompt: string, replyParentText?: string | null): FeedbackKind {
  const normalized = normalizeDirectiveText(prompt);
  if (DIRECTIVE_BUG_SIGNAL_REGEX.test(normalized)) return "bug";
  if (replyParentText && DIRECTIVE_BUG_SIGNAL_REGEX.test(normalizeDirectiveText(replyParentText))) return "bug";
  return "suggestion";
}

function isDirectiveNegated(text: string): boolean {
  /* Only negation that comes before the directive or imperative counts ("don't change", "we don't need to change"). */
  let first = text.length;
  for (const pattern of DIRECTIVE_REQUEST_PATTERNS) {
    pattern.lastIndex = 0;
    const match = pattern.exec(text);
    if (match && match.index < first) first = match.index;
  }
  const imperative = DIRECTIVE_IMPERATIVE_START_REGEX.exec(text);
  if (imperative && imperative.index < first) first = imperative.index;
  const defect = DIRECTIVE_DEFECT_REGEX.exec(text);
  if (first === text.length && defect) first = defect.index;
  const before = text.slice(0, first);
  if (DIRECTIVE_NEGATION_REGEX.test(before)) return true;
  /* A leading negation of the whole message. */
  return /^(?:please\s+)?(?:don'?t|do\s+not|never)\b/i.test(text);
}

/**
 * Detect a natural Commissioner directive (Commissioner only). Input is the mention stripped prompt.
 * Matching uses a normalized copy; the returned content is always the original trimmed prompt.
 */
export function detectCommissionerDirective(prompt: string): boolean {
  const text = normalizeDirectiveText(prompt);
  if (!text) return false;

  /* Exclusions first: overrides and bot commands, banter, game talk, negation. */
  if (DIRECTIVE_COMMAND_REGEX.test(text)) return false;
  if (DIRECTIVE_BANTER_REGEX.test(text)) return false;
  if (DIRECTIVE_GAME_TALK_REGEX.test(text)) return false;
  if (isDirectiveNegated(text)) return false;

  const request = hasDirectiveRequest(text);
  const imperative = DIRECTIVE_IMPERATIVE_START_REGEX.test(text);
  const defect = DIRECTIVE_DEFECT_REGEX.test(text);
  const changeVerb = DIRECTIVE_CHANGE_VERB_REGEX.test(text);

  /* Pure questions without a directive plus change verb stay in chat. */
  if (/\?$/.test(text) && !(request && changeVerb) && !imperative) return false;

  if ((request || imperative) && changeVerb) return true;
  if (defect && (request || changeVerb)) return true;
  return false;
}

export interface DetectFeedbackIntentInput {
  prompt: string;
  attachmentCount?: number;
  isCommissioner: boolean;
  hasReplyParent: boolean;
  replyParentIsOtherUser?: boolean;
  replyParentText?: string | null;
}

export function detectFeedbackIntent(input: DetectFeedbackIntentInput): IntakeIntent {
  const trimmed = input.prompt.trim();
  const prefix = parseFeedbackIntake(trimmed, input.attachmentCount ?? 0);
  if (prefix.matched) {
    return {
      matched: true,
      source: "prefix",
      kind: prefix.kind,
      content: prefix.content,
      truncated: prefix.truncated,
      empty: prefix.empty,
    };
  }

  if (!trimmed) {
    return { matched: false };
  }

  const backlogMatch = findUnnegatedMatch(trimmed, BACKLOG_PHRASE_PATTERNS);
  const approvalMatch = findUnnegatedMatch(trimmed, APPROVAL_PHRASE_PATTERNS);
  const isReplyToOtherUser = input.hasReplyParent && input.replyParentIsOtherUser !== false;

  if (input.isCommissioner) {
    if (backlogMatch || (approvalMatch && isReplyToOtherUser)) {
      return {
        matched: true,
        source: "commissioner_backlog",
        kind: inferKind(trimmed, input.replyParentText),
        content: trimmed,
        approved: true,
      };
    }
    if (detectCommissionerDirective(trimmed)) {
      const capped = Array.from(trimmed);
      const content =
        capped.length > MAX_FEEDBACK_CONTENT_LENGTH
          ? `${capped.slice(0, MAX_FEEDBACK_CONTENT_LENGTH - 1).join("")}…`
          : trimmed;
      return {
        matched: true,
        source: "commissioner_directive",
        kind: inferDirectiveKind(trimmed, input.replyParentText),
        content,
        approved: true,
      };
    }
    return { matched: false };
  }

  /* Non commissioner member: only match backlog phrases when replying to another user or providing request text. */
  if (backlogMatch) {
    const remainder = trimmed
      .replace(backlogMatch[0], " ")
      .replace(/[^a-z0-9]+/gi, " ")
      .trim();
    const hasOwnDescription = remainder.split(/\s+/).filter(Boolean).length >= 3;
    if (isReplyToOtherUser || hasOwnDescription) {
      return {
        matched: true,
        source: "member_backlog",
        kind: inferKind(trimmed, input.replyParentText),
        content: trimmed,
        approved: false,
      };
    }
  }

  return { matched: false };
}
