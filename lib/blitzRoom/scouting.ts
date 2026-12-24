/**
 * Deep Roster and Matchup Scouting Packet builder for The Chaos Blitz Room.
 *
 * Implements Section 4 of the DBM-38 spec:
 * - Deterministic inferred starter groups (top N by overall, speed, player_key; skipping injured === true)
 * - Full player names (first_name + " " + last_name)
 * - rosterAvailable boolean per team; zero invented players for CPU teams without rosters
 * - Strict two-sided MatchupUnitComparison entries with SpeedGapVerdict and QbMetaProfile
 */

import {
  SCOUTED_RATING_KEY_SET,
  buildQbMetaProfile,
  buildSpeedGapVerdict,
  type QbMetaProfile,
  type ScoutedRatingKey,
  type SpeedGapVerdict,
} from "./metaRules";

export interface ScoutingRosterPlayerInput {
  player_key: number;
  team_key: number;
  name: string;
  first_name?: string | null;
  last_name?: string | null;
  position: string;
  archetype?: string | null;
  overall: number;
  class_year?: string | null;
  dev_trait?: string | null;
  ratings?: Record<string, number> | null;
  injured?: boolean | null;
  period_id?: number | null;
}

export interface ScoutingTeamInput {
  teamKey: number;
  team: string;
  coach: string | null;
  isUserTeam: boolean;
  rank?: number | null;
  record?: string | null;
}

export interface ScoutingGameInput {
  gameId: string;
  weekIndex: number;
  weekLabel: string;
  kind: "user_vs_user" | "user_vs_cpu";
  isLookahead: boolean;
  homeTeamKey: number;
  awayTeamKey: number;
  homeTeam: string;
  awayTeam: string;
  homeCoach: string | null;
  awayCoach: string | null;
  homeRank?: number | null;
  awayRank?: number | null;
  homeRecord?: string | null;
  awayRecord?: string | null;
}

export type ScoutingUnitKey =
  | "qb1"
  | "rb1"
  | "wrTop3"
  | "skillRoom"
  | "ol"
  | "passRush"
  | "frontSeven"
  | "cbStarters"
  | "secondary";

export interface ScoutedPlayer {
  playerKey: number;
  name: string;
  position: string;
  overall: number;
  speed: number | null;
  ratings: Partial<Record<ScoutedRatingKey, number>>;
  classYear: string;
  archetype: string;
  injured: boolean;
}

export interface UnitGroup {
  unit: ScoutingUnitKey;
  players: ScoutedPlayer[];
  count: number;
  avgOverall: number | null;
  avgSpeed: number | null;
}

export interface TeamPositionalProfile {
  teamKey: number;
  team: string;
  coach: string | null;
  isUserTeam: boolean;
  rosterAvailable: boolean;
  rosterPeriodId: number | null;
  units: Partial<Record<ScoutingUnitKey, UnitGroup>>;
  unavailable: ScoutedPlayer[];
}

export type UnitComparisonKind =
  | "wr_speed_vs_cb_speed"
  | "wr_room_vs_secondary"
  | "pass_rush_vs_ol"
  | "qb_vs_secondary"
  | "qb_vs_pass_rush"
  | "rb_vs_front_seven"
  | "named_player_edge";

export interface ComparisonSide {
  teamKey: number;
  team: string;
  unit: ScoutingUnitKey | "player";
  players: ScoutedPlayer[];
  metric: "speed" | "overall" | ScoutedRatingKey;
  value: number;
}

export interface MatchupUnitComparison {
  id: string;
  gameId: string;
  weekIndex: number;
  weekLabel: string;
  isLookahead: boolean;
  kind: UnitComparisonKind;
  offense: ComparisonSide;
  defense: ComparisonSide;
  edge: number;
  favoredTeam: string | null;
  spokenFact: string;
  speedVerdicts: SpeedGapVerdict[];
}

export interface MatchupScoutingPacket {
  gameId: string;
  weekIndex: number;
  weekLabel: string;
  kind: "user_vs_user" | "user_vs_cpu";
  isLookahead: boolean;
  home: TeamPositionalProfile;
  away: TeamPositionalProfile;
  comparisons: MatchupUnitComparison[];
  cpuOpponentNote: string | null;
  qbProfiles: QbMetaProfile[];
}

