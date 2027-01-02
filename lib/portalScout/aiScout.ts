import {
  generateNarrativeWithUsage,
  type GenerateNarrativeOptions,
  type GenerateNarrativeWithUsageResult,
} from "@/lib/grok/client";
import { sanitizeNoDashes } from "@/lib/text/noDashes";
import type {
  PortalDataSourceMode,
  PortalDemoKind,
  PortalFitResult,
  PortalProspect,
  PortalScoutAiPick,
  PortalScoutMode,
  PositionNeedSummary,
} from "./types";

export type PortalScoutGrokCaller = (
  prompt: string,
  systemPrompt?: string,
  options?: GenerateNarrativeOptions,
) => Promise<GenerateNarrativeWithUsageResult>;

export const PORTAL_SCOUT_SYSTEM_PROMPT = [
  "You are a college football transfer portal and recruiting scout for a CFB 27 online dynasty.",
  "You receive a coach's roster needs, their chosen strategy slider (0 = Win Now, 100 = Future Upside), and a grounded candidate list.",
  "Rules:",
  "1. Pick up to 5 targets ONLY from the provided candidates array. Never invent players, schools, stats, or ratings.",
  "2. Every pick MUST use the exact prospectKey and exact prospectName from the candidate list.",
  "3. Keep each reason under 28 words, concrete, and grounded in the numbers provided (fit, roster need, NIL value, dev trait, or compatibility).",
  "4. Never use the words 'deal breaker' or 'playing style'. Use plain football wording like 'what he cares about' or 'scheme fit'.",
  "5. Never use double hyphens or em dashes anywhere in your output.",
  '6. Return ONLY valid JSON matching: { "summary": string, "picks": [{ "prospectKey": number, "prospectName": string, "tag": string, "reason": string }] }. No markdown fences.',
].join("\n");

export interface RawAiScoutResponse {
  summary?: unknown;
  picks?: unknown;
}

export interface ValidatedAiScoutOutput {
  summary: string;
  picks: PortalScoutAiPick[];
  rejectedCount: number;
  usedFallback: boolean;
}

function normalizeNameForCheck(raw: string): string {
  return raw.trim().toLowerCase().replace(/s+/g, " ");
}

function extractJsonBlock(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced && fenced[1]) return fenced[1].trim();
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

export function buildDeterministicFallbackPicks(input: {
  candidates: readonly PortalProspect[];
  fitByKey: Readonly<Record<string, PortalFitResult>>;
  mode: PortalScoutMode;
  maxPicks?: number;
}): { summary: string; picks: PortalScoutAiPick[] } {
  const maxPicks = input.maxPicks ?? 5;
  const ranked = [...input.candidates]
    .sort((a, b) => {
      const fa = input.fitByKey[String(a.prospectKey)];
      const fb = input.fitByKey[String(b.prospectKey)];
      return (fb?.valueScore ?? 0) - (fa?.valueScore ?? 0);
    })
    .slice(0, maxPicks);

  const modePhrase =
    input.mode === "win_now"
      ? "immediate impact upgrades"
      : input.mode === "development"
        ? "high-upside young talent"
        : "balanced value and roster fit";

  const picks: PortalScoutAiPick[] = ranked.map((p) => {
    const fit = input.fitByKey[String(p.prospectKey)];
    const parts: string[] = [];
    if (fit) {
      parts.push(`Value ${fit.valueScore} and ${fit.needLabel.toLowerCase()} at ${p.positionGroup}.`);
    }
    if (p.overall) {
      parts.push(`${p.overall} OVR${p.devTrait ? `, ${p.devTrait} dev` : ""}.`);
    } else {
      parts.push(`${p.stars}-star ${p.position} (${p.classLabel}).`);
    }
    if (p.nilBudgetFit === "bargain") {
      parts.push("Bargain NIL value.");
    }
    const tag =
      fit?.compatibility.tier === "great_fit" && p.nilBudgetFit === "bargain"
        ? "Top Value"
        : input.mode === "development" && (p.devTrait === "Elite" || p.devTrait === "Star")
          ? "High Upside"
          : input.mode === "win_now"
            ? "Plug & Play"
            : "Strong Fit";

    return {
      prospectKey: p.prospectKey,
      prospectName: p.name,
      position: p.position,
      stars: p.stars,
      tag,
      reason: sanitizeNoDashes(parts.join(" ")),
    };
  });

  return {
    summary: sanitizeNoDashes(
      `Top ${picks.length} targets ranked for ${modePhrase} based on your depth chart gaps, compatibility, and NIL value.`,
    ),
    picks,
  };
}

