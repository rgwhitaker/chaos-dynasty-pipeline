import { hasDisallowedDash, normalizeDisallowedDashes } from "@/lib/commentary/validateCopy";
import type {
  BlitzMemory,
  BlitzMemoryHostTake,
  BlitzMemoryNarrative,
  BlitzMemoryRecentEpisode,
  BlitzMemoryVinnyLedger,
  BlitzScript,
  BlitzSpeaker,
} from "./types";

const VALID_SPEAKERS = new Set<BlitzSpeaker>(["moe", "ice", "vinny", "dev"]);
const SYNC_ACCOUNT_RE = /\bpc-sync-01\b/i;

export function emptyBlitzMemory(): BlitzMemory {
  return {
    recentEpisodes: [],
    narratives: [],
    hostTakes: [],
    vinnyLedger: {
      seasonRecord: { ats: "0-0-0", ou: "0-0-0" },
      lockOfTheWeekHistory: [],
      recentBlownCovers: [],
    },
  };
}

export interface RawStoredEpisodeMemory {
  weekLabel: string;
  mode: BlitzMemoryRecentEpisode["mode"];
  summaryBullets: string[];
  keyQuotes: Array<{ speaker: BlitzSpeaker; quote: string }>;
  createdAt: string;
}

export interface RawStoredNarrative {
  id: string;
  type: BlitzMemoryNarrative["type"];
  subjectCoach: string | null;
  subjectTeam: string | null;
  title: string;
  detail: string;
  originWeekLabel: string | null;
  status: "active" | "resolved" | "retired";
  updatedAt: string;
}

export interface RawStoredHostTake {
  id: string;
  speaker: BlitzSpeaker;
  subjectCoach: string | null;
  stance: string;
  outcome: BlitzMemoryHostTake["outcome"];
  receiptNote: string | null;
  episodeWeekLabel: string;
  episodeIndexOrder: number;
  createdAt: string;
}

export function selectBoundedMemory(input: {
  episodes: readonly RawStoredEpisodeMemory[];
  narratives: readonly RawStoredNarrative[];
  hostTakes: readonly RawStoredHostTake[];
  vinnyLedger: BlitzMemoryVinnyLedger;
  priorityCoaches: ReadonlySet<string>;
  recentEpisodeOrderCutoff?: number;
}): BlitzMemory {
  const recentEpisodes: BlitzMemoryRecentEpisode[] = [...input.episodes]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 3)
    .map((e) => ({
      weekLabel: e.weekLabel,
      mode: e.mode,
      summaryBullets: e.summaryBullets.slice(0, 5),
      keyQuotes: e.keyQuotes.slice(0, 4),
    }));

  const priorityLower = new Set(Array.from(input.priorityCoaches).map((c) => c.toLowerCase()));
  const activeNarratives = input.narratives
    .filter((n) => n.status === "active")
    .sort((a, b) => {
      const aHit = a.subjectCoach && priorityLower.has(a.subjectCoach.toLowerCase()) ? 1 : 0;
      const bHit = b.subjectCoach && priorityLower.has(b.subjectCoach.toLowerCase()) ? 1 : 0;
      if (bHit !== aHit) return bHit - aHit;
      return b.updatedAt.localeCompare(a.updatedAt);
    })
    .slice(0, 6)
    .map((n) => ({
      type: n.type,
      subjectCoach: n.subjectCoach,
      subjectTeam: n.subjectTeam,
      title: n.title,
      detail: n.detail,
      originWeekLabel: n.originWeekLabel,
    }));

  const cutoff = input.recentEpisodeOrderCutoff ?? 0;
  const selectedTakes = input.hostTakes
    .filter((t) => t.outcome === "open" || t.episodeIndexOrder >= cutoff)
    .sort((a, b) => {
      const aOpen = a.outcome === "open" ? 1 : 0;
      const bOpen = b.outcome === "open" ? 1 : 0;
      if (bOpen !== aOpen) return bOpen - aOpen;
      return b.createdAt.localeCompare(a.createdAt);
    })
    .slice(0, 8)
    .map((t) => ({
      speaker: t.speaker,
      subjectCoach: t.subjectCoach,
      stance: t.stance,
      outcome: t.outcome,
      receiptNote: t.receiptNote,
      episodeWeekLabel: t.episodeWeekLabel,
    }));

  return {
    recentEpisodes,
    narratives: activeNarratives,
    hostTakes: selectedTakes,
    vinnyLedger: {
      seasonRecord: input.vinnyLedger.seasonRecord,
      lockOfTheWeekHistory: input.vinnyLedger.lockOfTheWeekHistory.slice(0, 16),
      recentBlownCovers: input.vinnyLedger.recentBlownCovers.slice(0, 3),
    },
  };
}

export interface MemoryExtractionPayload {
  summaryBullets: string[];
  keyQuotes: Array<{ speaker: BlitzSpeaker; quote: string }>;
  narratives: Array<{
    action: "create" | "update" | "resolve" | "retire";
    type: "running_joke" | "grudge" | "storyline";
    subjectCoach: string | null;
    title: string;
    detail: string;
  }>;
  hostTakes: Array<{
    action: "create" | "resolve";
    speaker: BlitzSpeaker;
    subjectCoach: string | null;
    stance: string;
    outcome: "open" | "vindicated" | "exposed" | "pushed";
    receiptNote: string | null;
  }>;
}

