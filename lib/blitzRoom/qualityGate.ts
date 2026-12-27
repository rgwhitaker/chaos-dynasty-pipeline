import {
  BANNED_GENERIC_PATTERNS,
  CHARACTER_BIBLE,
} from "./characterBible";
import { AI_DISCLOSURE_TEXT, hasValidDisclosureTurn } from "./disclosure";
import {
  findBannedDownplayingMatch,
  hasMismatchLanguage,
  isMismatchOrCooked,
  type SpeedGapVerdict,
} from "./metaRules";
import { ESTIMATE_SEGMENT_GAP_MS, ESTIMATE_STANDARD_GAP_MS, MODE_BUDGETS } from "./scriptPrompt";
import { countWords, validateBlitzScript } from "./scriptValidate";
import {
  MAX_SPEECH_TAGS_PER_EPISODE,
  countAllowedSpeechTags,
  findDisallowedSpeechTags,
} from "./speechTags";
import {
  findAntiSlopMatch,
  hasDisallowedDash,
  normalizeApostrophes,
} from "@/lib/commentary/validateCopy";
import type { MatchupUnitComparison } from "./scouting";
import type {
  BlitzEpisodePacket,
  BlitzScript,
  BlitzScriptTurn,
  QualityGateFailure,
} from "./types";

const ROBOTIC_LABEL_PHRASES = new Set([
  "bold take",
  "hot take",
  "sleeper value",
  "favorite i trust",
  "preseason pilot",
  "relative to",
  "interesting spot",
  "receipts coming later",
  "clean 96 across the board",
]);

const GENERIC_OVR_PAIR_RE = /\b\d{2}\s*(?:ovr|overall)\b[^.!?]{0,60}\b\d{2}\s*(?:ovr|overall)\b|\b(?:ovr|overall)\s*\d{2}\b[^.!?]{0,60}\b(?:ovr|overall)\s*\d{2}\b|\b(?:offense|defense)\s*\d{2}\b[^.!?]{0,40}\b(?:versus|vs\.?|against)\b[^.!?]{0,40}\b(?:offense|defense)\s*\d{2}\b/i;
const DEV_STAT_CITE_RE = /\b(?:\d{2}\s*(?:speed|ovr|overall|throw power|acceleration|man coverage|zone coverage|finesse|power)|speed\s+(?:at|of|is)?\s*\d{2}|(?:average|avg)\s+\d{2}(?:\.\d)?\s*(?:speed|overall|ovr)?)\b/i;
const FLAT_545_RE = /\b(?:54\.5|fifty\s+four\s+and\s+a\s+half)\b/i;
const TOTAL_MENTION_RE = /\b(?:over\s+\d{2}(?:\.5)?|under\s+\d{2}(?:\.5)?|total\s+(?:at|of|is)\s+\d{2}(?:\.5)?|o\/u\s+\d{2}(?:\.5)?)\b/i;
const TTS_LEAK_RE = /\bJay\s+Pat\b/i;
const OVR_OVERRIDES_SPEED_RE = /\b(?:higher\s+overall|9\d\s+overall|overall\s+rating|on\s+rating|rating\s+edge)\b[^.!?]{0,80}\b(?:wins?|beats?|takes?|carries?|cancels?|erases?|overcomes?|matters\s+more)\b|\b(?:wins?|beats?)\b[^.!?]{0,40}\b(?:on\s+rating|on\s+overall)\b/i;
const POSITIONAL_UNIT_RE = /\b(?:receivers?|wrs?|corners?|cbs?|secondary|safeties|o\s*line|offensive\s+line|pass\s+rush|rushers?|front\s+seven|linebackers?|lbs?|quarterbacks?|qbs?|running\s+backs?|rbs?|tight\s+ends?|tes?)\b/i;
const PLAYER_NAME_CANDIDATE_RE = /\b([A-Z][a-z]+\s+[A-Z][a-z]+(?:\s+(?:Jr\.|II|III|IV))?)\b/g;

const NON_PLAYER_PROPER_PHRASES = new Set([
  "Big Moe",
  "Vinny Castellano",
  "Chaos Blitz",
  "Blitz Room",
  "Chaos Dynasty",
  "National Title",
  "Conference Title",
  "Conference Championship",
  "Selection Sunday",
  "Lock Of",
  "Big Ten",
  "Ohio State",
  "North Dakota",
  "Dakota State",
  "Georgia Southern",
  "Notre Dame",
  "Penn State",
  "Florida State",
  "Michigan State",
  "South Carolina",
  "North Carolina",
  "West Virginia",
  "Texas Tech",
  "Oklahoma State",
  "Kansas State",
  "Iowa State",
  "Oregon State",
  "Washington State",
  "Boise State",
  "Fresno State",
  "San Diego",
  "Bill Murray",
  "Guy Fieri",
  "Charles Barkley",
  "Matthew McConaughey",
  "Snoop Dogg",
  "Jay Pat",
  "Preseason Pilot",
  "Daily Drive",
  "Heisman Trophy",
  "Week Zero",
  "Army Navy",
]);

export interface DeterministicGateResult {
  passed: boolean;
  script: BlitzScript;
  failures: QualityGateFailure[];
  estimatedDurationSec: number;
}

