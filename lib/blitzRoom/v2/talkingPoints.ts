import { stripCodeFences } from "../scriptValidate";
import type { V2ModelClient } from "./modelClient";
import { extractNumbersNormalized, normalizeSpokenNumbers } from "./spokenNumbers";
import type { BitPlan, FactSheet, ModelCallLog, TeamTopPlayers } from "./types";

export interface TalkingPoint {
  id: string;
  section: "deep_dive" | "preview" | "bit" | "vinny" | "league";
  angle: string;
  numbers: string[];
  players: string[];
  source: string;
}

export interface TalkingPointsResult {
  points: TalkingPoint[];
  dropped: Array<{ angle: string; reason: string }>;
  candidates: TalkingPoint[];
  call: ModelCallLog | null;
  usedModel: boolean;
}

const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

function plainHundreds(v: number): string {
  if (v < 100) return numberToSpoken(v);
  const h = Math.floor(v / 100);
  const rest = v % 100;
  return ONES[h] + " hundred" + (rest ? " and " + numberToSpoken(rest) : "");
}

export function numberToSpoken(n: number): string {
  if (!Number.isFinite(n)) return String(n);
  if (!Number.isInteger(n)) {
    const [whole, frac] = String(n).split(".");
    return numberToSpoken(Number(whole)) + " point " + frac.split("").map((d) => ONES[Number(d)]).join(" ");
  }
  const neg = n < 0;
  const v = Math.abs(n);
  let out: string;
  if (v < 20) out = ONES[v];
  else if (v < 100) out = TENS[Math.floor(v / 10)] + (v % 10 ? " " + ONES[v % 10] : "");
  else if (v < 1000) {
    const h = Math.floor(v / 100);
    const rest = v % 100;
    if (h >= 1 && h <= 9 && rest >= 10 && v >= 100) {
      // sports style: two eighty four
      out = ONES[h] + " " + numberToSpoken(rest);
    } else {
      out = ONES[h] + " hundred" + (rest ? " and " + numberToSpoken(rest) : "");
    }
  } else if (v < 10000) {
    const th = Math.floor(v / 1000);
    const rest = v % 1000;
    out = numberToSpoken(th) + " thousand" + (rest ? " " + (rest < 100 ? "and " : "") + plainHundreds(rest) : "");
  } else {
    out = String(v);
  }
  return (neg ? "minus " : "") + out;
}

function spokenInText(text: string): string {
  return text.replace(/\b\d[\d,]*(?:\.\d+)?\b/g, (m) => numberToSpoken(Number(m.replace(/,/g, ""))));
}

function lastName(full: string): string {
  const parts = full.trim().split(/\s+/);
  if (parts.length <= 1) return full;
  const suffix = /^(?:Jr\.?|Sr\.?|II|III|IV|V)$/i;
  const filtered = parts.filter((p) => !suffix.test(p));
  return filtered[filtered.length - 1] ?? full;
}

function topLine(tp: TeamTopPlayers | null | undefined, cat: keyof TeamTopPlayers, idx = 0) {
  return tp?.[cat]?.[idx] ?? null;
}

