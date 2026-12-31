import type { BlitzScriptEngine } from "./types";

export function readBlitzScriptEngine(env: NodeJS.ProcessEnv = process.env): BlitzScriptEngine {
  const raw = env.BLITZ_SCRIPT_ENGINE;
  if (typeof raw !== "string") return "v1";
  return raw.trim() === "v2" ? "v2" : "v1";
}

export function isBlitzV2Enabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return readBlitzScriptEngine(env) === "v2";
}
