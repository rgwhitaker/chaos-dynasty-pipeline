import type {
  BlitzEpisodePacket,
  BlitzEpisodeRow,
  BlitzScript,
  QualityGateAttemptRecord,
  QualityGateFailure,
  QualityGateReport,
} from "../types";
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
import { findDenseTurns, limitNumbersPerTurn, recheckNumberLimitedTurns } from "./numberLimit";
import {
  applyLineRewriteResult,
  applyTargetedFixes,
  removeOffendingSentences,
} from "./patcher";
import { createLiveReadOnlySources, sourceErrorText, type DynastyScheduleRow, type ReadOnlySources, type SourceError } from "./readOnlySources";
import { toScreenplay } from "./screenplay";
import {
  bitsPlanForWriter,
  buildStandingsSummary,
  buildTalkingPoints,
  formatTalkingPointsForWriter,
  type TalkingPointsResult,
} from "./talkingPoints";
import type {
  BlitzV2Topic,
  FactCheckIssue,
  FactCheckResult,
  FactCheckPassLog,
  FactCheckReport,
  ModelCallLog,
} from "./types";
import { parseLineRewriteScreenplay, writeScript, type WriterMaterial } from "./writer";

let lastResolvedWriterModel: string | null = null;

export interface LiveV2ScriptDeps {
  sources?: ReadOnlySources;
  modelClient?: V2ModelClient;
  costCapUsd?: number;
  now?: Date;
  previousResolvedWriterModel?: string | null;
  log?: (msg: string) => void;
  warn?: (msg: string) => void;
}

export interface LiveV2ScriptResult {
  passed: boolean;
  script: BlitzScript | null;
  report: QualityGateReport;
}

function logModelCall(call: ModelCallLog, log: (msg: string) => void): void {
  log(
    "[Blitz v2] call=" +
      call.purpose +
      " requested=" +
      call.requestedModel +
      " resolved=" +
      String(call.resolvedModel ?? "none") +
      " reasoning=" +
      String(call.reasoningEffort ?? "default") +
      " prompt=" +
      call.promptTokens +
      " completion=" +
      call.completionTokens +
      " reasoningTokens=" +
      String(call.reasoningTokens ?? 0) +
      " cost=$" +
      call.costUsd.toFixed(6) +
      " ok=" +
      String(call.ok),
  );
}

function factCheckFailures(fc: FactCheckResult): QualityGateFailure[] {
  const failures: QualityGateFailure[] = [];
  if (fc.verdict !== "pass") {
    failures.push({
      stage: "stage_b",
      code: "fact_check_verdict",
      detail: "Fact check returned verdict " + fc.verdict,
    });
  }
  if (!fc.modelClaimsCount) {
    failures.push({
      stage: "stage_b",
      code: "fact_check_no_claims",
      detail: "Fact check model returned no claims",
    });
  }
  return failures;
}

interface LiveDiagnostics {
  snapshot?: () => Record<string, unknown>;
}

/**
 * Live adapter for Blitz Room v2.
 * Read only: builds the v2 fact sheet from live Dynasty API and Supabase reads without calling
 * the live packet builder or performing any database, storage, or Discord writes.
 */
export async function runLiveV2Script(
  packet: BlitzEpisodePacket,
  episode: Pick<BlitzEpisodeRow, "seasonYear" | "weekIndex" | "weekLabel" | "episodeKey">,
  deps: LiveV2ScriptDeps = {},
): Promise<LiveV2ScriptResult> {
  const diagnostics: LiveDiagnostics = {};
  try {
    return await runLiveV2ScriptInner(packet, episode, deps, diagnostics);
  } catch (error) {
    const wrapped = error instanceof Error ? error : new Error(String(error));
    const detail = diagnostics.snapshot ? diagnostics.snapshot() : {};
    const combined = Object.assign(new Error(wrapped.message), { v2RunLog: detail });
    combined.stack = wrapped.stack;
    throw combined;
  }
}

