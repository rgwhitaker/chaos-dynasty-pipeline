#!/usr/bin/env node
/**
 * Private offline CLI for Blitz Room v2 review episodes.
 * Writes only to a local directory outside the repository.
 * Makes zero database writes, zero storage writes, and zero Discord calls.
 */
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

export function parseOfflineCliArgs(argv) {
  const opts = {
    mode: null,
    week: null,
    out: "/workspace/blitz-redesign-review/",
    noAudio: false,
    scriptModel: undefined,
    factCheckModel: undefined,
    costCap: undefined,
    folder: undefined,
    scriptReasoning: undefined,
    frozenFrom: undefined,
  };

  const stripFlagPrefix = (arg) => arg.replace(/^-+/, "");

  for (let i = 0; i < argv.length; i += 1) {
    const raw = argv[i];
    if (!raw.startsWith("-")) continue;
    const stripped = stripFlagPrefix(raw);
    const eqIdx = stripped.indexOf("=");
    const key = eqIdx >= 0 ? stripped.slice(0, eqIdx) : stripped;
    const val = eqIdx >= 0 ? stripped.slice(eqIdx + 1) : argv[i + 1];

    if (key === "no-audio") {
      opts.noAudio = true;
      continue;
    }
    if (key === "mode" && val) {
      opts.mode = val;
      if (eqIdx < 0) i += 1;
    } else if (key === "week" && val) {
      opts.week = Number(val);
      if (eqIdx < 0) i += 1;
    } else if (key === "out" && val) {
      opts.out = val;
      if (eqIdx < 0) i += 1;
    } else if (key === "script-model" && val) {
      opts.scriptModel = val;
      if (eqIdx < 0) i += 1;
    } else if (key === "folder" && val) {
      opts.folder = val;
      if (eqIdx < 0) i += 1;
    } else if (key === "script-reasoning" && val) {
      opts.scriptReasoning = val;
      if (eqIdx < 0) i += 1;
    } else if (key === "frozen-from" && val) {
      opts.frozenFrom = val;
      if (eqIdx < 0) i += 1;
    } else if (key === "cost-cap" && val) {
      opts.costCap = Number(val);
      if (eqIdx < 0) i += 1;
    } else if (key === "factcheck-model" && val) {
      opts.factCheckModel = val;
      if (eqIdx < 0) i += 1;
    }
  }

  return opts;
}

export function validateOfflineCliOptions(opts, env = process.env, repoRoot = REPO_ROOT) {
  if (typeof env.BLITZ_SCRIPT_ENGINE === "string" && env.BLITZ_SCRIPT_ENGINE.trim() === "v1") {
    throw new Error("Refusing to run offline v2 CLI when BLITZ_SCRIPT_ENGINE is explicitly set to v1.");
  }
  if (opts.costCap !== undefined && (!Number.isFinite(opts.costCap) || opts.costCap <= 0)) {
    throw new Error("Option cost cap must be a positive number of dollars.");
  }
  if (opts.mode !== "showcase" && opts.mode !== "week") {
    throw new Error("Option mode is required and must be showcase or week.");
  }
  if (opts.mode === "week" && opts.week !== 5) {
    throw new Error("Option week must be 5 for mode week in this review phase.");
  }
  if (opts.folder !== undefined && !/^[a-z0-9][a-z0-9-]*$/.test(opts.folder)) {
    throw new Error("Option folder must be a simple folder name.");
  }
  const resolvedOut = resolve(opts.out);
  const rel = relative(repoRoot, resolvedOut);
  if (rel === "" || (!rel.startsWith("..") && !rel.startsWith("/"))) {
    throw new Error("Refusing to write offline output inside the repository: " + resolvedOut);
  }
  const episodeDir = join(resolvedOut, opts.folder ?? (opts.mode === "showcase" ? "showcase" : "week5-redo"));
  if (opts.frozenFrom !== undefined && resolve(opts.frozenFrom) === resolve(episodeDir)) {
    throw new Error("Frozen input directory must differ from the output directory.");
  }
  return {
    ...opts,
    resolvedOut,
    episodeDir,
  };
}

async function main() {
  const opts = parseOfflineCliArgs(process.argv.slice(2));
  const validated = validateOfflineCliOptions(opts, process.env, REPO_ROOT);

  process.env.BLITZ_SCRIPT_ENGINE = "v2";

  const { createLiveReadOnlySources, installOfflineFetchGuard } = await import(
    "../lib/blitzRoom/v2/readOnlySources.ts"
  );
  const { runOfflineEpisode } = await import("../lib/blitzRoom/v2/orchestrator.ts");

  const blockedCalls = [];
  const restoreFetch = installOfflineFetchGuard(blockedCalls);

  try {
    const sources = validated.frozenFrom
      ? new Proxy(
          { blockedCalls },
          {
            get(target, prop) {
              if (prop in target) return target[prop];
              if (prop === "then") return undefined;
              return async () => {
                throw new Error("Frozen input mode does not read live sources.");
              };
            },
          },
        )
      : createLiveReadOnlySources({ blockedCalls });
    const result = await runOfflineEpisode({
      mode: validated.mode,
      seasonYear: 2026,
      episodeWeekIndex: 6, // Week 5 in game is schedule index 6
      outputDir: validated.episodeDir,
      frozenInputDir: validated.frozenFrom ? resolve(validated.frozenFrom) : undefined,
      sources,
      noAudio: validated.noAudio,
      scriptModelOverride: validated.scriptModel,
      scriptReasoningOverride: validated.scriptReasoning,
      factCheckModelOverride: validated.factCheckModel,
      costCapUsd: validated.costCap,
      publicDir: join(REPO_ROOT, "public"),
    });

    console.log(
      JSON.stringify(
        {
          mode: validated.mode,
          outputDir: result.outputDir,
          held: result.held,
          holdReasonCodes: result.runLog.holdReasonCodes,
          attempts: result.runLog.attempts,
          totalModelCostUsd: result.runLog.totalModelCostUsd,
          costCapUsd: result.runLog.costCapUsd,
          costCapOverride: result.runLog.costCapOverride,
          projectedCosts: result.runLog.projectedCosts,
          ttsChars: result.runLog.ttsChars,
          ttsEstimatedCostUsd: result.runLog.ttsEstimatedCostUsd,
          audio: result.runLog.audio,
          blockedCallsCount: result.runLog.blockedCalls.length,
          writtenFiles: result.writtenFiles,
        },
        null,
        2,
      ),
    );

    if (result.held) {
      process.exitCode = 1;
    }
  } finally {
    restoreFetch();
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMain) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  });
}
