import { withMeteredStream, type AiUsageContext } from "@/lib/ai/metering";
import { computeModelCallCostUsd } from "./costGuard";
import type { ModelCallLog } from "./types";

export const DEFAULT_SCRIPT_MODEL = "grok-4.7-latest";
export const DEFAULT_FACTCHECK_MODEL = "grok-4.3";
export const DEFAULT_SCRIPT_REASONING = "low";
export const DEFAULT_FACTCHECK_REASONING = "low";
const DEFAULT_XAI_CHAT_URL = "https://api.x.ai/v1/chat/completions";

export interface V2ChatCompletionRequest {
  purpose: ModelCallLog["purpose"];
  model: string;
  system: string;
  user: string;
  temperature: number;
  reasoningEffort?: string | null;
  timeoutMs: number;
  responseFormatJson?: boolean;
  maxTokens?: number;
  noRetry?: boolean;
  usage: AiUsageContext;
}

export interface V2ChatCompletionResponse {
  content: string;
  call: ModelCallLog;
}

export interface V2ModelClient {
  complete(req: V2ChatCompletionRequest): Promise<V2ChatCompletionResponse>;
}

export function resolveV2ModelConfig(
  overrides?: { scriptModel?: string; factCheckModel?: string },
  env: NodeJS.ProcessEnv = process.env,
): {
  scriptModel: string;
  factCheckModel: string;
  scriptReasoning: string;
  factCheckReasoning: string;
} {
  return {
    scriptModel: (overrides?.scriptModel ?? env.XAI_MODEL_BLITZ_SCRIPT ?? DEFAULT_SCRIPT_MODEL).trim() || DEFAULT_SCRIPT_MODEL,
    factCheckModel: (overrides?.factCheckModel ?? env.XAI_MODEL_BLITZ_FACTCHECK ?? DEFAULT_FACTCHECK_MODEL).trim() || DEFAULT_FACTCHECK_MODEL,
    scriptReasoning: (env.BLITZ_SCRIPT_REASONING ?? DEFAULT_SCRIPT_REASONING).trim() || DEFAULT_SCRIPT_REASONING,
    factCheckReasoning: (env.BLITZ_FACTCHECK_REASONING ?? DEFAULT_FACTCHECK_REASONING).trim() || DEFAULT_FACTCHECK_REASONING,
  };
}

interface RawXaiResponse {
  model?: string;
  choices?: Array<{ message?: { content?: string } }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    completion_tokens_details?: { reasoning_tokens?: number };
    cost_in_usd_ticks?: number;
    cost_usd?: number;
  };
}

function extractApiCostUsd(usage: RawXaiResponse["usage"]): number | null {
  if (!usage) return null;
  if (typeof usage.cost_usd === "number" && Number.isFinite(usage.cost_usd)) {
    return usage.cost_usd;
  }
  if (typeof usage.cost_in_usd_ticks === "number" && Number.isFinite(usage.cost_in_usd_ticks)) {
    return usage.cost_in_usd_ticks / 1e10;
  }
  return null;
}

function isReasoningParamRejected(status: number, bodyText: string): boolean {
  if (status !== 400 && status !== 422) return false;
  return /reasoning_effort|reasoning/i.test(bodyText);
}

