import type { BlitzTtsProviderId } from "../voices";
import { createElevenLabsTtsProvider } from "./elevenlabs";
import { createGoogleChirp3TtsProvider } from "./googleChirp3";
import type { TtsProvider } from "./types";
import { createXaiTtsProvider } from "./xai";

export type { TtsProvider, TtsTurnInput } from "./types";
export { createXaiTtsProvider } from "./xai";
export { createElevenLabsTtsProvider } from "./elevenlabs";
export { createGoogleChirp3TtsProvider } from "./googleChirp3";

export function selectTtsProviderId(raw?: string | null): BlitzTtsProviderId {
  const normalized = (raw ?? process.env.BLITZ_TTS_PROVIDER ?? "xai").trim().toLowerCase();
  if (normalized === "elevenlabs") return "elevenlabs";
  if (normalized === "google_chirp3" || normalized === "chirp3") return "google_chirp3";
  return "xai";
}

export function getBlitzTtsProvider(providerOverride?: BlitzTtsProviderId): TtsProvider {
  const id = providerOverride ?? selectTtsProviderId();
  if (id === "elevenlabs") return createElevenLabsTtsProvider();
  if (id === "google_chirp3") return createGoogleChirp3TtsProvider();
  return createXaiTtsProvider();
}
