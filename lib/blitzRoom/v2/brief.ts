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
