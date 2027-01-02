import { meteredFetch } from "@/lib/ai/metering";
import { voiceFor } from "../voices";
import type { TtsProvider, TtsTurnInput } from "./types";

const ELEVENLABS_BASE = "https://api.elevenlabs.io/v1";

export interface ElevenLabsTtsOptions {
  apiKey?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export function createElevenLabsTtsProvider(options: ElevenLabsTtsOptions = {}): TtsProvider {
  const getApiKey = () => (options.apiKey ?? process.env.ELEVENLABS_API_KEY)?.trim() || "";
  const fetchFn = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 60_000;

  return {
    id: "elevenlabs",
    isConfigured() {
      return getApiKey().length > 0;
    },
    async synthesizeTurn(input: TtsTurnInput): Promise<Buffer> {
      const apiKey = getApiKey();
      if (!apiKey) {
        throw new Error("ELEVENLABS_API_KEY is not configured.");
      }
      const voiceId = voiceFor("elevenlabs", input.speaker);
      const response = await meteredFetch(
        input.usage,
        {
          kind: "tts",
          provider: "elevenlabs",
          requestedModel: "eleven_multilingual_v2",
          voice: voiceId,
          characters: input.text.length,
        },
        () => fetchFn(
        ELEVENLABS_BASE + "/text-to-speech/" + encodeURIComponent(voiceId) + "?output_format=mp3_44100_128",
        {
          method: "POST",
          headers: {
            "xi-api-key": apiKey,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            text: input.text,
            model_id: "eleven_multilingual_v2",
          }),
          signal: AbortSignal.timeout(timeoutMs),
        },
        ),
      );
      if (!response.ok) {
        const errText = await response.text().catch(() => "");
        throw new Error("ElevenLabs TTS HTTP " + response.status + ": " + errText.slice(0, 200));
      }
      return Buffer.from(await response.arrayBuffer());
    },
    async synthesizeEpisode(turns: readonly TtsTurnInput[], usage: import("./types").TtsTurnInput extends never ? never : import("@/lib/ai/metering").AiUsageContext): Promise<Buffer[]> {
      const apiKey = getApiKey();
      if (!apiKey) {
        throw new Error("ELEVENLABS_API_KEY is not configured.");
      }
      const voices: Record<string, number> = {};
      for (const turn of turns) {
        const voiceId = voiceFor("elevenlabs", turn.speaker);
        voices[voiceId] = (voices[voiceId] ?? 0) + turn.text.length;
      }
      const response = await meteredFetch(
        usage,
        {
          kind: "tts",
          provider: "elevenlabs",
          requestedModel: "eleven_multilingual_v2",
          voice: "multiple",
          characters: turns.reduce((sum, turn) => sum + turn.text.length, 0),
          voices,
        },
        () => fetchFn(
        ELEVENLABS_BASE + "/text-to-dialogue?output_format=mp3_44100_128",
        {
          method: "POST",
          headers: {
            "xi-api-key": apiKey,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            inputs: turns.map((t) => ({
              text: t.text,
              voice_id: voiceFor("elevenlabs", t.speaker),
            })),
          }),
          signal: AbortSignal.timeout(timeoutMs),
        },
        ),
      );
      if (!response.ok) {
        const errText = await response.text().catch(() => "");
        throw new Error("ElevenLabs dialogue HTTP " + response.status + ": " + errText.slice(0, 200));
      }
      return [Buffer.from(await response.arrayBuffer())];
    },
  };
}
