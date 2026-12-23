import type { BlitzSpeaker } from "./types";

export type BlitzTtsProviderId = "xai" | "elevenlabs" | "google_chirp3";

/**
 * Frozen host voice mapping.
 *
 * Verified against official xAI Text to Speech documentation:
 * https://docs.x.ai/developers/model-capabilities/audio/text-to-speech
 *
 * Built-in xAI voice IDs verified live:
 * - rex: Confident and clear -> moe
 * - helix: Bold, dynamic, and adrenaline-fueled (Commentary, Podcast) -> ice
 * - zagan: Powerful, dramatic, and unmistakable (Characters, Narration) -> vinny
 * - sirius: Quick-witted, clever, and playful (Commentary, Characters) -> dev
 *
 * Voices never rotate, randomize, or accept per-persona env overrides.
 */
export const BLITZ_VOICE_IDS = Object.freeze({
  xai: Object.freeze({
    moe: "rex",
    ice: "helix",
    vinny: "zagan",
    dev: "sirius",
  }),
  elevenlabs: Object.freeze({
    moe: "pNInz6obpgDQGcFmaJgB",
    ice: "EXAVITQu4vr4xnSDxMaL",
    vinny: "VR6AewLTigWG4xSOukaG",
    dev: "TxGEqnHWrfWFTfGW9XjX",
  }),
  google_chirp3: Object.freeze({
    moe: "en-US-Chirp3-HD-Charon",
    ice: "en-US-Chirp3-HD-Kore",
    vinny: "en-US-Chirp3-HD-Fenrir",
    dev: "en-US-Chirp3-HD-Puck",
  }),
} as const);

export const BLITZ_VOICE_SPEEDS: Readonly<Record<BlitzSpeaker, number>> = Object.freeze({
  moe: 1.05,
  ice: 0.98,
  vinny: 1.0,
  dev: 1.08,
});

export function voiceFor(provider: BlitzTtsProviderId, speaker: BlitzSpeaker): string {
  return BLITZ_VOICE_IDS[provider][speaker];
}

export function speedFor(speaker: BlitzSpeaker): number {
  return BLITZ_VOICE_SPEEDS[speaker];
}
