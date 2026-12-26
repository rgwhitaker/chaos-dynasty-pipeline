/**
 * Daily Drive as the Blitz Room outline.
 *
 * Turns a published Daily Drive edition into an episode outline and folds it into the
 * existing Blitz agenda (cold open, rounds, Vinny, close). Segment ids, topics, leads,
 * required matchups and Vinny's segment stay exactly as the agenda planner built them.
 * The edition's real names and numbers are merged into the grounding lists so the
 * unchanged quality gate and continuity critic can accept them.
 */

import type { BlitzEpisodePacket } from "./types";

export interface DailyDriveTeamLike {
  teamName?: string;
  ownerName?: string;
}

export interface DailyDriveResultLike {
  weekLabel?: string;
  away: { team: DailyDriveTeamLike; score: number };
  home: { team: DailyDriveTeamLike; score: number };
  winnerTeamKey?: number;
  margin?: number;
}

export interface DailyDriveSlateLike {
  gameKey?: number;
  weekLabel?: string;
  away: DailyDriveTeamLike;
  home: DailyDriveTeamLike;
  memberVsMember?: boolean;
  gameOfTheWeek?: boolean;
}

export interface DailyDrivePacketLike {
  leagueId: number;
  season: number;
  periodId: number;
  editionKind?: "weekly" | "season_preview";
  editionLabel?: string;
  periodText?: string;
  recap?: { weekLabel?: string };
  teams?: DailyDriveTeamLike[];
  results?: {
    games?: DailyDriveResultLike[];
    upsets?: DailyDriveResultLike[];
    userVsCpu?: DailyDriveResultLike[];
  };
  standouts?: Array<{
    source?: string;
    award?: string;
    playerName?: string;
    position?: string;
    teamName?: string;
    statLine?: string;
    heismanRank?: number;
  }>;
  elo?: {
    rankings?: Array<{ rank: number; coachName: string; teamName?: string; rating: number; ratingChange: number }>;
    topRiser?: { coachName: string; ratingChange: number };
    topFaller?: { coachName: string; ratingChange: number };
    leader?: { coachName: string; teamName?: string; rating: number };
  };
  recruiting?: { markdown?: string };
  records?: { markdown?: string };
  rumors?: Array<{
    headline?: string;
    recruitName?: string;
    subjectTeamName?: string;
    subjectCoachName?: string;
    rivalTeamName?: string;
  }>;
  slate?: { games?: DailyDriveSlateLike[]; marquee?: DailyDriveSlateLike };
  storylines?: Array<{ text?: string }>;
}

export interface DailyDriveEditionLike {
  leagueId: number;
  season: number;
  periodId: number;
  status?: string;
  editionKind?: "weekly" | "season_preview";
  headline?: string;
  packet?: DailyDrivePacketLike;
  editorial?: { headline?: string; sections?: Partial<Record<string, string>> };
}

export type DailyDriveOutlineSectionId =
  | "results"
  | "standouts"
  | "elo"
  | "recruiting"
  | "rumors"
  | "records"
  | "slate"
  | "storylines";

export interface DailyDriveOutlineSection {
  id: DailyDriveOutlineSectionId;
  title: string;
  facts: string[];
}

export interface DailyDriveOutline {
  source: "daily_drive";
  leagueId: number;
  season: number;
  periodId: number;
  editionLabel: string;
  headline: string;
  path: string;
  sections: DailyDriveOutlineSection[];
  names: string[];
  numbers: string[];
}

export type BlitzPacketWithDailyDrive = BlitzEpisodePacket & {
  dailyDriveOutline?: Omit<DailyDriveOutline, "names" | "numbers">;
};

const SYNC_ACCOUNT = /\bpc-sync-01\b/gi;

