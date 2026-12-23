/**
 * Pure defensive stat-key resolver for untyped Dynasty API stat dictionaries
 * (PlayerStat.stats, TeamStat.stats, PlayerCareerSeason.stats, and Game.box_score).
 * Returns undefined cleanly whenever a key is absent or non-finite.
 */

export type CanonicalPlayerStat =
  | "passYards"
  | "passTDs"
  | "rushYards"
  | "rushTDs"
  | "recYards"
  | "recTDs"
  | "defSacks"
  | "defInts";

export type CanonicalTeamStat =
  | "offPoints"
  | "offTotalYards"
  | "defSacks"
  | "defInts";

const PLAYER_STAT_ALIASES: Record<CanonicalPlayerStat, readonly string[]> = {
  passYards: ["passYards", "passingYards", "pass_yards", "passing_yards", "passYds", "pass_yds"],
  passTDs: ["passTDs", "passTD", "passingTDs", "passing_tds", "pass_tds", "pass_td"],
  rushYards: ["rushYards", "rushingYards", "rush_yards", "rushing_yards", "rushYds", "rush_yds"],
  rushTDs: ["rushTDs", "rushTD", "rushingTDs", "rushing_tds", "rush_tds", "rush_td"],
  recYards: ["recYards", "receivingYards", "rec_yards", "receiving_yards", "recYds", "rec_yds"],
  recTDs: ["recTDs", "recTD", "receivingTDs", "receiving_tds", "rec_tds", "rec_td"],
  defSacks: ["defenseSacks", "defSacks", "sacks", "defense_sacks", "def_sacks"],
  defInts: [
    "defenseInts",
    "defenseINTs",
    "defenseInterceptions",
    "defInts",
    "interceptions",
    "defense_ints",
    "def_ints",
  ],
};

const TEAM_STAT_ALIASES: Record<CanonicalTeamStat, readonly string[]> = {
  offPoints: ["OffPoints", "offPoints", "off_points", "pointsFor", "points"],
  offTotalYards: ["OffTotalYards", "offTotalYards", "off_total_yards", "totalYards", "total_yards"],
  defSacks: ["DefSacks", "defSacks", "def_sacks", "sacks"],
  defInts: ["DefInterceptions", "defInterceptions", "def_interceptions", "DefInts", "interceptions"],
};

function readFiniteNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function lookupAlias(
  record: Record<string, unknown> | undefined,
  aliases: readonly string[],
): number | undefined {
  if (!record || typeof record !== "object") return undefined;
  for (const key of aliases) {
    if (Object.prototype.hasOwnProperty.call(record, key)) {
      const value = readFiniteNumber(record[key]);
      if (value !== undefined) return value;
    }
  }
  const lowerMap = new Map<string, unknown>();
  for (const [k, v] of Object.entries(record)) {
    lowerMap.set(k.toLowerCase(), v);
  }
  for (const key of aliases) {
    const value = readFiniteNumber(lowerMap.get(key.toLowerCase()));
    if (value !== undefined) return value;
  }
  return undefined;
}

export function resolvePlayerStat(
  stats: Record<string, unknown> | undefined,
  stat: CanonicalPlayerStat,
): number | undefined {
  return lookupAlias(stats, PLAYER_STAT_ALIASES[stat]);
}

export function resolveTeamStat(
  stats: Record<string, unknown> | undefined,
  stat: CanonicalTeamStat,
): number | undefined {
  return lookupAlias(stats, TEAM_STAT_ALIASES[stat]);
}

export interface BoxScorePlayerEntry {
  playerKey?: number;
  playerName: string;
  position?: string;
  teamKey?: number;
  teamName?: string;
  stats: Record<string, unknown>;
}

export function extractBoxScorePlayers(
  boxScore: Record<string, unknown> | undefined,
  sides?: {
    home?: { teamKey: number; teamName: string };
    away?: { teamKey: number; teamName: string };
  },
): BoxScorePlayerEntry[] {
  if (!boxScore || typeof boxScore !== "object") return [];
  const results: BoxScorePlayerEntry[] = [];

  const pushArray = (
    arr: unknown,
    defaultTeam?: { teamKey: number; teamName: string },
  ) => {
    if (!Array.isArray(arr)) return;
    for (const item of arr) {
      if (!item || typeof item !== "object") continue;
      const obj = item as Record<string, unknown>;
      const first = typeof obj.first_name === "string" ? obj.first_name.trim() : "";
      const last = typeof obj.last_name === "string" ? obj.last_name.trim() : "";
      const rawName =
        typeof obj.name === "string" && obj.name.trim()
          ? obj.name.trim()
          : (first + " " + last).trim();
      if (!rawName) continue;

      const playerKey = readFiniteNumber(obj.player_key ?? obj.playerKey);
      const teamKey = readFiniteNumber(obj.team_key ?? obj.teamKey) ?? defaultTeam?.teamKey;
      const teamName =
        (typeof obj.team_name === "string" && obj.team_name.trim()) ||
        (typeof obj.team === "string" && obj.team.trim()) ||
        defaultTeam?.teamName;
      const position = typeof obj.position === "string" ? obj.position.trim() : undefined;
      const nestedStats =
        obj.stats && typeof obj.stats === "object" && !Array.isArray(obj.stats)
          ? (obj.stats as Record<string, unknown>)
          : obj;

      results.push({
        playerKey,
        playerName: rawName,
        position,
        teamKey,
        teamName,
        stats: nestedStats,
      });
    }
  };

  pushArray(boxScore.players);
  pushArray(boxScore.player_stats);
  pushArray(boxScore.playerStats);

  if (boxScore.home && typeof boxScore.home === "object") {
    const homeObj = boxScore.home as Record<string, unknown>;
    pushArray(homeObj.players, sides?.home);
    pushArray(homeObj.player_stats, sides?.home);
  }
  if (boxScore.away && typeof boxScore.away === "object") {
    const awayObj = boxScore.away as Record<string, unknown>;
    pushArray(awayObj.players, sides?.away);
    pushArray(awayObj.player_stats, sides?.away);
  }

  return results;
}