export function createV2XaiModelClient(options?: {
  apiKey?: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}): V2ModelClient {
  const fetchFn = options?.fetchImpl ?? ((...args: Parameters<typeof fetch>) => globalThis.fetch(...args));
  const baseUrl = (options?.baseUrl ?? DEFAULT_XAI_CHAT_URL).trim();

  return {
    async complete(req: V2ChatCompletionRequest): Promise<V2ChatCompletionResponse> {
      const apiKey = (options?.apiKey ?? process.env.XAI_API_KEY ?? "").trim();
      if (!apiKey) {
        throw new Error("XAI_API_KEY is not configured for Blitz v2 model client.");
      }

      const started = Date.now();
      let reasoningRetriedWithout = false;
      let includeReasoning = Boolean(req.reasoningEffort && req.reasoningEffort !== "default");

      for (let attempt = 0; attempt < 2; attempt += 1) {
        const payload: Record<string, unknown> = {
          model: req.model,
          temperature: req.temperature,
          messages: [
            { role: "system", content: req.system },
            { role: "user", content: req.user },
          ],
        };
        if (includeReasoning && req.reasoningEffort) {
          payload.reasoning_effort = req.reasoningEffort;
        }
        if (req.responseFormatJson) {
          payload.response_format = { type: "json_object" };
        }
        if (typeof req.maxTokens === "number" && req.maxTokens > 0) {
          payload.max_tokens = req.maxTokens;
        }
        const useStream = !options?.fetchImpl;
        if (useStream) {
          payload.stream = true;
          payload.stream_options = { include_usage: true };
        }

        try {
          const attemptResult = await withMeteredStream(
            req.usage,
            {
              kind: "text",
              provider: "xai",
              requestedModel: req.model,
              attempt: attempt + 1,
              purpose: String(req.purpose),
            },
            async (meter) => {
          const res = await fetchFn(baseUrl, {
            method: "POST",
            headers: {
              Authorization: "Bearer " + apiKey,
              "Content-Type": "application/json",
            },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(req.timeoutMs),
          });

          const contentType = res.headers.get("content-type") ?? "";
          if (res.ok && useStream && contentType.includes("text/event-stream") && res.body) {
            const reader = res.body.getReader();
            const decoder = new TextDecoder();
            let buffer = "";
            let content = "";
            let resolvedModel = req.model;
            const usageBox: { current: RawXaiResponse["usage"] } = { current: undefined };
            const consumeLine = (line: string) => {
              const trimmed = line.trim();
              if (!trimmed.startsWith("data:") || trimmed === "data: [DONE]") return;
              try {
                const chunk = JSON.parse(trimmed.slice(5).trim()) as {
                  model?: string;
                  choices?: Array<{ delta?: { content?: string } }>;
                  usage?: RawXaiResponse["usage"];
                };
                if (typeof chunk.model === "string" && chunk.model) resolvedModel = chunk.model;
                const deltaContent = chunk.choices?.[0]?.delta?.content;
                if (typeof deltaContent === "string") content += deltaContent;
                if (chunk.usage) {
                  usageBox.current = chunk.usage;
                  meter.capture({ model: resolvedModel, usage: chunk.usage });
                }
              } catch {
                // Ignore partial SSE comment frames
              }
            };
            while (true) {
              const { value, done } = await reader.read();
              if (done) break;
              buffer += decoder.decode(value, { stream: true });
              const lines = buffer.split("\n");
              buffer = lines.pop() ?? "";
              for (const line of lines) {
                consumeLine(line);
              }
            }
            buffer += decoder.decode();
            if (buffer.trim()) consumeLine(buffer);
            if (!usageBox.current) meter.fail("timeout");
            const promptTokens = Number(usageBox.current?.prompt_tokens ?? 0);
            const completionTokens = Number(usageBox.current?.completion_tokens ?? 0);
            const reasoningTokensRaw = usageBox.current?.completion_tokens_details?.reasoning_tokens;
            const reasoningTokens =
              typeof reasoningTokensRaw === "number" && Number.isFinite(reasoningTokensRaw)
                ? reasoningTokensRaw
                : null;
            const costUsd = computeModelCallCostUsd(
              resolvedModel,
              promptTokens,
              completionTokens,
              extractApiCostUsd(usageBox.current),
            );
            return {
              content,
              call: {
                purpose: req.purpose,
                requestedModel: req.model,
                resolvedModel,
                reasoningEffort: includeReasoning ? req.reasoningEffort ?? null : null,
                reasoningRetriedWithout,
                promptTokens,
                completionTokens,
                reasoningTokens,
                costUsd,
                durationMs: Date.now() - started,
                ok: true,
                errorClass: null,
                errorMessage: null,
              },
            };
          }

          const rawText = await res.text();
          if (!res.ok) {
            meter.fail("error");
            if (attempt === 0 && !req.noRetry && includeReasoning && req.reasoningEffort !== "none" && isReasoningParamRejected(res.status, rawText)) {
              return { retry: true as const };
            }
            const call: ModelCallLog = {
              purpose: req.purpose,
              requestedModel: req.model,
              resolvedModel: null,
              reasoningEffort: includeReasoning ? req.reasoningEffort ?? null : null,
              reasoningRetriedWithout,
              promptTokens: 0,
              completionTokens: 0,
              reasoningTokens: null,
              costUsd: 0,
              durationMs: Date.now() - started,
              ok: false,
              errorClass: "http_" + res.status,
              errorMessage: rawText.slice(0, 260),
            };
            return { content: "", call };
          }

          const parsed = JSON.parse(rawText) as RawXaiResponse;
          meter.capture(parsed);
          const content = String(parsed.choices?.[0]?.message?.content ?? "");
          const resolvedModel = typeof parsed.model === "string" ? parsed.model : req.model;
          const promptTokens = Number(parsed.usage?.prompt_tokens ?? 0);
          const completionTokens = Number(parsed.usage?.completion_tokens ?? 0);
          const reasoningTokensRaw = parsed.usage?.completion_tokens_details?.reasoning_tokens;
          const reasoningTokens =
            typeof reasoningTokensRaw === "number" && Number.isFinite(reasoningTokensRaw)
              ? reasoningTokensRaw
              : null;
          const costUsd = computeModelCallCostUsd(
            resolvedModel,
            promptTokens,
            completionTokens,
            extractApiCostUsd(parsed.usage),
          );

          const call: ModelCallLog = {
            purpose: req.purpose,
            requestedModel: req.model,
            resolvedModel,
            reasoningEffort: includeReasoning ? req.reasoningEffort ?? null : null,
            reasoningRetriedWithout,
            promptTokens,
            completionTokens,
            reasoningTokens,
            costUsd,
            durationMs: Date.now() - started,
            ok: true,
            errorClass: null,
            errorMessage: null,
          };
          return { content, call };
            },
          );
          if ("retry" in attemptResult) {
            includeReasoning = false;
            reasoningRetriedWithout = true;
            continue;
          }
          return attemptResult;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const call: ModelCallLog = {
            purpose: req.purpose,
            requestedModel: req.model,
            resolvedModel: null,
            reasoningEffort: includeReasoning ? req.reasoningEffort ?? null : null,
            reasoningRetriedWithout,
            promptTokens: 0,
            completionTokens: 0,
            reasoningTokens: null,
            costUsd: 0,
            durationMs: Date.now() - started,
            ok: false,
            errorClass: err instanceof Error ? err.name : "network_error",
            errorMessage: msg.slice(0, 260),
          };
          return { content: "", call };
        }
      }

      throw new Error("Unreachable model client state.");
    },
  };
}
