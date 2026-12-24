/**
 * Lightweight roster scouting for the /sportsbook live board.
 *
 * Computes starter unit averages (overall and speed), the weighted offense and
 * defense unit ratings used by the dynamic Over/Under prior, speed gap verdicts
 * for the total boost, and a short edge pill per matchup. When an episode packet
 * carries a stored scouting packet, the same helpers read its unit profiles.
 */

export interface SportsbookRosterPlayer {
  player_key: number;
  team_key: number;
  name: string;
  position: string;
  overall: number;
  injured?: boolean | null;
  ratings?: Record<string, number> | null;
}

export interface UnitSummary {
  players: Array<{ name: string; position: string; overall: number; speed: number | null }>;
  avgOverall: number | null;
  avgSpeed: number | null;
}

export interface TeamUnits {
  teamKey: number;
  rosterAvailable: boolean;
  qb1: UnitSummary | null;
  rb1: UnitSummary | null;
  wrTop3: UnitSummary | null;
  te: UnitSummary | null;
  ol: UnitSummary | null;
  dl: UnitSummary | null;
  lb: UnitSummary | null;
  cbStarters: UnitSummary | null;
  secondary: UnitSummary | null;
}

const POS_QB = new Set(["QB"]);
const POS_RB = new Set(["HB", "RB", "FB"]);
const POS_WR = new Set(["WR"]);
const POS_TE = new Set(["TE"]);
const POS_OL = new Set(["LT", "LG", "C", "RG", "RT", "OL", "OT", "OG"]);
const POS_DL = new Set(["LEDG", "REDG", "EDGE", "LE", "RE", "DE", "DT", "DL"]);
const POS_LB = new Set(["LB", "SAM", "MIKE", "WILL", "MLB", "OLB", "ILB", "LOLB", "ROLB"]);
const POS_CB = new Set(["CB", "NB"]);
const POS_SAFETY = new Set(["FS", "SS", "S"]);
const POS_SECONDARY = new Set(["CB", "NB", "FS", "SS", "S", "DB"]);

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function avg(values: number[]): number | null {
  if (values.length === 0) return null;
  return round1(values.reduce((s, v) => s + v, 0) / values.length);
}

function speedOf(p: SportsbookRosterPlayer): number | null {
  const s = p.ratings?.speed;
  return typeof s === "number" && Number.isFinite(s) ? s : null;
}

function summarize(players: SportsbookRosterPlayer[], set: ReadonlySet<string>, n: number): UnitSummary | null {
  const picked = players
    .filter((p) => set.has((p.position ?? "").toUpperCase()))
    .sort((a, b) => b.overall - a.overall || a.player_key - b.player_key)
    .slice(0, n);
  if (picked.length === 0) return null;
  const mapped = picked.map((p) => ({
    name: p.name,
    position: p.position,
    overall: p.overall,
    speed: speedOf(p),
  }));
  return {
    players: mapped,
    avgOverall: avg(mapped.map((p) => p.overall)),
    avgSpeed: avg(mapped.map((p) => p.speed).filter((s): s is number => s !== null)),
  };
}

export function buildTeamUnits(teamKey: number, roster: readonly SportsbookRosterPlayer[]): TeamUnits {
  const rows = roster.filter((r) => r.team_key === teamKey && !r.injured);
  const empty = rows.length === 0;
  return {
    teamKey,
    rosterAvailable: !empty,
    qb1: empty ? null : summarize(rows, POS_QB, 1),
    rb1: empty ? null : summarize(rows, POS_RB, 1),
    wrTop3: empty ? null : summarize(rows, POS_WR, 3),
    te: empty ? null : summarize(rows, POS_TE, 1),
    ol: empty ? null : summarize(rows, POS_OL, 5),
    dl: empty ? null : summarize(rows, POS_DL, 4),
    lb: empty ? null : summarize(rows, POS_LB, 3),
    cbStarters: empty ? null : summarize(rows, POS_CB, 2),
    secondary: empty ? null : summarize(rows, POS_SECONDARY, 4),
  };
}

