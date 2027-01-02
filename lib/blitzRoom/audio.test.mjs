import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { access, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import vm from "node:vm";
import ffmpegStatic from "ffmpeg-static";
import ffprobeStatic from "ffprobe-static";
import ts from "typescript";

const execFileAsync = promisify(execFile);

function loadTs(relPath, deps = {}) {
  const source = readFileSync(new URL(relPath, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext("(function(exports, require, module) {" + compiled + "\n})", {
    console, Date, Math, JSON, Map, Set, Array, Object, Number, String, Boolean, RegExp, Error,
    Buffer, Promise, process, fetch, AbortSignal,
  })(mod.exports, (name) => deps[name], mod);
  return mod.exports;
}

const audio = loadTs("./audio.ts", {
  "node:child_process": { execFile },
  "node:fs/promises": { access, mkdtemp, readFile, rm, stat, writeFile },
  "node:os": { tmpdir },
  "node:path": { join },
  "node:util": { promisify },
  "ffmpeg-static": { default: ffmpegStatic },
  "ffprobe-static": { default: ffprobeStatic, path: ffprobeStatic.path },
});

test("resolveMusicAssets degrades gracefully to voice-only when audio files are absent", async () => {
  const emptyDir = await mkdtemp(join(tmpdir(), "blitz-empty-pub-"));
  try {
    const cacheDir = await mkdtemp(join(tmpdir(), "blitz-empty-cache-"));
    const res = await audio.resolveMusicAssets(emptyDir, true, {
      cacheDir,
      fetchFn: async () => ({ ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) }),
      synthesize: async () => null,
    });
    assert.equal(res.introPath, null);
    assert.equal(res.stingPath, null);
    await rm(cacheDir, { recursive: true, force: true });

    const graph = audio.buildMixFilterGraph({ hasIntro: false, hasSting: false, vinnyStartMs: 1200 });
    assert.equal(graph.filterComplex, null);
    assert.equal(graph.outputLabel, "0:a");
  } finally {
    await rm(emptyDir, { recursive: true, force: true });
  }
});

test("buildMixFilterGraph builds sidechain ducking intro + delayed sting filter graph", () => {
  const graph = audio.buildMixFilterGraph({ hasIntro: true, hasSting: true, vinnyStartMs: 2500 });
  assert.ok(graph.filterComplex.includes("adelay=5500:all=1"));
  assert.ok(graph.filterComplex.includes("sidechaincompress=threshold=0.03:ratio=8"));
  assert.ok(graph.filterComplex.includes("amix=inputs=2:normalize=0:duration=longest"));
  assert.ok(graph.filterComplex.includes("adelay=8000:all=1"));
});

test("parseLoudnormMeasurement and buildLoudnormPass2Args handle finite and non-finite outputs", () => {
  const sampleStderr = 'frame=10\n{\n"input_i": "-18.40",\n"input_tp": "-2.10",\n"input_lra": "6.50",\n"input_thresh": "-28.90",\n"target_offset": "0.35"\n}';
  const parsed = audio.parseLoudnormMeasurement(sampleStderr);
  assert.equal(parsed.input_i, -18.4);
  const pass2 = audio.buildLoudnormPass2Args(parsed);
  assert.ok(pass2.includes("measured_I=-18.4"));
  assert.ok(pass2.includes("linear=true"));

  const fallback = audio.buildLoudnormPass2Args(null);
  assert.equal(fallback, "loudnorm=I=-16:TP=-1.5:LRA=11");
});

test("stitchBlitzAudio renders a real stereo MP3 via ffmpeg-static on synthetic sine clips", async () => {
  const workDir = await mkdtemp(join(tmpdir(), "blitz-sine-"));
  try {
    const clip1Path = join(workDir, "c1.mp3");
    const clip2Path = join(workDir, "c2.mp3");
    await execFileAsync(ffmpegStatic, ["-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=1.2", "-c:a", "libmp3lame", "-b:a", "96k", clip1Path]);
    await execFileAsync(ffmpegStatic, ["-y", "-f", "lavfi", "-i", "sine=frequency=660:duration=1.2", "-c:a", "libmp3lame", "-b:a", "96k", clip2Path]);

    const [b1, b2] = await Promise.all([readFile(clip1Path), readFile(clip2Path)]);
    const stitched = await audio.stitchBlitzAudio({
      turns: [
        { speaker: "moe", segment: "cold_open", mp3Buffer: b1 },
        { speaker: "vinny", segment: "vinny", mp3Buffer: b2 },
      ],
      publicDir: workDir,
      musicEnabled: false,
      minDurationSec: 1,
      maxDurationSec: 30,
    });

    assert.ok(stitched.mp3Buffer.length > 1000);
    assert.ok(stitched.durationSec >= 2);
    assert.equal(stitched.usedIntro, false);
    assert.ok(stitched.vinnyStartMs > 0);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});

test("v3: Dev lookup transitions get a 900 to 1200 ms pause, normal gaps are 350 ms across speakers and 300 ms for the same speaker, and segment transitions 600 ms", () => {
  assert.equal(audio.DEV_LOOKUP_PAUSE_MS, 1050);
  assert.ok(audio.DEV_LOOKUP_PAUSE_MS >= 900 && audio.DEV_LOOKUP_PAUSE_MS <= 1200);
  for (const prev of ["moe", "ice", "vinny"]) {
    assert.equal(audio.pauseBetweenTurnsMs({ speaker: prev, segment: "rounds" }, { speaker: "dev", segment: "rounds" }), 1050);
  }
  assert.equal(audio.pauseBetweenTurnsMs({ speaker: "ice", segment: "rounds" }, { speaker: "dev", segment: "vinny" }), 1050, "lookup pause wins over segment transition");
  assert.equal(audio.pauseBetweenTurnsMs({ speaker: "dev", segment: "rounds" }, { speaker: "dev", segment: "rounds" }), 300);
  assert.equal(audio.pauseBetweenTurnsMs({ speaker: "dev", segment: "rounds" }, { speaker: "moe", segment: "rounds" }), 350);
  assert.equal(audio.pauseBetweenTurnsMs({ speaker: "moe", segment: "rounds" }, { speaker: "ice", segment: "rounds" }), 350);
  assert.equal(audio.pauseBetweenTurnsMs({ speaker: "moe", segment: "rounds" }, { speaker: "moe", segment: "rounds" }), 300);
  assert.equal(audio.pauseBetweenTurnsMs({ speaker: "moe", segment: "rounds" }, { speaker: "vinny", segment: "vinny" }), 600);
  assert.equal(audio.pauseBetweenTurnsMs({ speaker: "vinny", segment: "vinny" }, { speaker: "ice", segment: "close" }), 600);
});

test("v3: stitched audio is longer when a Dev lookup pause is inserted", async () => {
  const workDir = await mkdtemp(join(tmpdir(), "blitz-devpause-"));
  try {
    const clip = join(workDir, "clip.mp3");
    await execFileAsync(ffmpegStatic, ["-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=0.6", "-ac", "2", "-ar", "44100", clip]);
    const mp3Buffer = await readFile(clip);
    const render = async (turns) => (await audio.stitchBlitzAudio({ turns: turns.map((t) => ({ ...t, mp3Buffer })), musicEnabled: false, minDurationSec: 0, maxDurationSec: 1000 })).durationSec;
    const cohost = await render(Array.from({ length: 6 }, (_, i) => ({ speaker: i % 2 === 0 ? "moe" : "ice", segment: "rounds" })));
    const lookup = await render(Array.from({ length: 6 }, (_, i) => ({ speaker: i % 2 === 0 ? "ice" : "dev", segment: "rounds" })));
    assert.ok(lookup - cohost >= 2 && lookup - cohost <= 3, "lookup extra " + (lookup - cohost));
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});

const mp3Bytes = () => Buffer.concat([Buffer.from("ID3"), Buffer.alloc(64, 1)]);

test("music assets prefer the local public/audio file over cache and remote", async () => {
  const pub = await mkdtemp(join(tmpdir(), "blitz-pub-"));
  const cacheDir = await mkdtemp(join(tmpdir(), "blitz-cache-"));
  try {
    const { mkdir } = await import("node:fs/promises");
    await mkdir(join(pub, "audio"));
    await writeFile(join(pub, "audio", "cbr_intro.mp3"), mp3Bytes());
    await writeFile(join(cacheDir, "cbr_intro.mp3"), mp3Bytes());
    let fetched = 0;
    const res = await audio.resolveMusicAsset("cbr_intro.mp3", pub, { cacheDir, fetchFn: async () => { fetched += 1; throw new Error("no"); } });
    assert.equal(res, join(pub, "audio", "cbr_intro.mp3"));
    assert.equal(fetched, 0);
  } finally {
    await rm(pub, { recursive: true, force: true });
    await rm(cacheDir, { recursive: true, force: true });
  }
});

test("music assets use the cached copy before fetching remotely", async () => {
  const pub = await mkdtemp(join(tmpdir(), "blitz-pub-"));
  const cacheDir = await mkdtemp(join(tmpdir(), "blitz-cache-"));
  try {
    await writeFile(join(cacheDir, "cbr_sting.mp3"), mp3Bytes());
    let fetched = 0;
    const res = await audio.resolveMusicAsset("cbr_sting.mp3", pub, { cacheDir, fetchFn: async () => { fetched += 1; throw new Error("no"); } });
    assert.equal(res, join(cacheDir, "cbr_sting.mp3"));
    assert.equal(fetched, 0);
  } finally {
    await rm(pub, { recursive: true, force: true });
    await rm(cacheDir, { recursive: true, force: true });
  }
});

test("music assets fetch from Supabase Storage public URL and cache the result", async () => {
  const pub = await mkdtemp(join(tmpdir(), "blitz-pub-"));
  const cacheDir = await mkdtemp(join(tmpdir(), "blitz-cache-"));
  try {
    const urls = [];
    const fetchFn = async (url) => { urls.push(String(url)); return { ok: true, status: 200, arrayBuffer: async () => mp3Bytes() }; };
    const res = await audio.resolveMusicAsset("cbr_intro.mp3", pub, { cacheDir, fetchFn, supabaseUrl: "https://example.supabase.co/" });
    assert.equal(res, join(cacheDir, "cbr_intro.mp3"));
    assert.equal(urls[0], "https://example.supabase.co/storage/v1/object/public/chaos-blitz-room-episodes/assets/cbr_intro.mp3");
    assert.ok((await stat(res)).size > 0);
    const again = await audio.resolveMusicAsset("cbr_intro.mp3", pub, { cacheDir, fetchFn });
    assert.equal(again, res);
    assert.equal(urls.length, 1);
    assert.equal(audio.musicAssetPublicUrl("cbr_sting.mp3", "https://example.supabase.co"), "https://example.supabase.co/storage/v1/object/public/chaos-blitz-room-episodes/assets/cbr_sting.mp3");
  } finally {
    await rm(pub, { recursive: true, force: true });
    await rm(cacheDir, { recursive: true, force: true });
  }
});

test("music assets fall back to synthesized audio only when local, cache, and remote all fail", async () => {
  const pub = await mkdtemp(join(tmpdir(), "blitz-pub-"));
  const cacheDir = await mkdtemp(join(tmpdir(), "blitz-cache-"));
  try {
    const synthCalls = [];
    const synthesize = async (name, outPath) => { synthCalls.push(name); await writeFile(outPath, mp3Bytes()); return outPath; };
    const badRemote = async () => ({ ok: true, status: 200, arrayBuffer: async () => Buffer.from("<html>not audio</html>") });
    const res = await audio.resolveMusicAssets(pub, true, { cacheDir, fetchFn: badRemote, synthesize });
    assert.equal(res.introPath, join(cacheDir, "synth_cbr_intro.mp3"));
    assert.equal(res.stingPath, join(cacheDir, "synth_cbr_sting.mp3"));
    assert.deepEqual(synthCalls.sort(), ["cbr_intro.mp3", "cbr_sting.mp3"]);
    const off = await audio.resolveMusicAssets(pub, false, { cacheDir });
    assert.equal(off.introPath, null);
  } finally {
    await rm(pub, { recursive: true, force: true });
    await rm(cacheDir, { recursive: true, force: true });
  }
});

test("synthesized fallback writes a playable MP3", async () => {
  const dir = await mkdtemp(join(tmpdir(), "blitz-synth-"));
  try {
    const out = await audio.synthesizeMusicAsset("cbr_sting.mp3", join(dir, "s.mp3"));
    assert.ok(out);
    assert.ok((await stat(out)).size > 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("computeStingWindow inserts clean pre and post padding around the full sting with zero overlap", () => {
  assert.equal(audio.STING_PRE_PAD_MS, 300);
  assert.equal(audio.STING_POST_PAD_MS, 450);
  const win = audio.computeStingWindow(10000, 1590);
  assert.equal(win.stingStartMs, 10300);
  assert.equal(win.totalGapMs, 300 + 1590 + 450);
  assert.equal(win.nextTurnStartMs, 10000 + 300 + 1590 + 450);
  assert.ok(win.stingStartMs - 10000 >= 250, "preceding speaker finishes cleanly before sting");
  assert.ok(win.nextTurnStartMs - (win.stingStartMs + 1590) >= 450, "next speaker starts cleanly after sting");
});

test("stitchBlitzAudio keeps zero voice overlap before and after the transition sting", async () => {
  const workDir = await mkdtemp(join(tmpdir(), "blitz-sting-gap-"));
  try {
    const { mkdir } = await import("node:fs/promises");
    await mkdir(join(workDir, "audio"));
    const clip1Path = join(workDir, "c1.mp3");
    const clip2Path = join(workDir, "c2.mp3");
    const stingPath = join(workDir, "audio", "cbr_sting.mp3");
    await execFileAsync(ffmpegStatic, ["-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=1.0", "-ac", "2", "-ar", "44100", "-c:a", "libmp3lame", "-b:a", "96k", clip1Path]);
    await execFileAsync(ffmpegStatic, ["-y", "-f", "lavfi", "-i", "sine=frequency=660:duration=1.0", "-ac", "2", "-ar", "44100", "-c:a", "libmp3lame", "-b:a", "96k", clip2Path]);
    await execFileAsync(ffmpegStatic, ["-y", "-f", "lavfi", "-i", "sine=frequency=330:duration=1.5", "-ac", "2", "-ar", "44100", "-c:a", "libmp3lame", "-b:a", "96k", stingPath]);

    const [b1, b2] = await Promise.all([readFile(clip1Path), readFile(clip2Path)]);
    const stitched = await audio.stitchBlitzAudio({
      turns: [
        { speaker: "moe", segment: "rounds", mp3Buffer: b1 },
        { speaker: "vinny", segment: "vinny", mp3Buffer: b2 },
      ],
      publicDir: workDir,
      musicEnabled: true,
      minDurationSec: 1,
      maxDurationSec: 30,
    });

    assert.equal(stitched.usedSting, true);
    assert.ok(stitched.stingStartMs !== null && stitched.stingStartMs !== undefined);
    assert.ok(stitched.vinnyStartMs !== null);
    // Turn 1 is ~1000ms, so sting starts at ~1300ms (at least 250ms after turn 1 ends)
    assert.ok(stitched.stingStartMs >= 1200, "stingStartMs should wait for turn 1 plus pre pad: " + stitched.stingStartMs);
    // Sting is ~1500ms plus 450ms post pad = ~1950ms between stingStartMs and vinnyStartMs
    const postStingSpan = stitched.vinnyStartMs - stitched.stingStartMs;
    assert.ok(postStingSpan >= 1900, "vinnyStartMs must leave full sting duration plus 450ms breathing room: " + postStingSpan);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});
