import { meteredFetch, type AiUsageContext } from "@/lib/ai/metering";
type GrokMessage = {
  role: "system" | "user" | "assistant";
  content:
    | string
    | Array<
        | { type: "text"; text: string }
        | { type: "image_url"; image_url: { url: string } }
      >;
};

type ChatCompletionResponse = {
  model?: string;
  choices?: Array<{
    message?: {
      content?: string;
    };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
  };
};

export interface GenerateNarrativeWithUsageResult {
  content: string;
  model: string;
  promptTokens: number | null;
  completionTokens: number | null;
}

const GROK_API_URL = process.env.XAI_API_BASE_URL ?? "https://api.x.ai/v1/chat/completions";
const GROK_IMAGE_API_URL =
  process.env.XAI_IMAGE_API_URL ??
  (process.env.XAI_API_BASE_URL
    ? new URL("../images/generations", GROK_API_URL)
    : "https://api.x.ai/v1/images/generations");

const DEFAULT_GROK_TEXT_TIMEOUT_MS = 45_000;
const DEFAULT_GROK_VISION_TIMEOUT_MS = 90_000;
const DEFAULT_IMAGE_TIMEOUT_MS = 90_000;
const IMAGE_DOWNLOAD_TIMEOUT_MS = 30_000;
const MAX_RETRIES = 2;
const MAX_RETRY_AFTER_MS = 30_000;

const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);

function readTimeoutEnv(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function isTimeoutError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const name = (error as { name?: unknown }).name;
  return name === "TimeoutError" || name === "AbortError";
}

function parseRetryAfterMs(headerValue: string | null): number | undefined {
  if (!headerValue) return undefined;
  const trimmed = headerValue.trim();
  if (!trimmed) return undefined;
  const asSeconds = Number(trimmed);
  if (Number.isFinite(asSeconds) && asSeconds >= 0) {
    return asSeconds * 1000;
  }
  const parsedDate = Date.parse(trimmed);
  if (Number.isFinite(parsedDate)) {
    return Math.max(0, parsedDate - Date.now());
  }
  return undefined;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function computeBackoffMs(attempt: number): number {
  const base = Math.min(1000 * 2 ** attempt, 8000);
  const jitter = Math.floor(Math.random() * 250);
  return base + jitter;
}


function requestedModelOf(init: RequestInit): string {
  if (typeof init.body !== "string") return "unknown";
  try {
    const parsed = JSON.parse(init.body) as { model?: unknown };
    return typeof parsed.model === "string" ? parsed.model : "unknown";
  } catch {
    return "unknown";
  }
}

async function grokFetch(
  url: string | URL,
  init: RequestInit,
  options: { timeoutMs: number; label: string; signal?: AbortSignal; meter?: { usage: AiUsageContext; kind: "text" | "image" } },
): Promise<Response> {
  const { timeoutMs, label, signal } = options;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    try {
      const timeoutSignal = AbortSignal.timeout(timeoutMs);
      const combinedSignal = signal ? AbortSignal.any([timeoutSignal, signal]) : timeoutSignal;
      const send = () => fetch(url, {
        ...init,
        signal: combinedSignal,
      });
      const response = options.meter
        ? await meteredFetch(
            options.meter.usage,
            {
              kind: options.meter.kind,
              provider: "xai",
              requestedModel: requestedModelOf(init),
              attempt: attempt + 1,
            },
            send,
          )
        : await send();

      if (response.ok) {
        return response;
      }

      if (!RETRYABLE_STATUSES.has(response.status) || attempt === MAX_RETRIES) {
        return response;
      }

      let waitMs = computeBackoffMs(attempt);
      if (response.status === 429 || response.status === 503) {
        const retryAfterMs = parseRetryAfterMs(response.headers?.get?.("retry-after") ?? null);
        if (retryAfterMs !== undefined) {
          if (retryAfterMs > MAX_RETRY_AFTER_MS) {
            return response;
          }
          waitMs = retryAfterMs;
        }
      }

      // Drain body before retrying to free resources.
      await response.text().catch(() => {});
      await delay(waitMs);
    } catch (error) {
      const isTimeout = isTimeoutError(error);
      const isNetwork = error instanceof TypeError;
      if (!isTimeout && !isNetwork) {
        throw error;
      }
      if (attempt === MAX_RETRIES) {
        if (isTimeout) {
          throw new Error(`${label} timed out after ${timeoutMs}ms`);
        }
        throw error;
      }
      await delay(computeBackoffMs(attempt));
    }
  }

  throw new Error(`${label} failed after retries`);
}