async function runLiveV2ScriptInner(
  packet: BlitzEpisodePacket,
  episode: Pick<BlitzEpisodeRow, "seasonYear" | "weekIndex" | "weekLabel" | "episodeKey">,
  deps: LiveV2ScriptDeps,
  diagnostics: LiveDiagnostics,
): Promise<LiveV2ScriptResult> {
  const startedAt = new Date().toISOString();
  const log = deps.log ?? ((m: string) => console.log(m));
  const warn = deps.warn ?? ((m: string) => console.warn(m));
  const modelCalls: ModelCallLog[] = [];
  const notes: string[] = [];
  const costCapUsd = deps.costCapUsd ?? readCostCapUsd();
  const costGuard = new EpisodeCostGuard(costCapUsd);
  const modelCfg = resolveV2ModelConfig();
  const client = deps.modelClient ?? createV2XaiModelClient();

  const recordCall = (c: ModelCallLog) => {
    modelCalls.push(c);
    costGuard.recordSpend(c.costUsd);
    logModelCall(c, log);
  };

  const baseSources = deps.sources ?? createLiveReadOnlySources({ blockedCalls: [] });
  const sources: ReadOnlySources = {
    ...baseSources,
    loadStoredWeek5Packet: () => ({ vinny: packet.vinny } as Record<string, unknown>),
  };
  const sourceErrors: SourceError[] = [];
  const internalStart = baseSources.sourceErrors?.length ?? 0;
  let factSheetFinished = false;
  diagnostics.snapshot = () => ({
    startedAt,
    sourceErrors: factSheetFinished
      ? [...sourceErrors]
      : [...sourceErrors, ...(baseSources.sourceErrors?.slice(internalStart) ?? [])],
    modelCalls,
    totalModelCostUsd: costGuard.totalSpentUsd,
    costCapUsd,
    notes,
  });

  let schedule: DynastyScheduleRow[] | null = null;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const rows = await sources.listSchedule(episode.seasonYear);
      if (Array.isArray(rows) && rows.length > 0) {
        schedule = rows;
        break;
      }
      sourceErrors.push({ source: "listSchedule", error: "Schedule attempt " + attempt + " returned no games" });
    } catch (error) {
      sourceErrors.push({
        source: "listSchedule",
        error: "Schedule attempt " + attempt + " failed: " + sourceErrorText(error),
      });
    }
    warn("[Blitz v2] " + sourceErrors[sourceErrors.length - 1].error);
  }

  if (!schedule) {
    const detail = "Schedule unavailable after 2 attempts";
    return {
      passed: false,
      script: null,
      report: {
        passed: false,
        attempts: [
          {
            attempt: 0,
            script: null,
            stageAPassed: false,
            stageBPassed: null,
            failures: [{ stage: "stage_a", code: "schedule_unavailable", detail }],
          },
        ],
        holdReason: "quality_gate",
        engine: "v2",
        v2RunLog: {
          engine: "v2",
          startedAt,
          finishedAt: new Date().toISOString(),
          episodeKey: episode.episodeKey,
          episodeWeekLabel: episode.weekLabel,
          attempts: 0,
          totalModelCostUsd: costGuard.totalSpentUsd,
          costCapUsd,
          held: true,
          holdReasonCodes: ["schedule_unavailable"],
          sourceErrors,
          modelCalls,
          notes: [detail],
        },
      },
    };
  }
  const verifiedSchedule = schedule;
  sources.listSchedule = async () => verifiedSchedule;

  const factSheet = await buildFactSheet({
    mode: "week",
    seasonYear: episode.seasonYear,
    episodeWeekIndex: episode.weekIndex,
    sources,
    now: deps.now ?? new Date(),
    sourceErrors,
  });
  factSheetFinished = true;
  for (const entry of sourceErrors) {
    if (entry.source !== "listSchedule") {
      warn("[Blitz v2] Source " + entry.source + " failed: " + entry.error);
    }
  }

  const brief = loadShowrunnerBrief("week");
  const talking: TalkingPointsResult = await buildTalkingPoints(factSheet, client, modelCfg.factCheckModel);
  if (talking.call) {
    recordCall(talking.call);
  }
  notes.push(
    "Talking points kept " +
      talking.points.length +
      ", dropped " +
      talking.dropped.length +
      ", model phrasing " +
      (talking.usedModel ? "used" : "not used"),
  );

  const material: WriterMaterial = {
    talkingPointsText: formatTalkingPointsForWriter(talking.points),
    bitsPlanText: bitsPlanForWriter(factSheet.bits),
    vinnyBoardText: JSON.stringify({
      seasonRecord: factSheet.vinny.seasonRecord,
      upcomingLines: factSheet.vinny.upcomingLines,
      gradedPicks: factSheet.vinny.gradedPicks,
      ledger: factSheet.vinny.ledger,
    }),
    standingsText: buildStandingsSummary(factSheet),
  };

  const passes: FactCheckPassLog[] = [];
  const attemptRecords: QualityGateAttemptRecord[] = [];
  let passCounter = 0;
  let finalScript: BlitzScript | null = null;
  let finalTopics: BlitzV2Topic[] = [];
  let finalClaims: FactCheckReport["finalClaims"] = [];
  let finalIssues: FactCheckIssue[] = [];
  let held = false;
  const holdReasonCodes = new Set<string>();
  let attempts = 0;
  const maxAttempts = 3; // 1 initial + up to 2 immediate retries

  const estWriteOutputTokens = 2200;
  const estFactCheckOutputTokens = 1200;
  const factSheetChars = JSON.stringify(factSheet).length;

  while (!held && attempts < maxAttempts) {
    attempts += 1;
    const attemptFailures: QualityGateFailure[] = [];

    const estWriteCost = estimateCallCostUsd(
      modelCfg.scriptModel,
      brief.length + JSON.stringify(material).length + 2000,
      estWriteOutputTokens,
    );
    if (!costGuard.canAfford(estWriteCost).ok) {
      held = true;
      holdReasonCodes.add("cost_guard");
      attemptFailures.push({ stage: "stage_a", code: "cost_guard", detail: "Projected cost exceeded cap $" + costCapUsd.toFixed(2) });
      attemptRecords.push({ attempt: attempts, script: null, stageAPassed: false, stageBPassed: null, failures: attemptFailures });
      break;
    }

    const writeRes = await writeScript(
      {
        brief,
        sheet: factSheet,
        material,
        mode: "week",
        model: modelCfg.scriptModel,
        reasoningEffort: modelCfg.scriptReasoning,
      },
      client,
    );
    if (attempts > 1) {
      writeRes.call.purpose = "regenerate";
    }
    recordCall(writeRes.call);

    if (!writeRes.script) {
      holdReasonCodes.add("writer_parse_or_api_error");
      const detail = "Writer attempt " + attempts + " failed: " + (writeRes.call.errorMessage ?? writeRes.parseError ?? "unknown");
      notes.push(detail);
      attemptFailures.push({ stage: "stage_a", code: "writer_error", detail });
      attemptRecords.push({ attempt: attempts, script: null, stageAPassed: false, stageBPassed: null, failures: attemptFailures });
      continue;
    }

    let currentScript = writeRes.script;
    let currentTopics = writeRes.topics;
    let latestFailures: QualityGateFailure[] = [];
    let checked = runKeptChecks(currentScript, "week");
    currentScript = checked.script;

    const lengthIssue = checked.softIssues.find((i) => i.code === "length_band");
    if (lengthIssue && checked.hardIssues.length === 0) {
      const band = LENGTH_BANDS.week;
      const estLenCost = estimateCallCostUsd(
        modelCfg.scriptModel,
        brief.length + JSON.stringify(material).length + JSON.stringify(currentScript).length,
        estWriteOutputTokens,
      );
      if (costGuard.canAfford(estLenCost).ok) {
        const lenRes = await writeScript(
          {
            brief,
            sheet: factSheet,
            material,
            mode: "week",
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
        recordCall(lenRes.call);
        if (lenRes.script) {
          const reChecked = runKeptChecks(lenRes.script, "week");
          if (reChecked.hardIssues.length === 0) {
            currentScript = reChecked.script;
            currentTopics = lenRes.topics;
            checked = reChecked;
          }
        }
      }
    }

    if (checked.hardIssues.length > 0) {
      for (const h of checked.hardIssues) {
        holdReasonCodes.add("kept_check:" + h.code);
        attemptFailures.push({ stage: "stage_a", code: h.code, detail: h.detail });
      }
      finalScript = currentScript;
      finalTopics = currentTopics;
      attemptRecords.push({ attempt: attempts, script: null, stageAPassed: false, stageBPassed: null, failures: attemptFailures });
      continue;
    }

    const doFactCheck = async (stage: string) => {
      const estFcCost = estimateCallCostUsd(
        modelCfg.factCheckModel,
        factSheetChars + JSON.stringify(currentScript).length + 1500,
        estFactCheckOutputTokens,
      );
      if (!costGuard.canAfford(estFcCost).ok) {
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
      recordCall(fc.call);
      passCounter += 1;
      const hardIssues = fc.issues.filter((i) => i.severity === "hard");
      const softIssues = fc.issues.filter((i) => i.severity === "soft");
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
        unverifiedClaimsCount: fc.claims.filter((c) => !c.verified).length,
      };
      passes.push(passLog);
      latestFailures = factCheckFailures(fc);
      return { fc, passLog, hardIssues };
    };

    const fc1 = await doFactCheck("attempt_" + attempts + "_initial");
    if (!fc1) {
      held = true;
      finalScript = currentScript;
      finalTopics = currentTopics;
      attemptFailures.push({ stage: "stage_a", code: "cost_guard", detail: "Fact check exceeded cost cap" });
      attemptRecords.push({ attempt: attempts, script: null, stageAPassed: true, stageBPassed: false, failures: attemptFailures });
      break;
    }

    finalScript = currentScript;
    finalTopics = currentTopics;
    finalClaims = fc1.fc.claims;
    finalIssues = fc1.fc.issues;

    if (fc1.fc.parseError) {
      holdReasonCodes.add("fact_check_malformed");
      attemptFailures.push({ stage: "stage_b", code: "fact_check_malformed", detail: fc1.fc.parseError });
      attemptRecords.push({ attempt: attempts, script: null, stageAPassed: true, stageBPassed: false, failures: attemptFailures });
      continue;
    }

    if (fc1.hardIssues.length === 0 && factCheckFailures(fc1.fc).length === 0) {
      holdReasonCodes.clear();
      attemptRecords.push({ attempt: attempts, script: null, stageAPassed: true, stageBPassed: true, failures: [] });
      break;
    }

    const initialFailures = factCheckFailures(fc1.fc);
    if (fc1.hardIssues.length === 0 || initialFailures.some((f) => f.code === "fact_check_no_claims")) {
      for (const f of initialFailures) {
        holdReasonCodes.add(f.code);
        attemptFailures.push(f);
        notes.push("Writer attempt " + attempts + ": " + f.detail);
      }
      attemptRecords.push({ attempt: attempts, script: null, stageAPassed: true, stageBPassed: false, failures: attemptFailures });
      continue;
    }

    const patched = applyTargetedFixes(currentScript, fc1.hardIssues);
    currentScript = sanitizeScriptDashesStrict(patched.script).script;
    fc1.passLog.fixesApplied.push(...patched.applied);
    const remainingHard = patched.remaining.filter((i) => i.severity === "hard");

    if (remainingHard.length > 0) {
      const estRewriteCost = estimateCallCostUsd(modelCfg.scriptModel, brief.length + JSON.stringify(material).length + 2000, 1200);
      if (costGuard.canAfford(estRewriteCost).ok) {
        const rewriteRes = await writeScript(
          {
            brief,
            sheet: factSheet,
            material,
            mode: "week",
            model: modelCfg.scriptModel,
            reasoningEffort: modelCfg.scriptReasoning,
            rewriteOf: { script: currentScript, topics: currentTopics, issues: remainingHard },
          },
          client,
        );
        recordCall(rewriteRes.call);
        if (rewriteRes.call.ok && rewriteRes.raw) {
          const allowedSet = new Set(remainingHard.map((i) => i.turnIndex));
          const rewriteJson =
            rewriteRes.raw.trim().startsWith("{") || rewriteRes.raw.includes('"updates"')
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
        attemptFailures.push({ stage: "stage_a", code: "cost_guard", detail: "Line rewrite exceeded cost cap" });
        attemptRecords.push({ attempt: attempts, script: null, stageAPassed: true, stageBPassed: false, failures: attemptFailures });
        break;
      }
    }

    const fc2 = await doFactCheck("attempt_" + attempts + "_after_patch_and_rewrite");
    if (!fc2) {
      held = true;
      finalScript = currentScript;
      finalTopics = currentTopics;
      attemptFailures.push({ stage: "stage_a", code: "cost_guard", detail: "Second fact check exceeded cost cap" });
      attemptRecords.push({ attempt: attempts, script: null, stageAPassed: true, stageBPassed: false, failures: attemptFailures });
      break;
    }

    finalScript = currentScript;
    finalTopics = currentTopics;
    finalClaims = fc2.fc.claims;
    finalIssues = fc2.fc.issues;

    if (!fc2.fc.parseError && fc2.hardIssues.length === 0 && factCheckFailures(fc2.fc).length === 0) {
      const postCheck = runKeptChecks(currentScript, "week");
      if (postCheck.hardIssues.length === 0) {
        currentScript = postCheck.script;
        finalScript = currentScript;
        holdReasonCodes.clear();
        attemptRecords.push({ attempt: attempts, script: null, stageAPassed: true, stageBPassed: true, failures: [] });
        break;
      }
    }

    const removal = removeOffendingSentences(currentScript, fc2.hardIssues);
    if (removal.removed.length > 0) {
      currentScript = sanitizeScriptDashesStrict(removal.script).script;
      fc2.passLog.sentencesRemoved.push(...removal.removed);
      const fc3 = await doFactCheck("attempt_" + attempts + "_after_removal");
      if (!fc3) {
        held = true;
        finalScript = currentScript;
        finalTopics = currentTopics;
        attemptFailures.push({ stage: "stage_a", code: "cost_guard", detail: "Third fact check exceeded cost cap" });
        attemptRecords.push({ attempt: attempts, script: null, stageAPassed: true, stageBPassed: false, failures: attemptFailures });
        break;
      }
      finalScript = currentScript;
      finalTopics = currentTopics;
      finalClaims = fc3.fc.claims;
      finalIssues = fc3.fc.issues;
      if (!fc3.fc.parseError && fc3.hardIssues.length === 0 && factCheckFailures(fc3.fc).length === 0) {
        const postCheck = runKeptChecks(currentScript, "week");
        if (postCheck.hardIssues.length === 0) {
          currentScript = postCheck.script;
          finalScript = currentScript;
          holdReasonCodes.clear();
          attemptRecords.push({ attempt: attempts, script: null, stageAPassed: true, stageBPassed: true, failures: [] });
          break;
        }
      }
    }

    const latestCheck = passes[passes.length - 1];
    for (const f of latestFailures) {
      holdReasonCodes.add(f.code);
      attemptFailures.push(f);
      notes.push("Writer attempt " + attempts + " " + (latestCheck?.stage ?? "fact_check") + ": " + f.detail);
    }
    for (const hi of finalIssues.filter((i) => i.severity === "hard")) {
      holdReasonCodes.add("fact_check:" + hi.kind);
      attemptFailures.push({ stage: "stage_b", code: hi.kind, detail: hi.problem });
    }
    attemptRecords.push({ attempt: attempts, script: null, stageAPassed: true, stageBPassed: false, failures: attemptFailures });
  }

  // Post-pass: max 2 numbers per turn rewrite or split, then fact check rewritten lines
  if (!held && finalScript && holdReasonCodes.size === 0 && !finalIssues.some((i) => i.severity === "hard") && findDenseTurns(finalScript).length > 0) {
    const limited = await limitNumbersPerTurn(
      {
        script: finalScript,
        topics: finalTopics,
        brief,
        sheet: factSheet,
        material,
        mode: "week",
        model: modelCfg.scriptModel,
        reasoningEffort: modelCfg.scriptReasoning,
        canAffordRewrite: () =>
          costGuard.canAfford(
            estimateCallCostUsd(modelCfg.scriptModel, brief.length + JSON.stringify(material).length + 2000, 1200),
          ).ok,
      },
      client,
    );
    for (const c of limited.calls) recordCall(c);
    finalScript = limited.script;
    finalTopics = limited.topics;

    const est = estimateCallCostUsd(modelCfg.factCheckModel, factSheetChars + JSON.stringify(finalScript).length + 1500, estFactCheckOutputTokens);
    if (!costGuard.canAfford(est).ok) {
      held = true;
      holdReasonCodes.add("cost_guard");
    } else {
      const checkedNumbers = await recheckNumberLimitedTurns(
        limited,
        { claims: finalClaims, issues: finalIssues },
        { sheet: factSheet, model: modelCfg.factCheckModel, reasoningEffort: modelCfg.factCheckReasoning },
        client,
      );
      recordCall(checkedNumbers.result.call);
      finalClaims = checkedNumbers.all.claims;
      finalIssues = checkedNumbers.all.issues;
      passCounter += 1;
      passes.push({
        passNumber: passCounter,
        stage: "number_limit_rewrite",
        verdict: checkedNumbers.result.verdict,
        hardIssues: checkedNumbers.result.issues.filter((i) => i.severity === "hard").length,
        softIssues: checkedNumbers.result.issues.filter((i) => i.severity === "soft").length,
        issues: checkedNumbers.result.issues,
        fixesApplied: [],
        sentencesRemoved: [],
        claimsCount: checkedNumbers.result.claims.length,
        unverifiedClaimsCount: checkedNumbers.result.claims.filter((c) => !c.verified).length,
      });
      if (checkedNumbers.result.parseError) holdReasonCodes.add("fact_check_malformed");
      for (const f of factCheckFailures(checkedNumbers.result)) {
        holdReasonCodes.add(f.code);
        notes.push("Number limit fact check: " + f.detail);
      }
      for (const hi of finalIssues.filter((i) => i.severity === "hard")) holdReasonCodes.add("fact_check:" + hi.kind);
      for (const h of runKeptChecks(finalScript, "week").hardIssues) holdReasonCodes.add("kept_check:" + h.code);
    }
  }

  const finalHardIssues = finalIssues.filter((i) => i.severity === "hard");
  if (!finalScript || finalHardIssues.length > 0 || holdReasonCodes.size > 0) {
    held = true;
    if (holdReasonCodes.size === 0) holdReasonCodes.add("unresolved_hard_issues");
  }

  const passed = !held && Boolean(finalScript);
  const outputScript = passed && finalScript ? finalizeWithDisclosure(finalScript) : null;

  const writerCalls = modelCalls.filter((c) => c.purpose === "write" || c.purpose === "regenerate");
  const resolvedWriterModel = writerCalls.length > 0 ? writerCalls[writerCalls.length - 1].resolvedModel : null;
  const prevModel = deps.previousResolvedWriterModel !== undefined ? deps.previousResolvedWriterModel : lastResolvedWriterModel;
  if (resolvedWriterModel && prevModel && resolvedWriterModel !== prevModel) {
    warn("[Blitz v2] Resolved writer model changed from " + prevModel + " to " + resolvedWriterModel);
  }
  if (resolvedWriterModel) {
    lastResolvedWriterModel = resolvedWriterModel;
  }

  const unverifiedCount = finalClaims.filter((c) => !c.verified).length;
  const v2RunLog = {
    engine: "v2",
    startedAt,
    finishedAt: new Date().toISOString(),
    episodeKey: episode.episodeKey,
    episodeWeekLabel: factSheet.episodeWeekLabel,
    writer: {
      requestedModel: modelCfg.scriptModel,
      resolvedModel: resolvedWriterModel,
      reasoningEffort: modelCfg.scriptReasoning,
    },
    factChecker: {
      requestedModel: modelCfg.factCheckModel,
      reasoningEffort: modelCfg.factCheckReasoning,
    },
    attempts,
    retryPolicy: "immediate_up_to_2_retries",
    totalModelCostUsd: costGuard.totalSpentUsd,
    costCapUsd,
    costGuardTriggered: costGuard.isTriggered,
    factCheck: {
      passes: passes.length,
      claimsCount: finalClaims.length,
      unverifiedClaimsCount: unverifiedCount,
      hardIssuesCount: finalHardIssues.length,
    },
    held,
    holdReasonCodes: Array.from(holdReasonCodes),
    sourceErrors,
    modelCalls,
    notes,
  };

  const report: QualityGateReport = {
    passed,
    attempts: attemptRecords,
    ...(held ? { holdReason: "quality_gate" as const } : {}),
    engine: "v2",
    v2RunLog,
  };

  return { passed, script: outputScript, report };
}
