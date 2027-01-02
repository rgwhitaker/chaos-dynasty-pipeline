#!/usr/bin/env node
/**
 * Recompress existing Blitz Room episode audio to mono 40 kbps at 32 kHz.
 * Default is a dry run: list the plan and exit without writing anything.
 * Pass apply only after backups exist.
 */
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { createClient } from "@supabase/supabase-js";
import ffmpegStatic from "ffmpeg-static";
import ffprobeStatic from "ffprobe-static";

const execFileAsync = promisify(execFile);
const BUCKET = "chaos-blitz-room-episodes";
const BACKUP_DIR = "/workspace/chaos-dynasty-backups/blitz-audio";
const SPEECH_ENCODE_ARGS = ["-ac", "1", "-ar", "32000", "-c:a", "libmp3lame", "-b:a", "40k"];

function hash(data) {
  return createHash("sha256").update(data).digest("hex");
}

function parseArgs(argv) {
  return {
    apply: argv.includes("apply"),
    dryRun: !argv.includes("apply") || argv.includes("dry-run"),
  };
}

async function listObjects(client, prefix = "") {
  const out = [];
  const { data, error } = await client.storage.from(BUCKET).list(prefix, { limit: 1000 });
  if (error) throw new Error("Failed to list " + (prefix || BUCKET) + ": " + error.message);
  for (const item of data ?? []) {
    const path = prefix ? prefix + "/" + item.name : item.name;
    if (path === "assets" || path.startsWith("assets/")) continue;
    if (item.id === null || item.metadata === null) {
      out.push(...(await listObjects(client, path)));
    } else {
      out.push({
        path,
        bytes: Number(item.metadata?.size ?? 0),
        mime: String(item.metadata?.mimetype ?? ""),
      });
    }
  }
  return out;
}

async function probe(path) {
  const { stdout } = await execFileAsync(ffprobeStatic.path, [
    "-v",
    "error",
    "-show_entries",
    "format=duration:stream=codec_name,channels,sample_rate,bit_rate",
    "-of",
    "json",
    path,
  ]);
  const parsed = JSON.parse(stdout);
  const stream = (parsed.streams ?? [])[0] ?? {};
  return {
    durationSec: Number(parsed.format?.duration ?? 0),
    channels: Number(stream.channels ?? 0),
    sampleRate: Number(stream.sample_rate ?? 0),
    bitRate: Number(stream.bit_rate ?? 0),
    codec: String(stream.codec_name ?? ""),
  };
}

export function selectEpisodeObjects(objects, episodePaths) {
  const allowed = new Set(episodePaths);
  return objects.filter(
    (o) =>
      !o.path.startsWith("assets/") &&
      o.path.toLowerCase().endsWith(".mp3") &&
      allowed.has(o.path),
  );
}

export async function preserveOriginalBackup(backupPath, original) {
  try {
    await writeFile(backupPath, original, { flag: "wx" });
    return original;
  } catch (error) {
    if (error?.code !== "EEXIST") throw error;
    const existing = await readFile(backupPath);
    if (hash(existing) !== hash(original)) {
      throw new Error("Existing backup differs from the current object; refusing to overwrite " + backupPath);
    }
    return existing;
  }
}

