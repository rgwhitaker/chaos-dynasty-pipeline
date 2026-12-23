import { ANTI_SLOP_PHRASES, formatCharacterBibleForPrompt } from "./characterBible";
import { appendDisclosureTurn } from "./disclosure";
import { runDeterministicQualityGate } from "./qualityGate";
import { stripCodeFences } from "./scriptValidate";
import type {
  BlitzEpisodePacket,
  BlitzScript,
  BlitzSpeaker,
  QualityGateAttemptRecord,
  QualityGateFailure,
  QualityGateReport,
} from "./types";

export interface CriticResponse {
  passed: boolean;
  toneFidelity: Array<{ speaker?: BlitzSpeaker; turnIndex?: number; issue: string }>;
  banterQuality: Array<{ turnIndex?: number; issue: string }>;
  callbackAccuracy: Array<{ turnIndex?: number; issue: string }>;
}

export function buildContinuityCriticPrompt(
  script: BlitzScript,
  packet: BlitzEpisodePacket,
): { systemPrompt: string; userPrompt: string } {
  const systemPrompt = [
    "You are an independent audio show continuity and character critic for The Chaos Blitz Room.",
    "You DO NOT edit or rewrite the script. You only evaluate it and return strict JSON.",
    "Check:",
    "1. Character bible tone fidelity for all 4 hosts (moe, ice, vinny, dev).",
    "2. Natural banter, rhythm, and realistic interruptions rather than polite turn-taking monologues.",
    "",
    "Banter rubric (check 2):",
    "This script is turn based stitched TTS JSON. Each turn is voiced separately and joined in order, so simultaneous overlapping audio cannot exist in this format.",
    "Judge banter on: varied turn order that is not a rigid round robin of moe, ice, vinny, dev in a fixed loop; short 2 to 6 word cut ins, reactions, and pile ons; direct host to host pushback, ideally using each other's names; and conversational rhythm with real two host back and forth exchanges.",
    "Never fail a script solely for being turn based sequential JSON or for lacking simultaneous overlapping audio. Only flag banter when the turn order is rigid and repetitive, turns read as polite sequential monologues with no short cut ins or reactions, or hosts never push back on each other directly.",
    "All other checks stay strict: character voice and tone fidelity, anti-slop, and callback continuity.",
    "3. Callback accuracy against injected prior episode memory and Vinny's betting ledger.",
    "",
    "[CHARACTER BIBLE]",
    formatCharacterBibleForPrompt(),
    "",
    "[ANTI-SLOP BLACKLIST]",
    ANTI_SLOP_PHRASES.join(", "),
    "",
    'Return ONLY JSON: {"passed": boolean, "toneFidelity": [{"speaker"?: "moe"|"ice"|"vinny"|"dev", "turnIndex"?: number, "issue": string}], "banterQuality": [{"turnIndex"?: number, "issue": string}], "callbackAccuracy": [{"turnIndex"?: number, "issue": string}]}',
  ].join("\n");

  const userPrompt = [
    "Evaluate this script against the packet and memory.",
    "Packet memory:",
    JSON.stringify(packet.memory),
    "Vinny board:",
    JSON.stringify(packet.vinny),
    "Script:",
    JSON.stringify(script),
  ].join("\n");

  return { systemPrompt, userPrompt };
}

export function parseCriticResponse(raw: string): CriticResponse | null {
  try {
    const cleaned = stripCodeFences(raw);
    const parsed = JSON.parse(cleaned) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || typeof parsed.passed !== "boolean") {
      return null;
    }
    const readList = (val: unknown) => (Array.isArray(val) ? val : []);
    const toneFidelity = readList(parsed.toneFidelity)
      .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object" && typeof (x as Record<string, unknown>).issue === "string"))
      .map((x) => ({
        speaker: x.speaker as BlitzSpeaker | undefined,
        turnIndex: typeof x.turnIndex === "number" ? x.turnIndex : undefined,
        issue: String(x.issue),
      }));
    const banterQuality = readList(parsed.banterQuality)
      .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object" && typeof (x as Record<string, unknown>).issue === "string"))
      .map((x) => ({
        turnIndex: typeof x.turnIndex === "number" ? x.turnIndex : undefined,
        issue: String(x.issue),
      }));
    const callbackAccuracy = readList(parsed.callbackAccuracy)
      .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object" && typeof (x as Record<string, unknown>).issue === "string"))
      .map((x) => ({
        turnIndex: typeof x.turnIndex === "number" ? x.turnIndex : undefined,
        issue: String(x.issue),
      }));

    return {
      passed: parsed.passed && toneFidelity.length === 0 && banterQuality.length === 0 && callbackAccuracy.length === 0,
      toneFidelity,
      banterQuality,
      callbackAccuracy,
    };
  } catch {
    return null;
  }
}

