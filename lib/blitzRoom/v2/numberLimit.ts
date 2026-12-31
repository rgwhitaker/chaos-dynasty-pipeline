import { stripCodeFences } from "../scriptValidate";
import { findDisallowedSpeechTags } from "../speechTags";
import type { BlitzScript, BlitzScriptTurn } from "../types";
import { hasAnyDisallowedDash } from "./checks";
import { runFactCheck } from "./factCheck";
import type { V2ModelClient } from "./modelClient";
import { extractNumbersNormalized } from "./spokenNumbers";
import type { BlitzV2Topic, FactCheckResult, FactSheet, ModelCallLog } from "./types";
import { writeScript, type WriterMaterial } from "./writer";

/** Same count as the numbers per turn metric: week labels are not counted. */
export function countTurnNumbers(text: string): number {
  return extractNumbersNormalized(text.replace(/\bweek\s+(?:\d+|[a-z]+)\b/gi, " ")).length;
}

export function findDenseTurns(script: BlitzScript): number[] {
  const out: number[] = [];
  script.turns.forEach((t, i) => {
    if (t.segment !== "disclosure" && countTurnNumbers(t.text) > 2) out.push(i);
  });
  return out;
}

/** Split one line into two by the same speaker, keeping every word and every number. */
export function splitDenseTurn(turn: BlitzScriptTurn): BlitzScriptTurn[] {
  const words = turn.text.trim().split(/\s+/);
  if (words.length < 2) return [turn];
  let best: { index: number; score: number } | null = null;
  for (let i = 1; i < words.length; i += 1) {
    const left = words.slice(0, i).join(" ");
    const right = words.slice(i).join(" ");
    if ((left.match(/\[/g) ?? []).length > (left.match(/\]/g) ?? []).length) continue;
    const l = countTurnNumbers(left);
    const r = countTurnNumbers(right);
    const excess = Math.max(0, l - 2) + Math.max(0, r - 2);
    let boundary = 30;
    if (/[.!?]["')\]]?$/.test(words[i - 1])) boundary = 0;
    else if (/[,;:]$/.test(words[i - 1])) boundary = 4;
    else if (/^(?:and|but|while|so|then)$/i.test(words[i])) boundary = 8;
    const score = excess * 100 + Math.abs(l - r) * 6 + boundary + Math.abs(words.length / 2 - i) * 0.2;
    if (!best || score < best.score) best = { index: i, score };
  }
  if (!best) return [turn];
  const first: BlitzScriptTurn = { ...turn, text: words.slice(0, best.index).join(" ") };
  delete first.pause_after_ms;
  const second: BlitzScriptTurn = { ...turn, text: words.slice(best.index).join(" ") };
  return [first, second];
}

function parseRewrites(raw: string): Map<number, string> {
  const out = new Map<number, string>();
  const cleaned = stripCodeFences(raw ?? "").trim();
  if (cleaned.startsWith("{")) {
    try {
      const obj = JSON.parse(cleaned) as { updates?: Array<{ turnIndex?: number; text?: string }> };
      for (const u of obj.updates ?? []) {
        if (Number.isInteger(u.turnIndex) && typeof u.text === "string" && u.text.trim()) out.set(u.turnIndex as number, u.text.trim());
      }
    } catch {
      // Treat unusable output as a failed rewrite; the original line is split instead.
    }
    return out;
  }
  for (const line of cleaned.split(/\r?\n/)) {
    const m = line.trim().match(/^(\d+)\s*\|\s*(MOE|ICE|VINNY|DEV|BIG MOE)\s*:\s*(.+)$/i);
    if (m) out.set(Number(m[1]), m[3].trim());
  }
  return out;
}

export interface NumberLimitResult {
  script: BlitzScript;
  topics: BlitzV2Topic[];
  calls: ModelCallLog[];
  changedIndexes: number[];
  splitIndexes: number[];
  // Original index to the first resulting index.
  indexMap: number[];
}

export async function limitNumbersPerTurn(
  input: {
    script: BlitzScript;
    topics: BlitzV2Topic[];
    brief: string;
    sheet: FactSheet;
    material?: WriterMaterial;
    mode: "week" | "showcase";
    model: string;
    reasoningEffort: string;
    canAffordRewrite?: () => boolean;
  },
  client: V2ModelClient,
): Promise<NumberLimitResult> {
  const dense = findDenseTurns(input.script);
  const calls: ModelCallLog[] = [];
  let rewrites = new Map<number, string>();
  if (dense.length > 0 && (!input.canAffordRewrite || input.canAffordRewrite())) {
    const res = await writeScript(
      {
        brief: input.brief,
        sheet: input.sheet,
        material: input.material,
        mode: input.mode,
        model: input.model,
        reasoningEffort: input.reasoningEffort,
        rewriteOf: {
          script: input.script,
          topics: input.topics,
          issues: dense.map((turnIndex) => ({
            turnIndex,
            severity: "soft" as const,
            kind: "format" as const,
            quote: input.script.turns[turnIndex].text,
            problem: "This turn has " + countTurnNumbers(input.script.turns[turnIndex].text) + " numbers. Rewrite it in the same conversational voice with at most 2 numbers.",
            suggestedFix: null,
            removable: false,
          })),
        },
      },
      client,
    );
    calls.push(res.call);
    if (res.call.ok && res.raw) rewrites = parseRewrites(res.raw);
  }

  const turns: BlitzScriptTurn[] = [];
  const topics: BlitzV2Topic[] = [];
  const changedIndexes: number[] = [];
  const splitIndexes: number[] = [];
  const indexMap: number[] = [];
  const denseSet = new Set(dense);
  input.script.turns.forEach((turn, i) => {
    indexMap.push(turns.length);
    let result: BlitzScriptTurn[] = [turn];
    if (denseSet.has(i)) {
      const rewritten = rewrites.get(i);
      const valid = rewritten && !hasAnyDisallowedDash(rewritten) && findDisallowedSpeechTags(rewritten).length === 0;
      const candidate = valid ? { ...turn, text: rewritten } : { ...turn };
      if (countTurnNumbers(candidate.text) > 2) {
        result = splitDenseTurn(candidate);
        if (result.length > 1) splitIndexes.push(turns.length);
      } else {
        result = [candidate];
      }
    }
    result.forEach((t) => {
      if (denseSet.has(i)) changedIndexes.push(turns.length);
      turns.push(t);
      topics.push(input.topics[i] ?? "other");
    });
  });
  return { script: { ...input.script, turns }, topics, calls, changedIndexes, splitIndexes, indexMap };
}

/** Fact check only the rewritten or split lines, and merge with the earlier results for unchanged lines. */
export async function recheckNumberLimitedTurns(
  result: NumberLimitResult,
  previous: { claims: FactCheckResult["claims"]; issues: FactCheckResult["issues"] },
  input: { sheet: FactSheet; model: string; reasoningEffort: string },
  client: V2ModelClient,
): Promise<{ result: FactCheckResult; all: Pick<FactCheckResult, "claims" | "issues"> }> {
  const changed = new Set(result.changedIndexes);
  const subset: BlitzScript = {
    ...result.script,
    turns: result.changedIndexes.map((i) => result.script.turns[i]),
  };
  const fc = await runFactCheck(
    {
      sheet: input.sheet,
      script: subset,
      topics: result.changedIndexes.map((i) => result.topics[i] ?? "other"),
      model: input.model,
      reasoningEffort: input.reasoningEffort,
    },
    client,
  );
  const mapIndex = (idx: number): number =>
    idx >= result.changedIndexes.length
      ? result.script.turns.length + (idx - result.changedIndexes.length)
      : result.changedIndexes[idx] ?? idx;
  const mapped: FactCheckResult = {
    ...fc,
    issues: fc.issues.map((i) => ({ ...i, turnIndex: mapIndex(i.turnIndex) })),
    claims: fc.claims.map((c) => ({ ...c, turnIndex: mapIndex(c.turnIndex) })),
  };
  const keep = <T extends { turnIndex: number }>(items: T[]): T[] =>
    items
      .filter((x) => result.indexMap[x.turnIndex] !== undefined && !changed.has(result.indexMap[x.turnIndex]))
      .map((x) => ({ ...x, turnIndex: result.indexMap[x.turnIndex] }));
  return {
    result: mapped,
    all: {
      claims: [...keep(previous.claims), ...mapped.claims].sort((a, b) => a.turnIndex - b.turnIndex),
      issues: [...keep(previous.issues), ...mapped.issues].sort((a, b) => a.turnIndex - b.turnIndex),
    },
  };
}
