import type {
  NormalizedPlayerLine,
  NormalizedTeamBox,
  TeamTopPlayers,
} from "./types";
import type { DynastyRosterPlayer } from "./readOnlySources";

interface RawTeamBox {
  Name?: string;
  Abbrev?: string;
  Score?: number;
  Quarters?: number[];
  Rank?: number;
  Stats?: Record<string, number>;
}

interface RawPlayerBox {
  Key?: number;
  Name?: string;
  Team?: number;
  TeamAbbrev?: string;
  Position?: number | string;
  Stats?: Record<string, number>;
}

interface RawBoxScore {
  Success?: boolean;
  Home?: RawTeamBox;
  Away?: RawTeamBox;
  Players?: RawPlayerBox[];
}

export interface NormalizedBoxScoreResult {
  homeTeam: NormalizedTeamBox;
  awayTeam: NormalizedTeamBox;
  homePlayers: TeamTopPlayers;
  awayPlayers: TeamTopPlayers;
  overtime: boolean;
  playerNames: string[];
}

function num(obj: Record<string, number> | undefined, key: string): number {
  const val = obj?.[key];
  return typeof val === "number" && Number.isFinite(val) ? val : 0;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function normalizeTeamBox(raw: RawTeamBox | undefined, fallbackName: string): NormalizedTeamBox {
  const s = raw?.Stats;
  const quarters = Array.isArray(raw?.Quarters)
    ? raw.Quarters.filter((q): q is number => typeof q === "number" && Number.isFinite(q))
    : [];
  return {
    team: raw?.Name ?? fallbackName,
    abbrev: raw?.Abbrev ?? "",
    score: typeof raw?.Score === "number" ? raw.Score : 0,
    quarters,
    rank: typeof raw?.Rank === "number" && raw.Rank > 0 && raw.Rank <= 25 ? raw.Rank : null,
    totalYards: num(s, "offYardsGained") || num(s, "totalYardsGained"),
    yardsPerPlay: round1(num(s, "offYardsPerPlay")),
    passYards: num(s, "offPassYards"),
    rushYards: num(s, "offRushYards"),
    completions: num(s, "completions"),
    passAttempts: num(s, "passAttempts"),
    passTd: num(s, "passTD"),
    rushes: num(s, "rushes"),
    rushTd: num(s, "offRushTD"),
    turnovers: num(s, "turnovers"),
    interceptions: num(s, "interceptions"),
    fumblesLost: num(s, "fumblesLost"),
    thirdDownConversions: num(s, "thirdDownConversions"),
    thirdDowns: num(s, "thirdDowns"),
    fourthDownConversions: num(s, "fourthDownConversions"),
    fourthDowns: num(s, "fourthDowns"),
    redZoneTd: num(s, "redZoneOffTD"),
    redZoneFg: num(s, "redZoneOffFG"),
    redZonePct: round1(num(s, "redZoneOffPercentage")),
    possessionSeconds: num(s, "possessionSeconds"),
    penalties: num(s, "penalties"),
    penaltyYards: num(s, "penaltyYards"),
  };
}

export function buildRosterNameIndex(rosters: readonly DynastyRosterPlayer[]): Map<string, string[]> {
  const index = new Map<string, string[]>();
  const add = (key: string, fullName: string) => {
    const existing = index.get(key) ?? [];
    if (!existing.includes(fullName)) existing.push(fullName);
    index.set(key, existing);
  };
  for (const p of rosters) {
    const teamKey = typeof p.team_key === "number" ? p.team_key : null;
    if (teamKey === null) continue;
    const first = typeof p.first_name === "string" ? p.first_name.trim() : "";
    const lastRaw = typeof p.last_name === "string" ? p.last_name.trim() : "";
    const fullName =
      first && lastRaw
        ? first + " " + lastRaw
        : typeof p.name === "string"
          ? p.name.trim()
          : "";
    if (!fullName || /^[A-Za-z]\.\s?/.test(fullName)) continue;
    const lastParts = (lastRaw || fullName.split(/\s+/).slice(1).join(" ")).split(/\s+/).filter(Boolean);
    const last = (lastParts[0] ?? "").toLowerCase();
    const lastFull = lastParts.join(" ").toLowerCase();
    const firstInitial = (first || fullName)[0]?.toLowerCase() ?? "";
    if (!last) continue;

    add(teamKey + ":" + firstInitial + "." + last, fullName);
    add(teamKey + ":" + last, fullName);
    if (lastFull !== last) {
      add(teamKey + ":" + firstInitial + "." + lastFull, fullName);
      add(teamKey + ":" + lastFull, fullName);
    }
  }
  return index;
}

export function mapShortPlayerName(
  shortName: string,
  teamKey: number,
  rosterIndex: Map<string, string[]>,
): string {
  const trimmed = shortName.trim();
  const m = trimmed.match(/^([A-Za-z])\.\s*(.+)$/);
  if (!m) return trimmed;
  const firstInit = m[1].toLowerCase();
  const last = m[2].trim().toLowerCase();
  const lastNoSuffix = last.replace(/\s+(?:jr\.?|sr\.?|ii|iii|iv|v)$/i, "");
  const exactMatches = rosterIndex.get(teamKey + ":" + firstInit + "." + last);
  if (exactMatches && exactMatches.length === 1) {
    return exactMatches[0];
  }
  const lastMatches = rosterIndex.get(teamKey + ":" + last) ?? rosterIndex.get(teamKey + ":" + lastNoSuffix);
  if (lastMatches && lastMatches.length === 1) {
    return lastMatches[0];
  }
  // Ambiguous or missing: last name only, never initials.
  return m[2].trim();
}

function extractTeamPlayers(
  players: readonly RawPlayerBox[],
  teamKey: number,
  rosterIndex: Map<string, string[]>,
  allNames: Set<string>,
): TeamTopPlayers {
  const teamRows = players.filter((p) => p.Team === teamKey && p.Stats);

  const makeBase = (p: RawPlayerBox): { key: number; shortName: string; fullName: string; teamAbbrev: string; position: string | null } => {
    const shortName = String(p.Name ?? "").trim();
    const fullName = mapShortPlayerName(shortName, teamKey, rosterIndex);
    if (fullName) allNames.add(fullName);
    return {
      key: typeof p.Key === "number" ? p.Key : 0,
      shortName,
      fullName,
      teamAbbrev: String(p.TeamAbbrev ?? ""),
      position: p.Position !== undefined && p.Position !== null ? String(p.Position) : null,
    };
  };

  const passing: NormalizedPlayerLine[] = [];
  const rushing: NormalizedPlayerLine[] = [];
  const receiving: NormalizedPlayerLine[] = [];
  const defense: NormalizedPlayerLine[] = [];
  const kicking: NormalizedPlayerLine[] = [];

  for (const p of teamRows) {
    const s = p.Stats;
    if (!s) continue;

    const passAtt = num(s, "passAttempts");
    const passComp = num(s, "passCompletion");
    const passYds = num(s, "passYards");
    const passTd = num(s, "passTD");
    const passInt = num(s, "passINT");
    if (passAtt > 0 || passYds !== 0 || passTd > 0) {
      const b = makeBase(p);
      passing.push({
        ...b,
        teamKey,
        passing: { comp: passComp, att: passAtt, yards: passYds, td: passTd, int: passInt },
        statLine: b.fullName + ": " + passComp + "/" + passAtt + ", " + passYds + " pass yds, " + passTd + " TD, " + passInt + " INT",
      });
    }

    const rushAtt = num(s, "rushAttempts");
    const rushYds = num(s, "rushYards");
    const rushTd = num(s, "rushTD");
    const rushLong = num(s, "rushLong");
    if (rushAtt > 0 || rushYds !== 0 || rushTd > 0) {
      const b = makeBase(p);
      rushing.push({
        ...b,
        teamKey,
        rushing: { att: rushAtt, yards: rushYds, td: rushTd, long: rushLong },
        statLine: b.fullName + ": " + rushAtt + " carries, " + rushYds + " rush yds, " + rushTd + " TD",
      });
    }

    const rec = num(s, "receiveReceptions");
    const recYds = num(s, "receivingYards");
    const recTd = num(s, "receiveTouchdowns");
    const recLong = num(s, "receiveLongReception");
    if (rec > 0 || recYds !== 0 || recTd > 0) {
      const b = makeBase(p);
      receiving.push({
        ...b,
        teamKey,
        receiving: { rec, yards: recYds, td: recTd, long: recLong },
        statLine: b.fullName + ": " + rec + " rec, " + recYds + " yds, " + recTd + " TD",
      });
    }

    const tackles = num(s, "defenseTotalTackles");
    const tfl = num(s, "defenseTacklesForLoss");
    const sacks = num(s, "defenseSacks");
    const defInt = num(s, "defenseInterceptions");
    const ff = num(s, "defenseFumbleForced");
    const pbu = num(s, "defensePassDeflections");
    const defTd = num(s, "defenseTouchdowns");
    if (tackles > 0 || sacks > 0 || defInt > 0 || tfl > 0 || ff > 0 || defTd > 0) {
      const b = makeBase(p);
      const parts: string[] = [];
      if (tackles > 0) parts.push(tackles + " tkl");
      if (tfl > 0) parts.push(tfl + " TFL");
      if (sacks > 0) parts.push(sacks + " sacks");
      if (defInt > 0) parts.push(defInt + " INT");
      if (ff > 0) parts.push(ff + " FF");
      if (defTd > 0) parts.push(defTd + " TD");
      defense.push({
        ...b,
        teamKey,
        defense: { tackles, tfl, sacks, int: defInt, ff, pbu, td: defTd },
        statLine: b.fullName + ": " + parts.join(", "),
      });
    }

    const fga = num(s, "kickFieldGoalAttempts");
    const fgm = num(s, "kickFieldGoalsMade");
    const fgLong = num(s, "kickFieldGoalLong");
    const xpa = num(s, "kickXPAttempts");
    const xpm = num(s, "kickXPMade");
    if (fga > 0 || xpa > 0) {
      const b = makeBase(p);
      kicking.push({
        ...b,
        teamKey,
        kicking: { fgm, fga, fgLong, xpm, xpa },
        statLine: b.fullName + ": " + fgm + "/" + fga + " FG (long " + fgLong + "), " + xpm + "/" + xpa + " XP",
      });
    }
  }

  passing.sort((a, b) => (b.passing?.yards ?? 0) - (a.passing?.yards ?? 0));
  rushing.sort((a, b) => (b.rushing?.yards ?? 0) - (a.rushing?.yards ?? 0));
  receiving.sort((a, b) => (b.receiving?.yards ?? 0) - (a.receiving?.yards ?? 0));
  defense.sort(
    (a, b) =>
      ((b.defense?.int ?? 0) * 5 + (b.defense?.sacks ?? 0) * 3 + (b.defense?.tfl ?? 0) * 1.5 + (b.defense?.tackles ?? 0)) -
      ((a.defense?.int ?? 0) * 5 + (a.defense?.sacks ?? 0) * 3 + (a.defense?.tfl ?? 0) * 1.5 + (a.defense?.tackles ?? 0)),
  );
  kicking.sort((a, b) => (b.kicking?.fgm ?? 0) - (a.kicking?.fgm ?? 0));

  return {
    passing: passing.slice(0, 3),
    rushing: rushing.slice(0, 4),
    receiving: receiving.slice(0, 5),
    defense: defense.slice(0, 5),
    kicking: kicking.slice(0, 2),
  };
}

type OvertimeRecord = Record<string, unknown>;

function asRecord(value: unknown): OvertimeRecord {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as OvertimeRecord) : {};
}

