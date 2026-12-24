/* Analytics scouting adapters.
   Starter selection and CFB meta scouting rules have exactly one source of
   truth: lib/blitzRoom/scouting.ts and lib/blitzRoom/metaRules.ts (DBM-38).
   This module re-exports them and adds only thin analytics adapters. */

import {
  selectStarters,
  type ScoutingRosterPlayerInput,
} from "@/lib/blitzRoom/scouting";
import {
  classifyLbSpeed as classifyLbSpeedMeta,
  classifyQbMobility as classifyQbMobilityMeta,
  classifyThrowPower as classifyThrowPowerMeta,
} from "@/lib/blitzRoom/metaRules";
import type { AnalyticsRosterPlayerInput } from "./types";

export { compareStarterPriority, selectStarters } from "@/lib/blitzRoom/scouting";

export {
  buildSpeedGapVerdict,
  classifySpeedGap,
  isMismatchOrCooked,
  moreAttackerFavorableTier,
  requiredVerdictForTier,
} from "@/lib/blitzRoom/metaRules";

export type {
  LbSpeedBand,
  QbMobilityBand,
  SpeedGapTier,
  SpeedGapVerdict,
  ThrowPowerBand,
} from "@/lib/blitzRoom/metaRules";

const SYNC_ACCOUNT_NAME = "pc-sync-01";

export function isSyncAccountUserName(raw?: string | null): boolean {
  return typeof raw === "string" && raw.trim().toLowerCase() === SYNC_ACCOUNT_NAME;
}

export function resolveFullPlayerName(player: {
  name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  player_key?: number;
}): string {
  const first = typeof player.first_name === "string" ? player.first_name.trim() : "";
  const last = typeof player.last_name === "string" ? player.last_name.trim() : "";
  const joined = [first, last].filter(Boolean).join(" ").trim();
  if (joined) return joined;
  if (typeof player.name === "string" && player.name.trim()) return player.name.trim();
  return player.player_key ? "Player " + player.player_key : "Unknown Player";
}

export function readPlayerRating(
  player: AnalyticsRosterPlayerInput,
  key: string,
): number | null {
  const ratings = player.ratings;
  if (!ratings || typeof ratings !== "object") return null;
  const val = ratings[key];
  return typeof val === "number" && Number.isFinite(val) ? val : null;
}

export interface TeamPositionalProfile {
  teamId: number;
  rosterAvailable: boolean;
  qb1: AnalyticsRosterPlayerInput[];
  rb1: AnalyticsRosterPlayerInput[];
  wrTop3: AnalyticsRosterPlayerInput[];
  te1: AnalyticsRosterPlayerInput[];
  ol: AnalyticsRosterPlayerInput[];
  tackles: AnalyticsRosterPlayerInput[];
  passRush: AnalyticsRosterPlayerInput[];
  lbStarters: AnalyticsRosterPlayerInput[];
  cbStarters: AnalyticsRosterPlayerInput[];
  safetyStarters: AnalyticsRosterPlayerInput[];
  secondary: AnalyticsRosterPlayerInput[];
  k1: AnalyticsRosterPlayerInput[];
}

export const POSITION_GROUPS = {
  qb: ["QB"],
  rb: ["HB", "RB", "FB"],
  wr: ["WR"],
  te: ["TE"],
  ol: ["LT", "LG", "C", "RG", "RT", "OL", "OT", "OG"],
  tackles: ["LT", "RT", "OT"],
  passRush: ["LEDG", "REDG", "EDGE", "LE", "RE", "DE", "DT", "DL"],
  lb: ["SAM", "MIKE", "WILL", "LB", "MLB", "OLB", "ILB", "LOLB", "ROLB"],
  cb: ["CB", "NB"],
  safety: ["FS", "SS", "S"],
  secondary: ["CB", "NB", "FS", "SS", "S", "DB"],
  k: ["K"],
} as const;

function pickStarters(
  players: readonly AnalyticsRosterPlayerInput[],
  positions: readonly string[],
  limit: number,
): AnalyticsRosterPlayerInput[] {
  /* The shared helper needs a non-null name; analytics rows may omit it.
     Map results back to the original rows by object identity. */
  const inputs: ScoutingRosterPlayerInput[] = players.map((p) => ({ ...p, name: p.name ?? "" }));
  const byInput = new Map<ScoutingRosterPlayerInput, AnalyticsRosterPlayerInput>();
  inputs.forEach((input, i) => byInput.set(input, players[i]));
  return selectStarters(inputs, positions, limit).map((picked) => {
    const original = byInput.get(picked);
    if (!original) throw new Error("selectStarters returned an unknown row");
    return original;
  });
}

/* Per team positional profile built only from the shared selectStarters helper.
   Groups shared with the Blitz Room use the same position lists and limits. */
export function buildTeamPositionalProfile(
  teamId: number,
  teamPlayers: readonly AnalyticsRosterPlayerInput[],
): TeamPositionalProfile {
  const rosterAvailable = teamPlayers.length > 0;
  const ol = pickStarters(teamPlayers, POSITION_GROUPS.ol, 5);
  const tackleSet = new Set<string>(POSITION_GROUPS.tackles);
  const tackles = ol.filter((p) => tackleSet.has((p.position || "").trim().toUpperCase()));

  return {
    teamId,
    rosterAvailable,
    qb1: pickStarters(teamPlayers, POSITION_GROUPS.qb, 1),
    rb1: pickStarters(teamPlayers, POSITION_GROUPS.rb, 1),
    wrTop3: pickStarters(teamPlayers, POSITION_GROUPS.wr, 3),
    te1: pickStarters(teamPlayers, POSITION_GROUPS.te, 1),
    ol,
    tackles,
    passRush: pickStarters(teamPlayers, POSITION_GROUPS.passRush, 4),
    lbStarters: pickStarters(teamPlayers, POSITION_GROUPS.lb, 3),
    cbStarters: pickStarters(teamPlayers, POSITION_GROUPS.cb, 2),
    safetyStarters: pickStarters(teamPlayers, POSITION_GROUPS.safety, 2),
    secondary: pickStarters(teamPlayers, POSITION_GROUPS.secondary, 4),
    k1: pickStarters(teamPlayers, POSITION_GROUPS.k, 1),
  };
}

/* Band only views of the canonical meta classifiers, which also return framing text. */
export function classifyThrowPower(throwPower: number | null) {
  return classifyThrowPowerMeta(throwPower)?.band ?? null;
}

export function classifyQbMobility(speed: number | null) {
  return classifyQbMobilityMeta(speed)?.band ?? null;
}

export function classifyLbSpeed(speed: number | null) {
  return classifyLbSpeedMeta(speed)?.band ?? null;
}

export function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export function meanNullable(values: ReadonlyArray<number | null | undefined>, digits: 1 | 2 | 3 = 1): number | null {
  let sum = 0;
  let count = 0;
  for (const v of values) {
    if (typeof v === "number" && Number.isFinite(v)) {
      sum += v;
      count += 1;
    }
  }
  if (count === 0) return null;
  const avg = sum / count;
  if (digits === 1) return round1(avg);
  if (digits === 2) return round2(avg);
  return round3(avg);
}
