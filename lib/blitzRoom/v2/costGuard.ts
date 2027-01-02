import { resolveTextRates, TTS_RATES_PER_MILLION_CHARS } from "@/lib/ai/pricing";
export const DEFAULT_EPISODE_COST_CAP_USD = 1.0;

export interface ModelPricing {
  inputPerMillionUsd: number;
  outputPerMillionUsd: number;
}

const PRICING_TABLE: ReadonlyArray<{ prefix: string; pricing: ModelPricing }> = [
  { prefix: "grok-4.7", pricing: { inputPerMillionUsd: 2.0, outputPerMillionUsd: 6.0 } },
  { prefix: "grok-4.3", pricing: { inputPerMillionUsd: 1.25, outputPerMillionUsd: 2.5 } },
];

const FALLBACK_PRICING: ModelPricing = { inputPerMillionUsd: 2.0, outputPerMillionUsd: 6.0 };
export const TTS_COST_PER_MILLION_CHARS_USD = TTS_RATES_PER_MILLION_CHARS["xai-tts"] ?? 15.0;

export function resolveModelPricing(model: string): ModelPricing {
  const rates = resolveTextRates(model);
  if (rates) return { inputPerMillionUsd: rates.input, outputPerMillionUsd: rates.output };
  const lower = model.trim().toLowerCase();
  for (const entry of PRICING_TABLE) {
    if (lower.startsWith(entry.prefix)) return entry.pricing;
  }
  return FALLBACK_PRICING;
}

export function computeModelCallCostUsd(
  model: string,
  promptTokens: number,
  completionTokens: number,
  apiReportedCostUsd?: number | null,
): number {
  if (typeof apiReportedCostUsd === "number" && Number.isFinite(apiReportedCostUsd) && apiReportedCostUsd >= 0) {
    return Number(apiReportedCostUsd.toFixed(6));
  }
  const pricing = resolveModelPricing(model);
  const inputCost = (Math.max(0, promptTokens) / 1_000_000) * pricing.inputPerMillionUsd;
  const outputCost = (Math.max(0, completionTokens) / 1_000_000) * pricing.outputPerMillionUsd;
  return Number((inputCost + outputCost).toFixed(6));
}

export function estimateCallCostUsd(
  model: string,
  promptChars: number,
  maxOutputTokensEstimate: number,
): number {
  const estPromptTokens = Math.ceil(Math.max(0, promptChars) / 4);
  return computeModelCallCostUsd(model, estPromptTokens, maxOutputTokensEstimate, null);
}

export function estimateTtsCostUsd(charCount: number): number {
  return Number(((Math.max(0, charCount) / 1_000_000) * TTS_COST_PER_MILLION_CHARS_USD).toFixed(6));
}

export function readCostCapUsd(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.BLITZ_V2_COST_CAP_USD;
  if (!raw) return DEFAULT_EPISODE_COST_CAP_USD;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_EPISODE_COST_CAP_USD;
  return parsed;
}

export class EpisodeCostGuard {
  private spentUsd = 0;
  private triggered = false;
  readonly capUsd: number;

  constructor(capUsd: number = readCostCapUsd()) {
    this.capUsd = capUsd;
  }

  get totalSpentUsd(): number {
    return Number(this.spentUsd.toFixed(6));
  }

  get isTriggered(): boolean {
    return this.triggered;
  }

  canAfford(estimatedNextCallUsd: number): { ok: boolean; projectedUsd: number } {
    const projectedUsd = Number((this.spentUsd + Math.max(0, estimatedNextCallUsd)).toFixed(6));
    if (projectedUsd > this.capUsd) {
      this.triggered = true;
      return { ok: false, projectedUsd };
    }
    return { ok: true, projectedUsd };
  }

  recordSpend(actualCostUsd: number): void {
    if (Number.isFinite(actualCostUsd) && actualCostUsd > 0) {
      this.spentUsd = Number((this.spentUsd + actualCostUsd).toFixed(6));
      if (this.spentUsd > this.capUsd) {
        this.triggered = true;
      }
    }
  }
}