function regulationScore(raw: unknown): number | null {
  if (!Array.isArray(raw) || raw.length < 4) return null;
  const regulation = raw.slice(0, 4);
  if (!regulation.every((q) => typeof q === "number" && Number.isFinite(q))) return null;
  return (regulation as number[]).reduce((sum, q) => sum + q, 0);
}

/** Overtime means regulation ended tied and the final score did not. */
export function determineOvertime(rawBoxScore: unknown, ...fallbacks: unknown[]): boolean {
  const box = asRecord(rawBoxScore);
  const home = asRecord(box.Home);
  const away = asRecord(box.Away);
  const records = [...fallbacks.map(asRecord)];
  const firstFinal = (side: "home" | "away", team: OvertimeRecord): number | null => {
    for (const record of records) {
      const score = asRecord(record[side]).score;
      if (typeof score === "number" && Number.isFinite(score)) return score;
    }
    return typeof team.Score === "number" && Number.isFinite(team.Score) ? team.Score : null;
  };
  const homeRegulation = regulationScore(home.Quarters);
  const awayRegulation = regulationScore(away.Quarters);
  const homeFinal = firstFinal("home", home);
  const awayFinal = firstFinal("away", away);
  if (homeRegulation !== null && awayRegulation !== null && homeFinal !== null && awayFinal !== null) {
    return homeRegulation === awayRegulation && homeFinal !== awayFinal;
  }

  const sources = [...records, box, home, away];
  const explicit: boolean[] = [];
  for (const source of sources) {
    for (const key of ["overtime", "Overtime", "is_overtime", "isOvertime", "IsOvertime"]) {
      if (typeof source[key] === "boolean") explicit.push(source[key] as boolean);
    }
  }
  if (explicit.length > 0) return explicit.some(Boolean);

  const labelIsOvertime = (value: unknown): boolean => {
    if (typeof value === "string") return /(?:^|[^A-Za-z0-9])(?:[0-9]*OT|OVERTIME)(?![A-Za-z0-9])/.test(value);
    return false;
  };
  for (const source of sources) {
    if (labelIsOvertime(source.result) || labelIsOvertime(source.Result)) return true;
    for (const key of ["QuarterLabels", "quarterLabels", "quarter_labels", "Periods", "periods"]) {
      const labels = source[key];
      if (Array.isArray(labels) && labels.some(labelIsOvertime)) return true;
    }
    if (Array.isArray(source.Quarters)) {
      for (const q of source.Quarters) {
        if (labelIsOvertime(q) || labelIsOvertime(asRecord(q).Label) || labelIsOvertime(asRecord(q).label)) return true;
      }
    }
  }
  return false;
}