export function validateAiScoutOutput(
  rawText: string,
  candidates: readonly PortalProspect[],
  fitByKey: Readonly<Record<string, PortalFitResult>>,
  mode: PortalScoutMode,
  maxPicks = 5,
): ValidatedAiScoutOutput {
  const byKey = new Map<number, PortalProspect>();
  for (const c of candidates) {
    byKey.set(c.prospectKey, c);
  }

  let parsed: RawAiScoutResponse | null = null;
  try {
    parsed = JSON.parse(extractJsonBlock(rawText)) as RawAiScoutResponse;
  } catch {
    const fb = buildDeterministicFallbackPicks({ candidates, fitByKey, mode, maxPicks });
    return { ...fb, rejectedCount: 1, usedFallback: true };
  }

  const rawPicks = Array.isArray(parsed?.picks) ? parsed.picks : [];
  const validPicks: PortalScoutAiPick[] = [];
  const seenKeys = new Set<number>();
  let rejectedCount = 0;

  for (const item of rawPicks) {
    if (!item || typeof item !== "object") {
      rejectedCount += 1;
      continue;
    }
    const obj = item as Record<string, unknown>;
    const key = Number(obj.prospectKey);
    const rawName = typeof obj.prospectName === "string" ? obj.prospectName.trim() : "";
    const rawReason = typeof obj.reason === "string" ? obj.reason.trim() : "";
    const rawTag = typeof obj.tag === "string" ? obj.tag.trim() : "Target";

    if (!Number.isFinite(key) || seenKeys.has(key)) {
      rejectedCount += 1;
      continue;
    }
    const candidate = byKey.get(key);
    if (!candidate) {
      rejectedCount += 1;
      continue;
    }
    if (!rawName || normalizeNameForCheck(rawName) !== normalizeNameForCheck(candidate.name)) {
      rejectedCount += 1;
      continue;
    }
    if (!rawReason) {
      rejectedCount += 1;
      continue;
    }

    const cleanedReason = sanitizeNoDashes(
      rawReason
        .replace(/deal[s-]*breakers?/gi, "priorities")
        .replace(/playing style/gi, "scheme fit"),
    ).slice(0, 220);

    const cleanedTag = sanitizeNoDashes(rawTag).slice(0, 28) || "Target";

    seenKeys.add(key);
    validPicks.push({
      prospectKey: candidate.prospectKey,
      prospectName: candidate.name,
      position: candidate.position,
      stars: candidate.stars,
      tag: cleanedTag,
      reason: cleanedReason,
    });

    if (validPicks.length >= maxPicks) break;
  }

  if (validPicks.length === 0) {
    const fb = buildDeterministicFallbackPicks({ candidates, fitByKey, mode, maxPicks });
    return { ...fb, rejectedCount: Math.max(1, rejectedCount), usedFallback: true };
  }

  const rawSummary = typeof parsed?.summary === "string" ? parsed.summary.trim() : "";
  const summary = rawSummary
    ? sanitizeNoDashes(
        rawSummary
          .replace(/deal[s-]*breakers?/gi, "priorities")
          .replace(/playing style/gi, "scheme fit"),
      ).slice(0, 260)
    : `Top ${validPicks.length} grounded targets for your board.`;

  return {
    summary,
    picks: validPicks,
    rejectedCount,
    usedFallback: false,
  };
}

