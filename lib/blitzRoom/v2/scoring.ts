import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripAllSpeechTags } from "../speechTags";
import type { BlitzScript } from "../types";
import { extractNumbersNormalized } from "./spokenNumbers";
import { countSpokenWordsExcludingDisclosure } from "./checks";
import type {
  BlitzV2Topic,
  FactCheckReport,
  FactSheet,
  ScoringMetricResult,
  ScoringReport,
} from "./types";

const MODULE_DIR = dirname(fileURLToPath(import.meta.url));

export interface DeliveredEpisodeRecord {
  week_label: string;
  episode_key: string;
  script_json: BlitzScript;
}

export function normalizeTextForScoring(text: string): string {
  return stripAllSpeechTags(text)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractNgrams(normalizedText: string, n: number): string[] {
  const words = normalizedText.split(" ").filter(Boolean);
  if (words.length < n) return [];
  const out: string[] = [];
  for (let i = 0; i <= words.length - n; i += 1) {
    out.push(words.slice(i, i + n).join(" "));
  }
  return out;
}

function scriptSpokenTextExcludingDisclosure(script: BlitzScript): string {
  return script.turns
    .filter((t) => t.segment !== "disclosure")
    .map((t) => t.text)
    .join(" ");
}

export function countSpokenWords(script: BlitzScript): number {
  return countSpokenWordsExcludingDisclosure(script);
}

export function extractPromptSampleLines(sources: readonly string[]): string[] {
  const samples = new Set<string>();
  const quotedRe = /"([^"\n]{16,180})"/g;
  for (const src of sources) {
    const lines = src.split(/\r?\n/);
    for (const line of lines) {
      if (!/(?:for example|example|e.g.|like:|such as|sample)/i.test(line)) continue;
      for (const m of line.matchAll(quotedRe)) {
        const norm = normalizeTextForScoring(m[1]);
        if (norm.split(" ").length >= 4) {
          samples.add(norm);
        }
      }
    }
  }
  return Array.from(samples);
}

export function loadDefaultPromptSampleLines(): string[] {
  const sources: string[] = [];
  for (const rel of ["../scriptPrompt.ts", "../characterBible.ts"]) {
    try {
      sources.push(readFileSync(join(MODULE_DIR, rel), "utf8"));
    } catch {
      // Ignore if unavailable in test sandbox
    }
  }
  return extractPromptSampleLines(sources);
}

export function computeRepeatedPhraseRate(
  script: BlitzScript,
  earlierScripts: readonly BlitzScript[],
): { ratePct: number; matchedPhrases: string[] } {
  const earlierSet = new Set<string>();
  for (const prev of earlierScripts) {
    const norm = normalizeTextForScoring(scriptSpokenTextExcludingDisclosure(prev));
    for (const ng of extractNgrams(norm, 5)) {
      earlierSet.add(ng);
    }
  }
  const currentNorm = normalizeTextForScoring(scriptSpokenTextExcludingDisclosure(script));
  const currentNgrams = extractNgrams(currentNorm, 5);
  if (currentNgrams.length === 0) return { ratePct: 0, matchedPhrases: [] };

  const matched: string[] = [];
  for (const ng of currentNgrams) {
    if (earlierSet.has(ng)) matched.push(ng);
  }
  const ratePct = Number(((matched.length / currentNgrams.length) * 100).toFixed(2));
  return { ratePct, matchedPhrases: Array.from(new Set(matched)).slice(0, 20) };
}

export function countSampleLineMatches(
  script: BlitzScript,
  sampleLines: readonly string[],
): string[] {
  const norm = normalizeTextForScoring(scriptSpokenTextExcludingDisclosure(script));
  const matches: string[] = [];
  for (const sample of sampleLines) {
    const ngrams = extractNgrams(sample, 4);
    for (const ng of ngrams) {
      if (norm.includes(ng)) {
        matches.push(ng);
        break;
      }
    }
  }
  return Array.from(new Set(matches));
}

function countKnownPhraseOccurrences(script: BlitzScript, phrase: string): number {
  const norm = normalizeTextForScoring(scriptSpokenTextExcludingDisclosure(script));
  const target = normalizeTextForScoring(phrase);
  if (!target) return 0;
  let count = 0;
  let pos = 0;
  while (true) {
    const idx = norm.indexOf(target, pos);
    if (idx === -1) break;
    count += 1;
    pos = idx + target.length;
  }
  return count;
}

const PVP_TOPICS = new Set<BlitzV2Topic>([
  "pvp_deep_dive",
  "pvp_preview",
  "bit:tape_room",
  "bit:revenge_meter",
  "bit:overrated_underrated",
]);

