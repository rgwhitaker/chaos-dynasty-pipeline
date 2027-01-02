import { meteredFetch } from "@/lib/ai/metering";
import { speedFor, voiceFor } from "../voices";
import type { TtsProvider, TtsTurnInput } from "./types";

const DEFAULT_XAI_TTS_URL = "https://api.x.ai/v1/tts";
const MAX_TURN_RETRIES = 2;

export interface XaiTtsOptions {
  apiKey?: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export function createXaiTtsProvider(options: XaiTtsOptions = {}): TtsProvider {
  const getApiKey = () => (options.apiKey ?? process.env.XAI_API_KEY)?.trim() || "";
  const getBaseUrl = () =>
    (options.baseUrl ?? process.env.BLITZ_TTS_BASE_URL)?.trim() || DEFAULT_XAI_TTS_URL;
  const fetchFn = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 45_000;

  return {
    id: "xai",
    isConfigured() {
      return getApiKey().length > 0;
    },
    async synthesizeTurn(input: TtsTurnInput): Promise<Buffer> {
      const apiKey = getApiKey();
      if (!apiKey) {
        throw new Error("XAI_API_KEY is not configured for xAI TTS.");
      }

      const body = {
        text: input.text,
        voice_id: voiceFor("xai", input.speaker),
        language: "en",
        output_format: {
          codec: "mp3",
          sample_rate: 44100,
          bit_rate: 128000,
        },
        speed: speedFor(input.speaker),
        text_normalization: true,
      };

      let lastError: unknown;
      for (let attempt = 0; attempt <= MAX_TURN_RETRIES; attempt += 1) {
        try {
          const response = await meteredFetch(
            input.usage,
            {
              kind: "tts",
              provider: "xai",
              requestedModel: "xai-tts",
              attempt: attempt + 1,
              voice: voiceFor("xai", input.speaker),
              characters: input.text.length,
            },
            () => fetchFn(getBaseUrl(), {
            method: "POST",
            headers: {
              Authorization: "Bearer " + apiKey,
              "Content-Type": "application/json",
            },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(timeoutMs),
            }),
          );
          if (!response.ok) {
            const errText = await response.text().catch(() => "");
            throw new Error("xAI TTS HTTP " + response.status + ": " + errText.slice(0, 200));
          }
          const arrayBuf = await response.arrayBuffer();
          const buf = Buffer.from(arrayBuf);
          if (buf.length === 0) {
            throw new Error("xAI TTS returned empty audio buffer.");
          }
          return buf;
        } catch (error) {
          lastError = error;
          if (attempt < MAX_TURN_RETRIES) {
            await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
          }
        }
      }
      throw lastError instanceof Error ? lastError : new Error(String(lastError));
    },
  };
}