export async function recompressEpisode({ client, object, episodeRows, deps, backupDir = BACKUP_DIR }) {
  const tools = {
    probe,
    async encode(input, output) {
      await execFileAsync(ffmpegStatic, ["-n", "-i", input, ...SPEECH_ENCODE_ARGS, output]);
    },
    async checkPublic(objectPath, size) {
      const { data: pub } = client.storage.from(BUCKET).getPublicUrl(objectPath);
      let status = 0;
      let length = 0;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const head = await fetch(pub.publicUrl, { method: "HEAD" });
        status = head.status;
        length = Number(head.headers.get("content-length") ?? 0);
        if (status === 200 && length === size) return;
        if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 1000));
      }
      throw new Error("HEAD check failed for " + objectPath + ": " + status + " length " + length);
    },
    ...deps,
  };

  const { data, error } = await client.storage.from(BUCKET).download(object.path);
  if (error || !data) throw new Error("Download failed for " + object.path);
  const original = Buffer.from(await data.arrayBuffer());
  const tempDir = await mkdtemp(join(tmpdir(), "blitz-recompress-"));
  try {
    const currentPath = join(tempDir, "current.mp3");
    await writeFile(currentPath, original);
    const before = await tools.probe(currentPath);
    if (before.channels === 1 && before.sampleRate === 32000) {
      return { path: object.path, skipped: true, reason: "already mono 32 kHz" };
    }

    const localName = object.path.replaceAll("/", "__");
    const originalPath = join(backupDir, localName);
    await preserveOriginalBackup(originalPath, original);
    const encodedPath = join(tempDir, "recompressed.mp3");
    await tools.encode(originalPath, encodedPath);
    const after = await tools.probe(encodedPath);
    if (
      !Number.isFinite(after.durationSec) ||
      !Number.isFinite(before.durationSec) ||
      after.durationSec <= 0 ||
      Math.abs(after.durationSec - before.durationSec) > 1
    ) {
      throw new Error("Duration changed by more than 1 second for " + object.path);
    }
    if (after.channels !== 1 || after.sampleRate !== 32000) {
      throw new Error("Recompressed audio is not mono 32 kHz for " + object.path);
    }
    const encoded = await readFile(encodedPath);
    const { error: uploadError } = await client.storage.from(BUCKET).upload(object.path, encoded, {
      contentType: "audio/mpeg",
      upsert: true,
    });
    if (uploadError) throw new Error("Upload failed for " + object.path + ": " + uploadError.message);

    // Update RSS metadata before checking the public CDN response.
    const rows = episodeRows.filter((row) => row.storage_path === object.path);
    for (const row of rows) {
      const { error: updateError } = await client
        .from("dynasty_blitz_episodes")
        .update({ audio_bytes: encoded.length, duration_sec: Math.round(after.durationSec) })
        .eq("id", row.id);
      if (updateError) throw new Error("Episode update failed: " + updateError.message);
    }
    const result = {
      path: object.path,
      bytes: original.length,
      sha256: hash(original),
      recompressedBytes: encoded.length,
      recompressedSha256: hash(encoded),
      originalDurationSec: before.durationSec,
      recompressedDurationSec: after.durationSec,
      channels: after.channels,
      sampleRate: after.sampleRate,
      episodeRowsUpdated: rows.length,
    };
    try {
      await tools.checkPublic(object.path, encoded.length);
      result.publicCheck = "ok";
    } catch (checkError) {
      result.publicCheck = checkError instanceof Error ? checkError.message : String(checkError);
    }
    return result;
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Missing Supabase URL or service role key.");
  const client = createClient(url, key, { auth: { persistSession: false } });
  const objects = (await listObjects(client)).sort((a, b) => a.path.localeCompare(b.path));
  const episodeRows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await client
      .from("dynasty_blitz_episodes")
      .select("id, storage_path, audio_bytes, duration_sec")
      .not("storage_path", "is", null)
      .order("id", { ascending: true })
      .range(from, from + 999);
    if (error) throw new Error("Episode lookup failed: " + error.message);
    episodeRows.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  const audio = selectEpisodeObjects(objects, episodeRows.map((row) => row.storage_path));
  const selected = new Set(audio.map((o) => o.path));
  const skipped = objects.filter((o) => !selected.has(o.path));

  const plan = audio.map((object) => ({
    path: object.path,
    bytes: object.bytes,
    action: "recompress",
    settings: "mono 40 kbps 32 kHz",
    upload: "same path, upsert",
  }));

  console.log(
    JSON.stringify(
      {
        mode: opts.dryRun ? "dry-run" : "apply",
        bucket: BUCKET,
        audioFiles: plan.length,
        skipped: skipped.map((o) => ({ path: o.path, bytes: o.bytes, mime: o.mime })),
        plan,
      },
      null,
      2,
    ),
  );

  if (opts.dryRun) return;

  await mkdir(BACKUP_DIR, { recursive: true });
  const manifest = [];
  const manifestPath = join(BACKUP_DIR, "recompress-manifest-" + Date.now() + ".json");
  try {
    for (const object of audio) {
      const result = await recompressEpisode({ client, object, episodeRows });
      manifest.push(result);
      console.log(JSON.stringify(result));
      if (result.publicCheck && result.publicCheck !== "ok") {
        throw new Error(result.publicCheck);
      }
    }
  } finally {
    await writeFile(manifestPath, JSON.stringify(manifest, null, 2), { flag: "wx" });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