export function estimateEpisodeDurationSec(script: BlitzScript, hasIntro = false): number {
  let words = 0;
  let pauseMs = 0;
  for (let i = 0; i < script.turns.length; i += 1) {
    const turn = script.turns[i];
    words += countWords(turn.text);
    const prev = i > 0 ? script.turns[i - 1] : null;
    if (prev) {
      if (turn.segment && prev.segment && turn.segment !== prev.segment) {
        pauseMs += ESTIMATE_SEGMENT_GAP_MS;
      } else {
        pauseMs += ESTIMATE_STANDARD_GAP_MS;
      }
    }
  }
  const speechSec = (words / 155) * 60;
  const introSec = hasIntro ? 5.5 : 0;
  return Math.round(speechSec + pauseMs / 1000 + introSec);
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^$()|[\]\\]/g, "\\$&");
}

function nameMatchesText(text: string, fullName: string): boolean {
  const lower = text.toLowerCase();
  const target = fullName.trim().toLowerCase();
  if (!target) return false;
  if (lower.includes(target)) return true;
  const parts = target.split(/\s+/).filter((p) => p.length >= 4 && !/^(jr\.?|ii|iii|iv)$/i.test(p));
  const last = parts[parts.length - 1];
  if (last) {
    return new RegExp("\\b" + escapeRegExp(last) + "\\b", "i").test(text);
  }
  return false;
}

function collectPacketPlayerNames(packet: BlitzEpisodePacket): Set<string> {
  const out = new Set<string>();
  if (packet.scouting) {
    for (const t of packet.scouting.teams) {
      for (const u of Object.values(t.units)) {
        if (!u) continue;
        for (const p of u.players) out.add(p.name);
      }
      for (const p of t.unavailable) out.add(p.name);
    }
    for (const m of packet.scouting.matchups) {
      for (const c of m.comparisons) {
        for (const side of [c.offense, c.defense]) {
          for (const p of side.players ?? []) out.add(p.name);
        }
      }
    }
  }
  for (const s of packet.players?.spotlights ?? []) {
    if (s.qb) out.add(s.qb.name);
    if (s.playmaker) out.add(s.playmaker.name);
    if (s.defender) out.add(s.defender.name);
    if (s.speedOutlier) out.add(s.speedOutlier.name);
  }
  for (const u of packet.players?.usageLeaders ?? []) out.add(u.name);
  for (const a of packet.players?.lowUsageAnomalies ?? []) out.add(a.name);
  return out;
}

function collectAllSpeedVerdicts(packet: BlitzEpisodePacket): Array<{
  comparison: MatchupUnitComparison;
  verdict: SpeedGapVerdict;
}> {
  const out: Array<{ comparison: MatchupUnitComparison; verdict: SpeedGapVerdict }> = [];
  if (!packet.scouting) return out;
  for (const m of packet.scouting.matchups) {
    for (const c of m.comparisons) {
      for (const v of c.speedVerdicts) {
        out.push({ comparison: c, verdict: v });
      }
    }
  }
  return out;
}

function turnMentionsVerdict(text: string, verdict: SpeedGapVerdict): boolean {
  if (nameMatchesText(text, verdict.attackerName)) return true;
  return verdict.defenderNames.some((d) => nameMatchesText(text, d));
}

