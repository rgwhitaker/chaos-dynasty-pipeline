#!/usr/bin/env node
/**
 * Recompress existing Blitz Room episode audio to mono 40 kbps at 32 kHz.
 * Default is a dry run: list the plan and exit without writing anything.
 * Pass apply only after backups exist. This phase does not apply.
 */
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { createClient } from "@supabase/supabase-js";
import ffmpegStatic from "ffmpeg-static";
import ffprobeStatic from "ffprobe-static";

const execFileAsync = promisify(execFile);
const BUCKET = "chaos-blitz-room-episodes";
const BACKUP_DIR = "/workspace/chaos-dynasty-backups/blitz-audio";
const SPEECH_ENCODE_ARGS = ["-ac", "1", "-ar", "32000", "-c:a", "libmp3lame", "-b:a", "40k"];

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

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Missing Supabase URL or service role key.");
  const client = createClient(url, key, { auth: { persistSession: false } });
  const objects = (await listObjects(client)).sort((a, b) => a.path.localeCompare(b.path));
  const audio = objects.filter((o) => o.path.toLowerCase().endsWith(".mp3"));
  const skipped = objects.filter((o) => !o.path.toLowerCase().endsWith(".mp3"));

  const plan = [];
  for (const object of audio) {
    plan.push({
      path: object.path,
      bytes: object.bytes,
      action: "recompress",
      settings: "mono 40 kbps 32 kHz",
      upload: "same path, upsert",
    });
  }

  const report = {
    mode: opts.dryRun ? "dry-run" : "apply",
    bucket: BUCKET,
    audioFiles: plan.length,
    skippedNonAudio: skipped.map((o) => ({ path: o.path, bytes: o.bytes, mime: o.mime })),
    plan,
  };
  console.log(JSON.stringify(report, null, 2));

  if (opts.dryRun) return;

  await mkdir(BACKUP_DIR, { recursive: true });
  const manifest = [];
  for (const object of audio) {
    const { data, error } = await client.storage.from(BUCKET).download(object.path);
    if (error || !data) throw new Error("Download failed for " + object.path);
    const original = Buffer.from(await data.arrayBuffer());
    const localName = object.path.replaceAll("/", "__");
    const originalPath = join(BACKUP_DIR, localName);
    await writeFile(originalPath, original);
    const sha256 = createHash("sha256").update(original).digest("hex");
    const before = await probe(originalPath);
    const encodedPath = originalPath + ".recompressed.mp3";
    await execFileAsync(ffmpegStatic, ["-y", "-i", originalPath, ...SPEECH_ENCODE_ARGS, encodedPath]);
    const after = await probe(encodedPath);
    if (Math.abs(after.durationSec - before.durationSec) > 1) {
      throw new Error("Duration changed by more than 1 second for " + object.path);
    }
    const encoded = await readFile(encodedPath);
    const { error: uploadError } = await client.storage.from(BUCKET).upload(object.path, encoded, {
      contentType: "audio/mpeg",
      upsert: true,
    });
    if (uploadError) throw new Error("Upload failed for " + object.path + ": " + uploadError.message);
    const { data: pub } = client.storage.from(BUCKET).getPublicUrl(object.path);
    const head = await fetch(pub.publicUrl, { method: "HEAD" });
    const length = Number(head.headers.get("content-length") ?? 0);
    if (head.status !== 200 || length !== encoded.length) {
      throw new Error("HEAD check failed for " + object.path + ": " + head.status + " length " + length);
    }
    const { data: rows, error: rowError } = await client
      .from("dynasty_blitz_episodes")
      .select("id, storage_path, audio_bytes, duration_sec")
      .eq("storage_path", object.path);
    if (rowError) throw new Error("Episode lookup failed: " + rowError.message);
    for (const row of rows ?? []) {
      const { error: updateError } = await client
        .from("dynasty_blitz_episodes")
        .update({ audio_bytes: encoded.length, duration_sec: Math.round(after.durationSec) })
        .eq("id", row.id);
      if (updateError) throw new Error("Episode update failed: " + updateError.message);
    }
    manifest.push({
      path: object.path,
      bytes: original.length,
      sha256,
      recompressedBytes: encoded.length,
      originalDurationSec: before.durationSec,
      recompressedDurationSec: after.durationSec,
      episodeRowsUpdated: (rows ?? []).length,
    });
  }
  await writeFile(join(BACKUP_DIR, "recompress-manifest.json"), JSON.stringify(manifest, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