/** Plain spoken text: no markdown, no dashes, no sync account. */
export function cleanOutlineText(value: string): string {
  return value
    .replace(/\s*[\u2014\u2013]\s*/g, ": ")
    .replace(/\s*\-\-\s*/g, ", ")
    .replace(/(\p{L})-(?=\p{L})/gu, "$1 ")
    .replace(SYNC_ACCOUNT, "the league")
    .replace(/[*_`]+/g, "")
    .replace(/^\s*(?:[\u2022\u25cf-]|\d+\.)\s*/, "")
    .replace(/\s+/g, " ")
    .trim();
}

function markdownLines(markdown: string | undefined, limit: number): string[] {
  if (!markdown) return [];
  const out: string[] = [];
  for (const raw of markdown.split("\n")) {
    const line = raw.trim();
    if (!line || /^#{1,6}\s/.test(line) || /^\*\*[^*]+\*\*$/.test(line)) continue;
    const cleaned = cleanOutlineText(line);
    if (cleaned) out.push(cleaned);
    if (out.length >= limit) break;
  }
  return out;
}

function teamLabel(team: DailyDriveTeamLike | undefined): string {
  if (!team) return "";
  const name = team.teamName ?? "";
  const owner = (team.ownerName ?? "").trim();
  if (!owner || owner.toUpperCase() === "CPU") return name + (owner ? " (CPU)" : "");
  return name + " (" + owner + ")";
}

function resultLine(g: DailyDriveResultLike): string {
  const away = teamLabel(g.away.team) + " " + g.away.score;
  const home = teamLabel(g.home.team) + " " + g.home.score;
  return away + " at " + home + (g.weekLabel ? " (" + g.weekLabel + ")" : "");
}

function slateLine(g: DailyDriveSlateLike): string {
  return teamLabel(g.away) + " at " + teamLabel(g.home);
}

function pushUnique(list: string[], value: string | undefined | null): void {
  const v = (value ?? "").trim();
  if (!v || v.toUpperCase() === "CPU" || /pc-sync-01/i.test(v)) return;
  if (!list.includes(v)) list.push(v);
}

export function buildDailyDriveOutline(edition: DailyDriveEditionLike): DailyDriveOutline | null {
  const packet = edition.packet;
  if (!packet) return null;
  const sections: DailyDriveOutlineSection[] = [];
  const names: string[] = [];
  const editorial = edition.editorial?.sections ?? {};
  const add = (id: DailyDriveOutlineSectionId, title: string, facts: string[]) => {
    const cleaned = facts.map(cleanOutlineText).filter(Boolean);
    if (cleaned.length > 0) sections.push({ id, title, facts: cleaned });
  };
  const lead = (id: string) => (editorial[id] ? [editorial[id] as string] : []);

  for (const t of packet.teams ?? []) {
    pushUnique(names, t.teamName);
    pushUnique(names, t.ownerName);
  }

  // Results and upsets
  const results: string[] = [...lead("results")];
  const seenGames = new Set<string>();
  const allResults = [
    ...(packet.results?.games ?? []),
    ...(packet.results?.userVsCpu ?? []),
  ];
  for (const g of allResults) {
    const line = resultLine(g);
    if (seenGames.has(line)) continue;
    seenGames.add(line);
    results.push(line);
    pushUnique(names, g.home.team.teamName);
    pushUnique(names, g.home.team.ownerName);
    pushUnique(names, g.away.team.teamName);
    pushUnique(names, g.away.team.ownerName);
  }
  for (const g of packet.results?.upsets ?? []) {
    results.push("Upset: " + resultLine(g));
  }
  add("results", "Results and upsets", results.slice(0, 9));

  // Standouts
  const standouts: string[] = [...lead("standouts")];
  for (const s of packet.standouts ?? []) {
    if (!s.playerName) continue;
    const label = s.source === "heisman" && s.heismanRank ? "Heisman watch #" + s.heismanRank : s.award ?? "Standout";
    standouts.push(
      label + ": " + s.playerName + (s.position ? " (" + s.position + ", " + (s.teamName ?? "") + ")" : "") +
        (s.statLine ? ": " + s.statLine : ""),
    );
    pushUnique(names, s.playerName);
    pushUnique(names, s.teamName);
  }
  add("standouts", "Standouts", standouts.slice(0, 6));

  // Elo movers
  const elo: string[] = [...lead("elo")];
  if (packet.elo?.leader) {
    elo.push("Elo leader: " + packet.elo.leader.coachName + (packet.elo.leader.teamName ? " (" + packet.elo.leader.teamName + ")" : "") + " at " + packet.elo.leader.rating);
  }
  if (packet.elo?.topRiser) elo.push("Top riser: " + packet.elo.topRiser.coachName + " (" + signed(packet.elo.topRiser.ratingChange) + ")");
  if (packet.elo?.topFaller) elo.push("Top faller: " + packet.elo.topFaller.coachName + " (" + signed(packet.elo.topFaller.ratingChange) + ")");
  for (const r of packet.elo?.rankings ?? []) pushUnique(names, r.coachName);
  add("elo", "Elo movers", elo);

  // Recruiting
  add("recruiting", "Recruiting", [...lead("recruiting"), ...markdownLines(packet.recruiting?.markdown, 8)]);

  // Rumor Mill highlights
  const rumors: string[] = [...lead("rumors")];
  for (const r of packet.rumors ?? []) {
    if (r.headline) rumors.push(r.headline);
    pushUnique(names, r.recruitName);
    pushUnique(names, r.subjectTeamName);
    pushUnique(names, r.subjectCoachName);
    pushUnique(names, r.rivalTeamName);
  }
  add("rumors", "Rumor Mill highlights", dedupe(rumors).slice(0, 5));

  // Record Book marks
  add("records", "Record Book marks", [...lead("records"), ...markdownLines(packet.records?.markdown, 6)]);

  // Next slate and Game of the Week
  const slate: string[] = [...lead("slate")];
  const slateGames = packet.slate?.games ?? [];
  const featured =
    slateGames.find((g) => g.gameOfTheWeek) ?? packet.slate?.marquee ?? undefined;
  if (featured) {
    slate.push((featured.gameOfTheWeek ? "Game of the Week: " : "Spotlight game: ") + slateLine(featured));
  }
  for (const g of slateGames) {
    if (featured && g.gameKey !== undefined && g.gameKey === featured.gameKey) continue;
    slate.push(slateLine(g));
    pushUnique(names, g.home.teamName);
    pushUnique(names, g.home.ownerName);
    pushUnique(names, g.away.teamName);
    pushUnique(names, g.away.ownerName);
  }
  add("slate", "Next slate and Game of the Week", slate.slice(0, 9));

  // Storylines
  add("storylines", "Storylines", [...lead("storylines"), ...(packet.storylines ?? []).map((s) => s.text ?? "")].filter(Boolean));
  const storylineSection = sections.find((s) => s.id === "storylines");
  if (storylineSection) storylineSection.facts = dedupe(storylineSection.facts).slice(0, 5);

  const headline = cleanOutlineText(edition.editorial?.headline ?? edition.headline ?? "");
  const editionLabel = cleanOutlineText(packet.editionLabel ?? packet.periodText ?? "");

  const factText = [headline, editionLabel, ...sections.flatMap((s) => s.facts)].join(" ");
  const numbers = new Set<string>();
  for (const m of factText.match(/\d+(?:\.\d+)?/g) ?? []) {
    numbers.add(m);
    if (m.includes(".")) numbers.add(String(Math.round(Number(m))));
  }
  // Recruit names written as initials in markdown (for example "P. Jewel") are not added as names;
  // full recruit names from the Rumor Mill are.

  return {
    source: "daily_drive",
    leagueId: edition.leagueId,
    season: edition.season,
    periodId: edition.periodId,
    editionLabel,
    headline,
    path: "/newsletter/" + edition.season + "/" + edition.periodId,
    sections,
    names: names.sort(),
    numbers: [...numbers].sort(),
  };
}

function signed(n: number): string {
  return (n > 0 ? "+" : "") + n;
}

function dedupe(list: string[]): string[] {
  const out: string[] = [];
  for (const item of list) if (item && !out.includes(item)) out.push(item);
  return out;
}

function describe(sections: DailyDriveOutlineSection[], ids: DailyDriveOutlineSectionId[]): string {
  return sections
    .filter((s) => ids.includes(s.id))
    .map((s) => s.title + ": " + s.facts.join("; "))
    .join(" | ");
}

/**
 * Fold the outline into the agenda. Cold open gets results, upsets and storylines.
 * Rounds get standouts, Elo movers, recruiting, rumors, Record Book marks and the slate.
 * The close gets a short storyline callback. Vinny's segment is never touched.
 */
export function applyDailyDriveOutline<T extends BlitzEpisodePacket>(
  packet: T,
  outline: DailyDriveOutline | null,
): T {
  if (!outline || outline.sections.length === 0) return packet;

  let agenda = packet.agenda;
  if (agenda) {
    const segments = agenda.segments.map((s) => ({ ...s }));
    const coldOpen = segments.find((s) => s.segment === "cold_open" || s.segment === "intro");
    const rounds = segments.filter((s) => s.segment === "rounds");
    const close = segments.find((s) => s.segment === "close");
    const header =
      "Daily Drive outline" + (outline.headline ? " (headline: " + outline.headline + ")" : "") + ". ";

    const coldText = describe(outline.sections, ["results", "storylines"]);
    if (coldOpen && (coldText || outline.headline)) {
      coldOpen.brief = coldOpen.brief + " " + header + (coldText || "Open on the Daily Drive headline.");
    }

    const firstHalf = describe(outline.sections, ["standouts", "elo", "records"]);
    const secondHalf = describe(outline.sections, ["recruiting", "rumors", "slate"]);
    if (rounds.length >= 2) {
      if (firstHalf) rounds[0].brief = rounds[0].brief + " Daily Drive outline. " + firstHalf;
      if (secondHalf) rounds[rounds.length - 1].brief = rounds[rounds.length - 1].brief + " Daily Drive outline. " + secondHalf;
    } else if (rounds.length === 1) {
      const all = [firstHalf, secondHalf].filter(Boolean).join(" | ");
      if (all) rounds[0].brief = rounds[0].brief + " Daily Drive outline. " + all;
    } else if (coldOpen) {
      const all = [firstHalf, secondHalf].filter(Boolean).join(" | ");
      if (all) coldOpen.brief = coldOpen.brief + " | " + all;
    }

    const story = outline.sections.find((s) => s.id === "storylines");
    if (close && story) {
      close.brief = close.brief + " Callback to the Daily Drive storylines: " + story.facts[0];
    }
    agenda = { ...agenda, segments };
  }

  const { names, numbers, ...stored } = outline;
  const merged: BlitzPacketWithDailyDrive = {
    ...packet,
    ...(agenda ? { agenda } : {}),
    dailyDriveOutline: stored,
    allowedNames: Array.from(new Set([...packet.allowedNames, ...names])).sort(),
    allowedNumbers: Array.from(new Set([...packet.allowedNumbers, ...numbers])).sort(),
  };
  return merged as T;
}