function computeNewPvpWordSharePct(script: BlitzScript, topics: readonly BlitzV2Topic[]): number {
  let pvpWords = 0;
  let totalWords = 0;
  script.turns.forEach((turn, idx) => {
    if (turn.segment === "disclosure") return;
    const words = normalizeTextForScoring(turn.text).split(" ").filter(Boolean).length;
    totalWords += words;
    const topic = topics[idx] ?? "other";
    if (PVP_TOPICS.has(topic)) {
      pvpWords += words;
    }
  });
  if (totalWords === 0) return 0;
  return Number(((pvpWords / totalWords) * 100).toFixed(1));
}

const OLD_PVP_KEYWORD_RE = /\b(?:texas|ohio state|clemson|miami|georgia|jpatt|kevin|tony|grice|derek|pvp|user vs user|head to head|45|42|44|28)\b/i;

function computeOldPvpWordSharePct(script: BlitzScript): number {
  let pvpWords = 0;
  let totalWords = 0;
  for (const turn of script.turns) {
    if (turn.segment === "disclosure") continue;
    const words = normalizeTextForScoring(turn.text).split(" ").filter(Boolean).length;
    totalWords += words;
    if (OLD_PVP_KEYWORD_RE.test(turn.text)) {
      pvpWords += words;
    }
  }
  if (totalWords === 0) return 0;
  return Number(((pvpWords / totalWords) * 100).toFixed(1));
}

function findDistinctPlayersNamed(script: BlitzScript, playerNames: readonly string[]): string[] {
  const norm = normalizeTextForScoring(scriptSpokenTextExcludingDisclosure(script));
  const found = new Set<string>();
  for (const name of playerNames) {
    const clean = normalizeTextForScoring(name);
    if (!clean || clean.length < 4) continue;
    if (norm.includes(clean)) {
      found.add(name);
    } else {
      const parts = clean.split(" ");
      const last = parts[parts.length - 1];
      if (last && last.length >= 5 && new RegExp("\b" + last + "\b").test(norm)) {
        found.add(name);
      }
    }
  }
  return Array.from(found).sort();
}