export interface GeneratedGrokImage {
  buffer: Buffer;
  model: string;
  revisedPrompt?: string;
}

async function fetchImageBuffer(url: string): Promise<Buffer> {
  const response = await grokFetch(
    url,
    {},
    {
      timeoutMs: IMAGE_DOWNLOAD_TIMEOUT_MS,
      label: "Grok API request",
    },
  );
  if (!response.ok) {
    throw new Error(
      `Failed to download generated Grok image (${response.status} ${response.statusText}).`,
    );
  }
  return Buffer.from(await response.arrayBuffer());
}

/**
 * Generate an image through xAI's Grok Imagine image endpoint.
 *
 * The API may return a hosted URL or base64 image data depending on the
 * selected model/response format.
 */
export async function generateImage(
  usage: AiUsageContext,
  prompt: string,
  aspectRatio?: string,
): Promise<GeneratedGrokImage> {
  const apiKey = process.env.XAI_API_KEY;
  if (!apiKey) throw new Error("Missing XAI_API_KEY");

  const configuredModel = process.env.XAI_MODEL_IMAGE?.trim();
  const model =
    !configuredModel || configuredModel === "grok-2-image-1212"
      ? "grok-imagine-image"
      : configuredModel;
  if (configuredModel === "grok-2-image-1212") {
    console.warn(
      "[grok] XAI_MODEL_IMAGE=grok-2-image-1212 is retired; using grok-imagine-image. Update the environment variable.",
    );
  }
  const response = await grokFetch(
    GROK_IMAGE_API_URL,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        prompt,
        n: 1,
        ...(aspectRatio ? { aspect_ratio: aspectRatio } : {}),
        response_format: "b64_json",
      }),
    },
    {
      timeoutMs: readTimeoutEnv("IMAGE_TIMEOUT_MS", DEFAULT_IMAGE_TIMEOUT_MS),
      label: "Grok API request",
      meter: { usage, kind: "image" },
    },
  );

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(
      `Grok image API error (${response.status} ${response.statusText}): ${errorBody}`,
    );
  }

  const data = (await response.json()) as {
    data?: Array<{ b64_json?: string; url?: string; revised_prompt?: string }>;
  };
  const image = data.data?.[0];
  if (!image) throw new Error("Grok image API response did not include image data.");

  if (image.b64_json) {
    return {
      buffer: Buffer.from(image.b64_json, "base64"),
      model,
      revisedPrompt: image.revised_prompt,
    };
  }
  if (image.url) {
    return {
      buffer: await fetchImageBuffer(image.url),
      model,
      revisedPrompt: image.revised_prompt,
    };
  }
  throw new Error("Grok image API response did not include a URL or base64 image.");
}

/** The vision model used for screenshot/frame analysis. */
export function visionModel(): string {
  return process.env.XAI_MODEL_VISION ?? "grok-2-vision-latest";
}

export interface GenerateNarrativeOptions {
  temperature?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}