/** Deterministic story angles built from the fact sheet, numbers written as spoken. */
export function buildCandidateTalkingPoints(sheet: FactSheet): TalkingPoint[] {
  const out: TalkingPoint[] = [];
  const add = (p: Omit<TalkingPoint, "id">) => {
    out.push({ ...p, id: "tp" + (out.length + 1), angle: spokenInText(p.angle) });
  };

  const deep = sheet.lastPvpWeek.games[0];
  if (deep) {
    const ref = "game " + deep.gameKey;
    const winnerAway = deep.awayScore > deep.homeScore;
    const wTeam = winnerAway ? deep.awayTeam : deep.homeTeam;
    const wCoach = winnerAway ? deep.awayCoach : deep.homeCoach;
    const lTeam = winnerAway ? deep.homeTeam : deep.awayTeam;
    const lCoach = winnerAway ? deep.homeCoach : deep.awayCoach;
    const hi = Math.max(deep.awayScore, deep.homeScore);
    const lo = Math.min(deep.awayScore, deep.homeScore);
    add({
      section: "deep_dive",
      angle: wCoach + "'s " + wTeam + " beat " + lCoach + "'s " + lTeam + " " + hi + " to " + lo + (deep.overtime ? " in overtime" : "") + " in " + deep.weekLabel + ".",
      numbers: [String(hi), String(lo)],
      players: [],
      source: ref + " final score",
    });
    for (const skipped of sheet.lastPvpWeek.skippedWeeks ?? []) {
      add({
        section: "deep_dive",
        angle: skipped.weekLabel + " had no PvP games, so this is the last human versus human game to talk about.",
        numbers: [],
        players: [],
        source: "lastPvpWeek.skippedWeeks",
      });
    }
    if (deep.awayRankAtGame || deep.homeRankAtGame) {
      add({
        section: "deep_dive",
        angle: "Going in, " + deep.awayTeam + " was ranked " + (deep.awayRankAtGame ?? "unranked") + " and " + deep.homeTeam + " was ranked " + (deep.homeRankAtGame ?? "unranked") + ".",
        numbers: [deep.awayRankAtGame, deep.homeRankAtGame].filter((x): x is number => typeof x === "number").map(String),
        players: [],
        source: ref + " ranks at game",
      });
    }
    if (deep.quarters) {
      const q = deep.quarters;
      const last = q.home.length - 1;
      if (deep.overtime && last >= 4) {
        add({
          section: "deep_dive",
          angle: "In overtime " + deep.awayTeam + " scored " + q.away[last] + " and " + deep.homeTeam + " scored " + q.home[last] + ".",
          numbers: [String(q.away[last]), String(q.home[last])],
          players: [],
          source: ref + " overtime quarter",
        });
      }
      if (q.home.length >= 4) {
        add({
          section: "deep_dive",
          angle: "In the fourth quarter, " + deep.awayTeam + " scored " + q.away[3] + " and " + deep.homeTeam + " scored " + q.home[3] + ".",
          numbers: [String(q.away[3]), String(q.home[3])],
          players: [],
          source: ref + " fourth quarter",
        });
      }
    }
    if (deep.teamBox) {
      const a = deep.teamBox.away;
      const h = deep.teamBox.home;
      add({
        section: "deep_dive",
        angle: deep.homeTeam + " outgained " + deep.awayTeam + " " + Math.max(a.totalYards, h.totalYards) + " yards to " + Math.min(a.totalYards, h.totalYards) + (h.totalYards > a.totalYards ? "" : ", yet lost") + ".",
        numbers: [String(a.totalYards), String(h.totalYards)],
        players: [],
        source: ref + " team total yards",
      });
      add({
        section: "deep_dive",
        angle: deep.awayTeam + " turned it over " + a.turnovers + " times, " + deep.homeTeam + " turned it over " + h.turnovers + " times.",
        numbers: [String(a.turnovers), String(h.turnovers)],
        players: [],
        source: ref + " team turnovers",
      });
      add({
        section: "deep_dive",
        angle: deep.awayTeam + " ran it " + a.rushes + " times for " + a.rushYards + " rushing yards.",
        numbers: [String(a.rushes), String(a.rushYards)],
        players: [],
        source: ref + " away rushing",
      });
      add({
        section: "deep_dive",
        angle: deep.homeTeam + " ran it " + h.rushes + " times for " + h.rushYards + " rushing yards.",
        numbers: [String(h.rushes), String(h.rushYards)],
        players: [],
        source: ref + " home rushing",
      });
    }
    if (deep.topPlayers) {
      for (const side of ["away", "home"] as const) {
        const tp = deep.topPlayers[side];
        const team = side === "away" ? deep.awayTeam : deep.homeTeam;
        const coach = side === "away" ? deep.awayCoach : deep.homeCoach;
        const qb = topLine(tp, "passing");
        if (qb?.passing) {
          add({
            section: "deep_dive",
            angle: coach + "'s quarterback " + qb.fullName + " threw " + qb.passing.int + (qb.passing.int === 1 ? " pick" : " picks") + " and " + qb.passing.td + (qb.passing.td === 1 ? " touchdown" : " touchdowns") + " for " + team + ".",
            numbers: [String(qb.passing.int), String(qb.passing.td)],
            players: [qb.fullName],
            source: ref + " " + side + " passing " + qb.fullName,
          });
        }
        const rb = topLine(tp, "rushing");
        if (rb?.rushing) {
          add({
            section: "deep_dive",
            angle: rb.fullName + " ran for " + rb.rushing.yards + " yards and " + rb.rushing.td + " touchdowns for " + team + ".",
            numbers: [String(rb.rushing.yards), String(rb.rushing.td)],
            players: [rb.fullName],
            source: ref + " " + side + " rushing " + rb.fullName,
          });
        }
        const wr = topLine(tp, "receiving");
        if (wr?.receiving) {
          add({
            section: "deep_dive",
            angle: wr.fullName + " caught " + wr.receiving.rec + " passes for " + wr.receiving.yards + " yards for " + team + ".",
            numbers: [String(wr.receiving.rec), String(wr.receiving.yards)],
            players: [wr.fullName],
            source: ref + " " + side + " receiving " + wr.fullName,
          });
        }
        const d = (tp.defense ?? []).find((p) => (p.defense?.int ?? 0) > 0) ?? topLine(tp, "defense");
        if (d?.defense) {
          add({
            section: "deep_dive",
            angle: d.fullName + " had " + d.defense.tackles + " tackles" + (d.defense.int ? " and " + d.defense.int + " interceptions" : "") + " on defense for " + team + ".",
            numbers: [String(d.defense.tackles), ...(d.defense.int ? [String(d.defense.int)] : [])],
            players: [d.fullName],
            source: ref + " " + side + " defense " + d.fullName,
          });
        }
      }
    }
    for (const rec of deep.recordsSet ?? []) {
      add({
        section: "deep_dive",
        angle: "That game set a head to head record: " + rec.label.replace(/_/g, " ") + ", " + rec.value + ".",
        numbers: extractNumbersNormalized(rec.value),
        players: [],
        source: ref + " recordsSet " + rec.label,
      });
    }
    const prev = sheet.pvpHistory.find((g) => g.gameKey !== deep.gameKey && (g.awayCoach === deep.awayCoach || g.homeCoach === deep.awayCoach || g.awayCoach === deep.homeCoach || g.homeCoach === deep.homeCoach));
    if (prev) {
      add({
        section: "deep_dive",
        angle: "Earlier, in " + prev.weekLabel + ", " + prev.awayCoach + "'s " + prev.awayTeam + " and " + prev.homeCoach + "'s " + prev.homeTeam + " played, and the score was " + prev.awayTeam + " " + prev.awayScore + ", " + prev.homeTeam + " " + prev.homeScore + ".",
        numbers: [String(prev.awayScore), String(prev.homeScore)],
        players: [],
        source: "game " + prev.gameKey + " final score",
      });
    }
  }

  for (const g of sheet.thisWeekPvp.games) {
    const ref = "game " + g.gameKey;
    add({
      section: "preview",
      angle: "This week, " + g.weekLabel + ": " + g.away.coach + "'s " + g.away.team + " plays at " + g.home.coach + "'s " + g.home.team + "." + (g.h2hNote ? " " + g.h2hNote : ""),
      numbers: [],
      players: [],
      source: ref + " preview matchup",
    });
    if (g.away.record && g.home.record) {
      for (const side of [g.away, g.home]) {
        add({
          section: "preview",
          angle: side.coach + "'s " + side.team + " comes in at " + (side.record ?? "").replace("-", " and ") + ".",
          numbers: extractNumbersNormalized(side.record ?? "").slice(0, 2),
          players: [],
          source: ref + " " + side.team + " record and rank",
        });
      }
    }
    for (const side of [g.away, g.home]) {
      const st = side.seasonTeamStats;
      if (st && typeof st.pointsForPerGame === "number") {
        add({
          section: "preview",
          angle: side.coach + "'s " + side.team + " scores about " + st.pointsForPerGame + " points a game" + (typeof st.pointsAgainstPerGame === "number" ? "" : "") + ".",
          numbers: [String(st.pointsForPerGame)],
          players: [],
          source: ref + " " + side.team + " season scoring",
        });
      }
      const leader = side.seasonPlayerLeaders[0];
      if (leader) {
        add({
          section: "preview",
          angle: "One name to watch for " + side.team + " is " + leader.name + ", " + leader.position + ".",
          numbers: [],
          players: [leader.name],
          source: ref + " " + side.team + " season leader",
        });
      }
      for (const lg of side.lastGames.slice(0, 1)) {
        add({
          section: "preview",
          angle: side.team + "'s last game, " + lg.weekLabel + ", was a " + (lg.result === "W" ? "win" : lg.result === "L" ? "loss" : "tie") + " against " + lg.opponent + ", " + lg.teamScore + " to " + lg.opponentScore + ".",
          numbers: [String(lg.teamScore), String(lg.opponentScore)],
          players: [],
          source: "game " + lg.gameKey + " result",
        });
      }
    }
  }

  for (const bit of sheet.bits.selected) {
    add({
      section: "bit",
      angle: "This week's bit is " + bit.name + ": " + bit.description,
      numbers: [],
      players: [],
      source: "bits.selected " + bit.id,
    });
  }

  const vs = sheet.vinny.seasonRecord;
  if (vs) {
    add({
      section: "vinny",
      angle: "Vinny's season record on the board is " + vs.ats.split("-").slice(0, 2).join(" and ") + " against the spread.",
      numbers: extractNumbersNormalized(vs.ats + " " + vs.ou).slice(0, 2),
      players: [],
      source: "vinny.seasonRecord",
    });
  }

  for (const r of sheet.records.items.slice(0, 3)) {
    add({
      section: "league",
      angle: r.holder + " holds " + r.label.replace(/_/g, " ") + " at " + r.value + ".",
      numbers: extractNumbersNormalized(r.value).slice(0, 2),
      players: [],
      source: "records " + r.label,
    });
  }

  return out;
}

