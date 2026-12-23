import type { Member, PlayerCareer, RosterPlayer } from "cfb27-dynasty";
import {
  buildCoachDisplayNameByTeamKey,
  buildCoachDisplayNameMap,
  coachDisplayNameForMember,
  type CoachNameLink,
} from "@/lib/dynasty/coachName";

export const POSITION_GROUPS = ["QB", "RB", "WR", "TE", "OL", "DL", "LB", "DB", "ST"] as const;
export type PositionGroup = (typeof POSITION_GROUPS)[number];

/** Players counted as starters per group; every group but ST feeds the 22-man lineup average. */
export const STARTER_COUNTS: Record<PositionGroup, number> = {
  QB: 1, RB: 1, WR: 3, TE: 1, OL: 5, DL: 4, LB: 3, DB: 4, ST: 2,
};

const GROUP_POSITIONS: Record<PositionGroup, readonly string[]> = {
  QB: ["QB"],
  RB: ["RB", "HB", "FB"],
  WR: ["WR"],
  TE: ["TE"],
  OL: ["OL", "LT", "LG", "C", "RG", "RT", "OT", "OG", "G", "T"],
  DL: ["DL", "LEDG", "REDG", "EDGE", "LE", "RE", "DE", "DT", "NT"],
  LB: ["LB", "SAM", "MIKE", "WILL", "MLB", "OLB", "ILB", "LOLB", "ROLB"],
  DB: ["DB", "CB", "NB", "FS", "SS", "S"],
  ST: ["K", "P", "KP", "LS"],
};

const GROUP_BY_POSITION = new Map<string, PositionGroup>(
  POSITION_GROUPS.flatMap((group) =>
    GROUP_POSITIONS[group].map((position): [string, PositionGroup] => [position, group])),
);

const TOP_PLAYER_COUNT = 3;
const RETURNING_NOTE_MIN_OVERALL = 80;

export interface DevTraitCounts {
  elite: number;
  star: number;
  impact: number;
  normal: number;
  /** Traits this version doesn't recognize, so the counts still add up to the roster size. */
  other: number;
}

export interface DepthCounts {
  atLeast85: number;
  atLeast80: number;
  atLeast75: number;
}

export interface TalentPlayer {
  playerKey: number;
  name: string;
  position: string;
  overall: number;
  classYear: string;
  devTrait: string;
}

export interface PositionGroupTalent {
  playerCount: number;
  /** Average of the whole group, or null when the team has nobody there. */
  averageOverall: number | null;
  /** Average of the best {@link STARTER_COUNTS} players. */
  starterAverage: number | null;
  /** Cumulative counts: an 86 is included in all three. */
  depth: DepthCounts;
  topPlayers: TalentPlayer[];
}

export interface ReturningTalent {
  seniors: number;
  seniorsAtLeast80: number;
  /** Players who appeared for this school last season; null when career data is unavailable. */
  returningContributors: number | null;
  notes: string[];
}

export interface TeamTalent {
  teamKey: number;
  teamName: string;
  /** Known owner nickname, otherwise the in-game user name. */
  ownerName: string;
  playerCount: number;
  averageOverall: number;
  /** Average of the best projected 22 offensive and defensive starters. */
  lineupAverage: number | null;
  devTraits: DevTraitCounts;
  depth: DepthCounts;
  positionGroups: Record<PositionGroup, PositionGroupTalent>;
  returning: ReturningTalent;
  /** Oldest API period any of these players was read in. */
  rosterPeriodId: number;
}

export interface RosterTalentReport {
  leagueId: number;
  season: number;
  dataVersion: number;
  generatedAt: string;
  /** Best to worst overall. */
  teams: TeamTalent[];
  /** Team keys from strongest to weakest at each group. */
  positionRankings: Record<PositionGroup, number[]>;
  /** User teams the API returned no roster for. */
  teamsWithoutRoster: Array<{ teamKey: number; teamName: string }>;
  /** Position labels that don't belong to a known group. */
  unmappedPositions: string[];
}

export interface RosterTalentInput {
  leagueId: number;
  season: number;
  dataVersion: number;
  members: readonly Member[];
  players: readonly RosterPlayer[];
  careers?: readonly PlayerCareer[];
  generatedAt?: string;
  links?: readonly CoachNameLink[];
}

function average(values: readonly number[]): number | null {
  if (!values.length) return null;
  return Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 10) / 10;
}

