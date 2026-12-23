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
  choices?: Array<{
    message?: {
      content?: string;
    };
  }>;
};

const GROK_API_URL = process.env.XAI_API_BASE_URL ?? "https://api.x.ai/v1/chat/completions";
const GROK_IMAGE_API_URL =
  process.env.XAI_IMAGE_API_URL ??
  (process.env.XAI_API_BASE_URL
    ? new URL("../images/generations", GROK_API_URL)
    : "https://api.x.ai/v1/images/generations");
const IMAGE_TIMEOUT_MS = 90_000;

export interface GeneratedGrokImage {
  buffer: Buffer;
  model: string;
  revisedPrompt?: string;
}

async function fetchImageBuffer(url: string): Promise<Buffer> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to download generated Grok image (${response.status} ${response.statusText}).`);
  }
  return Buffer.from(await response.arrayBuffer());
}

/**
 * Generate an image through xAI's Grok Imagine image endpoint.
 *
 * The API may return a hosted URL or base64 image data depending on the
 * selected model/response format.
 */
export async function generateImage(prompt: string, aspectRatio?: string): Promise<GeneratedGrokImage> {
  const apiKey = process.env.XAI_API_KEY;
  if (!apiKey) throw new Error("Missing XAI_API_KEY");

  const configuredModel = process.env.XAI_MODEL_IMAGE?.trim();
  const model = !configuredModel || configuredModel === "grok-2-image-1212"
    ? "grok-imagine-image"
    : configuredModel;
  if (configuredModel === "grok-2-image-1212") {
    console.warn("[grok] XAI_MODEL_IMAGE=grok-2-image-1212 is retired; using grok-imagine-image. Update the environment variable.");
  }
  const response = await fetch(GROK_IMAGE_API_URL, {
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
    signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS),
  });

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(`Grok image API error (${response.status} ${response.statusText}): ${errorBody}`);
  }

  const data = await response.json() as {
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

async function requestGrok(model: string, messages: GrokMessage[]) {
  const apiKey = process.env.XAI_API_KEY;

  if (!apiKey) {
    throw new Error("Missing XAI_API_KEY");
  }

  const response = await fetch(GROK_API_URL, {
    method: "POST",
    headers: {
      Authorization: "Bearer " + apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ model, messages }),
  });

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

  return content;
}

export async function generateNarrative(prompt: string, systemPrompt?: string) {
  const messages: GrokMessage[] = [];

  if (systemPrompt) {
    messages.push({ role: "system", content: systemPrompt });
  }

  messages.push({ role: "user", content: prompt });

  const textModel = process.env.XAI_MODEL_TEXT ?? "grok-3-latest";
  return requestGrok(textModel, messages);
}

export async function analyzeScreenshot(imageUrl: string, prompt: string) {
  return requestGrok(visionModel(), [
    {
      role: "user",
      content: [
        { type: "text", text: prompt },
        { type: "image_url", image_url: { url: imageUrl } },
      ],
    },
  ]);
}

/**
 * Analyze several images together with a single prompt using the Grok vision
 * model. Used by the video pipeline to send a handful of extracted frames so the
 * model can reconcile a box score across multiple stills. `imageUrls` may be
 * public URLs or base64 `data:` URLs.
 */
export async function analyzeImages(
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

  return requestGrok(visionModelName, messages);
}
