import { execFile } from "node:child_process";
import { access, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import ffmpegStatic from "ffmpeg-static";
import ffprobeStatic from "ffprobe-static";
import type { BlitzSegment, BlitzSpeaker } from "./types";

const execFileAsync = promisify(execFile);

export const MAX_DISCORD_AUDIO_BYTES = 8 * 1024 * 1024;
export const INTRO_DELAY_MS = 5500;
export const DEFAULT_SPEAKER_CHANGE_PAUSE_MS = 150;
export const DEFAULT_SAME_SPEAKER_PAUSE_MS = 150;
export const DEFAULT_SEGMENT_TRANSITION_PAUSE_MS = 400;
/** Realistic beat while Dev pulls something up in the booth before answering a lookup. */
export const DEV_LOOKUP_PAUSE_MS = 1_050;
/** Clean silence pad after the preceding speaker finishes before the transition sting starts. */
export const STING_PRE_PAD_MS = 300;
/** Clean breathing room after the transition sting ends before the next speaker begins. */
export const STING_POST_PAD_MS = 450;

export interface StingWindow {
  /** Start of the sting relative to the voice track (ms). */
  stingStartMs: number;
  /** Total silence duration inserted in the voice track around the sting (ms). */
  totalGapMs: number;
  /** Start of the first turn after the sting, relative to the voice track (ms). */
  nextTurnStartMs: number;
}

/**
 * Compute a clean, non overlapping silence window around the transition sting:
 * pre pad after the preceding speaker ends, full unobstructed sting, then post pad before the next turn.
 */
export function computeStingWindow(
  prevTurnEndMs: number,
  stingDurationMs: number,
  prePadMs: number = STING_PRE_PAD_MS,
  postPadMs: number = STING_POST_PAD_MS,
): StingWindow {
  const cleanDurationMs = Math.max(0, Math.round(stingDurationMs));
  const stingStartMs = Math.round(prevTurnEndMs + prePadMs);
  const totalGapMs = prePadMs + cleanDurationMs + postPadMs;
  return {
    stingStartMs,
    totalGapMs,
    nextTurnStartMs: Math.round(prevTurnEndMs + totalGapMs),
  };
}

export interface PauseTurnRef {
  speaker: BlitzSpeaker;
  segment?: BlitzSegment;
}

/**
 * Pause placed between two consecutive turns.
 * A non Dev to Dev transition (Dev answering a lookup) gets the lookup pause,
 * even across a segment change. Otherwise a segment change gets the segment
 * transition pause, and everything else gets the standard turn gap.
 */
export function pauseBetweenTurnsMs(
  turn: PauseTurnRef,
  next: PauseTurnRef,
  speakerChangePauseMs: number = DEFAULT_SPEAKER_CHANGE_PAUSE_MS,
): number {
  if (next.speaker === "dev" && turn.speaker !== "dev") {
    return DEV_LOOKUP_PAUSE_MS;
  }
  if (turn.segment && next.segment && turn.segment !== next.segment) {
    return DEFAULT_SEGMENT_TRANSITION_PAUSE_MS;
  }
  if (turn.speaker !== next.speaker) {
    return speakerChangePauseMs;
  }
  return DEFAULT_SAME_SPEAKER_PAUSE_MS;
}

export function resolveFfmpegBinaries(): { ffmpegPath: string; ffprobePath: string } {
  return {
    ffmpegPath: process.env.FFMPEG_PATH?.trim() || ffmpegStatic || "ffmpeg",
    ffprobePath: process.env.FFPROBE_PATH?.trim() || ffprobeStatic.path || "ffprobe",
  };
}

export interface MusicAssetResolution {
  introPath: string | null;
  stingPath: string | null;
}

export type MusicAssetName = "cbr_intro.mp3" | "cbr_sting.mp3";

export const MUSIC_ASSET_BUCKET = "chaos-blitz-room-episodes";
export const MUSIC_ASSET_CACHE_DIR = "/tmp";
/** Project public storage base used when neither NEXT_PUBLIC_SUPABASE_URL nor SUPABASE_URL is set. */
export const DEFAULT_SUPABASE_PUBLIC_URL = "https://lgggkmoxyivodsbztcvm.supabase.co";

export interface MusicAssetResolverOptions {
  cacheDir?: string;
  fetchFn?: typeof fetch;
  /** Synthesize a fallback asset to the given path and return it, or null on failure. */
  synthesize?: (name: MusicAssetName, outPath: string) => Promise<string | null>;
  supabaseUrl?: string;
  fetchTimeoutMs?: number;
}

export function musicAssetPublicUrl(name: MusicAssetName, supabaseUrl?: string): string {
  const base = (supabaseUrl ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL ?? DEFAULT_SUPABASE_PUBLIC_URL)
    .trim()
    .replace(/\/+$/, "");
  return (base || DEFAULT_SUPABASE_PUBLIC_URL) + "/storage/v1/object/public/" + MUSIC_ASSET_BUCKET + "/assets/" + name;
}

function looksLikeMp3(buf: Buffer): boolean {
  if (buf.length < 4) return false;
  if (buf.subarray(0, 3).toString("latin1") === "ID3") return true;
  return buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0;
}

/** Synthesized last resort: a short plucked chord bed for the intro, a quick two note hit for the sting. */
export async function synthesizeMusicAsset(name: MusicAssetName, outPath: string): Promise<string | null> {
  const { ffmpegPath } = resolveFfmpegBinaries();
  const isIntro = name === "cbr_intro.mp3";
  const expr = isIntro
    ? "0.25*(sin(2*PI*110*t)+sin(2*PI*165*t)+sin(2*PI*220*t))*exp(-1.2*mod(t\,0.5))"
    : "0.35*(sin(2*PI*220*t)+sin(2*PI*330*t))*exp(-3*t)";
  try {
    await execFileAsync(ffmpegPath, [
      "-y", "-f", "lavfi", "-i", "aevalsrc=" + expr + ":s=44100:d=" + (isIntro ? "6" : "1.5"),
      "-ac", "2", "-c:a", "libmp3lame", "-b:a", "128k", outPath,
    ]);
    return outPath;
  } catch {
    return null;
  }
}

/**
 * Resolve one music asset in order: local public/audio file, cached /tmp copy,
 * Supabase Storage public object (then cached in /tmp), synthesized fallback.
 */
export async function resolveMusicAsset(
  name: MusicAssetName,
  publicDir: string,
  options: MusicAssetResolverOptions = {},
): Promise<string | null> {
  const checkReadable = async (filePath: string): Promise<string | null> => {
    try {
      await access(filePath);
      const st = await stat(filePath);
      return st.isFile() && st.size > 0 ? filePath : null;
    } catch {
      return null;
    }
  };
  const local = await checkReadable(join(publicDir, "audio", name));
  if (local) return local;

  const cacheDir = options.cacheDir ?? MUSIC_ASSET_CACHE_DIR;
  const cachedPath = join(cacheDir, name);
  const cached = await checkReadable(cachedPath);
  if (cached) return cached;

  try {
    const fetchFn = options.fetchFn ?? fetch;
    const res = await fetchFn(musicAssetPublicUrl(name, options.supabaseUrl), {
      signal: AbortSignal.timeout(options.fetchTimeoutMs ?? 10_000),
    });
    if (res.ok) {
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > 0 && looksLikeMp3(buf)) {
        await writeFile(cachedPath, buf);
        return cachedPath;
      }
    }
  } catch {
    // Remote fetch failed; fall through to synthesized audio.
  }

  const synthesize = options.synthesize ?? synthesizeMusicAsset;
  try {
    return await synthesize(name, join(cacheDir, "synth_" + name));
  } catch {
    return null;
  }
}

