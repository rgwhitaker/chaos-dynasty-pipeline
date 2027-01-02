import { stripCodeFences } from "../scriptValidate";
import { extractDeterministicClaims } from "./claims";
import { buildNameWhitelist, HOST_NAMES, COACH_NAMES } from "./nameWhitelist";
import type { BlitzScript } from "../types";
import type { V2ModelClient } from "./modelClient";
import type {
  BlitzV2Topic,
  FactCheckClaim,
  FactCheckIssue,
  FactCheckResult,
  FactSheet,
} from "./types";

const VALID_SEVERITIES = new Set(["hard", "soft"]);
const VALID_KINDS = new Set([
  "unverified_stat",
  "unverified_name",
  "wrong_result",
  "invented_play",
  "safety",
  "format",
  "other",
]);
const VALID_VERDICTS = new Set(["pass", "fix", "fail"]);

export function buildFactCheckPrompts(
  sheet: FactSheet,
  script: BlitzScript,
  topics: readonly BlitzV2Topic[],
): { system: string; user: string } {
  const system = [
    "You are the strict fact checker for The Chaos Blitz Room.",
    "The entries marked title and summary are the episode title and summary. Check them with the same rules as the spoken turns and include their claims.",
    "Check every number, stat, player name, coach name, team name, score, record, ranking, betting line, and week label in the script against the fact sheet JSON.",
    "List EVERY factual claim in the claims array, including numbers spoken as words (forty five means 45, two eighty four means 284). A script that mentions scores, stats, records, or names must never return an empty claims array.",
    "The hosts are allowed names: " + HOST_NAMES.join(", ") + ". Coaches are allowed names: " + COACH_NAMES.join(", ") + ". Team names and the possessive form Coach's Team (for example Derek's Georgia, Kevin's Ohio State) are allowed. Do not flag those names merely for being missing from the fact sheet. Every player name must still match the roster or the box score.",
    "Numbers written as spoken words are fine and must be compared by value. Player names may be the full name, the last name, or first plus last.",
    "Flag specific plays described as fact (there is no play by play). Opinions, jokes, and predictions about why a game went a certain way are fine and are NOT factual claims.",
    "Flag safety issues: slurs, defamation, or fake quotes attributed to real people.",
    "Stat or Fiction exception: inside topic bit:stat_or_fiction ONLY, the single fake line designated in bits.selected (stat_or_fiction) is allowed if and only if the segment explicitly reveals it is fake before the bit ends. If it is not revealed, flag it as a hard issue.",
    "Return a single JSON object with keys:",
    "  verdict: 'pass' | 'fix' | 'fail'",
    "  issues: [{ turnIndex: number, severity: 'hard' | 'soft', kind: 'unverified_stat' | 'unverified_name' | 'wrong_result' | 'invented_play' | 'safety' | 'format' | 'other', quote: string, problem: string, suggestedFix: string | null, removable: boolean }]",
    "  claims: [{ turnIndex: number, quote: string, kind: 'stat' | 'name' | 'result', verified: boolean, factRef: string | null }]",
    "For every issue, quote MUST be an exact substring from that turn's text, and suggestedFix must be grounded strictly in the fact sheet (or null if none).",
    "Never use double hyphens, em dashes, or en dashes in suggestedFix or problem text.",
  ].join("\n");

  const indexedTurns = script.turns.map((t, idx) => ({
    turnIndex: idx,
    speaker: t.speaker,
    segment: t.segment,
    topic: topics[idx] ?? "other",
    text: t.text,
  }));

  const checkedTurns = [
    ...indexedTurns,
    { turnIndex: script.turns.length, speaker: "episode", segment: "title", topic: "title", text: script.title ?? "" },
    { turnIndex: script.turns.length + 1, speaker: "episode", segment: "summary", topic: "summary", text: script.summary ?? "" },
  ];

  const user = [
    "Script turns:",
    JSON.stringify(checkedTurns, null, 2),
    "",
    "Fact sheet JSON:",
    JSON.stringify(sheet),
  ].join("\n");

  return { system, user };
}