const BENIGN_NUMBERS = new Set(["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "27", "60", "90", "100"]);

function findUnverifiedNumbersDeterministic(script: BlitzScript, allowedNumbers: readonly string[]): string[] {
  const allowed = new Set(allowedNumbers);
  for (const num of allowedNumbers) {
    if (num.includes(".")) {
      const f = Number(num);
      if (Number.isFinite(f)) {
        allowed.add(String(Math.floor(f)));
        allowed.add(String(Math.round(f)));
      }
    }
  }
  const text = scriptSpokenTextExcludingDisclosure(script).replace(/(\d),(\d{3}\b)/g, "$1$2");
  const matches = text.match(/\b\d+(?:\.\d+)?\b/g) ?? [];
  const unverified = new Set<string>();
  for (const m of matches) {
    if (allowed.has(m) || BENIGN_NUMBERS.has(m)) continue;
    unverified.add(m);
  }
  return Array.from(unverified).sort();
}

export function loadDeliveredEpisodesFromDisk(
  filePath = "/workspace/blitz-redesign-notes/delivered.json",
): DeliveredEpisodeRecord[] {
  try {
    const raw = readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as DeliveredEpisodeRecord[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}


const REACTION_START_RE = /^(?:no|nope|yes|yeah|yep|oh|okay|ok|wait|come on|hold on|exactly|right|sure|wow|what|why|how|seriously|stop|nah|hmm|whoa|please|moe|ice|vinny|dev|i mean|look|here's the thing|thank you|fair|true|agreed|disagree|absolutely|not)\b/i;
const HOST_NAME_RE = /\b(?:moe|ice|vinny|dev)\b/i;

export function computeConversationMetrics(script: BlitzScript): {
  averageNumbersPerTurn: number;
  maxNumbersPerTurn: number;
  shortReactiveSharePct: number;
  respondingSharePct: number;
  initialsCount: number;
  sentenceLengthStdDev: number;
  turnCount: number;
} {
  const turns = script.turns.filter((t) => t.segment !== "disclosure");
  const counts = turns.map((t) => extractNumbersNormalized(t.text.replace(/\bweek\s+(?:\d+|[a-z]+)\b/gi, " ")).length);
  const total = counts.reduce((a, b) => a + b, 0);
  const words = (t: string) => t.replace(/\[[^\]]*\]/g, " ").trim().split(/\s+/).filter(Boolean).length;
  const short = turns.filter((t) => words(t.text) < 8).length;
  let responding = 0;
  let eligible = 0;
  for (let i = 1; i < turns.length; i += 1) {
    if (turns[i].speaker === turns[i - 1].speaker) continue;
    eligible += 1;
    const text = turns[i].text.replace(/\[[^\]]*\]/g, " ").trim();
    const prevAsked = /\?\s*$/.test(turns[i - 1].text.trim());
    if (REACTION_START_RE.test(text) || prevAsked || HOST_NAME_RE.test(text) || words(text) < 8) responding += 1;
  }
  const initials = turns.reduce((sum, t) => sum + (t.text.match(/\b[A-Z]\.\s?[A-Z][a-z]+/g) ?? []).length, 0);
  const sentenceLengths = turns
    .flatMap((t) => t.text.replace(/\[[^\]]*\]/g, " ").split(/(?<=[.!?])\s+/))
    .map((x) => words(x))
    .filter((n) => n > 0);
  const mean = sentenceLengths.length ? sentenceLengths.reduce((a, b) => a + b, 0) / sentenceLengths.length : 0;
  const variance = sentenceLengths.length ? sentenceLengths.reduce((a, b) => a + (b - mean) ** 2, 0) / sentenceLengths.length : 0;
  const pct = (n: number, d: number) => (d ? Number(((n / d) * 100).toFixed(1)) : 0);
  return {
    averageNumbersPerTurn: turns.length ? Number((total / turns.length).toFixed(2)) : 0,
    maxNumbersPerTurn: counts.length ? Math.max(...counts) : 0,
    shortReactiveSharePct: pct(short, turns.length),
    respondingSharePct: pct(responding, eligible),
    initialsCount: initials,
    sentenceLengthStdDev: Number(Math.sqrt(variance).toFixed(2)),
    turnCount: turns.length,
  };
}

export function scoreWeek5Redo(input: {
  newScript: BlitzScript;
  newTopics: readonly BlitzV2Topic[];
  factSheet: FactSheet;
  factCheckReport: FactCheckReport;
  totalModelCostUsd: number;
  deliveredEpisodes?: readonly DeliveredEpisodeRecord[];
  sampleLines?: readonly string[];
}): ScoringReport {
  const delivered = input.deliveredEpisodes ?? loadDeliveredEpisodesFromDisk();
  const earlierScripts = delivered
    .filter((ep) => !/^Week 5$/i.test(ep.week_label))
    .map((ep) => ep.script_json);
  const oldWeek5Record = delivered.find((ep) => /^Week 5$/i.test(ep.week_label)) ?? null;
  const oldScript = oldWeek5Record?.script_json ?? null;

  const sampleLines = input.sampleLines ?? loadDefaultPromptSampleLines();

  const newRepeated = computeRepeatedPhraseRate(input.newScript, earlierScripts);
  const oldRepeated = oldScript ? computeRepeatedPhraseRate(oldScript, earlierScripts) : null;

  const newSampleMatches = countSampleLineMatches(input.newScript, sampleLines);
  const oldSampleMatches = oldScript ? countSampleLineMatches(oldScript, sampleLines) : null;

  const knownPhrases = [
    "doozy of a story",
    "Give me a sec. Alright, got it right here.",
  ];
  const knownCopiedLinesReport: Record<string, { oldCount: number; newCount: number }> = {};
  for (const phrase of knownPhrases) {
    knownCopiedLinesReport[phrase] = {
      oldCount: oldScript ? countKnownPhraseOccurrences(oldScript, phrase) : 0,
      newCount: countKnownPhraseOccurrences(input.newScript, phrase),
    };
  }

  const newPvpSharePct = computeNewPvpWordSharePct(input.newScript, input.newTopics);
  const oldPvpSharePct = oldScript ? computeOldPvpWordSharePct(oldScript) : null;

  const unverifiedClaimsCount = input.factCheckReport.finalUnverifiedClaims.length;
  const unverifiedNumbersNew = findUnverifiedNumbersDeterministic(input.newScript, input.factSheet.allowedNumbers);
  const totalUnverifiedNew = unverifiedClaimsCount + unverifiedNumbersNew.length;

  const distinctPlayersNew = findDistinctPlayersNamed(input.newScript, input.factSheet.playerNames);
  const distinctPlayersOld = oldScript ? findDistinctPlayersNamed(oldScript, input.factSheet.playerNames) : [];

  const totalFixesNeeded = input.factCheckReport.passes.reduce(
    (sum, p) => sum + p.fixesApplied.length + p.sentencesRemoved.length,
    0,
  );

  const newWordCount = countSpokenWords(input.newScript);
  const oldWordCount = oldScript ? countSpokenWords(oldScript) : null;

  const convo = computeConversationMetrics(input.newScript);
  const metrics: ScoringMetricResult[] = [
    {
      metric: "Repeated 5 word sequences from earlier episodes (%)",
      threshold: "lower than old, and under 5%",
      oldValue: oldRepeated ? oldRepeated.ratePct : null,
      newValue: newRepeated.ratePct,
      pass:
        newRepeated.ratePct < 5 &&
        (oldRepeated === null || newRepeated.ratePct < oldRepeated.ratePct),
    },
    {
      metric: "Old prompt sample lines reused",
      threshold: "0",
      oldValue: oldSampleMatches ? oldSampleMatches.length : null,
      newValue: newSampleMatches.length,
      pass: newSampleMatches.length === 0,
    },
    {
      metric: "Share of words on last week PvP plus this week PvP (%)",
      threshold: "at least 60%",
      oldValue: oldPvpSharePct,
      newValue: newPvpSharePct,
      pass: newPvpSharePct >= 60,
      methodNote: "New script uses v2 topic tags (pvp_deep_dive, pvp_preview, PvP bits); old script uses PvP keyword turn matching.",
    },
    {
      metric: "Unverified stats and names after fact check",
      threshold: "0",
      oldValue: null,
      newValue: totalUnverifiedNew,
      pass: totalUnverifiedNew === 0,
      methodNote: "Combines final fact checker unverified claims plus deterministic allowedNumbers scan.",
    },
    {
      metric: "Distinct players named",
      threshold: "at least 6",
      oldValue: distinctPlayersOld.length,
      newValue: distinctPlayersNew.length,
      pass: distinctPlayersNew.length >= 6,
    },
    {
      metric: "Fact check fixes needed",
      threshold: "report only",
      oldValue: null,
      newValue: totalFixesNeeded,
      pass: null,
      reportOnly: true,
    },
    {
      metric: "Length (spoken words)",
      threshold: "850 to 1150 words",
      oldValue: oldWordCount,
      newValue: newWordCount,
      pass: newWordCount >= 850 && newWordCount <= 1150,
    },
    {
      metric: "Model cost (USD)",
      threshold: "report only (cap lifted for review renders)",
      oldValue: 1.1,
      newValue: Number(input.totalModelCostUsd.toFixed(4)),
      pass: null,
      reportOnly: true,
    },
    {
      metric: "Average numbers per turn",
      threshold: "report only, target under 1",
      oldValue: null,
      newValue: convo.averageNumbersPerTurn,
      pass: null,
      reportOnly: true,
    },
    {
      metric: "Max numbers in one turn",
      threshold: "report only, target 2",
      oldValue: null,
      newValue: convo.maxNumbersPerTurn,
      pass: null,
      reportOnly: true,
    },
    {
      metric: "Share of short reactive turns under 8 words (%)",
      threshold: "report only, target at least 30%",
      oldValue: null,
      newValue: convo.shortReactiveSharePct,
      pass: null,
      reportOnly: true,
    },
    {
      metric: "Share of turns responding to the previous speaker (%)",
      threshold: "report only, target at least 50%",
      oldValue: null,
      newValue: convo.respondingSharePct,
      pass: null,
      reportOnly: true,
    },
    {
      metric: "Initials used for players",
      threshold: "report only, target 0",
      oldValue: null,
      newValue: convo.initialsCount,
      pass: null,
      reportOnly: true,
    },
    {
      metric: "Sentence length spread (std dev of words per sentence)",
      threshold: "report only, higher is more natural",
      oldValue: null,
      newValue: convo.sentenceLengthStdDev,
      pass: null,
      reportOnly: true,
    },
  ];

  const overallPass = metrics.every((m) => m.reportOnly || m.pass === true);

  return {
    episodeWeekLabel: input.factSheet.episodeWeekLabel,
    oldEpisodeKey: oldWeek5Record?.episode_key ?? null,
    generatedAt: new Date().toISOString(),
    overallPass,
    metrics,
    details: {
      repeatedPhrasesOld: oldRepeated?.matchedPhrases ?? [],
      repeatedPhrasesNew: newRepeated.matchedPhrases,
      sampleLineMatchesOld: oldSampleMatches ?? [],
      sampleLineMatchesNew: newSampleMatches,
      knownCopiedLinesReport,
      distinctPlayersOld,
      distinctPlayersNew,
      unverifiedNumbersNew,
      pvpShareMethod: "v2 topics for new script, PvP keyword turn matching for old script",
    },
  };
}
