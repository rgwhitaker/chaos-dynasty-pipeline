import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { formatRuntimeLabel } from "../showNotes";
import { stripAllSpeechTags } from "../speechTags";
import type { BlitzScript, BlitzSpeaker } from "../types";
import { BIT_REGISTRY } from "./bits";
import { sanitizeAllDashes } from "./checks";
import type {
  BitId,
  BlitzV2Mode,
  BlitzV2Topic,
  FactCheckReport,
  FactSheet,
  HoldReport,
  RunLog,
  ScoringReport,
} from "./types";

const SPEAKER_DISPLAY: Record<BlitzSpeaker, string> = {
  moe: "Big Moe",
  ice: "Ice",
  vinny: "Vinny Castellano",
  dev: "Dev",
};

const BIT_NAME_BY_ID = new Map<BitId, string>(BIT_REGISTRY.map((b) => [b.id, b.name]));

export function formatV2TranscriptMarkdown(input: {
  script: BlitzScript;
  topics: readonly BlitzV2Topic[];
  mode: BlitzV2Mode;
  durationSec: number | null;
  held: boolean;
}): string {
  const lines: string[] = [];
  const title = sanitizeAllDashes(input.script.title);
  lines.push("# " + title + (input.held ? " (HELD)" : ""));
  lines.push("");
  lines.push("Mode: " + input.mode);
  lines.push("Runtime: " + (input.durationSec ? formatRuntimeLabel(input.durationSec) : "unrendered"));
  lines.push("");

  let lastBitTopic: string | null = null;

  input.script.turns.forEach((turn, idx) => {
    const topic = input.topics[idx] ?? (turn.segment === "disclosure" ? "disclosure" : "other");
    if (input.mode === "showcase" && topic.startsWith("bit:") && topic !== lastBitTopic) {
      const bitId = topic.slice(4) as BitId;
      const bitName = BIT_NAME_BY_ID.get(bitId) ?? bitId;
      lines.push("## Bit: " + sanitizeAllDashes(bitName));
      lines.push("");
      lastBitTopic = topic;
    } else if (!topic.startsWith("bit:")) {
      lastBitTopic = null;
    }

    const speakerName = SPEAKER_DISPLAY[turn.speaker] ?? turn.speaker;
    const cleanText = sanitizeAllDashes(stripAllSpeechTags(turn.text));
    lines.push("**" + speakerName + ":** [" + topic + "] " + cleanText);
    lines.push("");
  });

  return lines.map((l) => (l ? sanitizeAllDashes(l) : "")).join("\n").trim() + "\n";
}

function sanitizeJsonText(obj: unknown): string {
  return JSON.stringify(obj, null, 2)
    .replace(new RegExp(String.fromCharCode(0x2014), "g"), ", ")
    .replace(new RegExp(String.fromCharCode(0x2013), "g"), ", ")
    .replace(/-{2,}/g, ", ") + "\n";
}

export interface WriteOfflineOutputsInput {
  outputDir: string;
  mode: BlitzV2Mode;
  script: BlitzScript | null;
  topics: BlitzV2Topic[];
  factSheet: FactSheet;
  factCheckReport: FactCheckReport;
  runLog: RunLog;
  holdReport?: HoldReport | null;
  scoringReport?: ScoringReport | null;
  talkingPoints?: unknown;
}

export async function writeOfflineEpisodeOutputs(
  input: WriteOfflineOutputsInput,
): Promise<{ files: string[] }> {
  await mkdir(input.outputDir, { recursive: true });
  const written: string[] = [];

  const factSheetPath = join(input.outputDir, "fact-sheet.json");
  await writeFile(factSheetPath, sanitizeJsonText(input.factSheet), "utf8");
  written.push(factSheetPath);

  const factCheckPath = join(input.outputDir, "fact-check-report.json");
  await writeFile(factCheckPath, sanitizeJsonText(input.factCheckReport), "utf8");
  written.push(factCheckPath);

  if (input.script) {
    const scriptPath = join(input.outputDir, "script.json");
    await writeFile(
      scriptPath,
      sanitizeJsonText({ ...input.script, topics: input.topics, held: input.runLog.held }),
      "utf8",
    );
    written.push(scriptPath);

    const transcriptPath = join(input.outputDir, "transcript.md");
    const md = formatV2TranscriptMarkdown({
      script: input.script,
      topics: input.topics,
      mode: input.mode,
      durationSec: input.runLog.audio.durationSec,
      held: input.runLog.held,
    });
    await writeFile(transcriptPath, md, "utf8");
    written.push(transcriptPath);
  }

  const holdPath = join(input.outputDir, "hold-report.json");
  if (input.holdReport) {
    await writeFile(holdPath, sanitizeJsonText({ ...input.holdReport, writtenAt: input.runLog.finishedAt }), "utf8");
    written.push(holdPath);
  } else {
    // A successful run clears any hold report left by an earlier failed run in this folder.
    await rm(holdPath, { force: true });
  }

  if (input.talkingPoints !== undefined) {
    const tpPath = join(input.outputDir, "talking-points.json");
    await writeFile(tpPath, sanitizeJsonText(input.talkingPoints), "utf8");
    written.push(tpPath);
  }

  if (input.scoringReport) {
    const scoringPath = join(input.outputDir, "scoring.json");
    await writeFile(scoringPath, sanitizeJsonText(input.scoringReport), "utf8");
    written.push(scoringPath);
  }

  const runPath = join(input.outputDir, "run.json");
  await writeFile(runPath, sanitizeJsonText(input.runLog), "utf8");
  written.push(runPath);

  return { files: written };
}