async function requestGrok(
  usage: AiUsageContext,
  model: string,
  messages: GrokMessage[],
  timeoutMs: number,
  options?: { temperature?: number; signal?: AbortSignal },
) {
  const apiKey = process.env.XAI_API_KEY;

  if (!apiKey) {
    throw new Error("Missing XAI_API_KEY");
  }

  const payload: { model: string; messages: GrokMessage[]; temperature?: number } = {
    model,
    messages,
  };
  if (options?.temperature !== undefined) {
    payload.temperature = options.temperature;
  }

  const response = await grokFetch(
    GROK_API_URL,
    {
      method: "POST",
      headers: {
        Authorization: "Bearer " + apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    },
    {
      timeoutMs,
      label: "Grok API request",
      signal: options?.signal,
      meter: { usage, kind: "text" },
    },
  );

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(
      `Grok API error (${response.status} ${response.statusText}): ${errorBody}`,
    );
  }

  const data = (await response.json()) as ChatCompletionResponse;
  const content = data.choices?.[0]?.message?.content;

  if (!content) {
    throw new Error("Grok API response did not include completion content.");
  }

  return {
    content,
    model: data.model ?? model,
    promptTokens: typeof data.usage?.prompt_tokens === "number" ? data.usage.prompt_tokens : null,
    completionTokens:
      typeof data.usage?.completion_tokens === "number" ? data.usage.completion_tokens : null,
  };
}

async function requestGrokContent(
  usage: AiUsageContext,
  model: string,
  messages: GrokMessage[],
  timeoutMs: number,
  options?: { temperature?: number; signal?: AbortSignal },
) {
  const result = await requestGrok(usage, model, messages, timeoutMs, options);
  return result.content;
}

export async function generateNarrativeWithUsage(
  usage: AiUsageContext,
  prompt: string,
  systemPrompt?: string,
  options?: GenerateNarrativeOptions,
): Promise<GenerateNarrativeWithUsageResult> {
  const messages: GrokMessage[] = [];

  if (systemPrompt) {
    messages.push({ role: "system", content: systemPrompt });
  }

  messages.push({ role: "user", content: prompt });

  const textModel = process.env.XAI_MODEL_TEXT ?? "grok-3-latest";
  const timeoutMs =
    options?.timeoutMs ??
    readTimeoutEnv("GROK_TEXT_TIMEOUT_MS", DEFAULT_GROK_TEXT_TIMEOUT_MS);
  return requestGrok(usage, textModel, messages, timeoutMs, {
    temperature: options?.temperature,
    signal: options?.signal,
  });
}

export async function generateNarrative(
  usage: AiUsageContext,
  prompt: string,
  systemPrompt?: string,
  options?: GenerateNarrativeOptions,
) {
  const result = await generateNarrativeWithUsage(usage, prompt, systemPrompt, options);
  return result.content;
}

export async function analyzeScreenshot(usage: AiUsageContext, imageUrl: string, prompt: string) {
  const timeoutMs = readTimeoutEnv(
    "GROK_VISION_TIMEOUT_MS",
    DEFAULT_GROK_VISION_TIMEOUT_MS,
  );
  return requestGrokContent(
    usage,
    visionModel(),
    [
      {
        role: "user",
        content: [
          { type: "text", text: prompt },
          { type: "image_url", image_url: { url: imageUrl } },
        ],
      },
    ],
    timeoutMs,
  );
}

/**
 * Analyze several images together with a single prompt using the Grok vision
 * model. Used by the video pipeline to send a handful of extracted frames so the
 * model can reconcile a box score across multiple stills. `imageUrls` may be
 * public URLs or base64 `data:` URLs.
 */
export async function analyzeImages(
  usage: AiUsageContext,
  imageUrls: string[],
  prompt: string,
  systemPrompt?: string,
) {
  if (imageUrls.length === 0) {
    throw new Error("analyzeImages requires at least one image.");
  }

  const visionModelName = visionModel();

  const messages: GrokMessage[] = [];
  if (systemPrompt) {
    messages.push({ role: "system", content: systemPrompt });
  }

  messages.push({
    role: "user",
    content: [
      { type: "text", text: prompt },
      ...imageUrls.map((url) => ({
        type: "image_url" as const,
        image_url: { url },
      })),
    ],
  });

  const timeoutMs = readTimeoutEnv(
    "GROK_VISION_TIMEOUT_MS",
    DEFAULT_GROK_VISION_TIMEOUT_MS,
  );
  return requestGrokContent(usage, visionModelName, messages, timeoutMs);
}
