/**
 * Single pricing table for AI and voice usage. Prices checked January 2, 2027.
 * Token prices are USD per million tokens.
 */

export const PRICING_VERSION = "2027-01-02";

export interface TokenRates {
  input: number;
  cached: number;
  output: number;
}

const LONG_CONTEXT_THRESHOLD = 200_000;

const TEXT_RATES: ReadonlyArray<{ models: readonly string[]; rates: TokenRates }> = [
  { models: ["grok-4.7", "grok-4.7-latest"], rates: { input: 2.0, cached: 0.5, output: 6.0 } },
  { models: ["grok-4.5"], rates: { input: 2.0, cached: 0.3, output: 6.0 } },
  { models: ["grok-4.3", "grok-3", "grok-3-latest"], rates: { input: 1.25, cached: 0.2, output: 2.5 } },
];

const IMAGE_OUTPUT_USD: Readonly<Record<string, number>> = {
  "grok-imagine-image": 0.02,
  "grok-imagine-image-2026-03-02": 0.02,
  "grok-imagine-image-2.0": 0.04,
};

const IMAGE_INPUT_USD: Readonly<Record<string, number>> = {
  "grok-imagine-image-2.0": 0.01,
};

/** USD per million characters. */
export const TTS_RATES_PER_MILLION_CHARS: Readonly<Record<string, number>> = {
  "xai-tts": 15,
  eleven_multilingual_v2: 80,
  google_chirp3: 30,
};

/** Optional USD per audio second. No current provider bills by the second. */
export const TTS_RATES_PER_SECOND: Readonly<Record<string, number>> = {};

function normalize(model: string | null | undefined): string {
  return (model ?? "").trim().toLowerCase();
}

export function resolveTextRates(model: string | null | undefined): TokenRates | null {
  const name = normalize(model);
  if (!name) return null;
  for (const entry of TEXT_RATES) {
    if (entry.models.includes(name)) return entry.rates;
  }
  /* Dated snapshots such as grok-4.3-2026 use the base model rates. */
  for (const entry of TEXT_RATES) {
    if (entry.models.some((m) => name.startsWith(m + "-") && !m.endsWith("latest"))) return entry.rates;
  }
  return null;
}

export interface TextUsage {
  promptTokens?: number | null;
  completionTokens?: number | null;
  cachedTokens?: number | null;
  reasoningTokens?: number | null;
  totalTokens?: number | null;
}

export interface TextCost {
  costUsd: number;
  costStatus: "estimated" | "unknown";
  extraReasoningTokens: number;
}

function finite(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function round6(value: number): number {
  return Number(value.toFixed(6));
}

export function computeTextCost(model: string | null | undefined, usage: TextUsage | null | undefined): TextCost {
  const input = finite(usage?.promptTokens);
  const output = finite(usage?.completionTokens);
  const rates = resolveTextRates(model);
  if (!rates || input === null || output === null) {
    return { costUsd: 0, costStatus: "unknown", extraReasoningTokens: 0 };
  }
  const cached = Math.min(Math.max(0, finite(usage?.cachedTokens) ?? 0), Math.max(0, input));
  const reasoning = Math.max(0, finite(usage?.reasoningTokens) ?? 0);
  const total = finite(usage?.totalTokens);
  const extra =
    total === null
      ? reasoning
      : Math.min(reasoning, Math.max(0, total - input - output));
  const multiplier = input >= LONG_CONTEXT_THRESHOLD ? 2 : 1;
  const cost =
    (((input - cached) * rates.input + cached * rates.cached + (output + extra) * rates.output) * multiplier) /
    1_000_000;
  return { costUsd: round6(cost), costStatus: "estimated", extraReasoningTokens: extra };
}

export function computeImageCost(
  model: string | null | undefined,
  outputImages: number,
  inputImages = 0,
): { costUsd: number; costStatus: "estimated" | "unknown" } {
  const name = normalize(model);
  const perOutput = IMAGE_OUTPUT_USD[name];
  if (perOutput === undefined) return { costUsd: 0, costStatus: "unknown" };
  const perInput = IMAGE_INPUT_USD[name] ?? 0;
  return {
    costUsd: round6(Math.max(0, outputImages) * perOutput + Math.max(0, inputImages) * perInput),
    costStatus: "estimated",
  };
}

export function computeTtsCost(
  model: string,
  characters: number,
  audioSeconds?: number | null,
): { costUsd: number; costStatus: "estimated" | "unknown" } {
  const perSecond = TTS_RATES_PER_SECOND[model];
  if (perSecond !== undefined && typeof audioSeconds === "number") {
    return { costUsd: round6(Math.max(0, audioSeconds) * perSecond), costStatus: "estimated" };
  }
  const perMillion = TTS_RATES_PER_MILLION_CHARS[model];
  if (perMillion === undefined) return { costUsd: 0, costStatus: "unknown" };
  return { costUsd: round6((Math.max(0, characters) / 1_000_000) * perMillion), costStatus: "estimated" };
}

/** Per image estimate used by avatar generation. */
export function imageUnitCostUsd(model = "grok-imagine-image"): number {
  return IMAGE_OUTPUT_USD[normalize(model)] ?? 0.02;
}
