/**
 * Tracked Vinny record and graded picks ledger from dynasty_blitz_pvp_picks.
 * Pure computation, unit testable without Supabase.
 */

import { formatInGameWeekLabel } from "@/lib/season/labels";
import type {
  SportsbookLedgerRow,
  SportsbookPickResult,
  SportsbookSeasonRecord,
} from "./sportsbookTypes";

export interface SportsbookPickRowInput {
  id: string;
  stageIndex: number;
  weekIndex: number;
  gameId: string;
  isLookahead: boolean;
  isCpuSpotlight: boolean;
  homeTeamId: number;
  awayTeamId: number;
  homeTeamName: string;
  awayTeamName: string;
  homeCoachName: string | null;
  awayCoachName: string | null;
  spreadHome: number;
  overUnder: number | null;
  pickedSide: "home" | "away";
  pickedOu: "over" | "under" | null;
  vinnyNote: string | null;
  homeScore: number | null;
  awayScore: number | null;
  atsResult: SportsbookPickResult;
  ouResult: SportsbookPickResult;
  createdAt: string;
}

export interface RecordExclusions {
  /** Team keys belonging to the pc-sync-01 sync account. */
  syncTeamIds?: ReadonlySet<number>;
}

const RESULTS: ReadonlySet<string> = new Set(["win", "loss", "push", "pending", "void"]);

function result(value: unknown): SportsbookPickResult {
  return typeof value === "string" && RESULTS.has(value) ? (value as SportsbookPickResult) : "pending";
}

function nullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** Map a raw Supabase row, preserving null totals (unlike the legacy store mapper). */
export function mapRawPickRow(row: Record<string, unknown>): SportsbookPickRowInput {
  const ou = row.picked_ou === "over" || row.picked_ou === "under" ? row.picked_ou : null;
  return {
    id: String(row.id ?? ""),
    stageIndex: Number(row.stage_index ?? 0),
    weekIndex: Number(row.week_index ?? 0),
    gameId: String(row.game_id ?? ""),
    isLookahead: Boolean(row.is_lookahead),
    isCpuSpotlight: Boolean(row.is_cpu_spotlight),
    homeTeamId: Number(row.home_team_id ?? 0),
    awayTeamId: Number(row.away_team_id ?? 0),
    homeTeamName: String(row.home_team_name ?? ""),
    awayTeamName: String(row.away_team_name ?? ""),
    homeCoachName: row.home_coach_name ? String(row.home_coach_name) : null,
    awayCoachName: row.away_coach_name ? String(row.away_coach_name) : null,
    spreadHome: Number(row.spread_home ?? 0),
    overUnder: nullableNumber(row.over_under),
    pickedSide: row.picked_side === "away" ? "away" : "home",
    pickedOu: ou,
    vinnyNote: row.vinny_note ? String(row.vinny_note) : null,
    homeScore: nullableNumber(row.home_score),
    awayScore: nullableNumber(row.away_score),
    atsResult: result(row.ats_result),
    ouResult: result(row.ou_result),
    createdAt: String(row.created_at ?? ""),
  };
}

function timeOf(iso: string): number {
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? 0 : t;
}

/** Dedupe lookahead and weekly picks for one game, drop CPU spotlights and sync team games. */
export function dedupeSeasonPicks(
  rows: readonly SportsbookPickRowInput[],
  exclusions: RecordExclusions = {},
): SportsbookPickRowInput[] {
  const sync = exclusions.syncTeamIds ?? new Set<number>();
  const groups = new Map<string, SportsbookPickRowInput>();
  for (const row of rows) {
    if (row.isCpuSpotlight) continue;
    if (sync.has(row.homeTeamId) || sync.has(row.awayTeamId)) continue;
    const key = row.stageIndex + ":" + row.weekIndex + ":" + row.gameId;
    const existing = groups.get(key);
    if (!existing) {
      groups.set(key, row);
      continue;
    }
    if (existing.isLookahead && !row.isLookahead) {
      groups.set(key, row);
    } else if (existing.isLookahead === row.isLookahead && timeOf(row.createdAt) > timeOf(existing.createdAt)) {
      groups.set(key, row);
    }
  }
  return Array.from(groups.values());
}

