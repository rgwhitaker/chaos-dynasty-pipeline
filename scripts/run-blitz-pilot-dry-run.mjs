#!/usr/bin/env node
/**
 * Commissioner-only private Preseason Pilot Episode dry-run CLI helper.
 *
 * Generates the pilot episode, runs the full two-stage quality gate, renders MP3 audio,
 * and saves it to disk (default: /tmp/chaos-blitz-pilot-dry-run.mp3) WITHOUT posting to #lobby.
 * Row is marked is_dry_run = true so it is excluded from /blitz-room and RSS.
 *
 * Usage:
 *   npx tsx scripts/run-blitz-pilot-dry-run.mjs [out=/tmp/chaos-blitz-pilot-dry-run.mp3]
 */
import { resolve } from "node:path";

const args = process.argv.slice(2);
let outPath = "/tmp/chaos-blitz-pilot-dry-run.mp3";
for (let i = 0; i < args.length; i += 1) {
  if ((args[i] === "-o" || args[i] === "-out" || args[i] === "out") && args[i + 1]) {
    outPath = resolve(args[i + 1]);
  } else if (args[i].startsWith("out=")) {
    outPath = resolve(args[i].slice(4));
  }
}

const { runPilotDryRun } = await import("../bot/blitzRoom.ts");
const result = await runPilotDryRun({ outputAudioPath: outPath });

console.log(JSON.stringify({
  episodeId: result.episodeId,
  passedGate: result.passedGate,
  attempts: result.report.attempts.length,
  durationSec: result.durationSec,
  audioBytes: result.audioBuffer?.length ?? 0,
  audioUrl: result.audioUrl,
  savedPath: result.savedPath,
  title: result.script?.title ?? null,
  failures: result.passedGate
    ? []
    : (result.report.attempts[result.report.attempts.length - 1]?.failures ?? []),
}, null, 2));

if (!result.passedGate) {
  process.exitCode = 1;
}