function knownNameTokens(sheet: FactSheet): Set<string> {
  const set = new Set<string>();
  const addName = (n: string) => {
    for (const tok of n.split(/\s+/)) {
      const t = tok.replace(/[^A-Za-z'\u2019-]/g, "");
      if (t) set.add(t.toLowerCase());
    }
  };
  sheet.allowedNames.forEach(addName);
  sheet.playerNames.forEach(addName);
  sheet.coaches.forEach((c) => {
    addName(c.preferredName);
    addName(c.team);
  });
  return set;
}

const COMMON_CAPITALIZED = new Set([
  "the", "a", "an", "in", "on", "at", "this", "that", "earlier", "going", "one", "week", "vinny", "moe", "ice", "dev",
  "and", "but", "so", "yet", "they", "he", "his", "it", "for", "with", "after", "before", "then", "now", "still",
  "texas", "ohio", "state", "clemson", "miami", "georgia", "cpu", "pvp", "tape", "room", "overtime", "monday",
  "hb", "wr", "qb", "rb", "cb", "te", "lb", "dl", "ol", "fs", "ss", "fb", "dt", "de",
]);

export function validateTalkingPoints(
  items: readonly TalkingPoint[],
  sheet: FactSheet,
): { kept: TalkingPoint[]; dropped: Array<{ angle: string; reason: string }> } {
  const allowed = new Set(sheet.allowedNumbers.map((n) => n.replace(/,/g, "")));
  for (const n of sheet.allowedNumbers) {
    if (n.includes(".")) {
      const f = Number(n);
      if (Number.isFinite(f)) {
        allowed.add(String(Math.floor(f)));
        allowed.add(String(Math.round(f)));
      }
    }
  }
  const names = knownNameTokens(sheet);
  const kept: TalkingPoint[] = [];
  const dropped: Array<{ angle: string; reason: string }> = [];
  for (const item of items) {
    const stripWeeks = (t: string) => t.replace(/\bweek\s+(?:\d+|[a-z]+)\b/gi, "week");
    const nums = extractNumbersNormalized(stripWeeks(item.angle) + " " + item.numbers.join(" "));
    if (extractNumbersNormalized(stripWeeks(item.angle)).length > 2) {
      dropped.push({ angle: item.angle, reason: "more than 2 numbers" });
      continue;
    }
    const badNum = nums.find((n) => !allowed.has(n) && !allowed.has(n.replace(/\.0+$/, "")));
    if (badNum) {
      dropped.push({ angle: item.angle, reason: "number not in fact sheet: " + badNum });
      continue;
    }
    if (/\b[A-Z]\.\s?[A-Z][a-z]/.test(item.angle + " " + item.players.join(" "))) {
      dropped.push({ angle: item.angle, reason: "initial style player name" });
      continue;
    }
    const words = item.angle.split(/\s+/);
    let badName: string | null = null;
    words.forEach((w, i) => {
      const clean = w.replace(/[^A-Za-z'\u2019-]/g, "").replace(/['\u2019]s$/i, "");
      if (!clean || !/^[A-Z]/.test(clean)) return;
      const lower = clean.toLowerCase();
      if (i === 0 || COMMON_CAPITALIZED.has(lower) || names.has(lower)) return;
      if (/^(week|ranked)$/i.test(words[i - 1] ?? "")) return;
      badName = clean;
    });
    if (badName) {
      dropped.push({ angle: item.angle, reason: "name not in fact sheet: " + badName });
      continue;
    }
    kept.push(item);
  }
  return { kept, dropped };
}

export function buildStandingsSummary(sheet: FactSheet): string {
  return sheet.coaches
    .map((c) => c.preferredName + " (" + c.team + ")" + (c.record ? " " + c.record : "") + (c.apRank ? ", ranked " + c.apRank : ""))
    .join("; ");
}

export function buildTalkingPointsPrompt(candidates: readonly TalkingPoint[], sheet: FactSheet): { system: string; user: string } {
  const system = [
    "You prepare talking points for a conversational college football radio show.",
    "Pick and rephrase 12 to 18 story angles from the candidate list. Each angle is one short plain English sentence a host could riff on.",
    "Keep at most 2 numbers per angle, written the way people say them (forty five, two eighty four, three picks). Use full player names, never initials.",
    "Do not add any number, player, coach, or result that is not in the candidates.",
    "Return JSON only: { \"points\": [{ \"candidateId\": string, \"angle\": string }] }. candidateId is the id of the candidate the angle came from.",
    "Never use double hyphens, em dashes, or en dashes.",
  ].join("\n");
  const user = [
    "Episode: " + sheet.episodeWeekLabel,
    "Candidates:",
    JSON.stringify(candidates.map((c) => ({ id: c.id, section: c.section, angle: c.angle, players: c.players })), null, 1),
  ].join("\n");
  return { system, user };
}

export async function buildTalkingPoints(
  sheet: FactSheet,
  client: V2ModelClient | null,
  model = "grok-4.3",
): Promise<TalkingPointsResult> {
  const candidates = buildCandidateTalkingPoints(sheet);
  const validatedCandidates = validateTalkingPoints(candidates, sheet);
  let call: ModelCallLog | null = null;
  let chosen: TalkingPoint[] = [];
  const dropped = [...validatedCandidates.dropped];

  if (client) {
    const { system, user } = buildTalkingPointsPrompt(validatedCandidates.kept, sheet);
    const res = await client.complete({
      purpose: "talking_points",
      model,
      system,
      user,
      temperature: 0.7,
      reasoningEffort: "low",
      timeoutMs: 180_000,
      responseFormatJson: true,
    });
    call = res.call;
    if (res.call.ok) {
      try {
        const parsed = JSON.parse(stripCodeFences(res.content)) as { points?: Array<{ candidateId?: string; angle?: string }> };
        const byId = new Map(validatedCandidates.kept.map((c) => [c.id, c]));
        for (const p of parsed.points ?? []) {
          const base = typeof p.candidateId === "string" ? byId.get(p.candidateId) : undefined;
          if (!base || typeof p.angle !== "string" || !p.angle.trim()) continue;
          chosen.push({ ...base, angle: p.angle.trim() });
        }
      } catch {
        chosen = [];
      }
    }
  }

  const validatedChosen = validateTalkingPoints(chosen, sheet);
  dropped.push(...validatedChosen.dropped);
  let points = validatedChosen.kept;
  let usedModel = points.length >= 12;
  if (points.length < 12) {
    const have = new Set(points.map((p) => p.id));
    for (const c of validatedCandidates.kept) {
      if (points.length >= 18) break;
      if (!have.has(c.id)) {
        points.push(c);
        have.add(c.id);
      }
    }
    usedModel = validatedChosen.kept.length > 0;
  }
  points = points.slice(0, 18);
  return { points, dropped, candidates, call, usedModel };
}

export function formatTalkingPointsForWriter(points: readonly TalkingPoint[]): string {
  return points
    .map((p, i) => (i + 1) + ". [" + p.section + "] " + p.angle + (p.players.length ? " (players: " + p.players.join(", ") + ")" : ""))
    .join("\n");
}

export function bitsPlanForWriter(bits: BitPlan): string {
  return bits.selected.map((b) => b.name + " (" + b.id + "): " + b.description).join("\n");
}

export { lastName, normalizeSpokenNumbers };