function countDepth(players: readonly RosterPlayer[]): DepthCounts {
  const atLeast = (minimum: number) => players.filter((player) => player.overall >= minimum).length;
  return { atLeast85: atLeast(85), atLeast80: atLeast(80), atLeast75: atLeast(75) };
}

function countDevTraits(players: readonly RosterPlayer[]): DevTraitCounts {
  const counts: DevTraitCounts = { elite: 0, star: 0, impact: 0, normal: 0, other: 0 };
  for (const player of players) {
    const trait = player.dev_trait.trim().toLowerCase();
    if (trait === "elite" || trait === "star" || trait === "impact" || trait === "normal") counts[trait]++;
    else counts.other++;
  }
  return counts;
}

export function positionGroupFor(position: string): PositionGroup | undefined {
  return GROUP_BY_POSITION.get(position.trim().toUpperCase());
}

/** Weights better players more: an 85+ scores three, an 80-84 two, and a 75-79 one. */
export function depthScore(depth: DepthCounts): number {
  return depth.atLeast85 + depth.atLeast80 + depth.atLeast75;
}

function summarizeGroup(sorted: readonly RosterPlayer[], group: PositionGroup): PositionGroupTalent {
  const overalls = sorted.map((player) => player.overall);
  return {
    playerCount: sorted.length,
    averageOverall: average(overalls),
    starterAverage: average(overalls.slice(0, STARTER_COUNTS[group])),
    depth: countDepth(sorted),
    topPlayers: sorted.slice(0, TOP_PLAYER_COUNT).map((player) => ({
      playerKey: player.player_key,
      name: player.name,
      position: player.position,
      overall: player.overall,
      classYear: player.class_year,
      devTrait: player.dev_trait,
    })),
  };
}

