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