function checkSpeedMetaRules(
  script: BlitzScript,
  packet: BlitzEpisodePacket,
  failures: QualityGateFailure[],
): void {
  const allVerdicts = collectAllSpeedVerdicts(packet);
  if (allVerdicts.length === 0) return;

  const mismatchVerdicts = allVerdicts.filter((x) => isMismatchOrCooked(x.verdict.tier));

  /* 1. speed_mismatch_downplayed & ovr_overrides_speed */
  for (let i = 0; i < script.turns.length; i += 1) {
    const turn = script.turns[i];
    if (turn.segment === "disclosure" || turn.text.trim() === AI_DISCLOSURE_TEXT) continue;

    for (const { verdict } of mismatchVerdicts) {
      if (!turnMentionsVerdict(turn.text, verdict)) continue;

      const downplayHere = findBannedDownplayingMatch(turn.text);
      if (downplayHere) {
        failures.push({
          code: "speed_mismatch_downplayed",
          stage: "stage_a",
          turnIndex: i,
          speaker: turn.speaker,
          detail:
            "Turn downplays " +
            verdict.tier +
            " speed gap (" +
            verdict.attackerName +
            " " +
            verdict.attackerSpeed +
            " vs " +
            verdict.defenderNames.join("/") +
            " " +
            verdict.defenderSpeeds.join("/") +
            ", gap " +
            verdict.gap +
            ") with banned phrase: " +
            downplayHere,
        });
      }

      /* Also check the immediate next reaction turn */
      const nextTurn = script.turns[i + 1];
      if (
        nextTurn &&
        nextTurn.segment !== "disclosure" &&
        nextTurn.text.trim() !== AI_DISCLOSURE_TEXT &&
        (!turn.agendaSegmentId || !nextTurn.agendaSegmentId || turn.agendaSegmentId === nextTurn.agendaSegmentId)
      ) {
        const downplayNext = findBannedDownplayingMatch(nextTurn.text);
        if (downplayNext) {
          failures.push({
            code: "speed_mismatch_downplayed",
            stage: "stage_a",
            turnIndex: i + 1,
            speaker: nextTurn.speaker,
            detail:
              "Reaction turn downplays " +
              verdict.tier +
              " speed gap (" +
              verdict.attackerName +
              " vs " +
              verdict.defenderNames.join("/") +
              ") with banned phrase: " +
              downplayNext,
          });
        }
      }

      /* ovr_overrides_speed */
      if (OVR_OVERRIDES_SPEED_RE.test(turn.text)) {
        failures.push({
          code: "ovr_overrides_speed",
          stage: "stage_a",
          turnIndex: i,
          speaker: turn.speaker,
          detail:
            "Turn argues overall/rating wins or overrides a " +
            verdict.tier +
            " speed gap (" +
            verdict.attackerName +
            " vs " +
            verdict.defenderNames.join("/") +
            ").",
        });
      }
    }

    /* 2. fluff_rating_lead: Dev lookup on a skill/coverage matchup leads with overall or awareness when speed exists */
    if (turn.speaker === "dev") {
      const mentionsSkillComparison = allVerdicts.some((x) => turnMentionsVerdict(turn.text, x.verdict));
      if (mentionsSkillComparison) {
        const ovrOrAwrIdx = turn.text.search(/\b(?:overall|ovr|awareness)\b/i);
        const speedIdx = turn.text.search(/\bspeed\b/i);
        if (ovrOrAwrIdx !== -1 && (speedIdx === -1 || ovrOrAwrIdx < speedIdx)) {
          failures.push({
            code: "fluff_rating_lead",
            stage: "stage_a",
            turnIndex: i,
            speaker: turn.speaker,
            detail: "Dev skill/coverage lookup leads with overall or awareness instead of speed.",
          });
        }
      }
    }
  }

  /* 3. speed_gap_unflagged: scout segment covers a mismatch/cooked comparison without mismatch language */
  if (packet.agenda) {
    for (const seg of packet.agenda.segments) {
      if (seg.topic !== "pvp_matchup_scout" && seg.topic !== "lookahead_scout") continue;
      const segTurns = script.turns.filter((t) => t.agendaSegmentId === seg.id);
      if (segTurns.length === 0) continue;
      const segVerdicts = mismatchVerdicts.filter(
        (x) =>
          seg.requiredComparisonIds.includes(x.comparison.id) ||
          seg.requiredMatchupIds.includes(x.comparison.gameId),
      );
      if (segVerdicts.length === 0) continue;
      const combined = segTurns.map((t) => t.text).join(" ");
      const mentionedAny = segVerdicts.some((x) => turnMentionsVerdict(combined, x.verdict));
      if (mentionedAny && !hasMismatchLanguage(combined)) {
        failures.push({
          code: "speed_gap_unflagged",
          stage: "stage_a",
          detail:
            "Scout segment " +
            seg.id +
            " covers a " +
            segVerdicts[0].verdict.tier +
            " speed gap (" +
            segVerdicts[0].verdict.attackerName +
            ") without required mismatch language.",
        });
      }
    }
  } else {
    /* When no agenda is attached, still check if a mismatch verdict is discussed without any mismatch language across the script */
    for (const { verdict } of mismatchVerdicts) {
      const mentioningTurns = script.turns.filter(
        (t) => t.segment !== "disclosure" && turnMentionsVerdict(t.text, verdict),
      );
      if (mentioningTurns.length > 0) {
        const combined = mentioningTurns.map((t) => t.text).join(" ");
        if (!hasMismatchLanguage(combined)) {
          failures.push({
            code: "speed_gap_unflagged",
            stage: "stage_a",
            detail:
              "Script discusses " +
              verdict.tier +
              " speed gap (" +
              verdict.attackerName +
              " vs " +
              verdict.defenderNames.join("/") +
              ") without required mismatch language.",
          });
        }
      }
    }
  }
}

function normalizeSegmentKind(segment: string | undefined): string | null {
  if (!segment) return null;
  return segment === "intro" ? "cold_open" : segment;
}

function agendaSegmentMatchupPairs(
  seg: NonNullable<BlitzEpisodePacket["agenda"]>["segments"][number],
  packet: BlitzEpisodePacket,
): Array<[string[], string[]]> {
  const pairs: Array<[string[], string[]]> = [];
  for (const mId of seg.requiredMatchupIds) {
    const m = packet.scouting?.matchups.find((x) => x.gameId === mId);
    if (!m) continue;
    const sides = [m.home, m.away].map((side) =>
      [side.team, side.coach].filter((v): v is string => Boolean(v)).map((v) => v.toLowerCase()).filter((v) => v.length >= 3),
    );
    if (sides[0].length > 0 && sides[1].length > 0) pairs.push([sides[0], sides[1]]);
  }
  return pairs;
}

function mentionsMatchup(text: string, pairs: Array<[string[], string[]]>): boolean {
  return pairs.some(
    (pair) =>
      pair[0].some((tok) => text.includes(tok)) &&
      pair[1].some((tok) => text.includes(tok)),
  );
}

