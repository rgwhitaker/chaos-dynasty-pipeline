/**
 * Compact player level insights for The Chaos Blitz Room league packet.
 *
 * Source data comes from the Dynasty API (listRosters for ratings and speed,
 * listPlayerStats for season player stats). Supabase stores no player roster,
 * rating, or stat rows. Every builder degrades to undefined when data is absent.
 */

export interface PlayerRosterInput {
  player_key: number;
  team_key: number;
  name: string;
  position: string;
  overall: number;
  ratings?: Record<string, number> | null;
}

export interface PlayerStatInput {
  player_key: number;
  team_key: number;
  name: string;
  position: string;
  overall: number;
  stats?: Record<string, number> | null;
}

export interface PlayerTeamRef {
  coach: string;
  team: string;
  teamId: number;
}

export interface PlayerSpotlight {
  name: string;
  position: string;
  ovr: number;
  /** Standout trait rating, for example speed, when available. */
  trait?: string;
  traitValue?: number;
}

export interface TeamRosterSpotlight {
  coach: string;
  team: string;
  qb?: PlayerSpotlight;
  playmaker?: PlayerSpotlight;
  defender?: PlayerSpotlight;
  speedOutlier?: PlayerSpotlight;
}

export interface UnitSpeedMatchup {
  kind: "upcoming_pvp" | "top_team_comparison";
  teamA: string;
  teamB: string;
  notes: string[];
}

export interface PlayerUsageLine {
  coach: string;
  name: string;
  position: string;
  ovr: number;
  stats: Record<string, number>;
}

export interface LowUsageAnomaly {
  coach: string;
  name: string;
  position: string;
  ovr: number;
  speed: number | null;
  touches: number;
  teamLeaderTouches: number;
}

export interface BlitzPlayerInsights {
  spotlights?: TeamRosterSpotlight[];
  matchups?: UnitSpeedMatchup[];
  usageLeaders?: PlayerUsageLine[];
  lowUsageAnomalies?: LowUsageAnomaly[];
}

const OFFENSE_SKILL = new Set(["RB", "HB", "FB", "WR", "TE"]);
const DEFENSE = new Set(["DL", "LEDG", "REDG", "EDGE", "LE", "RE", "DE", "DT", "NT", "LB", "SAM", "MIKE", "WILL", "MLB", "OLB", "ILB", "LOLB", "ROLB", "DB", "CB", "NB", "FS", "SS", "S"]);
const OL = new Set(["OL", "LT", "LG", "C", "RG", "RT", "OT", "OG", "G", "T"]);
const PASS_RUSH = new Set(["DL", "LEDG", "REDG", "EDGE", "LE", "RE", "DE", "DT", "NT"]);
const CB = new Set(["CB", "NB"]);

const USAGE_FIELDS = [
  "passYards", "passTDs", "passInts", "rushAttempts", "rushYards", "rushTDs",
  "receptions", "receivingTargets", "receivingYards", "receivingTDs",
  "defenseSacks", "defenseInts", "defenseTotalTackles",
] as const;

const pos = (p: { position: string }) => (p.position ?? "").trim().toUpperCase();
const speedOf = (p: PlayerRosterInput): number | null => {
  const v = p.ratings?.speed;
  return typeof v === "number" && Number.isFinite(v) ? v : null;
};
const byOvrThenSpeed = (a: PlayerRosterInput, b: PlayerRosterInput) =>
  (b.overall ?? 0) - (a.overall ?? 0) || (speedOf(b) ?? 0) - (speedOf(a) ?? 0);

function spotlight(p: PlayerRosterInput, trait?: string): PlayerSpotlight {
  const out: PlayerSpotlight = { name: p.name, position: pos(p), ovr: p.overall };
  const speed = speedOf(p);
  if (trait === "speed" && speed !== null) {
    out.trait = "speed";
    out.traitValue = speed;
  } else if (speed !== null && speed >= 93) {
    out.trait = "speed";
    out.traitValue = speed;
  }
  return out;
}

export function buildTeamSpotlight(team: PlayerTeamRef, roster: readonly PlayerRosterInput[]): TeamRosterSpotlight | null {
  const mine = roster.filter((p) => p.team_key === team.teamId);
  if (mine.length === 0) return null;
  const out: TeamRosterSpotlight = { coach: team.coach, team: team.team };
  const qb = mine.filter((p) => pos(p) === "QB").sort(byOvrThenSpeed)[0];
  if (qb) out.qb = spotlight(qb);
  const playmaker = mine.filter((p) => OFFENSE_SKILL.has(pos(p))).sort(byOvrThenSpeed)[0];
  if (playmaker) out.playmaker = spotlight(playmaker);
  const defender = mine.filter((p) => DEFENSE.has(pos(p))).sort(byOvrThenSpeed)[0];
  if (defender) out.defender = spotlight(defender);
  const fastest = mine
    .filter((p) => speedOf(p) !== null && ["QB", "RB", "HB", "WR"].includes(pos(p)))
    .sort((a, b) => (speedOf(b) ?? 0) - (speedOf(a) ?? 0) || byOvrThenSpeed(a, b))[0];
  if (fastest && (speedOf(fastest) ?? 0) >= 94 && fastest.player_key !== playmaker?.player_key && fastest.player_key !== qb?.player_key) {
    out.speedOutlier = spotlight(fastest, "speed");
  } else if (fastest && (speedOf(fastest) ?? 0) >= 94 && out.qb && fastest.player_key === qb?.player_key) {
    out.qb = spotlight(fastest, "speed");
  }
  return out;
}