export async function resolveMusicAssets(
  publicDir: string,
  musicEnabled = process.env.BLITZ_MUSIC_ENABLED !== "false",
  options: MusicAssetResolverOptions = {},
): Promise<MusicAssetResolution> {
  if (!musicEnabled) {
    return { introPath: null, stingPath: null };
  }
  const [introPath, stingPath] = await Promise.all([
    resolveMusicAsset("cbr_intro.mp3", publicDir, options),
    resolveMusicAsset("cbr_sting.mp3", publicDir, options),
  ]);
  return { introPath, stingPath };
}

export interface MixFilterGraphInput {
  hasIntro: boolean;
  hasSting: boolean;
  vinnyStartMs: number | null;
  /** Exact sting start time relative to the voice track; defaults to vinnyStartMs when omitted. */
  stingStartMs?: number | null;
  introDelayMs?: number;
}

export function buildMixFilterGraph(input: MixFilterGraphInput): {
  filterComplex: string | null;
  outputLabel: string;
} {
  const introDelayMs = input.introDelayMs ?? INTRO_DELAY_MS;
  const effectiveStingStartMs = input.stingStartMs ?? input.vinnyStartMs;
  const applySting = input.hasSting && effectiveStingStartMs !== null && effectiveStingStartMs >= 0;

  if (!input.hasIntro && !applySting) {
    return { filterComplex: null, outputLabel: "0:a" };
  }

  const stages: string[] = [];
  let currentVoiceLabel = "0:a";

  if (input.hasIntro) {
    stages.push(
      "[0:a]adelay=" + introDelayMs + ":all=1,asplit=2[vkey][vmix]",
      "[1:a][vkey]sidechaincompress=threshold=0.03:ratio=8:attack=20:release=400[intro_ducked]",
      "[intro_ducked][vmix]amix=inputs=2:normalize=0:duration=longest[mixed_intro]",
    );
    currentVoiceLabel = "mixed_intro";
  }

  if (applySting) {
    const stingInputIdx = input.hasIntro ? 2 : 1;
    const stingDelayMs = Math.max(0, Math.round((effectiveStingStartMs ?? 0) + (input.hasIntro ? introDelayMs : 0)));
    stages.push(
      "[" + stingInputIdx + ":a]adelay=" + stingDelayMs + ":all=1[sting_delayed]",
      "[" + currentVoiceLabel + "][sting_delayed]amix=inputs=2:normalize=0:duration=longest[mixed_final]",
    );
    currentVoiceLabel = "mixed_final";
  }

  return {
    filterComplex: stages.join(";"),
    outputLabel: "[" + currentVoiceLabel + "]",
  };
}