/**
 * The script model sometimes omits agendaSegmentId even though the prompt requires it.
 * When no turn carries an id, infer ids from the turn segment kind and agenda order so
 * coverage is judged on content. Turns whose kind matches no agenda segment stay untagged,
 * and a partially tagged script is left untouched so bad ids still fail.
 */
export function inferMissingAgendaSegmentIds(script: BlitzScript, packet: BlitzEpisodePacket): BlitzScript {
  const agenda = packet.agenda;
  if (!agenda || agenda.segments.length === 0) return script;
  const isDisclosure = (t: BlitzScriptTurn) => t.segment === "disclosure" || t.text.trim() === AI_DISCLOSURE_TEXT;
  const contentTurns = script.turns.filter((t) => !isDisclosure(t));
  if (contentTurns.length === 0 || contentTurns.some((t) => t.agendaSegmentId)) return script;

  const segments = agenda.segments;
  const ids = new Map<BlitzScriptTurn, string>();
  let cursor = 0;
  let i = 0;
  while (i < script.turns.length) {
    const turn = script.turns[i];
    if (isDisclosure(turn)) {
      i += 1;
      continue;
    }
    const kind = normalizeSegmentKind(turn.segment);
    let j = i;
    while (
      j + 1 < script.turns.length &&
      !isDisclosure(script.turns[j + 1]) &&
      normalizeSegmentKind(script.turns[j + 1].segment) === kind
    ) {
      j += 1;
    }
    const run = script.turns.slice(i, j + 1);
    const candidates: number[] = [];
    for (let k = cursor; k < segments.length; k += 1) {
      if (normalizeSegmentKind(segments[k].segment) === kind) candidates.push(k);
    }
    if (kind && candidates.length > 0) {
      let ci = 0;
      for (const t of run) {
        const text = t.text.toLowerCase();
        while (ci + 1 < candidates.length) {
          const hitsNext = mentionsMatchup(text, agendaSegmentMatchupPairs(segments[candidates[ci + 1]], packet));
          const hitsCur = mentionsMatchup(text, agendaSegmentMatchupPairs(segments[candidates[ci]], packet));
          if (hitsNext && !hitsCur) ci += 1;
          else break;
        }
        ids.set(t, segments[candidates[ci]].id);
      }
      cursor = candidates[ci];
    }
    i = j + 1;
  }

  return {
    ...script,
    turns: script.turns.map((t) => (ids.has(t) ? { ...t, agendaSegmentId: ids.get(t) } : { ...t })),
  };
}

/**
 * The script model sometimes keeps the previous rounds segment id on the turns that scout
 * the required PvP matchup, so a required scout segment looks uncovered even though its
 * content is there. When a required scout segment has no tagged turn, find the rounds run
 * that discusses its required matchup and is tagged with an earlier segment (or untagged),
 * and tag that run with the scout segment id. The run must leave the earlier required
 * segment covered, and a scout whose matchup is never discussed stays uncovered.
 */
export function recoverMislabeledScoutSegments(script: BlitzScript, packet: BlitzEpisodePacket): BlitzScript {
  const agenda = packet.agenda;
  if (!agenda || agenda.segments.length === 0) return script;
  const isDisclosure = (t: BlitzScriptTurn) => t.segment === "disclosure" || t.text.trim() === AI_DISCLOSURE_TEXT;
  const segments = agenda.segments;
  const order = new Map(segments.map((s, i) => [s.id, i]));
  const turns = script.turns.map((t) => ({ ...t }));
  let changed = false;

  segments.forEach((seg, sIdx) => {
    if (seg.optional) return;
    if (seg.topic !== "pvp_matchup_scout" && seg.topic !== "lookahead_scout") return;
    if (turns.some((t) => t.agendaSegmentId === seg.id)) return;
    const pairs = agendaSegmentMatchupPairs(seg, packet);
    if (pairs.length === 0) return;
    const kind = normalizeSegmentKind(seg.segment);
    const eligible = (t: BlitzScriptTurn) => {
      if (isDisclosure(t) || normalizeSegmentKind(t.segment) !== kind) return false;
      if (!t.agendaSegmentId) return true;
      const o = order.get(t.agendaSegmentId);
      return o !== undefined && o < sIdx;
    };

    const starts: number[] = [];
    for (let i = 0; i < turns.length; i += 1) {
      if (eligible(turns[i]) && mentionsMatchup(turns[i].text.toLowerCase(), pairs)) starts.push(i);
    }
    if (starts.length === 0) return;

    /* A results recap can name both teams of the scout matchup in passing. Try each mention in
       order and keep the first run that leaves the earlier required segment covered. */
    let chosen: { from: number; to: number } | null = null;
    for (const start of starts) {
      let from = start;
      while (from > 0 && eligible(turns[from - 1]) && mentionsMatchup(turns[from - 1].text.toLowerCase(), pairs)) from -= 1;
      let to = start;
      while (to + 1 < turns.length && eligible(turns[to + 1])) to += 1;

      const owners = new Set<string>();
      for (let i = from; i <= to; i += 1) if (turns[i].agendaSegmentId) owners.add(turns[i].agendaSegmentId as string);
      let keepsOwners = true;
      for (const id of owners) {
        const owner = segments[order.get(id) as number];
        if (owner.optional) continue;
        const kept = turns.some((t, i) => (i < from || i > to) && t.agendaSegmentId === id && !isDisclosure(t));
        if (!kept) keepsOwners = false;
      }
      if (!keepsOwners) continue;
      chosen = { from, to };
      break;
    }
    if (!chosen) return;
    for (let i = chosen.from; i <= chosen.to; i += 1) turns[i].agendaSegmentId = seg.id;
    changed = true;
  });

  repairRoundsOrder(turns, segments, isDisclosure);

  return changed || turns.some((t, i) => t.agendaSegmentId !== script.turns[i].agendaSegmentId)
    ? { ...script, turns }
    : script;
}