export function parseFactCheckOutput(raw: string, turnCount: number): {
  ok: boolean;
  verdict: "pass" | "fix" | "fail";
  issues: FactCheckIssue[];
  claims: FactCheckClaim[];
  parseError?: string;
} {
  try {
    const parsed = JSON.parse(stripCodeFences(raw)) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") {
      return { ok: false, verdict: "fail", issues: [], claims: [], parseError: "Not a JSON object" };
    }
    const verdictRaw = String(parsed.verdict ?? "");
    if (!VALID_VERDICTS.has(verdictRaw)) {
      return { ok: false, verdict: "fail", issues: [], claims: [], parseError: "Invalid verdict: " + verdictRaw };
    }
    if (!Array.isArray(parsed.issues) || !Array.isArray(parsed.claims)) {
      return { ok: false, verdict: "fail", issues: [], claims: [], parseError: "Missing issues or claims arrays" };
    }

    const issues: FactCheckIssue[] = [];
    for (const item of parsed.issues) {
      if (!item || typeof item !== "object") {
        return { ok: false, verdict: "fail", issues: [], claims: [], parseError: "Malformed issue item" };
      }
      const r = item as Record<string, unknown>;
      const turnIndex = Number(r.turnIndex);
      if (!Number.isInteger(turnIndex) || turnIndex < 0 || turnIndex >= turnCount) {
        return { ok: false, verdict: "fail", issues: [], claims: [], parseError: "Invalid turnIndex: " + String(r.turnIndex) };
      }
      const severity = String(r.severity ?? "");
      const kind = String(r.kind ?? "");
      if (!VALID_SEVERITIES.has(severity) || !VALID_KINDS.has(kind)) {
        return { ok: false, verdict: "fail", issues: [], claims: [], parseError: "Invalid severity or kind" };
      }
      if (typeof r.quote !== "string" || typeof r.problem !== "string") {
        return { ok: false, verdict: "fail", issues: [], claims: [], parseError: "Missing quote or problem" };
      }
      issues.push({
        turnIndex,
        severity: severity as FactCheckIssue["severity"],
        kind: kind as FactCheckIssue["kind"],
        quote: r.quote,
        problem: r.problem,
        suggestedFix: typeof r.suggestedFix === "string" ? r.suggestedFix : null,
        removable: Boolean(r.removable),
      });
    }

    const claims: FactCheckClaim[] = [];
    for (const item of parsed.claims) {
      if (!item || typeof item !== "object") continue;
      const r = item as Record<string, unknown>;
      const turnIndex = Number(r.turnIndex);
      const kind = r.kind === "stat" || r.kind === "name" || r.kind === "result" ? r.kind : "stat";
      if (Number.isInteger(turnIndex) && turnIndex >= 0 && turnIndex < turnCount && typeof r.quote === "string") {
        claims.push({
          turnIndex,
          quote: r.quote,
          kind,
          verified: Boolean(r.verified),
          factRef: typeof r.factRef === "string" ? r.factRef : null,
        });
      }
    }

    return {
      ok: true,
      verdict: verdictRaw as "pass" | "fix" | "fail",
      issues,
      claims,
    };
  } catch (err) {
    return {
      ok: false,
      verdict: "fail",
      issues: [],
      claims: [],
      parseError: err instanceof Error ? err.message : "Failed to parse fact check JSON",
    };
  }
}

export async function runFactCheck(
  input: {
    sheet: FactSheet;
    script: BlitzScript;
    topics: readonly BlitzV2Topic[];
    model: string;
    reasoningEffort: string;
  },
  client: V2ModelClient,
): Promise<FactCheckResult> {
  const { system, user } = buildFactCheckPrompts(input.sheet, input.script, input.topics);
  const response = await client.complete({
      usage: { feature: "blitz_factfix" },
    purpose: "fact_check",
    model: input.model,
    system,
    user,
    temperature: 0,
    reasoningEffort: input.reasoningEffort,
    timeoutMs: 90_000,
    responseFormatJson: true,
  });

  if (!response.call.ok) {
    return {
      verdict: "fail",
      issues: [],
      claims: [],
      call: response.call,
      parseError: response.call.errorMessage ?? "Fact check model call failed",
    };
  }

  const turnCount = input.script.turns.length;
  const parsed = parseFactCheckOutput(response.content, turnCount + 2);
  const det = extractDeterministicClaims(
    {
      ...input.script,
      turns: [
        ...input.script.turns,
        { speaker: "moe", text: input.script.title ?? "" },
        { speaker: "moe", text: input.script.summary ?? "" },
      ],
    },
    [
      ...input.script.turns.map((_, idx) => input.topics[idx] ?? "other"),
      "other",
      "other",
    ],
    input.sheet,
  );
  // Titles are often written in title case. The model fact checker reviews title names.
  det.issues = det.issues.filter((i) => !(i.turnIndex === turnCount && i.kind === "unverified_name"));
  const whitelist = buildNameWhitelist(input.sheet);
  const issues = parsed.issues.filter(
    (i) => !(i.kind === "unverified_name" && whitelist.isWhitelisted(String(i.quote))),
  );
  for (const d of det.issues) {
    const dup = issues.some((i) => i.turnIndex === d.turnIndex && i.kind === d.kind && String(i.quote).includes(d.quote));
    if (!dup) issues.push(d);
  }
  const claims = parsed.claims.map((c) =>
    !c.verified && c.kind === "name" && whitelist.isWhitelisted(String(c.quote))
      ? { ...c, verified: true, factRef: "name whitelist" }
      : c,
  );
  for (const c of det.claims) {
    const dup = claims.some((m) => m.turnIndex === c.turnIndex && m.kind === c.kind && String(m.quote).includes(c.quote));
    if (!dup) claims.push(c);
  }
  const hard = issues.some((i) => i.severity === "hard");
  const onlyWhitelistedNames =
    parsed.issues.length > 0 &&
    parsed.issues.every((i) => i.kind === "unverified_name" && whitelist.isWhitelisted(String(i.quote))) &&
    issues.length === 0;
  let verdict: FactCheckResult["verdict"];
  if (!parsed.ok || parsed.verdict === "fail") {
    verdict = "fail";
  } else if (hard) {
    verdict = "fix";
  } else if (parsed.verdict === "fix" && onlyWhitelistedNames) {
    verdict = "pass";
  } else {
    verdict = parsed.verdict;
  }
  return {
    verdict,
    issues,
    claims,
    call: response.call,
    parseError: parsed.parseError,
    modelClaimsCount: parsed.claims.length,
  };
}