export interface BlitzScoutingPacket {
  source: { rosterSeason: number; rosterPeriodId: number | null; scheduleGames: number };
  teams: TeamPositionalProfile[];
  matchups: MatchupScoutingPacket[];
}

const POS_QB = new Set(["QB"]);
const POS_RB = new Set(["HB", "RB", "FB"]);
const POS_WR = new Set(["WR"]);
const POS_SKILL = new Set(["WR", "TE"]);
const POS_OL = new Set(["LT", "LG", "C", "RG", "RT", "OL", "OT", "OG"]);
const POS_OT = new Set(["LT", "RT", "OT"]);
const POS_PASS_RUSH = new Set(["LEDG", "REDG", "EDGE", "LE", "RE", "DE", "DT", "DL"]);
const POS_LB = new Set(["LB", "SAM", "MIKE", "WILL", "MLB", "OLB", "ILB", "LOLB", "ROLB"]);
const POS_FRONT_SEVEN = new Set([...POS_PASS_RUSH, ...POS_LB]);
const POS_CB = new Set(["CB", "NB"]);
const POS_SAFETY = new Set(["FS", "SS", "S"]);
const POS_SECONDARY = new Set(["CB", "NB", "FS", "SS", "S", "DB"]);

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function avg1(values: number[]): number | null {
  if (values.length === 0) return null;
  return round1(values.reduce((sum, v) => sum + v, 0) / values.length);
}

export function resolveFullPlayerName(p: {
  name: string;
  first_name?: string | null;
  last_name?: string | null;
}): string {
  const first = (p.first_name ?? "").trim();
  const last = (p.last_name ?? "").trim();
  if (first && last) return first + " " + last;
  return (p.name ?? "").trim();
}

function extractRatings(
  raw: Record<string, number> | null | undefined,
): Partial<Record<ScoutedRatingKey, number>> {
  const out: Partial<Record<ScoutedRatingKey, number>> = {};
  if (!raw) return out;
  for (const [k, v] of Object.entries(raw)) {
    if (SCOUTED_RATING_KEY_SET.has(k) && typeof v === "number" && Number.isFinite(v)) {
      out[k as ScoutedRatingKey] = v;
    }
  }
  return out;
}

function toScoutedPlayer(raw: ScoutingRosterPlayerInput): ScoutedPlayer {
  const ratings = extractRatings(raw.ratings);
  const speed = typeof ratings.speed === "number" ? ratings.speed : null;
  return {
    playerKey: raw.player_key,
    name: resolveFullPlayerName(raw),
    position: (raw.position ?? "").trim().toUpperCase(),
    overall: raw.overall,
    speed,
    ratings,
    classYear: (raw.class_year ?? "").trim(),
    archetype: (raw.archetype ?? "").trim(),
    injured: raw.injured === true,
  };
}

function compareStarters(a: ScoutedPlayer, b: ScoutedPlayer): number {
  if (b.overall !== a.overall) return b.overall - a.overall;
  const speedDiff = (b.speed ?? -1) - (a.speed ?? -1);
  if (speedDiff !== 0) return speedDiff;
  return a.playerKey - b.playerKey;
}