export type CriticCallFn = (input: {
  systemPrompt: string;
  userPrompt: string;
}) => Promise<string>;

export async function runContinuityCriticGate(
  script: BlitzScript,
  packet: BlitzEpisodePacket,
  callCritic: CriticCallFn,
): Promise<{ passed: boolean; failures: QualityGateFailure[] }> {
  const prompt = buildContinuityCriticPrompt(script, packet);

  for (let tryNum = 0; tryNum < 2; tryNum += 1) {
    try {
      const raw = await callCritic(prompt);
      const parsed = parseCriticResponse(raw);
      if (!parsed) continue;
      if (parsed.passed) {
        return { passed: true, failures: [] };
      }
      const failures: QualityGateFailure[] = [
        ...parsed.toneFidelity.map((f) => ({
          code: "critic_tone_fidelity",
          stage: "stage_b" as const,
          speaker: f.speaker,
          turnIndex: f.turnIndex,
          detail: f.issue,
        })),
        ...parsed.banterQuality.map((f) => ({
          code: "critic_banter_quality",
          stage: "stage_b" as const,
          turnIndex: f.turnIndex,
          detail: f.issue,
        })),
        ...parsed.callbackAccuracy.map((f) => ({
          code: "critic_callback_accuracy",
          stage: "stage_b" as const,
          turnIndex: f.turnIndex,
          detail: f.issue,
        })),
      ];
      return {
        passed: false,
        failures: failures.length > 0
          ? failures
          : [{ code: "critic_rejected", stage: "stage_b", detail: "Stage B critic marked script as failed." }],
      };
    } catch {
      // Retry once on malformed or transient critic failure
    }
  }

  return {
    passed: false,
    failures: [
      {
        code: "critic_unavailable",
        stage: "stage_b",
        detail: "Stage B continuity critic returned malformed JSON twice or was unavailable.",
      },
    ],
  };
}

export const MAX_QUALITY_GATE_ATTEMPTS = 3;

export async function runScriptWithQualityGate(options: {
  packet: BlitzEpisodePacket;
  generateScript: (
    attempt: number,
    priorFailures: readonly QualityGateFailure[],
    previousScript: BlitzScript | null,
  ) => Promise<BlitzScript | null>;
  callCritic?: CriticCallFn | null;
  hasIntro?: boolean;
  maxAttempts?: number;
}): Promise<{
  passed: boolean;
  script: BlitzScript | null;
  report: QualityGateReport;
}> {
  const maxAttempts = options.maxAttempts ?? MAX_QUALITY_GATE_ATTEMPTS;
  const attempts: QualityGateAttemptRecord[] = [];
  let priorFailures: QualityGateFailure[] = [];
  let lastScript: BlitzScript | null = null;
  let previousScript: BlitzScript | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const raw = await options.generateScript(attempt, priorFailures, previousScript);
    if (!raw) {
      const fail: QualityGateFailure = {
        code: "script_parse_failed",
        stage: "stage_a",
        detail: "Script generator returned unparseable JSON.",
      };
      attempts.push({
        attempt,
        script: null,
        stageAPassed: false,
        stageBPassed: null,
        failures: [fail],
      });
      priorFailures = [fail];
      continue;
    }

    const withDisclosure = appendDisclosureTurn(raw);
    const stageA = runDeterministicQualityGate(withDisclosure, options.packet, {
      hasIntro: options.hasIntro,
    });
    lastScript = stageA.script;

    if (!stageA.passed) {
      attempts.push({
        attempt,
        script: stageA.script,
        stageAPassed: false,
        stageBPassed: null,
        failures: stageA.failures,
      });
      priorFailures = stageA.failures;
      previousScript = stageA.script;
      continue;
    }

    if (!options.callCritic) {
      attempts.push({
        attempt,
        script: stageA.script,
        stageAPassed: true,
        stageBPassed: true,
        failures: [],
      });
      return {
        passed: true,
        script: stageA.script,
        report: { passed: true, attempts },
      };
    }

    const stageB = await runContinuityCriticGate(stageA.script, options.packet, options.callCritic);
    attempts.push({
      attempt,
      script: stageA.script,
      stageAPassed: true,
      stageBPassed: stageB.passed,
      failures: stageB.failures,
    });

    if (stageB.passed) {
      return {
        passed: true,
        script: stageA.script,
        report: { passed: true, attempts },
      };
    }

    priorFailures = stageB.failures;
    previousScript = stageA.script;
  }

  return {
    passed: false,
    script: lastScript,
    report: { passed: false, attempts },
  };
}
