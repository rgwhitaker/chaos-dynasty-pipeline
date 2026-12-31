import type { BitId, FactSheet } from "./types";

export const HOT_SEAT_BIT = "hot_seat_cool_throne" as BitId;
export const RUSHMORE_BIT = "mount_rushmore" as BitId;

export type RushmoreHost = "MOE" | "ICE" | "VINNY";

export interface RushmoreTopic {
  title: string;
  kind: "dynasty" | "outside";
}

export const RUSHMORE_TOPICS: readonly RushmoreTopic[] = [
  { title: "Best players this dynasty", kind: "dynasty" },
  { title: "Tailgate foods", kind: "outside" },
  { title: "Worst losses by a human coach", kind: "dynasty" },
  { title: "College mascots", kind: "outside" },
  { title: "Best wins by a human coach", kind: "dynasty" },
  { title: "Worst sports uniforms", kind: "outside" },
  { title: "Most painful one score games", kind: "dynasty" },
  { title: "Fast food breakfast items", kind: "outside" },
];

export interface RushmoreRow {
  topic: string;
  winner: string | null;
}

export interface SeasonCoachLine {
  coach: string;
  team: string;
  teamKey: number;
  record: string | null;
  streak: string;
  pointsFor: number | null;
  pointsAgainst: number | null;
  elo: number | null;
  eloRank: number | null;
  apRank: number | null;
}

export interface SeasonDynastySection {
  coaches: SeasonCoachLine[];
  conferenceRaces: Array<{ conference: string; lines: string[] }>;
  recordsBroken: string[];
  dynastyHistory: string[];
  futures: string[];
  hotSeat: { hot: string[]; cool: string[] };
}

function hashSeed(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Lottery among Moe, Ice and Vinny, seeded by the episode key. */
export function rushmoreLotteryOrder(episodeKey: string): RushmoreHost[] {
  const hosts: RushmoreHost[] = ["MOE", "ICE", "VINNY"];
  const rand = mulberry32(hashSeed(episodeKey));
  for (let i = hosts.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [hosts[i], hosts[j]] = [hosts[j], hosts[i]];
  }
  return hosts;
}

/** Next topic not used yet. Starts the list over only after every topic has been used. */
export function nextRushmoreTopic(usedTopics: readonly string[]): RushmoreTopic {
  const used = new Set(usedTopics.map((t) => t.trim().toLowerCase()));
  const unused = RUSHMORE_TOPICS.find((topic) => !used.has(topic.title.toLowerCase()));
  if (unused) return unused;
  const counts = new Map<string, number>();
  for (const topic of usedTopics) {
    const key = topic.trim().toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  let best = RUSHMORE_TOPICS[0];
  let bestCount = Number.POSITIVE_INFINITY;
  for (const topic of RUSHMORE_TOPICS) {
    const count = counts.get(topic.title.toLowerCase()) ?? 0;
    if (count < bestCount) {
      best = topic;
      bestCount = count;
    }
  }
  return best;
}

export function rushmoreStandings(rows: readonly RushmoreRow[]): Record<RushmoreHost, number> {
  const standings: Record<RushmoreHost, number> = { MOE: 0, ICE: 0, VINNY: 0 };
  for (const row of rows) {
    const winner = typeof row.winner === "string" ? row.winner.trim().toUpperCase() : "";
    if (winner === "MOE" || winner === "ICE" || winner === "VINNY") standings[winner] += 1;
  }
  return standings;
}

export function formatRushmoreStandings(standings: Record<RushmoreHost, number>): string {
  return "MOE " + standings.MOE + ", ICE " + standings.ICE + ", VINNY " + standings.VINNY;
}

const WINNER_LINE = /^\s*\**\s*RUSHMORE_WINNER\s*:\s*\**\s*([A-Za-z]+)\s*\**\s*$/i;

export function extractRushmoreWinner(raw: string): { text: string; winner: RushmoreHost | null } {
  const lines = (raw ?? "").split(/\r?\n/);
  let winner: RushmoreHost | null = null;
  const kept: string[] = [];
  for (const line of lines) {
    const match = line.match(WINNER_LINE);
    if (!match) {
      kept.push(line);
      continue;
    }
    const label = match[1].toUpperCase();
    if (label === "MOE" || label === "ICE" || label === "VINNY") winner = label;
  }
  return { text: kept.join("\n"), winner };
}

export function liveBitIds(sheet: Pick<FactSheet, "episodeWeekIndex" | "lastPvpWeek" | "thisWeekPvp">): BitId[] {
  const lastHuman = (sheet.lastPvpWeek?.games.length ?? 0) > 0;
  const thisHuman = (sheet.thisWeekPvp?.games.length ?? 0) > 0 && !sheet.thisWeekPvp?.lookahead;
  const alternating = sheet.episodeWeekIndex % 2 === 0 ? HOT_SEAT_BIT : RUSHMORE_BIT;
  if (!lastHuman && !thisHuman) return [HOT_SEAT_BIT, RUSHMORE_BIT];
  return [alternating];
}

export function bitName(id: BitId): string {
  if (id === HOT_SEAT_BIT) return "Hot Seat, Cool Throne";
  if (id === RUSHMORE_BIT) return "Mount Rushmore";
  return id;
}