/** Read a stored TeamPositionalProfile (episode scouting packet) into TeamUnits. */
export function teamUnitsFromStoredProfile(profile: unknown): TeamUnits | null {
  if (!profile || typeof profile !== "object") return null;
  const p = profile as Record<string, unknown>;
  const units = (p.units ?? {}) as Record<string, unknown>;
  const teamKey = typeof p.teamKey === "number" ? p.teamKey : -1;
  const read = (key: string): UnitSummary | null => {
    const u = units[key] as Record<string, unknown> | undefined;
    if (!u || typeof u !== "object") return null;
    const players = Array.isArray(u.players)
      ? (u.players as Array<Record<string, unknown>>).map((pl) => ({
          name: String(pl.name ?? ""),
          position: String(pl.position ?? ""),
          overall: Number(pl.overall ?? 0),
          speed: typeof pl.speed === "number" ? pl.speed : null,
        }))
      : [];
    return {
      players,
      avgOverall: typeof u.avgOverall === "number" ? u.avgOverall : null,
      avgSpeed: typeof u.avgSpeed === "number" ? u.avgSpeed : null,
    };
  };
  const secondary = read("secondary");
  const teFromSkill = (() => {
    const skill = read("skillRoom");
    if (!skill) return null;
    const tes = skill.players.filter((pl) => POS_TE.has(pl.position.toUpperCase()));
    if (tes.length === 0) return null;
    return { players: tes, avgOverall: avg(tes.map((t) => t.overall)), avgSpeed: avg(tes.map((t) => t.speed).filter((s): s is number => s !== null)) };
  })();
  const lbFromFront = (() => {
    const front = read("frontSeven");
    if (!front) return null;
    const lbs = front.players.filter((pl) => POS_LB.has(pl.position.toUpperCase()));
    if (lbs.length === 0) return null;
    return { players: lbs, avgOverall: avg(lbs.map((t) => t.overall)), avgSpeed: null };
  })();
  return {
    teamKey,
    rosterAvailable: Boolean(p.rosterAvailable),
    qb1: read("qb1"),
    rb1: read("rb1"),
    wrTop3: read("wrTop3"),
    te: teFromSkill,
    ol: read("ol"),
    dl: read("passRush"),
    lb: lbFromFront ?? read("frontSeven"),
    cbStarters: read("cbStarters"),
    secondary,
  };
}

function weighted(parts: Array<{ value: number | null; weight: number }>): number | null {
  let sum = 0;
  let wsum = 0;
  for (const part of parts) {
    if (part.value === null) continue;
    sum += part.value * part.weight;
    wsum += part.weight;
  }
  if (wsum === 0) return null;
  return Math.round((sum / wsum) * 10) / 10;
}

/** Offense rating O: QB 0.25, WR top 3 0.25, RB 0.15, OL 0.25, TE 0.10 (renormalized when missing). */
export function offenseUnitRating(units: TeamUnits | null): number | null {
  if (!units || !units.rosterAvailable) return null;
  return weighted([
    { value: units.qb1?.avgOverall ?? null, weight: 0.25 },
    { value: units.wrTop3?.avgOverall ?? null, weight: 0.25 },
    { value: units.rb1?.avgOverall ?? null, weight: 0.15 },
    { value: units.ol?.avgOverall ?? null, weight: 0.25 },
    { value: units.te?.avgOverall ?? null, weight: 0.1 },
  ]);
}

/** Defense rating D: DL 0.35, LB 0.30, secondary 0.35. */
export function defenseUnitRating(units: TeamUnits | null): number | null {
  if (!units || !units.rosterAvailable) return null;
  return weighted([
    { value: units.dl?.avgOverall ?? null, weight: 0.35 },
    { value: units.lb?.avgOverall ?? null, weight: 0.3 },
    { value: units.secondary?.avgOverall ?? null, weight: 0.35 },
  ]);
}

export type SpeedTier = "cooked" | "mismatch" | "edge" | "even" | "defender_edge" | "speed_neutralized";

const TIER_RANK: Record<SpeedTier, number> = {
  cooked: 5,
  mismatch: 4,
  edge: 3,
  even: 2,
  defender_edge: 1,
  speed_neutralized: 0,
};

export function classifySpeedGap(gap: number): SpeedTier {
  if (gap >= 6) return "cooked";
  if (gap >= 4) return "mismatch";
  if (gap >= 2) return "edge";
  if (gap >= -1) return "even";
  if (gap >= -3) return "defender_edge";
  return "speed_neutralized";
}

export interface SpeedVerdict {
  attackerName: string;
  attackerTeam: string;
  attackerSpeed: number;
  defenderLabel: string;
  defenderSpeed: number;
  gap: number;
  tier: SpeedTier;
}

function wrVsDefenseVerdicts(
  offense: TeamUnits,
  offenseTeam: string,
  defense: TeamUnits,
  defenseTeam: string,
): SpeedVerdict[] {
  const out: SpeedVerdict[] = [];
  const wrs = (offense.wrTop3?.players ?? []).filter((p) => p.speed !== null);
  const cbs = (defense.cbStarters?.players ?? []).filter((p) => p.speed !== null);
  if (wrs.length === 0) return out;
  const fastest = wrs.slice().sort((a, b) => (b.speed ?? 0) - (a.speed ?? 0))[0];
  const unitGap =
    offense.wrTop3?.avgSpeed != null && defense.cbStarters?.avgSpeed != null
      ? offense.wrTop3.avgSpeed - defense.cbStarters.avgSpeed
      : null;

  const evaluate = (defenders: typeof cbs, label: string) => {
    if (defenders.length === 0 || fastest.speed === null) return;
    const slowest = defenders.slice().sort((a, b) => (a.speed ?? 0) - (b.speed ?? 0))[0];
    const pairGap = fastest.speed - (slowest.speed ?? 0);
    let tier = classifySpeedGap(pairGap);
    let gap = pairGap;
    if (label === "CBs" && unitGap !== null) {
      const unitTier = classifySpeedGap(unitGap);
      if (TIER_RANK[unitTier] > TIER_RANK[tier]) {
        tier = unitTier;
        gap = unitGap;
      }
    }
    out.push({
      attackerName: fastest.name,
      attackerTeam: offenseTeam,
      attackerSpeed: fastest.speed,
      defenderLabel: defenseTeam + " " + label,
      defenderSpeed: slowest.speed ?? 0,
      gap: round1(gap),
      tier,
    });
  };

  evaluate(cbs, "CBs");
  const safeties = (defense.secondary?.players ?? []).filter(
    (p) => POS_SAFETY.has(p.position.toUpperCase()) && p.speed !== null,
  );
  evaluate(safeties, "safeties");
  return out;
}

