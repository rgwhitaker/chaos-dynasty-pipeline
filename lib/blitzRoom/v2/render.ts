import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { stitchBlitzAudio, type StitchBlitzAudioResult } from "../audio";
import { prepareTextForTts } from "../speechTags";
import { getBlitzTtsProvider, type TtsProvider } from "../tts";
import type { BlitzScript } from "../types";
import { estimateTtsCostUsd } from "./costGuard";
import type { BlitzV2Mode } from "./types";

export const MODE_AUDIO_BOUNDS: Readonly<
  Record<BlitzV2Mode, { minDurationSec: number; maxDurationSec: number; maxBytes: number }>
> = {
  week: { minDurationSec: 60, maxDurationSec: 480, maxBytes: 12 * 1024 * 1024 },
  showcase: { minDurationSec: 600, maxDurationSec: 1200, maxBytes: 25 * 1024 * 1024 },
};

export interface RenderOfflineAudioInput {
  script: BlitzScript;
  mode: BlitzV2Mode;
  outputDir: string;
  publicDir?: string;
  ttsProvider?: TtsProvider;
  stitchFn?: typeof stitchBlitzAudio;
}

export interface RenderOfflineAudioResult {
  rendered: boolean;
  ttsProvider: string;
  ttsChars: number;
  ttsEstimatedCostUsd: number;
  path: string | null;
  durationSec: number | null;
  bytes: number | null;
  usedIntro: boolean;
  usedSting: boolean;
  reasonIfSkipped?: string;
}

export async function renderOfflineEpisodeAudio(
  input: RenderOfflineAudioInput,
): Promise<RenderOfflineAudioResult> {
  const tts = input.ttsProvider ?? getBlitzTtsProvider();
  const preparedTexts = input.script.turns.map((turn) => prepareTextForTts(turn.text, tts.id));
  const ttsChars = preparedTexts.reduce((sum, text) => sum + text.length, 0);
  const ttsEstimatedCostUsd = estimateTtsCostUsd(ttsChars);

  if (!tts.isConfigured()) {
    return {
      rendered: false,
      ttsProvider: tts.id,
      ttsChars,
      ttsEstimatedCostUsd,
      path: null,
      durationSec: null,
      bytes: null,
      usedIntro: false,
      usedSting: false,
      reasonIfSkipped: "TTS provider " + tts.id + " is not configured",
    };
  }

  const turnBuffers: Buffer[] = [];
  for (let i = 0; i < input.script.turns.length; i += 1) {
    const turn = input.script.turns[i];
    const buf = await tts.synthesizeTurn({
      speaker: turn.speaker,
      text: preparedTexts[i],
      usage: { feature: "blitz_tts" },
    });
    turnBuffers.push(buf);
  }

  const bounds = MODE_AUDIO_BOUNDS[input.mode];
  const stitch = input.stitchFn ?? stitchBlitzAudio;
  const stitched: StitchBlitzAudioResult = await stitch({
    turns: input.script.turns.map((turn, idx) => ({
      speaker: turn.speaker,
      segment: turn.segment,
      ...(turn.sectionKey ? { sectionKey: turn.sectionKey } : {}),
      pauseAfterMs: turn.pause_after_ms,
      mp3Buffer: turnBuffers[idx],
    })),
    publicDir: input.publicDir ?? join(process.cwd(), "public"),
    minDurationSec: bounds.minDurationSec,
    maxDurationSec: bounds.maxDurationSec,
    maxBytes: bounds.maxBytes,
  });

  const outPath = join(input.outputDir, "episode.mp3");
  await writeFile(outPath, stitched.mp3Buffer);

  return {
    rendered: true,
    ttsProvider: tts.id,
    ttsChars,
    ttsEstimatedCostUsd,
    path: outPath,
    durationSec: stitched.durationSec,
    bytes: stitched.bytes,
    usedIntro: stitched.usedIntro,
    usedSting: stitched.usedSting,
  };
}