export function validateMemoryExtraction(
  raw: unknown,
  script: BlitzScript,
  allowedCoachNames: readonly string[],
): { valid: boolean; data?: MemoryExtractionPayload; errors: string[] } {
  const errors: string[] = [];
  if (!raw || typeof raw !== "object") {
    return { valid: false, errors: ["memory extraction payload is not an object"] };
  }

  const obj = raw as Record<string, unknown>;
  const coachSet = new Set(allowedCoachNames.map((c) => c.toLowerCase()));
  const scriptBySpeaker = new Map<BlitzSpeaker, string[]>();
  for (const turn of script.turns) {
    const arr = scriptBySpeaker.get(turn.speaker) ?? [];
    arr.push(turn.text);
    scriptBySpeaker.set(turn.speaker, arr);
  }

  const sanitizeText = (val: unknown, label: string): string => {
    if (typeof val !== "string") {
      errors.push(label + " must be a string");
      return "";
    }
    let clean = val.trim();
    if (hasDisallowedDash(clean)) {
      clean = normalizeDisallowedDashes(clean);
    }
    if (SYNC_ACCOUNT_RE.test(clean)) {
      errors.push(label + " references pc-sync-01");
    }
    return clean;
  };

  const rawBullets = Array.isArray(obj.summaryBullets) ? obj.summaryBullets : [];
  const summaryBullets = rawBullets
    .slice(0, 5)
    .map((b, i) => sanitizeText(b, "summaryBullets[" + i + "]"))
    .filter(Boolean);

  const rawQuotes = Array.isArray(obj.keyQuotes) ? obj.keyQuotes : [];
  const keyQuotes: MemoryExtractionPayload["keyQuotes"] = [];
  for (const item of rawQuotes.slice(0, 4)) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const speaker = rec.speaker as BlitzSpeaker;
    const quote = sanitizeText(rec.quote, "keyQuote");
    if (!VALID_SPEAKERS.has(speaker)) {
      errors.push("invalid quote speaker: " + String(speaker));
      continue;
    }
    const turns = scriptBySpeaker.get(speaker) ?? [];
    const verbatim = quote.length > 0 && turns.some((t) => t.includes(quote));
    if (!verbatim) {
      errors.push("key quote is not a verbatim substring of " + speaker + " turn");
      continue;
    }
    keyQuotes.push({ speaker, quote });
  }

  const rawNarratives = Array.isArray(obj.narratives) ? obj.narratives : [];
  const narratives: MemoryExtractionPayload["narratives"] = [];
  for (const item of rawNarratives.slice(0, 6)) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const action = String(rec.action ?? "") as MemoryExtractionPayload["narratives"][number]["action"];
    const type = String(rec.type ?? "") as MemoryExtractionPayload["narratives"][number]["type"];
    if (!["create", "update", "resolve", "retire"].includes(action)) continue;
    if (!["running_joke", "grudge", "storyline"].includes(type)) continue;
    const subjectCoach = typeof rec.subjectCoach === "string" && rec.subjectCoach.trim()
      ? rec.subjectCoach.trim()
      : null;
    if (subjectCoach && !coachSet.has(subjectCoach.toLowerCase())) {
      errors.push("unknown subjectCoach in narrative: " + subjectCoach);
      continue;
    }
    const title = sanitizeText(rec.title, "narrative.title");
    const detail = sanitizeText(rec.detail, "narrative.detail");
    if (!title || !detail) continue;
    narratives.push({ action, type, subjectCoach, title, detail });
  }

  const rawTakes = Array.isArray(obj.hostTakes) ? obj.hostTakes : [];
  const hostTakes: MemoryExtractionPayload["hostTakes"] = [];
  for (const item of rawTakes.slice(0, 6)) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const action = String(rec.action ?? "") as "create" | "resolve";
    const speaker = rec.speaker as BlitzSpeaker;
    const outcome = String(rec.outcome ?? "open") as MemoryExtractionPayload["hostTakes"][number]["outcome"];
    if (!["create", "resolve"].includes(action)) continue;
    if (!VALID_SPEAKERS.has(speaker)) continue;
    if (!["open", "vindicated", "exposed", "pushed"].includes(outcome)) continue;
    const subjectCoach = typeof rec.subjectCoach === "string" && rec.subjectCoach.trim()
      ? rec.subjectCoach.trim()
      : null;
    if (subjectCoach && !coachSet.has(subjectCoach.toLowerCase())) {
      errors.push("unknown subjectCoach in hostTake: " + subjectCoach);
      continue;
    }
    const stance = sanitizeText(rec.stance, "hostTake.stance");
    const receiptNote = rec.receiptNote ? sanitizeText(rec.receiptNote, "hostTake.receiptNote") : null;
    if (!stance) continue;
    hostTakes.push({ action, speaker, subjectCoach, stance, outcome, receiptNote });
  }

  return {
    valid: errors.length === 0,
    data: { summaryBullets, keyQuotes, narratives, hostTakes },
    errors,
  };
}