export function matchupSpeedVerdicts(
  home: TeamUnits | null,
  homeTeam: string,
  away: TeamUnits | null,
  awayTeam: string,
): SpeedVerdict[] {
  if (!home || !away || !home.rosterAvailable || !away.rosterAvailable) return [];
  return [
    ...wrVsDefenseVerdicts(away, awayTeam, home, homeTeam),
    ...wrVsDefenseVerdicts(home, homeTeam, away, awayTeam),
  ];
}

/** Speed mismatch boost for the total prior, clamped to negative 4 through positive 8. */
export function speedBoostFromVerdicts(verdicts: readonly SpeedVerdict[]): number {
  let boost = 0;
  for (const v of verdicts) {
    if (v.tier === "cooked") boost += 3.0;
    else if (v.tier === "mismatch") boost += 1.5;
    else if (v.tier === "speed_neutralized") boost -= 1.0;
  }
  return Math.max(-4, Math.min(8, Math.round(boost * 10) / 10));
}

/** Same boost computed from a stored matchup scouting packet's speed verdicts. */
export function speedBoostFromStoredMatchup(matchup: unknown): number | null {
  if (!matchup || typeof matchup !== "object") return null;
  const comparisons = (matchup as Record<string, unknown>).comparisons;
  if (!Array.isArray(comparisons)) return null;
  let boost = 0;
  for (const comp of comparisons as Array<Record<string, unknown>>) {
    const verdicts = Array.isArray(comp.speedVerdicts) ? (comp.speedVerdicts as Array<Record<string, unknown>>) : [];
    for (const v of verdicts) {
      if (v.tier === "cooked") boost += 3.0;
      else if (v.tier === "mismatch") boost += 1.5;
      else if (v.tier === "speed_neutralized") boost -= 1.0;
    }
  }
  return Math.max(-4, Math.min(8, Math.round(boost * 10) / 10));
}

/** Short edge pill text for the strongest speed verdict, or null. */
export function edgePillFromVerdicts(verdicts: readonly SpeedVerdict[]): string | null {
  if (verdicts.length === 0) return null;
  const sorted = verdicts
    .slice()
    .sort((a, b) => TIER_RANK[b.tier] - TIER_RANK[a.tier] || b.gap - a.gap);
  const top = sorted[0];
  if (TIER_RANK[top.tier] < TIER_RANK.edge) return null;
  const tierWord = top.tier === "cooked" ? "cooked" : top.tier === "mismatch" ? "mismatch" : "edge";
  return (
    "Speed edge: " +
    top.attackerName +
    " " +
    top.attackerSpeed +
    " vs " +
    top.defenderLabel +
    " " +
    top.defenderSpeed +
    " (" +
    tierWord +
    ")"
  );
}

/** Edge pill from a stored matchup scouting packet. */
export function edgePillFromStoredMatchup(matchup: unknown): string | null {
  if (!matchup || typeof matchup !== "object") return null;
  const m = matchup as Record<string, unknown>;
  const comparisons = Array.isArray(m.comparisons) ? (m.comparisons as Array<Record<string, unknown>>) : [];
  const verdicts: SpeedVerdict[] = [];
  for (const comp of comparisons) {
    const offense = (comp.offense ?? {}) as Record<string, unknown>;
    const defense = (comp.defense ?? {}) as Record<string, unknown>;
    const list = Array.isArray(comp.speedVerdicts) ? (comp.speedVerdicts as Array<Record<string, unknown>>) : [];
    for (const v of list) {
      const tier = String(v.tier ?? "even") as SpeedTier;
      if (!(tier in TIER_RANK)) continue;
      verdicts.push({
        attackerName: String(v.attackerName ?? ""),
        attackerTeam: String(offense.team ?? ""),
        attackerSpeed: Number(v.attackerSpeed ?? 0),
        defenderLabel: String(defense.team ?? "") + (defense.unit === "cbStarters" ? " CBs" : ""),
        defenderSpeed: Array.isArray(v.defenderSpeeds) && v.defenderSpeeds.length > 0
          ? Math.min(...(v.defenderSpeeds as number[]))
          : Number(defense.value ?? 0),
        gap: Number(v.gap ?? 0),
        tier,
      });
    }
  }
  return edgePillFromVerdicts(verdicts);
}