export function normalizeGameBoxScore(
  rawBoxScore: unknown,
  homeTeamKey: number,
  homeTeamName: string,
  awayTeamKey: number,
  awayTeamName: string,
  rosters: readonly DynastyRosterPlayer[] = [],
): NormalizedBoxScoreResult | null {
  if (!rawBoxScore || typeof rawBoxScore !== "object") return null;
  const box = rawBoxScore as RawBoxScore;
  if (box.Success === false) return null;
  if (!box.Home && !box.Away) return null;

  const homeTeam = normalizeTeamBox(box.Home, homeTeamName);
  const awayTeam = normalizeTeamBox(box.Away, awayTeamName);
  const overtime = determineOvertime(rawBoxScore);

  const rosterIndex = buildRosterNameIndex(rosters);
  const players = Array.isArray(box.Players) ? box.Players : [];
  const allNames = new Set<string>();

  const homePlayers = extractTeamPlayers(players, homeTeamKey, rosterIndex, allNames);
  const awayPlayers = extractTeamPlayers(players, awayTeamKey, rosterIndex, allNames);

  return {
    homeTeam,
    awayTeam,
    homePlayers,
    awayPlayers,
    overtime,
    playerNames: Array.from(allNames),
  };
}

export function extractTopPerformersSummary(
  players: TeamTopPlayers,
  maxItems = 3,
): string[] {
  const out: string[] = [];
  if (players.passing[0]) out.push(players.passing[0].statLine);
  if (players.rushing[0]) out.push(players.rushing[0].statLine);
  if (players.receiving[0]) out.push(players.receiving[0].statLine);
  if (out.length < maxItems && players.defense[0]) out.push(players.defense[0].statLine);
  return out.slice(0, maxItems);
}