export interface LoudnormMeasurement {
  input_i: number;
  input_tp: number;
  input_lra: number;
  input_thresh: number;
  target_offset: number;
}

export function parseLoudnormMeasurement(stderr: string): LoudnormMeasurement | null {
  const matches = stderr.match(/\{[\s\S]*?"input_i"[\s\S]*?\}/g);
  if (!matches || matches.length === 0) return null;
  try {
    const parsed = JSON.parse(matches[matches.length - 1]) as Record<string, unknown>;
    const nums = {
      input_i: Number(parsed.input_i),
      input_tp: Number(parsed.input_tp),
      input_lra: Number(parsed.input_lra),
      input_thresh: Number(parsed.input_thresh),
      target_offset: Number(parsed.target_offset),
    };
    if (Object.values(nums).some((v) => !Number.isFinite(v))) {
      return null;
    }
    return nums;
  } catch {
    return null;
  }
}

export function buildLoudnormPass2Args(measurement: LoudnormMeasurement | null): string {
  if (!measurement) {
    return "loudnorm=I=-16:TP=-1.5:LRA=11";
  }
  return [
    "loudnorm=I=-16:TP=-1.5:LRA=11",
    "measured_I=" + measurement.input_i,
    "measured_TP=" + measurement.input_tp,
    "measured_LRA=" + measurement.input_lra,
    "measured_thresh=" + measurement.input_thresh,
    "offset=" + measurement.target_offset,
    "linear=true",
  ].join(":");
}

async function probeDurationSec(filePath: string, ffprobePath: string): Promise<number> {
  const { stdout } = await execFileAsync(ffprobePath, [
    "-v",
    "error",
    "-show_entries",
    "format=duration",
    "-of",
    "default=noprint_wrappers=1:nokey=1",
    filePath,
  ]);
  const parsed = Number(stdout.trim());
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error("ffprobe returned invalid duration: " + stdout.trim());
  }
  return parsed;
}

export interface StitchTurnAudioInput {
  speaker: BlitzSpeaker;
  segment?: BlitzSegment;
  pauseAfterMs?: number;
  mp3Buffer: Buffer;
}

export interface StitchBlitzAudioOptions {
  turns: readonly StitchTurnAudioInput[];
  publicDir?: string;
  musicEnabled?: boolean;
  minDurationSec?: number;
  maxDurationSec?: number;
  maxBytes?: number;
  speakerChangePauseMs?: number;
}