export async function runPortalAiScout(input: {
  coachDisplayName: string;
  teamName: string;
  mode: PortalScoutMode;
  upsideWeight: number;
  sourceMode: PortalDataSourceMode;
  demoKind?: PortalDemoKind;
  positionNeeds: readonly PositionNeedSummary[];
  candidates: readonly PortalProspect[];
  fitByKey: Readonly<Record<string, PortalFitResult>>;
  maxPicks?: number;
  callGrok?: PortalScoutGrokCaller;
}): Promise<{
  summary: string;
  picks: PortalScoutAiPick[];
  model: string;
  promptTokens: number | null;
  completionTokens: number | null;
  usedFallback: boolean;
}> {
  const maxPicks = input.maxPicks ?? 5;
  const topCandidates = [...input.candidates]
    .sort((a, b) => {
      const fa = input.fitByKey[String(a.prospectKey)];
      const fb = input.fitByKey[String(b.prospectKey)];
      return (fb?.valueScore ?? 0) - (fa?.valueScore ?? 0);
    })
    .slice(0, 25);

  if (topCandidates.length === 0) {
    return {
      summary: "No matching prospects found for the current filters.",
      picks: [],
      model: "deterministic",
      promptTokens: null,
      completionTokens: null,
      usedFallback: true,
    };
  }

  const promptPayload = {
    coach: input.coachDisplayName,
    team: input.teamName,
    strategyMode: input.mode,
    upsideWeight: input.upsideWeight,
    sourceMode: input.sourceMode,
    topRosterNeeds: input.positionNeeds.slice(0, 6).map((n) => ({
      positionGroup: n.positionGroup,
      needLabel: n.needLabel,
      needScore: n.needScore,
      depthGapNote: n.depthGapNote,
    })),
    candidates: topCandidates.map((c) => {
      const fit = input.fitByKey[String(c.prospectKey)];
      return {
        prospectKey: c.prospectKey,
        prospectName: c.name,
        position: c.position,
        archetype: c.archetype,
        stars: c.stars,
        overall: c.overall,
        classLabel: c.classLabel,
        yearsOfEligibility: c.yearsOfEligibility,
        devTrait: c.devTrait,
        transferFrom: c.transferFrom,
        stage: c.stage,
        desiredNil: c.desiredNil,
        expectedNil: c.expectedNil,
        nilBudgetFit: c.nilBudgetFitLabel,
        valueScore: fit?.valueScore ?? null,
        fitScore: fit?.fitScore ?? null,
        opportunityScore: fit?.opportunityScore ?? null,
        compatibility: fit?.compatibility.badgeLabel ?? null,
        priority: fit?.compatibility.plainLabel ?? null,
        otherMemberCoachesInRace: c.memberSchoolsInRace.map((m) => m.coachName),
      };
    }),
  };

  const caller = input.callGrok ?? ((prompt, systemPrompt, options) => generateNarrativeWithUsage({ feature: "portal_scout" }, prompt, systemPrompt, options));
  const simulated = input.demoKind === "simulated_real";
  const outgoingPayload = simulated
    ? {
        ...promptPayload,
        candidates: promptPayload.candidates.map((candidate) =>
          Object.fromEntries(
            Object.entries(candidate).filter(([key, value]) => {
              if (key === "stars") return typeof value === "number" && value > 0;
              if (key === "yearsOfEligibility") return Boolean(candidate.classLabel);
              if (value === null || value === undefined || value === "") return false;
              if (Array.isArray(value) && value.length === 0) return false;
              return true;
            }),
          ),
        ),
      }
    : promptPayload;
  const systemPrompt = simulated
    ? [
        PORTAL_SCOUT_SYSTEM_PROMPT,
        "These are real players from our league placed in a simulated portal. Use only the ratings and facts given. Don't guess hometowns, stars or recruiting history.",
      ].join("\n")
    : PORTAL_SCOUT_SYSTEM_PROMPT;

  try {
    const grokRes = await caller(
      JSON.stringify(outgoingPayload),
      systemPrompt,
      { temperature: 0.35, timeoutMs: 30_000 },
    );
    const validated = validateAiScoutOutput(
      grokRes.content,
      topCandidates,
      input.fitByKey,
      input.mode,
      maxPicks,
    );
    return {
      summary: validated.summary,
      picks: validated.picks,
      model: validated.usedFallback ? "deterministic-fallback" : grokRes.model,
      promptTokens: grokRes.promptTokens,
      completionTokens: grokRes.completionTokens,
      usedFallback: validated.usedFallback,
    };
  } catch {
    const fb = buildDeterministicFallbackPicks({
      candidates: topCandidates,
      fitByKey: input.fitByKey,
      mode: input.mode,
      maxPicks,
    });
    return {
      summary: fb.summary,
      picks: fb.picks,
      model: "deterministic-fallback",
      promptTokens: null,
      completionTokens: null,
      usedFallback: true,
    };
  }
}