function readRawSpeed(p: ScoutingRosterPlayerInput): number | null {
  const v = p.ratings?.speed;
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/**
 * Additive starter ordering on raw roster rows, identical to compareStarters on
 * scouted players: overall descending, then ratings.speed descending (missing
 * speed sorts last), then player_key ascending.
 */
export function compareStarterPriority(
  a: ScoutingRosterPlayerInput,
  b: ScoutingRosterPlayerInput,
): number {
  if (b.overall !== a.overall) return b.overall - a.overall;
  const speedDiff = (readRawSpeed(b) ?? -1) - (readRawSpeed(a) ?? -1);
  if (speedDiff !== 0) return speedDiff;
  return a.player_key - b.player_key;
}

/**
 * Additive helper: top N healthy (injured !== true) raw roster rows whose
 * position is in the given list, ordered by compareStarterPriority. Lets
 * consumers build extra groups (safeties, linebackers, tackles, kickers) with
 * the same comparator and injured rule as the unit groups above.
 */
export function selectStarters(
  players: readonly ScoutingRosterPlayerInput[],
  positions: readonly string[],
  limit: number,
): ScoutingRosterPlayerInput[] {
  if (limit <= 0) return [];
  const posSet = new Set(positions.map((p) => p.trim().toUpperCase()));
  return players
    .filter((p) => p.injured !== true && posSet.has((p.position ?? "").trim().toUpperCase()))
    .slice()
    .sort(compareStarterPriority)
    .slice(0, limit);
}

function buildUnitGroup(
  unit: ScoutingUnitKey,
  healthy: readonly ScoutedPlayer[],
  positions: ReadonlySet<string>,
  limit: number,
): UnitGroup | undefined {
  const picked = healthy
    .filter((p) => positions.has(p.position))
    .sort(compareStarters)
    .slice(0, limit);
  if (picked.length === 0) return undefined;
  const speeds = picked.map((p) => p.speed).filter((s): s is number => s !== null);
  return {
    unit,
    players: picked,
    count: picked.length,
    avgOverall: avg1(picked.map((p) => p.overall)),
    avgSpeed: avg1(speeds),
  };
}

export function buildTeamPositionalProfile(
  team: ScoutingTeamInput,
  roster: readonly ScoutingRosterPlayerInput[],
  fallbackPeriodId: number | null = null,
): TeamPositionalProfile {
  const teamRows = roster.filter((r) => r.team_key === team.teamKey);
  if (teamRows.length === 0) {
    return {
      teamKey: team.teamKey,
      team: team.team,
      coach: team.coach,
      isUserTeam: team.isUserTeam,
      rosterAvailable: false,
      rosterPeriodId: null,
      units: {},
      unavailable: [],
    };
  }

  const all = teamRows.map(toScoutedPlayer);
  const unavailable = all.filter((p) => p.injured).sort(compareStarters);
  const healthy = all.filter((p) => !p.injured);

  const periodId = teamRows.find((r) => typeof r.period_id === "number")?.period_id ?? fallbackPeriodId;

  const units: Partial<Record<ScoutingUnitKey, UnitGroup>> = {};
  const assign = (unit: ScoutingUnitKey, set: ReadonlySet<string>, n: number) => {
    const group = buildUnitGroup(unit, healthy, set, n);
    if (group) units[unit] = group;
  };

  assign("qb1", POS_QB, 1);
  assign("rb1", POS_RB, 1);
  assign("wrTop3", POS_WR, 3);
  assign("skillRoom", POS_SKILL, 3);
  assign("ol", POS_OL, 5);
  assign("passRush", POS_PASS_RUSH, 4);
  assign("frontSeven", POS_FRONT_SEVEN, 7);
  assign("cbStarters", POS_CB, 2);
  assign("secondary", POS_SECONDARY, 4);

  return {
    teamKey: team.teamKey,
    team: team.team,
    coach: team.coach,
    isUserTeam: team.isUserTeam,
    rosterAvailable: true,
    rosterPeriodId: periodId,
    units,
    unavailable,
  };
}

function joinNames(players: readonly ScoutedPlayer[]): string {
  const names = players.map((p) => p.name);
  if (names.length <= 1) return names[0] ?? "";
  if (names.length === 2) return names[0] + " and " + names[1];
  return names.slice(0, -1).join(", ") + ", and " + names[names.length - 1];
}

function buildWrSpeedVsCbSpeed(
  game: ScoutingGameInput,
  sideTag: "home" | "away",
  offProfile: TeamPositionalProfile,
  defProfile: TeamPositionalProfile,
): MatchupUnitComparison | null {
  const wrUnit = offProfile.units.wrTop3;
  const cbUnit = defProfile.units.cbStarters;
  if (!wrUnit || !cbUnit || wrUnit.players.length === 0 || cbUnit.players.length === 0) return null;
  if (wrUnit.avgSpeed === null || cbUnit.avgSpeed === null) return null;

  const id = game.gameId + ":wr_speed_vs_cb_speed:" + sideTag;
  const edge = round1(wrUnit.avgSpeed - cbUnit.avgSpeed);

  const wrWithSpeed = wrUnit.players.filter((p) => p.speed !== null);
  const cbWithSpeed = cbUnit.players.filter((p) => p.speed !== null);
  const fastestWr = wrWithSpeed.slice().sort((a, b) => (b.speed ?? 0) - (a.speed ?? 0) || compareStarters(a, b))[0];

  const speedVerdicts: SpeedGapVerdict[] = [];
  if (fastestWr && fastestWr.speed !== null && cbWithSpeed.length > 0) {
    const v = buildSpeedGapVerdict({
      comparisonId: id,
      matchupKind: "wr_vs_cb",
      attackerName: fastestWr.name,
      attackerSpeed: fastestWr.speed,
      attackerAcceleration: fastestWr.ratings.acceleration ?? null,
      defenders: cbWithSpeed.map((c) => ({
        name: c.name,
        speed: c.speed!,
        acceleration: c.ratings.acceleration ?? null,
      })),
      unitAverageGap: edge,
    });
    if (v) speedVerdicts.push(v);

    const safeties = (defProfile.units.secondary?.players ?? []).filter(
      (p) => POS_SAFETY.has(p.position) && p.speed !== null,
    );
    if (safeties.length > 0) {
      const sv = buildSpeedGapVerdict({
        comparisonId: id + ":safety",
        matchupKind: "wr_vs_safety",
        attackerName: fastestWr.name,
        attackerSpeed: fastestWr.speed,
        attackerAcceleration: fastestWr.ratings.acceleration ?? null,
        defenders: safeties.map((s) => ({
          name: s.name,
          speed: s.speed!,
          acceleration: s.ratings.acceleration ?? null,
        })),
      });
      if (sv) speedVerdicts.push(sv);
    }
  }

  const primaryVerdict = speedVerdicts[0];
  const verdictSuffix = primaryVerdict ? " (" + primaryVerdict.requiredVerdict + ")" : "";
  const spokenFact =
    offProfile.team +
    " WRs " +
    joinNames(wrUnit.players) +
    " average " +
    wrUnit.avgSpeed.toFixed(1) +
    " speed against " +
    defProfile.team +
    " corners " +
    joinNames(cbUnit.players) +
    " at " +
    cbUnit.avgSpeed.toFixed(1) +
    " speed" +
    verdictSuffix +
    ".";

  return {
    id,
    gameId: game.gameId,
    weekIndex: game.weekIndex,
    weekLabel: game.weekLabel,
    isLookahead: game.isLookahead,
    kind: "wr_speed_vs_cb_speed",
    offense: {
      teamKey: offProfile.teamKey,
      team: offProfile.team,
      unit: "wrTop3",
      players: wrUnit.players,
      metric: "speed",
      value: wrUnit.avgSpeed,
    },
    defense: {
      teamKey: defProfile.teamKey,
      team: defProfile.team,
      unit: "cbStarters",
      players: cbUnit.players,
      metric: "speed",
      value: cbUnit.avgSpeed,
    },
    edge,
    favoredTeam: edge > 0 ? offProfile.team : edge < 0 ? defProfile.team : null,
    spokenFact,
    speedVerdicts,
  };
}

function buildPassRushVsOl(
  game: ScoutingGameInput,
  sideTag: "home" | "away",
  offProfile: TeamPositionalProfile,
  defProfile: TeamPositionalProfile,
): MatchupUnitComparison | null {
  const olUnit = offProfile.units.ol;
  const rushUnit = defProfile.units.passRush;
  if (!olUnit || !rushUnit || olUnit.players.length === 0 || rushUnit.players.length === 0) return null;

  /* Needle movers only (Section 4.3 & 4.6): finesseMoves vs passBlockFinesse, powerMoves vs passBlockPower. Never generic passBlock. */
  const tackles = olUnit.players.filter((p) => POS_OT.has(p.position));
  const olTargets = tackles.length > 0 ? tackles : olUnit.players;

  const rushFinesse = rushUnit.players
    .map((p) => ({ p, v: p.ratings.finesseMoves }))
    .filter((x): x is { p: ScoutedPlayer; v: number } => typeof x.v === "number");
  const olFinesse = olTargets
    .map((p) => ({ p, v: p.ratings.passBlockFinesse }))
    .filter((x): x is { p: ScoutedPlayer; v: number } => typeof x.v === "number");

  const rushPower = rushUnit.players
    .map((p) => ({ p, v: p.ratings.powerMoves }))
    .filter((x): x is { p: ScoutedPlayer; v: number } => typeof x.v === "number");
  const olPower = olTargets
    .map((p) => ({ p, v: p.ratings.passBlockPower }))
    .filter((x): x is { p: ScoutedPlayer; v: number } => typeof x.v === "number");

  let offMetric: ScoutedRatingKey;
  let defMetric: ScoutedRatingKey;
  let offPlayers: ScoutedPlayer[];
  let defPlayers: ScoutedPlayer[];
  let offVal: number | null;
  let defVal: number | null;

  if (rushFinesse.length > 0 && olFinesse.length > 0) {
    offMetric = "passBlockFinesse";
    defMetric = "finesseMoves";
    offPlayers = olFinesse.map((x) => x.p);
    defPlayers = rushFinesse.map((x) => x.p);
    offVal = avg1(olFinesse.map((x) => x.v));
    defVal = avg1(rushFinesse.map((x) => x.v));
  } else if (rushPower.length > 0 && olPower.length > 0) {
    offMetric = "passBlockPower";
    defMetric = "powerMoves";
    offPlayers = olPower.map((x) => x.p);
    defPlayers = rushPower.map((x) => x.p);
    offVal = avg1(olPower.map((x) => x.v));
    defVal = avg1(rushPower.map((x) => x.v));
  } else {
    return null;
  }

  if (offVal === null || defVal === null) return null;

  const id = game.gameId + ":pass_rush_vs_ol:" + sideTag;
  const edge = round1(offVal - defVal);
  const metricLabelOff = offMetric === "passBlockFinesse" ? "finesse pass block" : "power pass block";
  const metricLabelDef = defMetric === "finesseMoves" ? "finesse rush" : "power rush";

  /* EDGE vs OT builds NO speed tier verdict per Section 4.5 */
  return {
    id,
    gameId: game.gameId,
    weekIndex: game.weekIndex,
    weekLabel: game.weekLabel,
    isLookahead: game.isLookahead,
    kind: "pass_rush_vs_ol",
    offense: {
      teamKey: offProfile.teamKey,
      team: offProfile.team,
      unit: "ol",
      players: offPlayers,
      metric: offMetric,
      value: offVal,
    },
    defense: {
      teamKey: defProfile.teamKey,
      team: defProfile.team,
      unit: "passRush",
      players: defPlayers,
      metric: defMetric,
      value: defVal,
    },
    edge,
    favoredTeam: edge > 0 ? offProfile.team : edge < 0 ? defProfile.team : null,
    spokenFact:
      offProfile.team +
      " blockers " +
      joinNames(offPlayers) +
      " average " +
      offVal.toFixed(1) +
      " " +
      metricLabelOff +
      " against " +
      defProfile.team +
      " rushers " +
      joinNames(defPlayers) +
      " at " +
      defVal.toFixed(1) +
      " " +
      metricLabelDef +
      ".",
    speedVerdicts: [],
  };
}

function buildRbVsFrontSeven(
  game: ScoutingGameInput,
  sideTag: "home" | "away",
  offProfile: TeamPositionalProfile,
  defProfile: TeamPositionalProfile,
): MatchupUnitComparison | null {
  const rb = offProfile.units.rb1?.players[0];
  const front = defProfile.units.frontSeven;
  if (!rb || rb.speed === null || !front || front.players.length === 0) return null;

  const lbs = front.players.filter((p) => POS_LB.has(p.position) && p.speed !== null).slice(0, 2);
  if (lbs.length === 0) return null;

  const lbAvgSpeed = avg1(lbs.map((p) => p.speed!));
  if (lbAvgSpeed === null) return null;

  const id = game.gameId + ":rb_vs_front_seven:" + sideTag;
  const edge = round1(rb.speed - lbAvgSpeed);

  const speedVerdicts: SpeedGapVerdict[] = [];
  const v = buildSpeedGapVerdict({
    comparisonId: id,
    matchupKind: "rb_vs_lb",
    attackerName: rb.name,
    attackerSpeed: rb.speed,
    attackerAcceleration: rb.ratings.acceleration ?? null,
    defenders: lbs.map((l) => ({
      name: l.name,
      speed: l.speed!,
      acceleration: l.ratings.acceleration ?? null,
    })),
    unitAverageGap: edge,
  });
  if (v) speedVerdicts.push(v);

  return {
    id,
    gameId: game.gameId,
    weekIndex: game.weekIndex,
    weekLabel: game.weekLabel,
    isLookahead: game.isLookahead,
    kind: "rb_vs_front_seven",
    offense: {
      teamKey: offProfile.teamKey,
      team: offProfile.team,
      unit: "rb1",
      players: [rb],
      metric: "speed",
      value: rb.speed,
    },
    defense: {
      teamKey: defProfile.teamKey,
      team: defProfile.team,
      unit: "frontSeven",
      players: lbs,
      metric: "speed",
      value: lbAvgSpeed,
    },
    edge,
    favoredTeam: edge > 0 ? offProfile.team : edge < 0 ? defProfile.team : null,
    spokenFact:
      offProfile.team +
      " RB " +
      rb.name +
      " (" +
      rb.speed +
      " speed) faces " +
      defProfile.team +
      " linebackers " +
      joinNames(lbs) +
      " (" +
      lbAvgSpeed.toFixed(1) +
      " avg speed)" +
      (v ? " (" + v.requiredVerdict + ")" : "") +
      ".",
    speedVerdicts,
  };
}

function buildQbVsSecondary(
  game: ScoutingGameInput,
  sideTag: "home" | "away",
  offProfile: TeamPositionalProfile,
  defProfile: TeamPositionalProfile,
): MatchupUnitComparison | null {
  const qb = offProfile.units.qb1?.players[0];
  const sec = defProfile.units.secondary;
  if (!qb || !sec || sec.players.length === 0) return null;
  const thp = qb.ratings.throwPower;
  if (typeof thp !== "number") return null;

  const zoneVals = sec.players
    .map((p) => p.ratings.zoneCoverage)
    .filter((v): v is number => typeof v === "number");
  const secZone = avg1(zoneVals);
  if (secZone === null) return null;

  const id = game.gameId + ":qb_vs_secondary:" + sideTag;
  const edge = round1(thp - secZone);

  return {
    id,
    gameId: game.gameId,
    weekIndex: game.weekIndex,
    weekLabel: game.weekLabel,
    isLookahead: game.isLookahead,
    kind: "qb_vs_secondary",
    offense: {
      teamKey: offProfile.teamKey,
      team: offProfile.team,
      unit: "qb1",
      players: [qb],
      metric: "throwPower",
      value: thp,
    },
    defense: {
      teamKey: defProfile.teamKey,
      team: defProfile.team,
      unit: "secondary",
      players: sec.players,
      metric: "zoneCoverage",
      value: secZone,
    },
    edge,
    favoredTeam: edge > 0 ? offProfile.team : edge < 0 ? defProfile.team : null,
    spokenFact:
      offProfile.team +
      " QB " +
      qb.name +
      " (" +
      thp +
      " throw power) tests " +
      defProfile.team +
      " secondary " +
      joinNames(sec.players) +
      " (" +
      secZone.toFixed(1) +
      " avg zone coverage).",
    speedVerdicts: [],
  };
}

export function buildMatchupScoutingPacket(
  game: ScoutingGameInput,
  homeProfile: TeamPositionalProfile,
  awayProfile: TeamPositionalProfile,
): MatchupScoutingPacket {
  const qbProfiles: QbMetaProfile[] = [];
  if (homeProfile.rosterAvailable && homeProfile.units.qb1?.players[0]) {
    qbProfiles.push(buildQbMetaProfile(homeProfile.units.qb1.players[0]));
  }
  if (awayProfile.rosterAvailable && awayProfile.units.qb1?.players[0]) {
    qbProfiles.push(buildQbMetaProfile(awayProfile.units.qb1.players[0]));
  }

  if (game.kind === "user_vs_cpu" && (!homeProfile.rosterAvailable || !awayProfile.rosterAvailable)) {
    const cpuIsHome = !homeProfile.isUserTeam;
    const cpuName = cpuIsHome ? game.homeTeam : game.awayTeam;
    const cpuRank = cpuIsHome ? game.homeRank : game.awayRank;
    const cpuRecord = cpuIsHome ? game.homeRecord : game.awayRecord;
    const parts: string[] = [cpuName + " is a CPU opponent with no roster data available"];
    if (cpuRank) parts.push("ranked #" + cpuRank);
    if (cpuRecord) parts.push("record " + cpuRecord);
    return {
      gameId: game.gameId,
      weekIndex: game.weekIndex,
      weekLabel: game.weekLabel,
      kind: game.kind,
      isLookahead: game.isLookahead,
      home: homeProfile,
      away: awayProfile,
      comparisons: [],
      cpuOpponentNote: parts.join(", ") + ". Describe only the user team's roster and team level facts for " + cpuName + ".",
      qbProfiles,
    };
  }

  if (!homeProfile.rosterAvailable || !awayProfile.rosterAvailable) {
    return {
      gameId: game.gameId,
      weekIndex: game.weekIndex,
      weekLabel: game.weekLabel,
      kind: game.kind,
      isLookahead: game.isLookahead,
      home: homeProfile,
      away: awayProfile,
      comparisons: [],
      cpuOpponentNote: null,
      qbProfiles,
    };
  }

  const comparisons: MatchupUnitComparison[] = [];
  const push = (c: MatchupUnitComparison | null) => {
    if (c && c.offense.players.length > 0 && c.defense.players.length > 0) {
      comparisons.push(c);
    }
  };

  /* Both directions of wr_speed_vs_cb_speed */
  push(buildWrSpeedVsCbSpeed(game, "away", awayProfile, homeProfile));
  push(buildWrSpeedVsCbSpeed(game, "home", homeProfile, awayProfile));
  /* Trenches (needle movers only) */
  push(buildPassRushVsOl(game, "away", awayProfile, homeProfile));
  push(buildPassRushVsOl(game, "home", homeProfile, awayProfile));
  /* RB vs LB speed */
  push(buildRbVsFrontSeven(game, "away", awayProfile, homeProfile));
  push(buildRbVsFrontSeven(game, "home", homeProfile, awayProfile));
  /* QB Throw Power vs Secondary */
  push(buildQbVsSecondary(game, "away", awayProfile, homeProfile));
  push(buildQbVsSecondary(game, "home", homeProfile, awayProfile));

  return {
    gameId: game.gameId,
    weekIndex: game.weekIndex,
    weekLabel: game.weekLabel,
    kind: game.kind,
    isLookahead: game.isLookahead,
    home: homeProfile,
    away: awayProfile,
    comparisons,
    cpuOpponentNote: null,
    qbProfiles,
  };
}

export function buildBlitzScoutingPacket(options: {
  rosterSeason: number;
  rosterPeriodId?: number | null;
  scheduleGamesCount: number;
  userTeams: readonly ScoutingTeamInput[];
  gamesToScout: readonly ScoutingGameInput[];
  roster: readonly ScoutingRosterPlayerInput[];
}): BlitzScoutingPacket {
  const profileByKey = new Map<number, TeamPositionalProfile>();

  const ensureProfile = (team: ScoutingTeamInput): TeamPositionalProfile => {
    const existing = profileByKey.get(team.teamKey);
    if (existing) return existing;
    const built = buildTeamPositionalProfile(team, options.roster, options.rosterPeriodId ?? null);
    profileByKey.set(team.teamKey, built);
    return built;
  };

  for (const t of options.userTeams) {
    ensureProfile(t);
  }

  const matchups: MatchupScoutingPacket[] = [];
  for (const g of options.gamesToScout) {
    const home = ensureProfile({
      teamKey: g.homeTeamKey,
      team: g.homeTeam,
      coach: g.homeCoach,
      isUserTeam: Boolean(g.homeCoach),
      rank: g.homeRank,
      record: g.homeRecord,
    });
    const away = ensureProfile({
      teamKey: g.awayTeamKey,
      team: g.awayTeam,
      coach: g.awayCoach,
      isUserTeam: Boolean(g.awayCoach),
      rank: g.awayRank,
      record: g.awayRecord,
    });
    matchups.push(buildMatchupScoutingPacket(g, home, away));
  }

  const detectedPeriodId =
    options.rosterPeriodId ??
    Array.from(profileByKey.values()).find((p) => p.rosterPeriodId !== null)?.rosterPeriodId ??
    null;

  return {
    source: {
      rosterSeason: options.rosterSeason,
      rosterPeriodId: detectedPeriodId,
      scheduleGames: options.scheduleGamesCount,
    },
    teams: Array.from(profileByKey.values()),
    matchups,
  };
}