/**
 * The model sometimes returns to the results recap id after tagging the scout segment, which
 * reads as out of agenda order. When a rounds turn carries an earlier rounds id after a later
 * rounds segment already started, and that earlier segment is still covered by a turn before
 * the later segment, retag it with the later rounds segment id.
 */
function repairRoundsOrder(
  turns: BlitzScriptTurn[],
  segments: NonNullable<BlitzEpisodePacket["agenda"]>["segments"],
  isDisclosure: (t: BlitzScriptTurn) => boolean,
): void {
  const order = new Map(segments.map((s, i) => [s.id, i]));
  let latest = -1;
  turns.forEach((turn, idx) => {
    if (isDisclosure(turn) || !turn.agendaSegmentId) return;
    const o = order.get(turn.agendaSegmentId);
    if (o === undefined) return;
    if (o >= latest) {
      latest = o;
      return;
    }
    if (normalizeSegmentKind(turn.segment) !== "rounds") return;
    if (normalizeSegmentKind(segments[latest].segment) !== "rounds") return;
    const earlierId = turn.agendaSegmentId;
    const coveredEarlier = turns.some(
      (t, i) => i < idx && t.agendaSegmentId === earlierId && !isDisclosure(t),
    );
    if (!coveredEarlier) return;
    turn.agendaSegmentId = segments[latest].id;
  });
}

/**
 * Stage A deterministic pre-publish quality gate (DBM-38 Section 7).
 */
