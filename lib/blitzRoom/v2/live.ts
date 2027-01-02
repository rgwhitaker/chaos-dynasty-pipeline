import { formatInGameWeekLabel } from "@/lib/season/labels";
import { previousGameWeekIndex } from "./specialWeek";
import type { BlitzEpisodePacket, BlitzEpisodeRow, BlitzScript, BlitzScriptTurn, QualityGateReport } from "../types";
import { loadShowrunnerBrief, loadStyleExample } from "./brief";
import { finalizeWithDisclosure, sanitizeScriptDashesStrict } from "./checks";
import { fixScriptFacts, type FactFixResult } from "./factFix";
import { buildFactSheet, renderCompactFactSheet } from "./factSheet";
import {
  createV2XaiModelClient,
  DEFAULT_SCRIPT_MODEL,
  DEFAULT_SCRIPT_REASONING,
  type V2ModelClient,
} from "./modelClient";
import { countTurnNumbers, splitDenseTurn } from "./numberLimit";
import {
  createLiveReadOnlySources,
  sourceErrorText,
  type DynastyScheduleRow,
  type ReadOnlySources,
  type SourceError,
} from "./readOnlySources";
import { parseScreenplay } from "./screenplay";
import { splitLongTurn } from "./splitLongTurns";
import { extractRushmoreWinner, RUSHMORE_BIT, type RushmoreHost } from "./liveBits";
import { numberToSpoken } from "./talkingPoints";
import type { FactSheet, ModelCallLog } from "./types";
import { buildRunningOrder, SCREENPLAY_FORMAT } from "./writer";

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

function recordsToSpoken(text: string, sheet: FactSheet): string {
  const teams = new Set<string>();
  for (const c of sheet.coaches ?? []) if (c.team) teams.add(c.team);
  for (const g of [...(sheet.lastPvpWeek?.games ?? []), ...(sheet.pvpHistory ?? [])]) {
    teams.add(g.awayTeam);
    teams.add(g.homeTeam);
  }
  for (const g of sheet.thisWeekPvp?.games ?? []) {
    teams.add(g.away.team);
    teams.add(g.home.team);
  }
  for (const g of sheet.otherResults ?? []) {
    teams.add(g.awayTeam);
    teams.add(g.homeTeam);
  }
  for (const conf of sheet.conferenceStandings ?? []) {
    for (const t of conf.teams) teams.add(t.name);
  }
  const cues = new Set(["record", "at", "to", "is", "are", "go", "went", "sit", "sits"]);
  const teamNames = Array.from(teams).filter(Boolean).map((t) => t.toLowerCase());
  const spoken = (n: number) => (n === 0 ? "oh" : numberToSpoken(n));
  return text.replace(
    /(^|[^\d.,])(\d{1,2})(\s*[-\u2010-\u2015\u2212]\s*|\s+and\s+)(\d{1,2})(?=$|[^\w]|[.](?!\d))/gi,
    (match, start: string, a: string, _sep: string, b: string, offset: number, whole: string) => {
      const first = Number(a);
      const second = Number(b);
      if (first > 15 || second > 15) return match;
      const index = offset + start.length;
      const end = offset + match.length;
      const after = whole.slice(end);
      if (/^[.,]\d/.test(after) || /^\s*[-\u2010-\u2015\u2212]\s*\d/.test(after)) return match;
      const before = whole.slice(0, index);
      if (!/\s$/.test(before)) return match;
      const prefix = before.trimEnd().toLowerCase();
      const previousWord = prefix.match(/([a-z]+)$/)?.[1] ?? "";
      const teamMatch = teamNames.some(
        (team) => prefix.endsWith(team) && (prefix.length === team.length || !/[a-z0-9]/.test(prefix[prefix.length - team.length - 1])),
      );
      if (!cues.has(previousWord) && !teamMatch) return match;
      return start + spoken(first) + " and " + spoken(second);
    },
  );
}

