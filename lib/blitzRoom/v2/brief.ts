import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { BlitzV2Mode } from "./types";

const MODULE_DIR = dirname(fileURLToPath(import.meta.url));

export function resolveBriefPath(mode: BlitzV2Mode, baseDir: string = MODULE_DIR): string {
  return join(baseDir, mode === "showcase" ? "brief.showcase.md" : "brief.md");
}

export function loadShowrunnerBrief(mode: BlitzV2Mode, baseDir: string = MODULE_DIR): string {
  const filePath = resolveBriefPath(mode, baseDir);
  return readFileSync(filePath, "utf8").trim();
}

const STYLE_EXAMPLE_LEAD_IN =
  "Here is a short example of how this show sounds. It uses fake teams, coaches and players, and it shows only one part of a show. Copy the feel: quick reactions, people cutting in, real arguments, ribbing, a stat dropped and then challenged, a side joke that comes back later. Never reuse its lines, jokes, phrases, nicknames or facts. Your show follows the structure above, not this example.";

export function loadStyleExample(weekIndex: number, rushmoreWeek = false): string {
  const index = ((weekIndex % 3) + 3) % 3;
  const file = rushmoreWeek ? "example4.md" : "example" + String(index + 1) + ".md";
  const filePath = join(MODULE_DIR, "examples", file);
  return STYLE_EXAMPLE_LEAD_IN + "\n\n" + readFileSync(filePath, "utf8").trim();
}