export function runDeterministicQualityGate(
  rawScript: BlitzScript,
  packet: BlitzEpisodePacket,
  options?: { hasIntro?: boolean },
): DeterministicGateResult {
  const baseValidation = validateBlitzScript(rawScript, packet);
  const script = recoverMislabeledScoutSegments(inferMissingAgendaSegmentIds(baseValidation.script, packet), packet);
  const failures: QualityGateFailure[] = baseValidation.failures.map((f) => ({
    code: f.code,
    stage: "stage_a",
    turnIndex: f.turnIndex,
    detail: f.detail,
  }));

  if (!hasValidDisclosureTurn(script.turns)) {
    failures.push({
      code: "missing_disclosure",
      stage: "stage_a",
      detail: "Script must end with exactly one verbatim Dev AI disclosure turn.",
    });
  }

  /* Disallowed dash extended to agenda text, bettingBoard text, and show notes */
  if (packet.agenda) {
    for (const seg of packet.agenda.segments) {
      if (hasDisallowedDash(seg.brief)) {
        failures.push({
          code: "disallowed_dash",
          stage: "stage_a",
          detail: "Agenda segment " + seg.id + " brief contains disallowed dash.",
        });
      }
    }
  }
  if (packet.bettingBoard) {
    const boardTexts = [
      packet.bettingBoard.fade.subject,
      packet.bettingBoard.fade.reason,
      packet.bettingBoard.lockOfTheWeek?.pick ?? "",
      packet.bettingBoard.lockOfTheWeek?.reason ?? "",
      ...packet.bettingBoard.pvpHeadlineBoard.map((l) => l.vinnyNote),
    ];
    for (const bt of boardTexts) {
      if (bt && hasDisallowedDash(bt)) {
        failures.push({
          code: "disallowed_dash",
          stage: "stage_a",
          detail: "Betting board text contains disallowed dash.",
        });
      }
    }
  }

  /* TTS pronunciation leak guard: "Jay Pat" must never appear in written display text */
  for (const [label, text] of [
    ["title", script.title],
    ["summary", script.summary],
    ...script.showNotes.map((n, i) => ["show note " + (i + 1), n]),
  ] as Array<[string, string]>) {
    if (TTS_LEAK_RE.test(text)) {
      failures.push({
        code: "tts_pronunciation_leak",
        stage: "stage_a",
        detail: "Display text (" + label + ") contains TTS pronunciation form 'Jay Pat' instead of 'JPATT'.",
      });
    }
  }

  const playerNames = collectPacketPlayerNames(packet);
  const allowedNameLower = new Set(packet.allowedNames.map((n) => n.toLowerCase()));
  const unavailableRosterTeams = (packet.scouting?.teams ?? []).filter((t) => !t.rosterAvailable);

  const hasLegit545Total = Boolean(
    packet.bettingBoard?.pvpHeadlineBoard.some(
      (l) => l.overUnder === 54.5 && l.totalBasis !== "none",
    ) ||
      packet.vinny.upcomingPvp.some((l) => l.overUnder === 54.5 && l.totalBasis !== "none"),
  );
  const nullTotalLines = (packet.bettingBoard?.pvpHeadlineBoard ?? []).filter(
    (l) => l.overUnder === null,
  );

  for (const [i, note] of script.showNotes.entries()) {
    if (!hasLegit545Total && FLAT_545_RE.test(note)) {
      failures.push({
        code: "flat_default_total",
        stage: "stage_a",
        detail: "Show note " + (i + 1) + " references flat default 54.5 total.",
      });
    }
  }

  const budget = MODE_BUDGETS[packet.mode];
  const roleTurns = { moe: 0, ice: 0, vinnyInSegment: 0, dev: 0 };
  const teamNames = Array.from(
    new Set([
      ...packet.coaches.map((c) => c.team),
      ...(packet.scouting?.teams.map((t) => t.team) ?? []),
    ]),
  );

  script.turns.forEach((turn, idx) => {
    const isDisclosure = turn.segment === "disclosure" || turn.text.trim() === AI_DISCLOSURE_TEXT;
    if (isDisclosure) return;

    if (turn.speaker === "moe") roleTurns.moe += 1;
    if (turn.speaker === "ice") roleTurns.ice += 1;
    if (turn.speaker === "dev") roleTurns.dev += 1;
    if (turn.speaker === "vinny" && turn.segment === "vinny") roleTurns.vinnyInSegment += 1;

    if (TTS_LEAK_RE.test(turn.text)) {
      failures.push({
        code: "tts_pronunciation_leak",
        stage: "stage_a",
        turnIndex: idx,
        speaker: turn.speaker,
        detail: "Turn text contains TTS pronunciation form 'Jay Pat' instead of 'JPATT'.",
      });
    }

    if (hasDisallowedDash(turn.text)) {
      failures.push({
        code: "disallowed_dash",
        stage: "stage_a",
        turnIndex: idx,
        speaker: turn.speaker,
        detail: "Turn contains disallowed dash.",
      });
    }

    /* flat_default_total */
    if (!hasLegit545Total && FLAT_545_RE.test(turn.text)) {
      failures.push({
        code: "flat_default_total",
        stage: "stage_a",
        turnIndex: idx,
        speaker: turn.speaker,
        detail: "Turn cites flat default 54.5 total when no real 54.5 line exists on the board.",
      });
    }
    if (TOTAL_MENTION_RE.test(turn.text)) {
      for (const nullLine of nullTotalLines) {
        if (
          turn.text.toLowerCase().includes(nullLine.homeTeamName.toLowerCase()) &&
          turn.text.toLowerCase().includes(nullLine.awayTeamName.toLowerCase())
        ) {
          failures.push({
            code: "flat_default_total",
            stage: "stage_a",
            turnIndex: idx,
            speaker: turn.speaker,
            detail:
              "Turn speaks an Over/Under total for " +
              nullLine.awayTeamName +
              " at " +
              nullLine.homeTeamName +
              " whose board overUnder is null.",
          });
        }
      }
    }

    /* generic_ovr_comparison */
    if (GENERIC_OVR_PAIR_RE.test(turn.text)) {
      const hasNamedPlayer = Array.from(playerNames).some((name) => nameMatchesText(turn.text, name));
      const hasPositionalUnit = POSITIONAL_UNIT_RE.test(turn.text);
      if (!hasNamedPlayer && !hasPositionalUnit) {
        failures.push({
          code: "generic_ovr_comparison",
          stage: "stage_a",
          turnIndex: idx,
          speaker: turn.speaker,
          detail: "Turn compares generic team OVR/overall ratings without named players or positional units.",
        });
      }
    }

    /* orphan_dev_stat */
    if (turn.speaker === "dev" && DEV_STAT_CITE_RE.test(turn.text) && packet.scouting && playerNames.size > 0) {
      const teamsReferenced = new Set<string>();
      for (const t of packet.scouting.teams) {
        if (turn.text.toLowerCase().includes(t.team.toLowerCase())) {
          teamsReferenced.add(t.team);
        }
        for (const u of Object.values(t.units)) {
          if (!u) continue;
          if (u.players.some((p) => nameMatchesText(turn.text, p.name))) {
            teamsReferenced.add(t.team);
          }
        }
      }
      const mentionsAnyPlayer = Array.from(playerNames).some((name) => nameMatchesText(turn.text, name));
      /* Team or unit averages from scouting (for example "Georgia wide receivers average 92.7 speed against Texas corners at 92.0") are two sided even without player names. */
      const mentionsUnitsOnBothSides = POSITIONAL_UNIT_RE.test(turn.text) && teamsReferenced.size >= 2;
      if ((!mentionsAnyPlayer && !mentionsUnitsOnBothSides) || teamsReferenced.size < 2) {
        failures.push({
          code: "orphan_dev_stat",
          stage: "stage_a",
          turnIndex: idx,
          speaker: turn.speaker,
          detail: "Dev stat lookup must name players or units from both sides of the matchup.",
        });
      }
    }

    /* invented_player: player attributed to a team with rosterAvailable: false */
    if (unavailableRosterTeams.length > 0 && packet.allowedNames.length > 0) {
      for (const cpuTeam of unavailableRosterTeams) {
        const teamRe = new RegExp(
          escapeRegExp(cpuTeam.team) +
            "(?:'s)?\\s+(?:QB|WR|RB|HB|TE|CB|LB|safety|receiver|quarterback|corner|back|lineman|star)\\s+([A-Z][a-z]+\\s+[A-Z][a-z]+)",
          "g",
        );
        for (const match of turn.text.matchAll(teamRe)) {
          const candidate = match[1].trim();
          if (
            !NON_PLAYER_PROPER_PHRASES.has(candidate) &&
            !allowedNameLower.has(candidate.toLowerCase())
          ) {
            failures.push({
              code: "invented_player",
              stage: "stage_a",
              turnIndex: idx,
              speaker: turn.speaker,
              detail:
                "Invented player '" +
                candidate +
                "' attributed to " +
                cpuTeam.team +
                " (rosterAvailable is false).",
            });
          }
        }
      }
    }

    /* board_mismatch for Vinny's turns */
    if (turn.speaker === "vinny" && packet.bettingBoard) {
      const oddsMatches = turn.text.match(/[+-]\d{3,4}\b/g) ?? [];
      if (oddsMatches.length > 0) {
        const validOdds = new Set<string>();
        for (const f of packet.bettingBoard.nationalTitleFutures) validOdds.add(f.oddsLabel);
        for (const g of packet.bettingBoard.conferenceTitleFutures) {
          for (const e of g.entries) validOdds.add(e.oddsLabel);
        }
        for (const l of packet.bettingBoard.pvpHeadlineBoard) {
          if (l.moneylineHome) validOdds.add(l.moneylineHome);
          if (l.moneylineAway) validOdds.add(l.moneylineAway);
        }
        for (const h of packet.bettingBoard.heismanFutures) validOdds.add(h.oddsLabel);
        for (const p of packet.bettingBoard.playerProps ?? []) {
          if (typeof p.line === "string") validOdds.add(p.line);
        }
        for (const odd of oddsMatches) {
          if (!validOdds.has(odd)) {
            failures.push({
              code: "board_mismatch",
              stage: "stage_a",
              turnIndex: idx,
              speaker: turn.speaker,
              detail: "Vinny quoted odds " + odd + " not present on bettingBoard.",
            });
          }
        }
      }
    }

    const slop = findAntiSlopMatch(turn.text);
    if (slop) {
      failures.push({
        code: "anti_slop",
        stage: "stage_a",
        turnIndex: idx,
        speaker: turn.speaker,
        detail: "Contains anti-slop phrase: " + slop,
      });
    }

    for (const pattern of BANNED_GENERIC_PATTERNS) {
      if (pattern.test(turn.text)) {
        failures.push({
          code: "banned_generic_greeting",
          stage: "stage_a",
          turnIndex: idx,
          speaker: turn.speaker,
          detail: "Contains banned generic greeting matching " + pattern.source,
        });
      }
    }

    const bible = CHARACTER_BIBLE[turn.speaker];
    const normalizedTurn = normalizeApostrophes(turn.text).toLowerCase();
    for (const forbidden of bible.neverSays) {
      const fLower = normalizeApostrophes(forbidden).toLowerCase();
      const pattern = new RegExp("(^|\\W)" + fLower.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "($|\\W)");
      if (pattern.test(normalizedTurn)) {
        failures.push({
          code: "character_never_says",
          stage: "stage_a",
          turnIndex: idx,
          speaker: turn.speaker,
          detail: turn.speaker + " used forbidden phrase: " + forbidden,
        });
      }
    }

    const isShowOpenTurn = idx <= 3 || turn.segment === "intro" || turn.segment === "cold_open";
    if (!isShowOpenTurn && idx < script.turns.length - 2 && /the chaos blitz room/i.test(turn.text)) {
      failures.push({
        code: "mid_episode_title_restatement",
        stage: "stage_a",
        turnIndex: idx,
        speaker: turn.speaker,
        detail: "Restated show title mid-episode.",
      });
    }
  });

  /* Agenda coverage & agenda_segment_mismatch */
  if (packet.agenda && packet.agenda.segments.length > 0) {
    const segById = new Map(packet.agenda.segments.map((s, i) => [s.id, { seg: s, order: i }]));
    const seenRequired = new Set<string>();
    let lastOrder = -1;
    let outOfOrder = false;

    script.turns.forEach((turn, idx) => {
      if (turn.segment === "disclosure" || turn.text.trim() === AI_DISCLOSURE_TEXT) return;
      if (!turn.agendaSegmentId) return;
      const entry = segById.get(turn.agendaSegmentId);
      if (!entry) {
        failures.push({
          code: "agenda_coverage",
          stage: "stage_a",
          turnIndex: idx,
          speaker: turn.speaker,
          detail: "Turn references unknown agendaSegmentId: " + turn.agendaSegmentId,
        });
        return;
      }
      seenRequired.add(turn.agendaSegmentId);
      if (entry.order < lastOrder && !outOfOrder) {
        outOfOrder = true;
        failures.push({
          code: "agenda_coverage",
          stage: "stage_a",
          turnIndex: idx,
          speaker: turn.speaker,
          detail: "Agenda segment " + turn.agendaSegmentId + " appears out of agenda order.",
        });
      }
      lastOrder = Math.max(lastOrder, entry.order);

      /* agenda_segment_mismatch: scout segment references a matchup not in requiredMatchupIds */
      if (
        (entry.seg.topic === "pvp_matchup_scout" || entry.seg.topic === "lookahead_scout") &&
        entry.seg.requiredMatchupIds.length > 0 &&
        packet.scouting
      ) {
        const allowedMatchupTeams = new Set<string>();
        for (const mId of entry.seg.requiredMatchupIds) {
          const m = packet.scouting.matchups.find((x) => x.gameId === mId);
          if (m) {
            allowedMatchupTeams.add(m.home.team.toLowerCase());
            allowedMatchupTeams.add(m.away.team.toLowerCase());
          }
        }
        const otherMatchups = packet.scouting.matchups.filter(
          (m) => !entry.seg.requiredMatchupIds.includes(m.gameId),
        );
        for (const other of otherMatchups) {
          const h = other.home.team.toLowerCase();
          const a = other.away.team.toLowerCase();
          if (
            !allowedMatchupTeams.has(h) &&
            !allowedMatchupTeams.has(a) &&
            turn.text.toLowerCase().includes(h) &&
            turn.text.toLowerCase().includes(a)
          ) {
            failures.push({
              code: "agenda_segment_mismatch",
              stage: "stage_a",
              turnIndex: idx,
              speaker: turn.speaker,
              detail:
                "Scout segment " +
                entry.seg.id +
                " discusses " +
                other.away.team +
                " at " +
                other.home.team +
                ", which is not in its requiredMatchupIds.",
            });
          }
        }
      }
    });

    for (const seg of packet.agenda.segments) {
      if (!seg.optional && !seenRequired.has(seg.id)) {
        failures.push({
          code: "agenda_coverage",
          stage: "stage_a",
          detail: "Required non-optional agenda segment " + seg.id + " (" + seg.topic + ") is not covered by any turn.",
        });
      }
    }
  }

  /* Speed-is-king deterministic checks */
  checkSpeedMetaRules(script, packet, failures);

  /* Speech tags: only the allowlisted xAI inline tags may appear, and no more than the per episode maximum. */
  let allowedTagCount = 0;
  script.turns.forEach((turn, idx) => {
    if (turn.segment === "disclosure" || turn.text.trim() === AI_DISCLOSURE_TEXT) return;
    const bad = findDisallowedSpeechTags(turn.text);
    if (bad.length > 0) {
      failures.push({
        code: "undocumented_speech_tag",
        stage: "stage_a",
        turnIndex: idx,
        speaker: turn.speaker,
        detail:
          "Turn contains speech tags that are not allowed: " +
          bad.join(", ") +
          ". Only [laugh], [chuckle], [sigh], and [pause] are allowed.",
      });
    }
    allowedTagCount += countAllowedSpeechTags(turn.text);
  });
  if (allowedTagCount > MAX_SPEECH_TAGS_PER_EPISODE) {
    failures.push({
      code: "speech_tag_overuse",
      stage: "stage_a",
      detail:
        "Episode uses " +
        allowedTagCount +
        " speech tags; use at most " +
        MAX_SPEECH_TAGS_PER_EPISODE +
        ", only where genuinely funny.",
    });
  }

  /* Robotic prompt labels must never appear in the title, summary, or show notes either. */
  for (const [label, text] of [
    ["title", script.title],
    ["summary", script.summary],
    ...script.showNotes.map((n, i) => ["show note " + (i + 1), n]),
  ] as Array<[string, string]>) {
    const slop = findAntiSlopMatch(text);
    if (slop && ROBOTIC_LABEL_PHRASES.has(slop)) {
      failures.push({
        code: "anti_slop",
        stage: "stage_a",
        detail: "Robotic prompt label in " + label + ": " + slop,
      });
    }
  }

  /* Role presence */
  const missingRoles: string[] = [];
  if (roleTurns.moe === 0) missingRoles.push("Moe never speaks");
  if (roleTurns.ice === 0) missingRoles.push("Ice never speaks");
  if (roleTurns.vinnyInSegment === 0) missingRoles.push("Vinny does not appear in his vinny segment");
  if (roleTurns.dev === 0) missingRoles.push("Dev never appears");
  if (missingRoles.length > 0) {
    failures.push({
      code: "role_presence",
      stage: "stage_a",
      detail: "Role presence failed: " + missingRoles.join("; ") + ".",
    });
  }

  const estimatedDurationSec = estimateEpisodeDurationSec(script, options?.hasIntro);
  if (estimatedDurationSec < budget.minDurationSec || estimatedDurationSec > budget.maxDurationSec) {
    failures.push({
      code: "duration_bounds",
      stage: "stage_a",
      detail:
        "Estimated duration " +
        estimatedDurationSec +
        "s outside " +
        budget.minDurationSec +
        "s to " +
        budget.maxDurationSec +
        "s.",
    });
  }

  void teamNames;
  void PLAYER_NAME_CANDIDATE_RE;

  return {
    passed: failures.length === 0,
    script,
    failures,
    estimatedDurationSec,
  };
}