function avg(values: number[]): number | null {
  if (values.length === 0) return null;
  return Math.round(values.reduce((s, v) => s + v, 0) / values.length);
}

function topN(players: PlayerRosterInput[], n: number): PlayerRosterInput[] {
  return players.slice().sort(byOvrThenSpeed).slice(0, n);
}

interface UnitProfile {
  fastestWr: PlayerRosterInput | null;
  topCb: PlayerRosterInput | null;
  passRush: number | null;
  oline: number | null;
  offense: number | null;
  defense: number | null;
}

function unitProfile(teamId: number, roster: readonly PlayerRosterInput[]): UnitProfile {
  const mine = roster.filter((p) => p.team_key === teamId);
  const wrs = mine.filter((p) => pos(p) === "WR" && speedOf(p) !== null).sort((a, b) => (speedOf(b) ?? 0) - (speedOf(a) ?? 0));
  const cbs = mine.filter((p) => CB.has(pos(p))).sort((a, b) => (speedOf(b) ?? 0) - (speedOf(a) ?? 0) || byOvrThenSpeed(a, b));
  return {
    fastestWr: wrs[0] ?? null,
    topCb: cbs[0] ?? null,
    passRush: avg(topN(mine.filter((p) => PASS_RUSH.has(pos(p))), 4).map((p) => p.overall)),
    oline: avg(topN(mine.filter((p) => OL.has(pos(p))), 5).map((p) => p.overall)),
    offense: avg(topN(mine.filter((p) => pos(p) === "QB" || OFFENSE_SKILL.has(pos(p)) || OL.has(pos(p))), 11).map((p) => p.overall)),
    defense: avg(topN(mine.filter((p) => DEFENSE.has(pos(p))), 11).map((p) => p.overall)),
  };
}

function speedText(p: PlayerRosterInput | null): string {
  if (!p) return "none";
  const s = speedOf(p);
  return p.name + (s !== null ? " speed " + s : " OVR " + p.overall);
}

export function buildUnitSpeedMatchup(
  kind: UnitSpeedMatchup["kind"],
  a: PlayerTeamRef,
  b: PlayerTeamRef,
  roster: readonly PlayerRosterInput[],
): UnitSpeedMatchup | null {
  const pa = unitProfile(a.teamId, roster);
  const pb = unitProfile(b.teamId, roster);
  const notes: string[] = [];
  if (pa.fastestWr || pb.topCb) notes.push(a.team + " fastest WR " + speedText(pa.fastestWr) + " versus " + b.team + " top CB " + speedText(pb.topCb));
  if (pb.fastestWr || pa.topCb) notes.push(b.team + " fastest WR " + speedText(pb.fastestWr) + " versus " + a.team + " top CB " + speedText(pa.topCb));
  if (pa.passRush !== null && pb.oline !== null) notes.push(a.team + " pass rush " + pa.passRush + " versus " + b.team + " O line " + pb.oline);
  if (pb.passRush !== null && pa.oline !== null) notes.push(b.team + " pass rush " + pb.passRush + " versus " + a.team + " O line " + pa.oline);
  if (pa.offense !== null && pb.defense !== null) notes.push(a.team + " offense " + pa.offense + " versus " + b.team + " defense " + pb.defense);
  if (notes.length === 0) return null;
  return { kind, teamA: a.team, teamB: b.team, notes: notes.slice(0, 5) };
}

function touchesOf(stats: Record<string, number>): number {
  return (stats.rushAttempts ?? 0) + (stats.receptions ?? 0) + (stats.receivingTargets ?? 0);
}

function compactStats(stats: Record<string, number> | null | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  if (!stats) return out;
  for (const f of USAGE_FIELDS) {
    const v = stats[f];
    if (typeof v === "number" && Number.isFinite(v) && v !== 0) out[f] = v;
  }
  return out;
}

