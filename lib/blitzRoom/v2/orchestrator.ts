import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { copyFile, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { findDenseTurns, limitNumbersPerTurn, recheckNumberLimitedTurns } from "./numberLimit";
import type { BlitzScript } from "../types";
import type { TtsProvider } from "../tts";
import { loadShowrunnerBrief } from "./brief";
import {
  LENGTH_BANDS,
  finalizeWithDisclosure,
  runKeptChecks,
  sanitizeScriptDashesStrict,
} from "./checks";
import { EpisodeCostGuard, estimateCallCostUsd, readCostCapUsd } from "./costGuard";
import { runFactCheck } from "./factCheck";
import { buildFactSheet } from "./factSheet";
import { createV2XaiModelClient, resolveV2ModelConfig, type V2ModelClient } from "./modelClient";
import { writeOfflineEpisodeOutputs } from "./outputs";
import {
  applyLineRewriteResult,
  applyTargetedFixes,
  removeOffendingSentences,
} from "./patcher";
import type { ReadOnlySources } from "./readOnlySources";
import { renderOfflineEpisodeAudio } from "./render";
import { scoreWeek5Redo, type DeliveredEpisodeRecord } from "./scoring";
import type {
  BlitzV2Mode,
  BlitzV2Topic,
  FactCheckIssue,
  FactCheckPassLog,
  FactCheckReport,
  FactSheet,
  HoldReport,
  ModelCallLog,
  RunLog,
  ScoringReport,
} from "./types";
import { parseLineRewriteScreenplay, writeScript, type WriterMaterial } from "./writer";
import { bitsPlanForWriter, buildStandingsSummary, buildTalkingPoints, formatTalkingPointsForWriter, type TalkingPointsResult } from "./talkingPoints";
import { toScreenplay } from "./screenplay";

export interface RunOfflineEpisodeInput {
  mode: BlitzV2Mode;
  seasonYear: number;
  episodeWeekIndex: number;
  outputDir: string;
  sources: ReadOnlySources;
  modelClient?: V2ModelClient;
  ttsProvider?: TtsProvider;
  noAudio?: boolean;
  frozenInputDir?: string;
  scriptModelOverride?: string;
  scriptReasoningOverride?: string;
  factCheckModelOverride?: string;
  costCapUsd?: number;
  publicDir?: string;
  deliveredEpisodesForScoring?: readonly DeliveredEpisodeRecord[];
  now?: Date;
}

export interface RunOfflineEpisodeResult {
  held: boolean;
  outputDir: string;
  runLog: RunLog;
  factSheet: FactSheet;
  factCheckReport: FactCheckReport;
  holdReport: HoldReport | null;
  scoringReport: ScoringReport | null;
  writtenFiles: string[];
}

function getGitHeadShort(): string {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim().slice(0, 7);
  } catch {
    return "unknown";
  }
}

