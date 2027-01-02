import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createTsLoader } from "./testLoader.mjs";
import { makeMockSources } from "./testMockSources.mjs";

const loader = createTsLoader();
const load = (name) => loader.load(join(loader.REPO_ROOT, name));
const screenplay = load("lib/blitzRoom/v2/screenplay.ts");
const audioDefaults = load("lib/blitzRoom/audio.ts");
const voices = load("lib/blitzRoom/voices.ts");
const live = load("lib/blitzRoom/v2/live.ts");

const plain = (value) => JSON.parse(JSON.stringify(value));

async function mockedStitch(markers, musicEnabled = true) {
  const dir = await mkdtemp(join(tmpdir(), "blitz-polish-"));
  try {
    await mkdir(join(dir, "audio"));
    await writeFile(join(dir, "audio", "cbr_intro.mp3"), Buffer.from("intro"));
    await writeFile(join(dir, "audio", "cbr_sting.mp3"), Buffer.from("sting"));
    const calls = [];
    const execFile = (file, args, options, callback) => {
      const cb = [options, callback].find((v) => typeof v === "function");
      calls.push({ file, args });
      if (file === "mock-ffprobe") {
        const target = args[args.length - 1];
        cb(null, target.endsWith("cbr_sting.mp3") ? "1.5" : "30", "");
      } else {
        if (args[args.length - 1]?.endsWith("episode-40k-mono.mp3")) {
          writeFile(args[args.length - 1], Buffer.from("audio")).then(
            () => cb(null, "", ""),
            (error) => cb(error),
          );
        } else {
          cb(null, "", "");
        }
      }
    };
    execFile[Symbol.for("nodejs.util.promisify.custom")] = (...args) =>
      new Promise((resolve, reject) => {
        execFile(...args, (error, stdout, stderr) => {
          if (error) reject(error);
          else resolve({ stdout, stderr });
        });
      });
    const custom = createTsLoader({
      "node:child_process": { execFile },
      "ffmpeg-static": "mock-ffmpeg",
      "ffprobe-static": { path: "mock-ffprobe" },
    });
    const audio = custom.load(join(custom.REPO_ROOT, "lib/blitzRoom/audio.ts"));
    const raw = markers.map((m) => "## " + m + "\n" + (m === "VINNY" ? "VINNY" : "MOE") + ": Here we go.").join("\n");
    const parsed = screenplay.parseScreenplay(raw);
    assert.ok(parsed.script, parsed.parseError);
    const turns = [
      ...parsed.script.turns,
      { speaker: "dev", text: "Disclosure.", segment: "disclosure" },
    ].map((t) => ({
      speaker: t.speaker,
      segment: t.segment,
      ...(t.sectionKey ? { sectionKey: t.sectionKey } : {}),
      mp3Buffer: Buffer.from("turn"),
    }));
    const previous = {
      ffmpeg: process.env.FFMPEG_PATH,
      ffprobe: process.env.FFPROBE_PATH,
    };
    process.env.FFMPEG_PATH = "mock-ffmpeg";
    process.env.FFPROBE_PATH = "mock-ffprobe";
    let result;
    try {
      result = await audio.stitchBlitzAudio({
        turns,
        publicDir: dir,
        musicEnabled,
        minDurationSec: 1,
        maxDurationSec: 1000,
      });
    } finally {
      if (previous.ffmpeg === undefined) delete process.env.FFMPEG_PATH;
      else process.env.FFMPEG_PATH = previous.ffmpeg;
      if (previous.ffprobe === undefined) delete process.env.FFPROBE_PATH;
      else process.env.FFPROBE_PATH = previous.ffprobe;
    }
    const mix = calls.find((c) => c.args.includes("-filter_complex"));
    return { result, calls, mix };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function delayedStings(mix) {
  assert.ok(mix, "expected a mix call");
  const graph = mix.args[mix.args.indexOf("-filter_complex") + 1];
  return {
    graph,
    delays: [...graph.matchAll(/adelay=(\d+):all=1\[sting_delayed(?:_\d+)?\]/g)].map((m) => Number(m[1])),
  };
}

test("every segment change after the intro gets one delayed sting", async () => {
  const { result, mix } = await mockedStitch(["INTRO", "DEEP DIVE", "BIT", "VINNY", "CLOSE"]);
  assert.equal(result.usedSting, true);
  assert.equal(result.stingStartsMs.length, 4);
  assert.ok(result.stingStartsMs.every((start) => start > 30000));
  const { graph, delays } = delayedStings(mix);
  assert.deepEqual(
    delays,
    plain(result.stingStartsMs).map((start) => start + audioDefaults.INTRO_DELAY_MS),
  );
  assert.equal(delays.length, 4);
  assert.match(graph, /\[2:a\]asplit=4/);
  assert.match(graph, /amix=inputs=4:normalize=0/);
  assert.equal(mix.args.filter((a) => a.endsWith("cbr_sting.mp3")).length, 1);
  const gap = 300 + 1500 + 450;
  assert.equal(result.vinnyStartMs, 3 * 30000 + 3 * gap);
});

test("only VINNY after INTRO gets one sting, and intro alone gets none", async () => {
  const one = await mockedStitch(["INTRO", "VINNY"]);
  assert.equal(one.result.stingStartsMs.length, 1);
  assert.equal(one.result.stingStartsMs[0], 30300);
  assert.equal(one.result.vinnyStartMs, 30000 + 300 + 1500 + 450);
  assert.equal(delayedStings(one.mix).delays.length, 1);

  const intro = await mockedStitch(["INTRO"]);
  assert.deepEqual(plain(intro.result.stingStartsMs), []);
  assert.equal(intro.result.usedSting, false);
});

test("repeated markers add no stings, while previews and different bits do", async () => {
  const { result } = await mockedStitch([
    "INTRO",
    "INTRO",
    "DEEP DIVE",
    "DEEP DIVE",
    "PREVIEW",
    "BIT tape_room",
    "BIT tape_room",
    "BIT receipts_desk",
    "VINNY",
    "VINNY",
    "CLOSE",
  ]);
  assert.equal(result.stingStartsMs.length, 6);
});

test("segments use the longer transition pause when no sting plays", async () => {
  const { result, calls } = await mockedStitch(["INTRO", "DEEP DIVE", "PREVIEW"], false);
  assert.deepEqual(plain(result.stingStartsMs), []);
  const pauses = calls
    .filter((c) => c.args[c.args.length - 1]?.includes("pause-"))
    .map((c) => Number(c.args[c.args.indexOf("-t") + 1]));
  assert.deepEqual(pauses, [0.6, 0.6, 1.05]);
});

test("pause constants and voice speeds match the pacing settings", () => {
  assert.equal(audioDefaults.DEFAULT_SPEAKER_CHANGE_PAUSE_MS, 350);
  assert.equal(audioDefaults.DEFAULT_SAME_SPEAKER_PAUSE_MS, 300);
  assert.equal(audioDefaults.DEFAULT_SEGMENT_TRANSITION_PAUSE_MS, 600);
  assert.equal(audioDefaults.DEV_LOOKUP_PAUSE_MS, 1050);
  assert.equal(audioDefaults.STING_PRE_PAD_MS, 300);
  assert.equal(audioDefaults.STING_POST_PAD_MS, 450);
  assert.deepEqual(plain(voices.BLITZ_VOICE_SPEEDS), { moe: 0.92, ice: 0.92, vinny: 0.9, dev: 0.98 });
});

test("live cleanup splits a 60 word turn at a sentence and keeps a 30 word turn", async () => {
  const words = (word, n) => Array.from({ length: n }, () => word).join(" ");
  const long = words("alpha", 30) + ". " + words("bravo", 30) + ".";
  const short = words("charlie", 15) + ". " + words("delta", 15) + ".";
  assert.equal(long.split(" ").length, 60);
  assert.equal(short.split(" ").length, 30);
  const script = [
    "TITLE: Pacing",
    "## INTRO",
    "MOE: " + long,
    "## DEEP DIVE",
    "ICE: " + short,
    "## PREVIEW",
    "MOE: Next week looks fun.",
    "## CLOSE",
    "MOE: Good night.",
  ].join("\n");
  const requests = [];
  const client = {
    async complete(req) {
      requests.push(req);
      return {
        content: req.purpose === "write" ? script : "",
        call: { purpose: req.purpose, requestedModel: req.model, resolvedModel: req.model, costUsd: 0, ok: true },
      };
    },
  };
  const res = await live.runLiveV2Script(
    { vinny: { boardKind: "pvp_lines", gradedPicks: [], upcomingPvp: [], cpuSpotlight: null, futures: null, seasonRecord: { ats: "2-2-0", ou: "1-3-0" } } },
    { seasonYear: 2026, weekIndex: 6, weekLabel: "Week 5", episodeKey: "2026:0:6:regular" },
    { sources: makeMockSources(), modelClient: client, costCapUsd: 1, log: () => {}, warn: () => {} },
  );
  assert.equal(res.passed, true, JSON.stringify(res.report));
  const turns = res.script.turns;
  const split = turns.filter((t) => t.segment === "intro");
  assert.equal(split.length, 2);
  assert.deepEqual(plain(split.map((t) => t.speaker)), ["moe", "moe"]);
  assert.equal(split[0].text, words("alpha", 30) + ".");
  assert.equal(split[1].text, words("bravo", 30) + ".");
  assert.equal(audioDefaults.pauseBetweenTurnsMs(split[0], split[1]), 300);
  const kept = turns.filter((t) => t.speaker === "ice");
  assert.equal(kept.length, 1);
  assert.equal(kept[0].text, short);
  assert.equal(kept[0].sectionKey, "pvp_deep_dive");
  assert.equal(turns.find((t) => t.text === "Next week looks fun.").sectionKey, "pvp_preview");
});

test("brief contains the entertainment tone, handoff and short line guidance without long dashes", async () => {
  const brief = await readFile(join(loader.REPO_ROOT, "lib/blitzRoom/v2/brief.md"), "utf8");
  assert.ok(brief.includes("This show is for entertainment, made for a group of adult friends."));
  assert.ok(brief.includes("Start every segment with a clear spoken handoff that tells the listener what's next, in a host's own words, for example Moe tossing to Vinny's corner."));
  assert.ok(brief.includes("Keep lines short, one thought per line, and let people react. Use commas and periods for natural beats. Nobody talks for more than about three sentences in a row."));
  assert.ok(brief.includes("About six minutes"));
  assert.equal(/-{2,}|[\u2013\u2014]/.test(brief), false);
});