export function buildPlayerInsights(options: {
  teams: readonly PlayerTeamRef[];
  roster?: readonly PlayerRosterInput[] | null;
  stats?: readonly PlayerStatInput[] | null;
  upcomingPvp?: ReadonlyArray<{ homeTeamId: number; awayTeamId: number }>;
  includeUsage: boolean;
}): BlitzPlayerInsights | undefined {
  const roster = options.roster ?? [];
  const stats = options.stats ?? [];
  const out: BlitzPlayerInsights = {};
  const teamById = new Map(options.teams.map((t) => [t.teamId, t]));

  if (roster.length > 0) {
    const spotlights = options.teams
      .map((t) => buildTeamSpotlight(t, roster))
      .filter((s): s is TeamRosterSpotlight => s !== null);
    if (spotlights.length > 0) out.spotlights = spotlights;

    const pairs: Array<[UnitSpeedMatchup["kind"], PlayerTeamRef, PlayerTeamRef]> = [];
    for (const g of options.upcomingPvp ?? []) {
      const a = teamById.get(g.awayTeamId);
      const b = teamById.get(g.homeTeamId);
      if (a && b) pairs.push(["upcoming_pvp", a, b]);
    }
    if (pairs.length === 0 && spotlights.length >= 2) {
      const ranked = spotlights
        .map((s) => ({ s, top: Math.max(s.qb?.ovr ?? 0, s.playmaker?.ovr ?? 0) }))
        .sort((x, y) => y.top - x.top)
        .slice(0, 3)
        .map((x) => options.teams.find((t) => t.coach === x.s.coach && t.team === x.s.team))
        .filter((t): t is PlayerTeamRef => Boolean(t));
      for (let i = 0; i < ranked.length; i += 1) {
        for (let j = i + 1; j < ranked.length; j += 1) pairs.push(["top_team_comparison", ranked[i], ranked[j]]);
      }
    }
    const matchups = pairs
      .slice(0, 4)
      .map(([kind, a, b]) => buildUnitSpeedMatchup(kind, a, b, roster))
      .filter((m): m is UnitSpeedMatchup => m !== null);
    if (matchups.length > 0) out.matchups = matchups;
  }

  if (options.includeUsage && stats.length > 0) {
    const leaders: PlayerUsageLine[] = [];
    const anomalies: LowUsageAnomaly[] = [];
    for (const team of options.teams) {
      const mine = stats.filter((s) => s.team_key === team.teamId);
      if (mine.length === 0) continue;
      const ranked = mine
        .map((s) => ({ s, volume: (s.stats?.passYards ?? 0) + (s.stats?.rushYards ?? 0) + (s.stats?.receivingYards ?? 0) + (s.stats?.defenseSacks ?? 0) * 10 }))
        .sort((a, b) => b.volume - a.volume)
        .slice(0, 2);
      for (const r of ranked) {
        if (r.volume <= 0) continue;
        leaders.push({ coach: team.coach, name: r.s.name, position: pos(r.s), ovr: r.s.overall, stats: compactStats(r.s.stats) });
      }

      const skill = mine.filter((s) => OFFENSE_SKILL.has(pos(s)));
      const teamLeaderTouches = Math.max(0, ...skill.map((s) => touchesOf(s.stats ?? {})));
      if (teamLeaderTouches < 8) continue;
      for (const s of skill) {
        const rosterRow = roster.find((p) => p.player_key === s.player_key);
        const speed = rosterRow ? speedOf(rosterRow) : null;
        const stud = s.overall >= 88 || (speed !== null && speed >= 94);
        const touches = touchesOf(s.stats ?? {});
        if (stud && touches <= Math.max(3, Math.floor(teamLeaderTouches * 0.3))) {
          anomalies.push({ coach: team.coach, name: s.name, position: pos(s), ovr: s.overall, speed, touches, teamLeaderTouches });
        }
      }
    }
    if (leaders.length > 0) out.usageLeaders = leaders.slice(0, 14);
    if (anomalies.length > 0) out.lowUsageAnomalies = anomalies.slice(0, 5);
  }

  return Object.keys(out).length > 0 ? out : undefined;
}

/** Names of every player surfaced in the insights, for packet allowed names. */
export function playerInsightNames(insights: BlitzPlayerInsights | undefined): string[] {
  if (!insights) return [];
  const names: string[] = [];
  for (const s of insights.spotlights ?? []) {
    for (const p of [s.qb, s.playmaker, s.defender, s.speedOutlier]) if (p) names.push(p.name);
  }
  for (const u of insights.usageLeaders ?? []) names.push(u.name);
  for (const a of insights.lowUsageAnomalies ?? []) names.push(a.name);
  return Array.from(new Set(names));
}

/** Numbers surfaced in the insights, for packet allowed numbers. */
export function playerInsightNumbers(insights: BlitzPlayerInsights | undefined): number[] {
  if (!insights) return [];
  const nums: number[] = [];
  const addSpot = (p?: PlayerSpotlight) => {
    if (!p) return;
    nums.push(p.ovr);
    if (p.traitValue !== undefined) nums.push(p.traitValue);
  };
  for (const s of insights.spotlights ?? []) [s.qb, s.playmaker, s.defender, s.speedOutlier].forEach(addSpot);
  for (const m of insights.matchups ?? []) for (const n of m.notes) for (const x of n.match(/\d+/g) ?? []) nums.push(Number(x));
  for (const u of insights.usageLeaders ?? []) {
    nums.push(u.ovr);
    nums.push(...Object.values(u.stats));
  }
  for (const a of insights.lowUsageAnomalies ?? []) {
    nums.push(a.ovr, a.touches, a.teamLeaderTouches);
    if (a.speed !== null) nums.push(a.speed);
  }
  return nums;
}