export async function runOfflineEpisode(
  input: RunOfflineEpisodeInput,
): Promise<RunOfflineEpisodeResult> {
  const startedAt = new Date().toISOString();
  const stageDurationsMs: Record<string, number> = {};
  const modelCalls: ModelCallLog[] = [];
  const notes: string[] = [];
  const sourceErrors: import("./readOnlySources").SourceError[] = [];
  const costCapUsd = input.costCapUsd ?? readCostCapUsd();
  const costGuard = new EpisodeCostGuard(costCapUsd);
  const projectedCosts: RunLog["projectedCosts"] = [];
  const checkBudget = (purpose: string, estimateUsd: number) => {
    const check = costGuard.canAfford(estimateUsd);
    projectedCosts.push({
      purpose,
      spentBeforeUsd: costGuard.totalSpentUsd,
      estimatedCallUsd: Number(estimateUsd.toFixed(6)),
      projectedUsd: check.projectedUsd,
      capUsd: costGuard.capUsd,
      allowed: check.ok,
    });
    return check;
  };
  const modelCfg = resolveV2ModelConfig({
    scriptModel: input.scriptModelOverride,
    factCheckModel: input.factCheckModelOverride,
  });
  const client = input.modelClient ?? createV2XaiModelClient();

  const tFactStart = Date.now();
  let frozen: { factPath: string; talkingPath: string; data: Record<string, unknown>; sheetHash: string; talkingHash: string } | null = null;
  let factSheet: FactSheet;
  if (input.frozenInputDir) {
    const dir = resolve(input.frozenInputDir);
    if (dir === resolve(input.outputDir)) throw new Error("Frozen input directory must differ from the output directory.");
    const factPath = join(dir, "fact-sheet.json");
    const talkingPath = join(dir, "talking-points.json");
    const factRaw = await readFile(factPath);
    const talkingRaw = await readFile(talkingPath);
    factSheet = JSON.parse(factRaw.toString("utf8")) as FactSheet;
    const data = JSON.parse(talkingRaw.toString("utf8")) as Record<string, unknown>;
    if (!factSheet || factSheet.version !== 1 || factSheet.mode !== input.mode || !Array.isArray(data.points) || data.points.length === 0) {
      throw new Error("Frozen input does not contain a valid fact sheet and talking points for this mode.");
    }
    frozen = {
      factPath,
      talkingPath,
      data,
      sheetHash: createHash("sha256").update(factRaw).digest("hex"),
      talkingHash: createHash("sha256").update(talkingRaw).digest("hex"),
    };
  } else {
    factSheet = await buildFactSheet({
      mode: input.mode,
      seasonYear: input.seasonYear,
      episodeWeekIndex: input.episodeWeekIndex,
      sources: input.sources,
      now: input.now ?? new Date(),
      sourceErrors,
    });
    for (const entry of sourceErrors) {
      notes.push("Source " + entry.source + " failed: " + entry.error);
    }
  }
  stageDurationsMs.factSheet = Date.now() - tFactStart;

  for (const preview of factSheet.thisWeekPvp.games) {
    if (preview.excludedCompletedResult) {
      notes.push("Preview game " + preview.gameKey + " played before generation, result excluded");
    }
  }

  const brief = loadShowrunnerBrief(input.mode);
  if (input.scriptReasoningOverride) {
    modelCfg.scriptReasoning = input.scriptReasoningOverride;
  }

  const tTalkStart = Date.now();
  const talking: TalkingPointsResult = frozen
    ? {
        points: frozen.data.points as TalkingPointsResult["points"],
        dropped: (frozen.data.dropped ?? []) as TalkingPointsResult["dropped"],
        candidates: [],
        call: null,
        usedModel: Boolean(frozen.data.usedModel),
      }
    : await buildTalkingPoints(factSheet, client, modelCfg.factCheckModel);
  if (talking.call) {
    modelCalls.push(talking.call);
    costGuard.recordSpend(talking.call.costUsd);
  }
  stageDurationsMs.talkingPoints = Date.now() - tTalkStart;
  notes.push("Talking points kept " + talking.points.length + ", dropped " + talking.dropped.length + ", model phrasing " + (talking.usedModel ? "used" : "not used"));
  const material: WriterMaterial = {
    talkingPointsText: formatTalkingPointsForWriter(talking.points),
    bitsPlanText: bitsPlanForWriter(factSheet.bits),
    vinnyBoardText: JSON.stringify({
      seasonRecord: factSheet.vinny.seasonRecord,
      upcomingLines: factSheet.vinny.upcomingLines,
      gradedPicks: factSheet.vinny.gradedPicks,
    }),
    standingsText: buildStandingsSummary(factSheet),
  };

  const passes: FactCheckPassLog[] = [];
  let passCounter = 0;
  let finalScript: BlitzScript | null = null;
  let finalTopics: BlitzV2Topic[] = [];
  let finalClaims: FactCheckReport["finalClaims"] = [];
  let finalIssues: FactCheckIssue[] = [];
  let held = false;
  const holdReasonCodes = new Set<string>();
  let attempts = 0;
  const maxAttempts = 3; // 1 initial + up to 2 regenerations

  if (input.mode === "showcase" && factSheet.bits.skipped.length > 0) {
    held = true;
    holdReasonCodes.add("missing_showcase_bit_data");
    notes.push("Showcase missing bit data: " + factSheet.bits.skipped.map((s) => s.id + " (" + s.reason + ")").join(", "));
  }

  const estWriteOutputTokens = input.mode === "showcase" ? 5000 : 2200;
  const estFactCheckOutputTokens = input.mode === "showcase" ? 2500 : 1200;
  const factSheetChars = JSON.stringify(factSheet).length;

  const tScriptStart = Date.now();
  while (!held && attempts < maxAttempts) {
    attempts += 1;

    const estWriteCost = estimateCallCostUsd(
      modelCfg.scriptModel,
      brief.length + factSheetChars + 2000,
      estWriteOutputTokens,
    );
    if (!checkBudget(attempts > 1 ? "regenerate" : "write", estWriteCost).ok) {
      held = true;
      holdReasonCodes.add("cost_guard");
      break;
    }

    const writeRes = await writeScript(
      {
        brief,
        sheet: factSheet,
        material,
        mode: input.mode,
        model: modelCfg.scriptModel,
        reasoningEffort: modelCfg.scriptReasoning,
      },
      client,
    );
    if (attempts > 1) {
      writeRes.call.purpose = "regenerate";
    }
    modelCalls.push(writeRes.call);
    costGuard.recordSpend(writeRes.call.costUsd);

    if (!writeRes.script) {
      holdReasonCodes.add("writer_parse_or_api_error");
      notes.push(
        "Writer attempt " + attempts + " failed: class " + (writeRes.call.errorClass ?? (writeRes.parseError ? "parse_error" : "unknown")) +
          ", error " + (writeRes.call.errorMessage ?? writeRes.parseError ?? "none") +
          ", raw " + JSON.stringify((writeRes.raw ?? "").slice(0, 600)),
      );
      continue;
    }

    let currentScript = writeRes.script;
    let currentTopics = writeRes.topics;

    let checked = runKeptChecks(currentScript, input.mode);
    currentScript = checked.script;

    const lengthIssue = checked.softIssues.find((i) => i.code === "length_band");
    if (lengthIssue && checked.hardIssues.length === 0) {
      const band = LENGTH_BANDS[input.mode];
      const estLenCost = estimateCallCostUsd(
        modelCfg.scriptModel,
        brief.length + factSheetChars + JSON.stringify(currentScript).length,
        estWriteOutputTokens,
      );
      if (checkBudget("length_rewrite", estLenCost).ok) {
        const lenRes = await writeScript(
          {
            brief,
            sheet: factSheet,
            material,
            mode: input.mode,
            model: modelCfg.scriptModel,
            reasoningEffort: modelCfg.scriptReasoning,
            lengthRewriteOf: {
              script: currentScript,
              topics: currentTopics,
              currentWords: checked.wordCount,
              minWords: band.minWords,
              maxWords: band.maxWords,
              screenplay: toScreenplay(currentScript, currentTopics),
            },
          },
          client,
        );
        modelCalls.push(lenRes.call);
        costGuard.recordSpend(lenRes.call.costUsd);
        if (lenRes.script) {
          const reChecked = runKeptChecks(lenRes.script, input.mode);
          if (reChecked.hardIssues.length === 0) {
            currentScript = reChecked.script;
            currentTopics = lenRes.topics;
            checked = reChecked;
          }
        }
      }
    }

    if (checked.hardIssues.length > 0) {
      for (const h of checked.hardIssues) holdReasonCodes.add("kept_check:" + h.code);
      finalScript = currentScript;
      finalTopics = currentTopics;
      continue;
    }

    const doFactCheck = async (stage: string) => {
      const estFcCost = estimateCallCostUsd(
        modelCfg.factCheckModel,
        factSheetChars + JSON.stringify(currentScript).length + 1500,
        estFactCheckOutputTokens,
      );
      if (!checkBudget("fact_check", estFcCost).ok) {
        holdReasonCodes.add("cost_guard");
        return null;
      }
      const fc = await runFactCheck(
        {
          sheet: factSheet,
          script: currentScript,
          topics: currentTopics,
          model: modelCfg.factCheckModel,
          reasoningEffort: modelCfg.factCheckReasoning,
        },
        client,
      );
      modelCalls.push(fc.call);
      costGuard.recordSpend(fc.call.costUsd);
      passCounter += 1;
      const hardIssues = fc.issues.filter((i) => i.severity === "hard");
      const softIssues = fc.issues.filter((i) => i.severity === "soft");
      const unverifiedCount = fc.claims.filter((c) => !c.verified).length;
      const passLog: FactCheckPassLog = {
        passNumber: passCounter,
        stage,
        verdict: fc.verdict,
        hardIssues: hardIssues.length,
        softIssues: softIssues.length,
        issues: fc.issues,
        fixesApplied: [],
        sentencesRemoved: [],
        claimsCount: fc.claims.length,
        unverifiedClaimsCount: unverifiedCount,
      };
      passes.push(passLog);
      return { fc, passLog, hardIssues };
    };

    const fc1 = await doFactCheck("attempt_" + attempts + "_initial");
    if (!fc1) {
      held = true;
      finalScript = currentScript;
      finalTopics = currentTopics;
      break;
    }

    finalScript = currentScript;
    finalTopics = currentTopics;
    finalClaims = fc1.fc.claims;
    finalIssues = fc1.fc.issues;

    if (fc1.fc.parseError) {
      holdReasonCodes.add("fact_check_malformed");
      continue;
    }

    if (fc1.hardIssues.length === 0) {
      holdReasonCodes.clear();
      break;
    }

    // Step 4: targeted fixes
    const patched = applyTargetedFixes(currentScript, fc1.hardIssues);
    currentScript = sanitizeScriptDashesStrict(patched.script).script;
    fc1.passLog.fixesApplied.push(...patched.applied);
    const remainingHard = patched.remaining.filter((i) => i.severity === "hard");

    // Step 5: one rewrite of flagged lines if hard issues remain
    if (remainingHard.length > 0) {
      const estRewriteCost = estimateCallCostUsd(
        modelCfg.scriptModel,
        brief.length + factSheetChars + 2000,
        1200,
      );
      if (checkBudget("line_rewrite", estRewriteCost).ok) {
        const rewriteRes = await writeScript(
          {
            brief,
            sheet: factSheet,
            material,
            mode: input.mode,
            model: modelCfg.scriptModel,
            reasoningEffort: modelCfg.scriptReasoning,
            rewriteOf: {
              script: currentScript,
              topics: currentTopics,
              issues: remainingHard,
            },
          },
          client,
        );
        modelCalls.push(rewriteRes.call);
        costGuard.recordSpend(rewriteRes.call.costUsd);
        if (rewriteRes.call.ok && rewriteRes.raw) {
          const allowedSet = new Set(remainingHard.map((i) => i.turnIndex));
          const rewriteJson = rewriteRes.raw.trim().startsWith("{") || rewriteRes.raw.includes("\"updates\"")
            ? rewriteRes.raw
            : parseLineRewriteScreenplay(rewriteRes.raw);
          const appliedRewrite = applyLineRewriteResult(currentScript, rewriteJson, allowedSet);
          if (appliedRewrite.ok) {
            currentScript = sanitizeScriptDashesStrict(appliedRewrite.script).script;
          }
        }
      } else {
        held = true;
        holdReasonCodes.add("cost_guard");
        finalScript = currentScript;
        finalTopics = currentTopics;
        break;
      }
    }

    // Step 6: re check once
    const fc2 = await doFactCheck("attempt_" + attempts + "_after_patch_and_rewrite");
    if (!fc2) {
      held = true;
      finalScript = currentScript;
      finalTopics = currentTopics;
      break;
    }
    finalScript = currentScript;
    finalTopics = currentTopics;
    finalClaims = fc2.fc.claims;
    finalIssues = fc2.fc.issues;

    if (!fc2.fc.parseError && fc2.hardIssues.length === 0) {
      const postCheck = runKeptChecks(currentScript, input.mode);
      if (postCheck.hardIssues.length === 0) {
        currentScript = postCheck.script;
        finalScript = currentScript;
        holdReasonCodes.clear();
        break;
      }
    }

    // Step 7: safe sentence removal
    const removal = removeOffendingSentences(currentScript, fc2.hardIssues);
    if (removal.removed.length > 0) {
      currentScript = sanitizeScriptDashesStrict(removal.script).script;
      fc2.passLog.sentencesRemoved.push(...removal.removed);
      const fc3 = await doFactCheck("attempt_" + attempts + "_after_removal");
      if (!fc3) {
        held = true;
        finalScript = currentScript;
        finalTopics = currentTopics;
        break;
      }
      finalScript = currentScript;
      finalTopics = currentTopics;
      finalClaims = fc3.fc.claims;
      finalIssues = fc3.fc.issues;
      if (!fc3.fc.parseError && fc3.hardIssues.length === 0) {
        const postCheck = runKeptChecks(currentScript, input.mode);
        if (postCheck.hardIssues.length === 0) {
          currentScript = postCheck.script;
          finalScript = currentScript;
          holdReasonCodes.clear();
          break;
        }
      }
    }

    for (const hi of finalIssues.filter((i) => i.severity === "hard")) {
      holdReasonCodes.add("fact_check:" + hi.kind);
    }
  }
  stageDurationsMs.scriptAndFactCheck = Date.now() - tScriptStart;

  if (!held && finalScript && holdReasonCodes.size === 0 && !finalIssues.some((i) => i.severity === "hard") && findDenseTurns(finalScript).length > 0) {
    const tNumberStart = Date.now();
    const denseCount = findDenseTurns(finalScript).length;
    const limited = await limitNumbersPerTurn(
      {
        script: finalScript,
        topics: finalTopics,
        brief,
        sheet: factSheet,
        material,
        mode: input.mode,
        model: modelCfg.scriptModel,
        reasoningEffort: modelCfg.scriptReasoning,
        canAffordRewrite: () =>
          checkBudget(
            "line_rewrite",
            estimateCallCostUsd(modelCfg.scriptModel, brief.length + JSON.stringify(material).length + 2000, 1200),
          ).ok,
      },
      client,
    );
    for (const c of limited.calls) {
      modelCalls.push(c);
      costGuard.recordSpend(c.costUsd);
    }
    finalScript = limited.script;
    finalTopics = limited.topics;
    notes.push("Number limit pass: " + denseCount + " dense turns, " + limited.splitIndexes.length + " split into two turns, " + findDenseTurns(finalScript).length + " still over 2 numbers");

    const est = estimateCallCostUsd(modelCfg.factCheckModel, factSheetChars + JSON.stringify(finalScript).length + 1500, estFactCheckOutputTokens);
    if (!checkBudget("fact_check", est).ok) {
      held = true;
      holdReasonCodes.add("cost_guard");
      finalClaims = [];
    } else {
      const checkedNumbers = await recheckNumberLimitedTurns(
        limited,
        { claims: finalClaims, issues: finalIssues },
        { sheet: factSheet, model: modelCfg.factCheckModel, reasoningEffort: modelCfg.factCheckReasoning },
        client,
      );
      let fc = checkedNumbers.result;
      modelCalls.push(fc.call);
      costGuard.recordSpend(fc.call.costUsd);
      finalClaims = checkedNumbers.all.claims;
      finalIssues = checkedNumbers.all.issues;
      passCounter += 1;
      const log: FactCheckPassLog = {
        passNumber: passCounter,
        stage: "number_limit_rewrite",
        verdict: fc.verdict,
        hardIssues: fc.issues.filter((i) => i.severity === "hard").length,
        softIssues: fc.issues.filter((i) => i.severity === "soft").length,
        issues: fc.issues,
        fixesApplied: [],
        sentencesRemoved: [],
        claimsCount: fc.claims.length,
        unverifiedClaimsCount: fc.claims.filter((c) => !c.verified).length,
      };
      passes.push(log);
      if (fc.parseError) {
        holdReasonCodes.add("fact_check_malformed");
      } else {
        const hard = fc.issues.filter((i) => i.severity === "hard");
        if (hard.length > 0) {
          const removal = removeOffendingSentences(finalScript, hard);
          if (removal.removed.length > 0) {
            finalScript = sanitizeScriptDashesStrict(removal.script).script;
            log.sentencesRemoved.push(...removal.removed);
            const again = await recheckNumberLimitedTurns(
              { ...limited, script: finalScript, indexMap: finalScript.turns.map((_, i) => i) },
              { claims: finalClaims, issues: finalIssues },
              { sheet: factSheet, model: modelCfg.factCheckModel, reasoningEffort: modelCfg.factCheckReasoning },
              client,
            );
            fc = again.result;
            modelCalls.push(fc.call);
            costGuard.recordSpend(fc.call.costUsd);
            finalClaims = again.all.claims;
            finalIssues = again.all.issues;
            passCounter += 1;
            passes.push({
              passNumber: passCounter,
              stage: "number_limit_after_removal",
              verdict: fc.verdict,
              hardIssues: fc.issues.filter((i) => i.severity === "hard").length,
              softIssues: fc.issues.filter((i) => i.severity === "soft").length,
              issues: fc.issues,
              fixesApplied: [],
              sentencesRemoved: [],
              claimsCount: fc.claims.length,
              unverifiedClaimsCount: fc.claims.filter((c) => !c.verified).length,
            });
          }
        }
        if (fc.parseError) holdReasonCodes.add("fact_check_malformed");
        for (const hi of finalIssues.filter((i) => i.severity === "hard")) holdReasonCodes.add("fact_check:" + hi.kind);
        for (const h of runKeptChecks(finalScript, input.mode).hardIssues) holdReasonCodes.add("kept_check:" + h.code);
      }
    }
    stageDurationsMs.numberLimit = Date.now() - tNumberStart;
  }

  const finalHardIssues = finalIssues.filter((i) => i.severity === "hard");
  if (!finalScript || finalHardIssues.length > 0 || holdReasonCodes.size > 0) {
    held = true;
    if (holdReasonCodes.size === 0) {
      holdReasonCodes.add("unresolved_hard_issues");
    }
  }

  if (finalScript) {
    finalScript = finalizeWithDisclosure(finalScript);
    finalTopics = [...finalTopics.slice(0, finalScript.turns.length - 1), "disclosure"];
  }

  const factCheckReport: FactCheckReport = {
    finalVerdict: held ? "fail" : "pass",
    passes,
    finalClaims,
    finalUnverifiedClaims: finalClaims.filter((c) => !c.verified),
    finalIssues,
  };

  let holdReport: HoldReport | null = null;
  if (held) {
    const flaggedTurnIndexes = Array.from(new Set(finalHardIssues.map((i) => i.turnIndex))).sort((a, b) => a - b);
    holdReport = {
      held: true,
      reasonCodes: Array.from(holdReasonCodes),
      hardIssueCount: finalHardIssues.length,
      softIssueCount: finalIssues.filter((i) => i.severity === "soft").length,
      flaggedTurnIndexes,
      costGuardTriggered: costGuard.isTriggered,
      attempts,
      summary:
        factSheet.episodeWeekLabel +
        " (" +
        input.mode +
        ") held offline after " +
        attempts +
        " attempt(s): " +
        Array.from(holdReasonCodes).join(", "),
    };
  }

  let audioResult = {
    rendered: false,
    ttsProvider: null as string | null,
    ttsChars: 0,
    ttsEstimatedCostUsd: 0,
    path: null as string | null,
    durationSec: null as number | null,
    bytes: null as number | null,
    usedIntro: false,
    usedSting: false,
    reasonIfSkipped: held ? "Episode held due to unresolved issues" : input.noAudio ? "Skipped via no-audio flag" : undefined,
  };

  const tAudioStart = Date.now();
  if (!held && !input.noAudio && finalScript) {
    const rendered = await renderOfflineEpisodeAudio({
      script: finalScript,
      mode: input.mode,
      outputDir: input.outputDir,
      publicDir: input.publicDir,
      ttsProvider: input.ttsProvider,
    });
    audioResult = {
      rendered: rendered.rendered,
      ttsProvider: rendered.ttsProvider,
      ttsChars: rendered.ttsChars,
      ttsEstimatedCostUsd: rendered.ttsEstimatedCostUsd,
      path: rendered.path,
      durationSec: rendered.durationSec,
      bytes: rendered.bytes,
      usedIntro: rendered.usedIntro,
      usedSting: rendered.usedSting,
      reasonIfSkipped: rendered.reasonIfSkipped,
    };
  }
  stageDurationsMs.audioRender = Date.now() - tAudioStart;

  let scoringReport: ScoringReport | null = null;
  if (input.mode === "week" && finalScript) {
    const tScoreStart = Date.now();
    scoringReport = scoreWeek5Redo({
      newScript: finalScript,
      newTopics: finalTopics,
      factSheet,
      factCheckReport,
      totalModelCostUsd: costGuard.totalSpentUsd,
      deliveredEpisodes: input.deliveredEpisodesForScoring,
    });
    stageDurationsMs.scoring = Date.now() - tScoreStart;
  }

  let frozenNote: string | undefined;
  if (frozen) {
    frozenNote = "Using frozen fact sheet and talking points from " + frozen.factPath + ".";
    notes.push(frozenNote);
  }
  const writerCalls = modelCalls.filter((c) => c.purpose === "write" || c.purpose === "regenerate");
  const runLog: RunLog = {
    mode: input.mode,
    writer: {
      requestedModel: modelCfg.scriptModel,
      resolvedModel: writerCalls.length > 0 ? writerCalls[writerCalls.length - 1].resolvedModel : null,
      reasoningEffort: modelCfg.scriptReasoning,
    },
    ...(frozen
      ? {
          frozenInput: {
            factSheetPath: frozen.factPath,
            talkingPointsPath: frozen.talkingPath,
            factSheetSha256: frozen.sheetHash,
            talkingPointsSha256: frozen.talkingHash,
            note: frozenNote ?? "",
          },
        }
      : {}),
    episodeWeekIndex: input.episodeWeekIndex,
    episodeWeekLabel: factSheet.episodeWeekLabel,
    gitHead: getGitHeadShort(),
    startedAt,
    finishedAt: new Date().toISOString(),
    stageDurationsMs,
    attempts,
    modelCalls,
    totalModelCostUsd: costGuard.totalSpentUsd,
    costCapUsd,
    costGuardTriggered: costGuard.isTriggered,
    costCapOverride: input.costCapUsd !== undefined || Boolean(process.env.BLITZ_V2_COST_CAP_USD),
    projectedCosts,
    ttsProvider: audioResult.ttsProvider,
    ttsChars: audioResult.ttsChars,
    ttsEstimatedCostUsd: audioResult.ttsEstimatedCostUsd,
    audio: {
      rendered: audioResult.rendered,
      path: audioResult.path,
      durationSec: audioResult.durationSec,
      bytes: audioResult.bytes,
      usedIntro: audioResult.usedIntro,
      usedSting: audioResult.usedSting,
      reasonIfSkipped: audioResult.reasonIfSkipped,
    },
    held,
    holdReasonCodes: Array.from(holdReasonCodes),
    blockedCalls: [...input.sources.blockedCalls],
    notes,
  };

  const written = await writeOfflineEpisodeOutputs({
    outputDir: input.outputDir,
    mode: input.mode,
    script: finalScript,
    topics: finalTopics,
    factSheet,
    factCheckReport,
    runLog,
    holdReport,
    scoringReport,
    talkingPoints: { points: talking.points, dropped: talking.dropped, candidateCount: talking.candidates.length, usedModel: talking.usedModel },
  });

  if (frozen) {
    // Preserve the frozen input byte for byte.
    await copyFile(frozen.factPath, join(input.outputDir, "fact-sheet.json"));
    await copyFile(frozen.talkingPath, join(input.outputDir, "talking-points.json"));
  }

  return {
    held,
    outputDir: input.outputDir,
    runLog,
    factSheet,
    factCheckReport,
    holdReport,
    scoringReport,
    writtenFiles: written.files,
  };
}