function removeDashes(text: string): string {
  return text
    .replace(/(\d)\s*[-\u2010-\u2015\u2212]\s*(\d)/g, "$1 to $2")
    .replace(/(^|\s)[-\u2212](\d)/g, "$1minus $2")
    .replace(/(\p{L})[-\u2010-\u2011](\p{L})/gu, "$1 $2")
    .replace(/\s*[-\u2010-\u2015\u2212]+\s*/g, ", ")
    .replace(/,\s*,+/g, ", ")
    .replace(/^\s*,\s*|\s*,\s*$/g, "")
    .replace(/\s*,\s*([.!?])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function digitsToSpoken(text: string): string {
  const ordinals: Record<number, string> = {
    1: "first", 2: "second", 3: "third", 4: "fourth", 5: "fifth", 6: "sixth", 7: "seventh",
    8: "eighth", 9: "ninth", 10: "tenth", 11: "eleventh", 12: "twelfth", 13: "thirteenth",
    14: "fourteenth", 15: "fifteenth", 16: "sixteenth", 17: "seventeenth", 18: "eighteenth",
    19: "nineteenth", 20: "twentieth", 30: "thirtieth",
  };
  return text
    .replace(/(^|[^\w])\+(\d)/g, "$1plus $2")
    .replace(/\b(\d+)(st|nd|rd|th)\b/gi, (m, n: string) => {
      const value = Number(n);
      if (ordinals[value]) return ordinals[value];
      return numberToSpoken(value) + "th";
    })
    .replace(/(\d)\s*\/\s*(\d)/g, "$1 of $2")
    .replace(/(\d+(?:\.\d+)?)\s*%/g, "$1 percent")
    .replace(/\d+(?:,\d{3})*(?:\.\d+)?/g, (m) => numberToSpoken(Number(m.replace(/,/g, ""))));
}

function buildPlayerExpander(sheet: FactSheet): (text: string) => string {
  const names = new Set<string>([...(sheet.playerNames ?? []), ...(sheet.allowedNames ?? [])]);
  const index = new Map<string, Set<string>>();
  for (const raw of names) {
    const full = raw.trim();
    const parts = full.replace(/\s+(?:Jr\.?|Sr\.?|II|III|IV|V)$/i, "").split(/\s+/);
    if (parts.length < 2) continue;
    const surname = parts[parts.length - 1];
    for (const candidate of new Set([surname, parts.slice(1).join(" ")])) {
      const key = (parts[0][0] + "." + candidate).toLowerCase();
      const set = index.get(key) ?? new Set<string>();
      set.add(full);
      index.set(key, set);
    }
  }
  return (text) =>
    text.replace(
      /\b([A-Z])\.\s?([A-Z][A-Za-z'\u2019]+)(?![A-Za-z])/g,
      (match, initial: string, surname: string) => {
        const set = index.get((initial + "." + surname).toLowerCase());
        if (!set) return match;
        return set.size === 1 ? Array.from(set)[0] : surname;
      },
    );
}

function splitTurn(turn: BlitzScriptTurn): BlitzScriptTurn[] {
  if (turn.segment === "disclosure" || countTurnNumbers(turn.text) <= 2) return [turn];
  const parts = splitDenseTurn(turn);
  if (parts.length < 2) return [turn];
  return parts.flatMap(splitTurn);
}

function cleanScript(raw: BlitzScript, sheet: FactSheet): BlitzScript {
  const expand = buildPlayerExpander(sheet);
  const record = (text: string) => recordsToSpoken(text, sheet);
  const digits = {
    ...raw,
    title: removeDashes(record(raw.title)),
    summary: removeDashes(record(raw.summary)),
    showNotes: raw.showNotes.map((n) => removeDashes(record(n))),
    turns: raw.turns.map((t) => ({ ...t, text: removeDashes(record(t.text)) })),
  };
  const cleaned = sanitizeScriptDashesStrict(digits).script;
  const spoken = (text: string) => removeDashes(expand(digitsToSpoken(text)));
  const turns = cleaned.turns
    .map((t) => ({ ...t, text: spoken(t.text) }))
    .filter((t) => t.text.length > 0)
    .flatMap(splitTurn)
    .flatMap(splitLongTurn);
  return finalizeWithDisclosure({
    ...cleaned,
    title: spoken(cleaned.title),
    summary: spoken(cleaned.summary),
    showNotes: cleaned.showNotes.map(spoken),
    turns,
  });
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
  let totalModelCostUsd = 0;
  const client = deps.modelClient ?? createV2XaiModelClient();

  const baseSources = deps.sources ?? createLiveReadOnlySources({ blockedCalls: [] });
  const sources: ReadOnlySources = {
    ...baseSources,
    loadStoredWeek5Packet: () => ({ vinny: packet.vinny } as Record<string, unknown>),
  };
  const sourceErrors: SourceError[] = [];
  const internalStart = baseSources.sourceErrors?.length ?? 0;
  let factSheetFinished = false;
  diagnostics.snapshot = () => ({
    engine: "v2",
    startedAt,
    sourceErrors: factSheetFinished
      ? [...sourceErrors]
      : [...sourceErrors, ...(baseSources.sourceErrors?.slice(internalStart) ?? [])],
    modelCalls,
    totalModelCostUsd,
    notes,
  });

  let schedule: DynastyScheduleRow[] = [];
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
  sources.listSchedule = async () => schedule;

  const factSheet = await buildFactSheet({
    mode: "week",
    seasonYear: episode.seasonYear,
    episodeWeekIndex: episode.weekIndex,
    sources,
    episodeKey: episode.episodeKey,
    now: deps.now ?? new Date(),
    sourceErrors,
  });
  factSheetFinished = true;
  for (const entry of sourceErrors) {
    if (entry.source !== "listSchedule") {
      warn("[Blitz v2] Source " + entry.source + " failed: " + entry.error);
    }
  }

  const rushmoreWeek = factSheet.liveBits?.selected.includes("mount_rushmore") ?? false;
  const system = loadShowrunnerBrief("week") + "\n\n" + SCREENPLAY_FORMAT + "\n\n" + loadStyleExample(episode.weekIndex, rushmoreWeek);
  const previousIndex = previousGameWeekIndex(factSheet.episodeWeekIndex);
  const previousWeek = previousIndex !== null ? formatInGameWeekLabel(previousIndex) : "unavailable";
  const preview =
    factSheet.thisWeekPvp.games.length > 0
      ? "This week's human matchups are below."
      : "There are no human matchups this week, so skip the preview.";
  const compactFactSheet = renderCompactFactSheet(factSheet);
  const selectedBits = factSheet.liveBits?.selected ?? factSheet.bits.selected.map((bit) => bit.id);
  const initialDiagnostics = diagnostics.snapshot!;
  diagnostics.snapshot = () => ({ ...initialDiagnostics(), compactFactSheet, selectedBits });
  const opening = [
    ...(factSheet.weekFraming?.framing ? [factSheet.weekFraming.framing] : []),
    ...(factSheet.weekFraming?.byes ?? []),
  ];
  const bitsText = compactFactSheet.split("\n\n").find((section) => section.startsWith("Bits\n")) ?? "Bits\nNone this episode.";
  const user =
    (opening.length > 0 ? opening.join("\n") + "\n\n" : "") +
    "This episode is the " + factSheet.episodeWeekLabel + " show. Last week was " + previousWeek + ". " + preview +
    "\n" + buildRunningOrder(factSheet, "week").replace(/[-\u2010-\u2015\u2212]+/g, " ") +
    "\n\n" + bitsText +
    "\n\nFACT SHEET\n\n" + compactFactSheet;

  let script: BlitzScript | null = null;
  let failure: string | null = null;
  let factFix: FactFixResult["log"] | null = null;
  let rushmoreWinner: RushmoreHost | null = null;
  try {
    const response = await client.complete({
      usage: { feature: "blitz_script" },
      purpose: "write",
      model: DEFAULT_SCRIPT_MODEL,
      system,
      user,
      temperature: 0.9,
      reasoningEffort: DEFAULT_SCRIPT_REASONING,
      timeoutMs: 900_000,
      responseFormatJson: false,
      noRetry: true,
    });
    modelCalls.push(response.call);
    totalModelCostUsd = Number(response.call.costUsd.toFixed(6));
    logModelCall(response.call, log);
    if (!response.call.ok) {
      failure = "Writer call failed: " + (response.call.errorMessage ?? "unknown error");
    } else {
      const extracted = extractRushmoreWinner(response.content);
      rushmoreWinner = extracted.winner;
      const parsed = parseScreenplay(extracted.text);
      if (!parsed.script || parsed.script.turns.length === 0) {
        failure = "Writer output did not parse: " + (parsed.parseError ?? "No screenplay lines found");
      } else {
        const fixed = await fixScriptFacts(parsed.script, compactFactSheet, client);
        factFix = fixed.log;
        if (fixed.call) {
          modelCalls.push(fixed.call);
          totalModelCostUsd = Number((totalModelCostUsd + fixed.call.costUsd).toFixed(6));
          logModelCall(fixed.call, log);
        }
        if (!fixed.log.ok) warn("[Blitz v2] Fact correction failed; using original script: " + fixed.log.error);
        script = cleanScript(fixed.script, factSheet);
      }
    }
  } catch (error) {
    failure = "Writer call failed: " + (error instanceof Error ? error.message : String(error));
  }

  const resolvedWriterModel = modelCalls[0]?.resolvedModel ?? null;
  const prevModel =
    deps.previousResolvedWriterModel !== undefined ? deps.previousResolvedWriterModel : lastResolvedWriterModel;
  if (resolvedWriterModel && prevModel && resolvedWriterModel !== prevModel) {
    warn("[Blitz v2] Resolved writer model changed from " + prevModel + " to " + resolvedWriterModel);
  }
  if (resolvedWriterModel) lastResolvedWriterModel = resolvedWriterModel;
  if (failure) notes.push(failure);

  const passed = Boolean(script) && !failure;
  return {
    passed,
    script: passed ? script : null,
    report: {
      passed,
      attempts: [
        {
          attempt: 1,
          script: null,
          stageAPassed: passed,
          stageBPassed: null,
          failures: failure ? [{ stage: "stage_a", code: "writer_error", detail: failure }] : [],
        },
      ],
      engine: "v2",
      v2RunLog: {
        engine: "v2",
        startedAt,
        finishedAt: new Date().toISOString(),
        episodeKey: episode.episodeKey,
        episodeWeekLabel: factSheet.episodeWeekLabel,
        writer: {
          requestedModel: DEFAULT_SCRIPT_MODEL,
          resolvedModel: resolvedWriterModel,
          reasoningEffort: DEFAULT_SCRIPT_REASONING,
        },
        attempts: 1,
        retryPolicy: "none",
        totalModelCostUsd,
        compactFactSheet,
        selectedBits,
        ...(selectedBits.includes(RUSHMORE_BIT) && factSheet.liveBits?.rushmore
          ? {
              rushmore: {
                topic: factSheet.liveBits.rushmore.topic,
                lotteryOrder: factSheet.liveBits.rushmore.lotteryOrder,
                winner: rushmoreWinner,
              },
            }
          : {}),
        factFix,
        held: false,
        holdReasonCodes: [],
        sourceErrors,
        modelCalls,
        notes,
      },
    },
  };
}
