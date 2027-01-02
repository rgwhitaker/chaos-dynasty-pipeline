import { meteredFetch } from "@/lib/ai/metering";
import { speedFor, voiceFor } from "../voices";
import type { TtsProvider, TtsTurnInput } from "./types";

const GOOGLE_TTS_URL = "https://texttospeech.googleapis.com/v1/text:synthesize";

export interface GoogleChirp3Options {
  apiKey?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export function createGoogleChirp3TtsProvider(options: GoogleChirp3Options = {}): TtsProvider {
  const getApiKey = () => (options.apiKey ?? process.env.GOOGLE_TTS_API_KEY)?.trim() || "";
  const fetchFn = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 45_000;

  return {
    id: "google_chirp3",
    isConfigured() {
      return getApiKey().length > 0 || Boolean(process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim());
    },
    async synthesizeTurn(input: TtsTurnInput): Promise<Buffer> {
      const apiKey = getApiKey();
      if (!apiKey) {
        throw new Error("GOOGLE_TTS_API_KEY is required for Google Cloud Chirp 3 HD HTTP synthesis.");
      }
      const voiceName = voiceFor("google_chirp3", input.speaker);
      const response = await meteredFetch(
        input.usage,
        {
          kind: "tts",
          provider: "google_chirp3",
          requestedModel: "google_chirp3",
          voice: voiceName,
          characters: input.text.length,
        },
        () => fetchFn(GOOGLE_TTS_URL + "?key=" + encodeURIComponent(apiKey), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          input: { text: input.text },
          voice: { languageCode: "en-US", name: voiceName },
          audioConfig: {
            audioEncoding: "MP3",
            sampleRateHertz: 44100,
            speakingRate: speedFor(input.speaker),
          },
        }),
        signal: AbortSignal.timeout(timeoutMs),
        }),
      );
      if (!response.ok) {
        const errText = await response.text().catch(() => "");
        throw new Error("Google Chirp 3 TTS HTTP " + response.status + ": " + errText.slice(0, 200));
      }
      const json = (await response.json()) as { audioContent?: string };
      if (!json.audioContent) {
        throw new Error("Google Chirp 3 TTS response missing audioContent.");
      }
      return Buffer.from(json.audioContent, "base64");
    },
  };
}
