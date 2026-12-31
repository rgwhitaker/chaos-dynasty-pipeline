import { stripCodeFences } from "../scriptValidate";
import type { BlitzScript } from "../types";
import type { FactCheckIssue } from "./types";

export interface AppliedFix {
  turnIndex: number;
  quote: string;
  replacement: string;
}

export interface RemovedSentence {
  turnIndex: number;
  quote: string;
}

function countOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  let count = 0;
  let pos = 0;
  while (true) {
    const idx = haystack.indexOf(needle, pos);
    if (idx === -1) break;
    count += 1;
    pos = idx + needle.length;
  }
  return count;
}

export function applyTargetedFixes(
  script: BlitzScript,
  issues: readonly FactCheckIssue[],
): {
  script: BlitzScript;
  applied: AppliedFix[];
  remaining: FactCheckIssue[];
} {
  const turns = script.turns.map((t) => ({ ...t }));
  const applied: AppliedFix[] = [];
  const remaining: FactCheckIssue[] = [];

  let title = script.title;
  let summary = script.summary;
  for (const issue of issues) {
    const field = issue.turnIndex === turns.length ? "title" : issue.turnIndex === turns.length + 1 ? "summary" : null;
    if (field) {
      const value = field === "title" ? title : summary;
      if (issue.suggestedFix && issue.quote && typeof value === "string" && countOccurrences(value, issue.quote) === 1) {
        const replacement = value.replace(issue.quote, () => issue.suggestedFix as string);
        if (field === "title") title = replacement;
        else summary = replacement;
        applied.push({ turnIndex: issue.turnIndex, quote: issue.quote, replacement: issue.suggestedFix });
      } else {
        remaining.push(issue);
      }
      continue;
    }
    if (!issue.suggestedFix || !issue.quote || issue.turnIndex < 0 || issue.turnIndex >= turns.length) {
      remaining.push(issue);
      continue;
    }
    const turn = turns[issue.turnIndex];
    if (countOccurrences(turn.text, issue.quote) !== 1) {
      remaining.push(issue);
      continue;
    }
    turn.text = turn.text.replace(issue.quote, issue.suggestedFix);
    applied.push({
      turnIndex: issue.turnIndex,
      quote: issue.quote,
      replacement: issue.suggestedFix,
    });
  }

  return {
    script: { ...script, title, summary, turns },
    applied,
    remaining,
  };
}

export function applyLineRewriteResult(
  script: BlitzScript,
  rawRewriteJson: string,
  allowedTurnIndexes: ReadonlySet<number>,
): {
  ok: boolean;
  script: BlitzScript;
  updatedIndexes: number[];
  rejectedIndexes: number[];
  error?: string;
} {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(stripCodeFences(rawRewriteJson)) as Record<string, unknown>;
  } catch (err) {
    return {
      ok: false,
      script,
      updatedIndexes: [],
      rejectedIndexes: [],
      error: err instanceof Error ? err.message : "Invalid rewrite JSON",
    };
  }

  const updates = Array.isArray(parsed.updates) ? parsed.updates : null;
  if (!updates) {
    return {
      ok: false,
      script,
      updatedIndexes: [],
      rejectedIndexes: [],
      error: "Rewrite JSON missing updates array",
    };
  }

  const turns = script.turns.map((t) => ({ ...t }));
  const updatedIndexes: number[] = [];
  const rejectedIndexes: number[] = [];

  for (const item of updates) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const idx = Number(r.turnIndex);
    const text = typeof r.text === "string" ? r.text.trim() : "";
    if (!Number.isInteger(idx) || idx < 0 || idx >= turns.length || !text) {
      continue;
    }
    if (!allowedTurnIndexes.has(idx)) {
      rejectedIndexes.push(idx);
      continue;
    }
    turns[idx] = { ...turns[idx], text };
    updatedIndexes.push(idx);
  }

  return {
    ok: updatedIndexes.length > 0 && rejectedIndexes.length === 0,
    script: { ...script, turns },
    updatedIndexes,
    rejectedIndexes,
    error: rejectedIndexes.length > 0 ? "Rewrite attempted to modify unflagged turns" : undefined,
  };
}

function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

const DANGLING_START_RE = /^(?:that|those|these|it|they|he|she|this|which|and|but|so)\b/i;

export function removeOffendingSentences(
  script: BlitzScript,
  issues: readonly FactCheckIssue[],
): {
  script: BlitzScript;
  removed: RemovedSentence[];
  unremovable: FactCheckIssue[];
} {
  const turns = script.turns.map((t) => ({ ...t }));
  const removed: RemovedSentence[] = [];
  const unremovable: FactCheckIssue[] = [];

  for (const issue of issues) {
    if (issue.severity !== "hard" || !issue.removable || !issue.quote) {
      unremovable.push(issue);
      continue;
    }
    const turn = turns[issue.turnIndex];
    if (!turn) {
      unremovable.push(issue);
      continue;
    }

    const sentences = splitSentences(turn.text);
    const matchingIndexes = sentences
      .map((s, idx) => (s.includes(issue.quote) ? idx : -1))
      .filter((idx) => idx >= 0);

    if (matchingIndexes.length !== 1) {
      unremovable.push(issue);
      continue;
    }

    const removeIdx = matchingIndexes[0];
    const remainingSentences = sentences.filter((_, idx) => idx !== removeIdx);
    if (remainingSentences.length === 0) {
      unremovable.push(issue);
      continue;
    }

    const nextSentence = remainingSentences[removeIdx];
    if (nextSentence && DANGLING_START_RE.test(nextSentence)) {
      unremovable.push(issue);
      continue;
    }

    const candidateText = remainingSentences.join(" ").trim();
    if (candidateText.length < 12) {
      unremovable.push(issue);
      continue;
    }

    turn.text = candidateText;
    removed.push({ turnIndex: issue.turnIndex, quote: issue.quote });
  }

  return {
    script: { ...script, turns },
    removed,
    unremovable,
  };
}
