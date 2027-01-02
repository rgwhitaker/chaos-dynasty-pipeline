import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recompressEpisode, selectEpisodeObjects } from "./recompress-blitz-audio.mjs";


test("recompress script defaults to a dry run that lists the plan and exits", () => {
  const source = readFileSync(new URL("./recompress-blitz-audio.mjs", import.meta.url), "utf8");
  assert.match(source, /dryRun: !argv.includes\("apply"\) \|\| argv.includes\("dry-run"\)/);
  assert.match(source, /if \(opts.dryRun\) return;/);
  assert.match(source, /mode: opts.dryRun \? "dry-run" : "apply"/);
});


test("recompress selects only episode storage paths and always skips assets", () => {
  const objects = [
    { path: "2026/regular/episode.mp3" },
    { path: "assets/cbr_intro.mp3" },
    { path: "assets/cbr_sting.mp3" },
    { path: "pilot/unmatched.mp3" },
    { path: "restore-test/copy.mp3" },
  ];
  const selected = selectEpisodeObjects(objects, [
    "2026/regular/episode.mp3",
    "assets/cbr_intro.mp3",
    "assets/cbr_sting.mp3",
  ]);
  assert.deepEqual(selected.map((o) => o.path), ["2026/regular/episode.mp3"]);
});

test("recompress rerun preserves existing backups and skips mono 32 kHz audio", async () => {
  const backupDir = await mkdtemp(join(tmpdir(), "blitz-recompress-test-"));
  try {
    let stored = Buffer.from("original audio");
    let uploads = 0;
    const client = {
      storage: {
        from: () => ({
          download: async () => ({ data: new Blob([stored]), error: null }),
          upload: async (_path, body) => {
            stored = Buffer.from(body);
            uploads += 1;
            return { error: null };
          },
        }),
      },
    };
    const deps = {
      probe: async (path) => {
        const text = (await readFile(path)).toString();
        return text === "compressed audio"
          ? { durationSec: 10, channels: 1, sampleRate: 32000 }
          : { durationSec: 10, channels: 2, sampleRate: 44100 };
      },
      encode: async (_input, output) => writeFile(output, "compressed audio"),
      checkPublic: async () => {},
    };
    const backupPath = join(backupDir, "2026__episode.mp3");
    await writeFile(backupPath, "original audio");
    const run = () =>
      recompressEpisode({
        client,
        object: { path: "2026/episode.mp3" },
        episodeRows: [],
        deps,
        backupDir,
      });

    const first = await run();
    assert.equal(first.channels, 1);
    const second = await run();
    assert.equal(second.skipped, true);
    assert.equal(uploads, 1);
    assert.equal((await readFile(backupPath)).toString(), "original audio");

    stored = Buffer.from("different original");
    await assert.rejects(run(), /refusing to overwrite/);
    assert.equal((await readFile(backupPath)).toString(), "original audio");
    assert.equal(uploads, 1);
  } finally {
    await rm(backupDir, { recursive: true, force: true });
  }
});