export interface StitchBlitzAudioResult {
  mp3Buffer: Buffer;
  durationSec: number;
  bytes: number;
  usedIntro: boolean;
  usedSting: boolean;
  vinnyStartMs: number | null;
  stingStartMs?: number | null;
}

export async function stitchBlitzAudio(
  options: StitchBlitzAudioOptions,
): Promise<StitchBlitzAudioResult> {
  if (options.turns.length === 0) {
    throw new Error("stitchBlitzAudio requires at least one turn.");
  }

  const { ffmpegPath, ffprobePath } = resolveFfmpegBinaries();
  const tempDir = await mkdtemp(join(tmpdir(), "blitz-"));

  try {
    const publicDir = options.publicDir ?? join(process.cwd(), "public");
    const assets = await resolveMusicAssets(publicDir, options.musicEnabled);
    const speakerChangePauseMs = options.speakerChangePauseMs ?? DEFAULT_SPEAKER_CHANGE_PAUSE_MS;

    const firstVinnyIdx = options.turns.findIndex((t) => t.segment === "vinny");
    const stingDurationMs =
      assets.stingPath && firstVinnyIdx >= 0
        ? Math.round((await probeDurationSec(assets.stingPath, ffprobePath).catch(() => 0)) * 1000)
        : null;

    const concatEntries: string[] = [];
    let elapsedMs = 0;
    let vinnyStartMs: number | null = null;
    let stingStartMs: number | null = null;

    if (firstVinnyIdx === 0 && assets.stingPath && stingDurationMs !== null) {
      const win = computeStingWindow(0, stingDurationMs);
      stingStartMs = win.stingStartMs;
      const leadSilencePath = join(tempDir, "pause-sting-lead.wav");
      await execFileAsync(ffmpegPath, [
        "-y",
        "-f",
        "lavfi",
        "-i",
        "anullsrc=r=44100:cl=stereo",
        "-t",
        (win.totalGapMs / 1000).toFixed(3),
        "-c:a",
        "pcm_s16le",
        leadSilencePath,
      ]);
      elapsedMs += win.totalGapMs;
      concatEntries.push("file '" + leadSilencePath.replace(/'/g, "'\\''") + "'");
    }

    for (let i = 0; i < options.turns.length; i += 1) {
      const turn = options.turns[i];
      if (turn.segment === "vinny" && vinnyStartMs === null) {
        vinnyStartMs = Math.round(elapsedMs);
      }

      const rawPath = join(tempDir, "turn-" + i + ".mp3");
      const wavPath = join(tempDir, "turn-" + i + ".wav");
      await writeFile(rawPath, turn.mp3Buffer);

      await execFileAsync(ffmpegPath, [
        "-y",
        "-i",
        rawPath,
        "-af",
        "silenceremove=start_periods=1:start_silence=0.05:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_silence=0.05:start_threshold=-45dB,areverse",
        "-ac",
        "2",
        "-ar",
        "44100",
        "-c:a",
        "pcm_s16le",
        wavPath,
      ]);

      const clipDurationSec = await probeDurationSec(wavPath, ffprobePath).catch(() => 0.5);
      elapsedMs += clipDurationSec * 1000;
      concatEntries.push("file '" + wavPath.replace(/'/g, "'\\''") + "'");

      if (i < options.turns.length - 1) {
        const next = options.turns[i + 1];
        let pauseMs = pauseBetweenTurnsMs(turn, next, speakerChangePauseMs);
        if (i + 1 === firstVinnyIdx && assets.stingPath && stingDurationMs !== null && stingStartMs === null) {
          const win = computeStingWindow(elapsedMs, stingDurationMs);
          stingStartMs = win.stingStartMs;
          pauseMs = win.totalGapMs;
        }

        const silencePath = join(tempDir, "pause-" + i + ".wav");
        await execFileAsync(ffmpegPath, [
          "-y",
          "-f",
          "lavfi",
          "-i",
          "anullsrc=r=44100:cl=stereo",
          "-t",
          (pauseMs / 1000).toFixed(3),
          "-c:a",
          "pcm_s16le",
          silencePath,
        ]);
        elapsedMs += pauseMs;
        concatEntries.push("file '" + silencePath.replace(/'/g, "'\\''") + "'");
      }
    }

    const concatListPath = join(tempDir, "concat.txt");
    const voiceTrackPath = join(tempDir, "voice.wav");
    await writeFile(concatListPath, concatEntries.join("\n"), "utf8");

    await execFileAsync(ffmpegPath, [
      "-y",
      "-f",
      "concat",
      "-safe",
      "0",
      "-i",
      concatListPath,
      "-ac",
      "2",
      "-ar",
      "44100",
      "-c:a",
      "pcm_s16le",
      voiceTrackPath,
    ]);

    let usedIntro = Boolean(assets.introPath);
    let usedSting = Boolean(assets.stingPath && vinnyStartMs !== null);
    let mixedPath = voiceTrackPath;

    if (usedIntro || usedSting) {
      const candidateMixedPath = join(tempDir, "mixed.wav");
      const graph = buildMixFilterGraph({
        hasIntro: usedIntro,
        hasSting: usedSting,
        vinnyStartMs,
        stingStartMs,
      });
      const mixArgs: string[] = ["-y", "-i", voiceTrackPath];
      if (usedIntro && assets.introPath) mixArgs.push("-i", assets.introPath);
      if (usedSting && assets.stingPath) mixArgs.push("-i", assets.stingPath);
      if (graph.filterComplex) {
        mixArgs.push("-filter_complex", graph.filterComplex, "-map", graph.outputLabel);
      }
      mixArgs.push("-ac", "2", "-ar", "44100", "-c:a", "pcm_s16le", candidateMixedPath);

      try {
        await execFileAsync(ffmpegPath, mixArgs);
        mixedPath = candidateMixedPath;
      } catch {
        usedIntro = false;
        usedSting = false;
        mixedPath = voiceTrackPath;
      }
    }

    let measurement: LoudnormMeasurement | null = null;
    try {
      const pass1 = await execFileAsync(ffmpegPath, [
        "-y",
        "-i",
        mixedPath,
        "-af",
        "loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json",
        "-f",
        "null",
        "-",
      ]);
      measurement = parseLoudnormMeasurement(pass1.stderr);
    } catch {
      measurement = null;
    }

    const loudnormFilter = buildLoudnormPass2Args(measurement);
    const out96Path = join(tempDir, "episode-96k.mp3");
    await execFileAsync(ffmpegPath, [
      "-y",
      "-i",
      mixedPath,
      "-af",
      loudnormFilter,
      "-ac",
      "2",
      "-ar",
      "44100",
      "-c:a",
      "libmp3lame",
      "-b:a",
      "96k",
      "-joint_stereo",
      "1",
      out96Path,
    ]);

    const maxBytes = options.maxBytes ?? MAX_DISCORD_AUDIO_BYTES;
    let finalPath = out96Path;
    let finalBuf = await readFile(finalPath);

    if (finalBuf.length > maxBytes) {
      const out64Path = join(tempDir, "episode-64k.mp3");
      await execFileAsync(ffmpegPath, [
        "-y",
        "-i",
        mixedPath,
        "-af",
        loudnormFilter,
        "-ac",
        "2",
        "-ar",
        "44100",
        "-c:a",
        "libmp3lame",
        "-b:a",
        "64k",
        "-joint_stereo",
        "1",
        out64Path,
      ]);
      finalPath = out64Path;
      finalBuf = await readFile(finalPath);
      if (finalBuf.length > maxBytes) {
        throw new Error(
          "Rendered episode MP3 still exceeds size guard (" + finalBuf.length + " bytes > " + maxBytes + ").",
        );
      }
    }

    const durationSec = Math.round(await probeDurationSec(finalPath, ffprobePath));
    const minDurationSec = options.minDurationSec ?? 60;
    const maxDurationSec = options.maxDurationSec ?? 330;
    if (durationSec < minDurationSec || durationSec > maxDurationSec) {
      throw new Error(
        "Rendered episode duration " + durationSec + "s outside bounds " + minDurationSec + "s to " + maxDurationSec + "s.",
      );
    }

    return {
      mp3Buffer: finalBuf,
      durationSec,
      bytes: finalBuf.length,
      usedIntro,
      usedSting,
      vinnyStartMs,
      stingStartMs: usedSting ? stingStartMs : null,
    };
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}