function isGraded(r: SportsbookPickResult): boolean {
  return r === "win" || r === "loss" || r === "push";
}

export function computeSportsbookRecord(
  rows: readonly SportsbookPickRowInput[],
  exclusions: RecordExclusions = {},
): SportsbookSeasonRecord {
  const picks = dedupeSeasonPicks(rows, exclusions);
  const ats = { wins: 0, losses: 0, pushes: 0 };
  const ou = { wins: 0, losses: 0, pushes: 0 };
  for (const p of picks) {
    if (p.atsResult === "win") ats.wins += 1;
    else if (p.atsResult === "loss") ats.losses += 1;
    else if (p.atsResult === "push") ats.pushes += 1;

    if (p.overUnder === null || p.pickedOu === null) continue;
    if (p.ouResult === "win") ou.wins += 1;
    else if (p.ouResult === "loss") ou.losses += 1;
    else if (p.ouResult === "push") ou.pushes += 1;
  }
  const fmt = (c: { wins: number; losses: number; pushes: number }) => c.wins + "-" + c.losses + "-" + c.pushes;
  return { ats: fmt(ats), ou: fmt(ou), atsCounts: ats, ouCounts: ou };
}

export interface LedgerNameResolver {
  coachForTeam?: (teamId: number, stored: string | null) => string | null;
}

export function buildSportsbookLedger(
  rows: readonly SportsbookPickRowInput[],
  exclusions: RecordExclusions = {},
  resolver: LedgerNameResolver = {},
  limit = 20,
): SportsbookLedgerRow[] {
  const picks = dedupeSeasonPicks(rows, exclusions).filter(
    (p) => isGraded(p.atsResult) || isGraded(p.ouResult) || p.atsResult === "void",
  );
  picks.sort(
    (a, b) =>
      b.stageIndex - a.stageIndex ||
      b.weekIndex - a.weekIndex ||
      timeOf(b.createdAt) - timeOf(a.createdAt),
  );
  return picks.slice(0, limit).map((p) => {
    const homeCoach = resolver.coachForTeam ? resolver.coachForTeam(p.homeTeamId, p.homeCoachName) : p.homeCoachName;
    const awayCoach = resolver.coachForTeam ? resolver.coachForTeam(p.awayTeamId, p.awayCoachName) : p.awayCoachName;
    const side = (team: string, coach: string | null) => (coach ? team + " (" + coach + ")" : team);
    const spread = p.pickedSide === "home" ? p.spreadHome : -p.spreadHome;
    const spreadLabel = spread > 0 ? "+" + spread.toFixed(1) : spread.toFixed(1);
    const pickedTeam = p.pickedSide === "home" ? p.homeTeamName : p.awayTeamName;
    let pick = p.vinnyNote ?? pickedTeam + " " + spreadLabel;
    if (p.overUnder !== null && p.pickedOu !== null && !p.vinnyNote) {
      pick += " and the " + p.pickedOu + " " + p.overUnder.toFixed(1);
    }
    const ouVoid = p.overUnder === null || p.pickedOu === null;
    const finalScore =
      p.homeScore !== null && p.awayScore !== null
        ? p.homeTeamName + " " + p.homeScore + ", " + p.awayTeamName + " " + p.awayScore
        : null;
    return {
      id: p.id,
      weekIndex: p.weekIndex,
      weekLabel: formatInGameWeekLabel(p.weekIndex),
      matchup: side(p.awayTeamName, awayCoach) + " at " + side(p.homeTeamName, homeCoach),
      pick,
      finalScore,
      atsResult: p.atsResult,
      ouResult: ouVoid ? "void" : p.ouResult,
      isLookahead: p.isLookahead,
    };
  });
}