function normalizeSchool(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

/** Match last season's school by team name, or by the one most of the roster played for. */
function findReturningKeys(
  teamName: string,
  players: readonly RosterPlayer[],
  careers: ReadonlyMap<number, PlayerCareer>,
  season: number,
): Set<number> | undefined {
  const lastSeason = players.flatMap((player) => {
    const entry = careers.get(player.player_key)?.seasons.find((item) => item.season === season - 1);
    return entry && entry.games_played > 0
      ? [{ playerKey: player.player_key, school: normalizeSchool(entry.school) }]
      : [];
  });
  if (!lastSeason.length) return undefined;

  let school = normalizeSchool(teamName);
  if (!lastSeason.some((entry) => entry.school === school)) {
    const counts = new Map<string, number>();
    for (const entry of lastSeason) counts.set(entry.school, (counts.get(entry.school) ?? 0) + 1);
    const [mostCommon, count] = [...counts].sort((a, b) => b[1] - a[1])[0];
    if (count <= lastSeason.length / 2) return undefined;
    school = mostCommon;
  }
  return new Set(lastSeason.filter((entry) => entry.school === school).map((entry) => entry.playerKey));
}

function summarizeReturning(
  teamName: string,
  sorted: readonly RosterPlayer[],
  careers: ReadonlyMap<number, PlayerCareer>,
  season: number,
): ReturningTalent {
  const seniors = sorted.filter((player) =>
    player.class_year.trim().toUpperCase() === "SR" && player.redshirt.trim().toUpperCase() !== "CU");
  const seniorsAtLeast80 = seniors.filter((player) => player.overall >= RETURNING_NOTE_MIN_OVERALL).length;
  const notes = [`${seniors.length} seniors in their final season (${seniorsAtLeast80} rated 80+)`];

  const returningKeys = findReturningKeys(teamName, sorted, careers, season);
  if (returningKeys) {
    const returning = sorted.filter((player) => returningKeys.has(player.player_key));
    const leaders = returning.slice(0, TOP_PLAYER_COUNT)
      .map((player) => `${player.name} (${player.position} ${player.overall})`);
    notes.push(`${returning.length} players return after appearing in ${season - 1}, led by ${leaders.join(", ")}`);
  }
  return {
    seniors: seniors.length,
    seniorsAtLeast80,
    returningContributors: returningKeys?.size ?? null,
    notes,
  };
}

function descending(a: number | null, b: number | null): number {
  return (b ?? -1) - (a ?? -1);
}

/** Teams from strongest to weakest at a group, or from deepest to thinnest. */
export function rankTeamsAtGroup(
  teams: readonly TeamTalent[],
  group: PositionGroup,
  by: "strength" | "depth" = "strength",
): TeamTalent[] {
  return [...teams].sort((a, b) => {
    const one = a.positionGroups[group];
    const two = b.positionGroups[group];
    const strength = descending(one.starterAverage, two.starterAverage) ||
      descending(one.averageOverall, two.averageOverall);
    const depth = depthScore(two.depth) - depthScore(one.depth);
    return (by === "depth" ? depth || strength : strength || depth) || a.teamName.localeCompare(b.teamName);
  });
}

export function buildRosterTalentReport(input: RosterTalentInput): RosterTalentReport {
  const careers = new Map((input.careers ?? []).map((career) => [career.player_key, career]));
  const displayNameByMember = buildCoachDisplayNameMap(input.links ?? []);
  const displayNameByTeam = buildCoachDisplayNameByTeamKey(input.links ?? []);
  const playersByTeam = new Map<number, RosterPlayer[]>();
  for (const player of input.players) {
    const players = playersByTeam.get(player.team_key);
    if (players) players.push(player);
    else playersByTeam.set(player.team_key, [player]);
  }
  const members = new Map<number, Member>();
  for (const member of input.members) {
    // The sync account isn't a coach.
    if (member.user_name.trim().toLowerCase() !== "pc-sync-01" && !members.has(member.team_key)) {
      members.set(member.team_key, member);
    }
  }

  const teams: TeamTalent[] = [];
  const teamsWithoutRoster: RosterTalentReport["teamsWithoutRoster"] = [];
  const unmappedPositions = new Set<string>();
  for (const [teamKey, member] of members) {
    const teamName = member.team_name;
    const players = [...(playersByTeam.get(teamKey) ?? [])]
      .sort((a, b) => b.overall - a.overall || a.name.localeCompare(b.name));
    if (!players.length) {
      teamsWithoutRoster.push({ teamKey, teamName });
      continue;
    }
    const byGroup: Record<PositionGroup, RosterPlayer[]> = {
      QB: [], RB: [], WR: [], TE: [], OL: [], DL: [], LB: [], DB: [], ST: [],
    };
    for (const player of players) {
      const group = positionGroupFor(player.position);
      if (group) byGroup[group].push(player);
      else unmappedPositions.add(player.position);
    }
    const lineup = POSITION_GROUPS.filter((group) => group !== "ST")
      .flatMap((group) => byGroup[group].slice(0, STARTER_COUNTS[group]))
      .map((player) => player.overall);
    teams.push({
      teamKey,
      teamName,
      ownerName: coachDisplayNameForMember(member, displayNameByMember, displayNameByTeam),
      playerCount: players.length,
      averageOverall: average(players.map((player) => player.overall)) ?? 0,
      lineupAverage: average(lineup),
      devTraits: countDevTraits(players),
      depth: countDepth(players),
      positionGroups: {
        QB: summarizeGroup(byGroup.QB, "QB"),
        RB: summarizeGroup(byGroup.RB, "RB"),
        WR: summarizeGroup(byGroup.WR, "WR"),
        TE: summarizeGroup(byGroup.TE, "TE"),
        OL: summarizeGroup(byGroup.OL, "OL"),
        DL: summarizeGroup(byGroup.DL, "DL"),
        LB: summarizeGroup(byGroup.LB, "LB"),
        DB: summarizeGroup(byGroup.DB, "DB"),
        ST: summarizeGroup(byGroup.ST, "ST"),
      },
      returning: summarizeReturning(teamName, players, careers, input.season),
      rosterPeriodId: Math.min(...players.map((player) => player.period_id)),
    });
  }

  teams.sort((a, b) =>
    descending(a.lineupAverage, b.lineupAverage) ||
    depthScore(b.depth) - depthScore(a.depth) ||
    (b.devTraits.elite + b.devTraits.star) - (a.devTraits.elite + a.devTraits.star) ||
    a.teamName.localeCompare(b.teamName));
  const rank = (group: PositionGroup) => rankTeamsAtGroup(teams, group).map((team) => team.teamKey);
  return {
    leagueId: input.leagueId,
    season: input.season,
    dataVersion: input.dataVersion,
    generatedAt: input.generatedAt ?? new Date().toISOString(),
    teams,
    positionRankings: {
      QB: rank("QB"), RB: rank("RB"), WR: rank("WR"), TE: rank("TE"), OL: rank("OL"),
      DL: rank("DL"), LB: rank("LB"), DB: rank("DB"), ST: rank("ST"),
    },
    teamsWithoutRoster,
    unmappedPositions: [...unmappedPositions].sort(),
  };
}
