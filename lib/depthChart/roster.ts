import { createHash } from "node:crypto";
import {
  SCOUTED_RATING_KEY_SET,
  type ScoutedRatingKey,
} from "@/lib/blitzRoom/metaRules";
import { resolveFullPlayerName } from "@/lib/blitzRoom/scouting";
import {
  createEmptySlots,
  DEPTH_CHART_SLOTS,
  EXCLUSIVE_TABS,
  isPlayerEligibleForSlot,
  isPrimaryForSlot,
} from "./slots";
import type {
  DepthChartApiPlayer,
  DepthChartPlayer,
  DepthChartSlots,
  DepthChartTab,
} from "./types";

export interface RawRosterPlayerRow {
  player_key: number;
  team_key: number;
  name: string;
  first_name?: string | null;
  last_name?: string | null;
  jersey?: number | null;
  position?: string | null;
  archetype?: string | null;
  overall: number;
  class_year?: string | null;
  redshirt?: string | null;
  redshirted?: boolean | null;
  dev_trait?: string | null;
  injured?: boolean | null;
  ratings?: Record<string, number> | null;
}

function extractScoutedRatings(
  raw: Record<string, number> | null | undefined,
): Partial<Record<ScoutedRatingKey, number>> {
  const out: Partial<Record<ScoutedRatingKey, number>> = {};
  if (!raw) return out;
  for (const [key, value] of Object.entries(raw)) {
    if (SCOUTED_RATING_KEY_SET.has(key) && typeof value === "number" && Number.isFinite(value)) {
      out[key as ScoutedRatingKey] = value;
    }
  }
  return out;
}

export function normalizeRoster(
  rows: readonly RawRosterPlayerRow[],
  teamKey: number,
): DepthChartPlayer[] {
  const normalized: DepthChartPlayer[] = [];
  for (const row of rows) {
    if (row.team_key !== teamKey) continue;
    const redshirt = (row.redshirt ?? "NE").trim().toUpperCase();
    const redshirted =
      typeof row.redshirted === "boolean"
        ? row.redshirted
        : redshirt === "CU" || redshirt === "PR";
    normalized.push({
      playerKey: row.player_key,
      name: resolveFullPlayerName(row),
      jersey: typeof row.jersey === "number" && Number.isFinite(row.jersey) ? row.jersey : 0,
      position: (row.position ?? "").trim().toUpperCase(),
      archetype: (row.archetype ?? "").trim(),
      overall: typeof row.overall === "number" && Number.isFinite(row.overall) ? row.overall : 0,
      classYear: (row.class_year ?? "").trim().toUpperCase(),
      redshirt,
      redshirted,
      devTrait: (row.dev_trait ?? "Normal").trim(),
      injured: row.injured === true,
      ratings: extractScoutedRatings(row.ratings),
    });
  }
  normalized.sort((a, b) => a.playerKey - b.playerKey);
  return normalized;
}

export function toApiRoster(players: readonly DepthChartPlayer[]): DepthChartApiPlayer[] {
  return players.map((p) => ({
    playerKey: p.playerKey,
    name: p.name,
    jersey: p.jersey,
    position: p.position,
    overall: p.overall,
    speed: typeof p.ratings.speed === "number" ? p.ratings.speed : 0,
    acceleration: typeof p.ratings.acceleration === "number" ? p.ratings.acceleration : 0,
    classYear: p.classYear,
    redshirt: p.redshirt,
    redshirted: p.redshirted,
    devTrait: p.devTrait,
    injured: p.injured,
    archetype: p.archetype,
  }));
}

export function computeRosterHash(players: readonly DepthChartPlayer[]): string {
  const rows = [...players]
    .sort((a, b) => a.playerKey - b.playerKey)
    .map((p) => [
      p.playerKey,
      p.position,
      p.overall,
      typeof p.ratings.speed === "number" ? p.ratings.speed : null,
      typeof p.ratings.acceleration === "number" ? p.ratings.acceleration : null,
      p.injured === true,
      p.classYear,
      p.redshirt,
      p.devTrait,
    ]);
  const payload = "v1:" + JSON.stringify(rows);
  return createHash("sha256").update(payload).digest("hex");
}

export function computeUnassignedPlayerKeys(
  players: readonly DepthChartPlayer[],
  slots: DepthChartSlots,
): number[] {
  const assigned = new Set<number>();
  for (const list of Object.values(slots)) {
    for (const key of list) {
      assigned.add(key);
    }
  }
  return players
    .filter((p) => !assigned.has(p.playerKey))
    .map((p) => p.playerKey);
}

export function reconcileSavedSlots(
  savedSlots: Partial<Record<string, number[]>> | null | undefined,
  players: readonly DepthChartPlayer[],
): { slots: DepthChartSlots; unassignedPlayerKeys: number[]; changed: boolean } {
  const playerMap = new Map<number, DepthChartPlayer>();
  for (const player of players) {
    playerMap.set(player.playerKey, player);
  }

  const slots = createEmptySlots();
  const seenExclusive = new Map<DepthChartTab, Set<number>>([
    ["offense", new Set()],
    ["defense", new Set()],
  ]);
  let changed = false;

  for (const slotDef of DEPTH_CHART_SLOTS) {
    const rawList = Array.isArray(savedSlots?.[slotDef.id]) ? savedSlots[slotDef.id]! : [];
    const kept: number[] = [];
    const seenInSlot = new Set<number>();

    for (const playerKey of rawList) {
      if (kept.length >= slotDef.depth) {
        changed = true;
        continue;
      }
      const player = playerMap.get(playerKey);
      if (!player || !isPlayerEligibleForSlot(player, slotDef) || seenInSlot.has(playerKey)) {
        changed = true;
        continue;
      }
      if (EXCLUSIVE_TABS.has(slotDef.tab)) {
        const tabSet = seenExclusive.get(slotDef.tab)!;
        if (tabSet.has(playerKey)) {
          changed = true;
          continue;
        }
        tabSet.add(playerKey);
      }
      seenInSlot.add(playerKey);
      kept.push(playerKey);
    }

    slots[slotDef.id] = kept;
  }

  /* Append newly synced players to the end of their primary slot if depth remains. */
  const sortedPlayers = [...players].sort((a, b) => {
    if (a.injured !== b.injured) return a.injured ? 1 : -1;
    if (b.overall !== a.overall) return b.overall - a.overall;
    return a.playerKey - b.playerKey;
  });

  for (const slotDef of DEPTH_CHART_SLOTS) {
    const current = slots[slotDef.id];
    if (current.length >= slotDef.depth) continue;
    const inSlot = new Set(current);
    const tabSet = EXCLUSIVE_TABS.has(slotDef.tab) ? seenExclusive.get(slotDef.tab)! : null;

    for (const player of sortedPlayers) {
      if (current.length >= slotDef.depth) break;
      if (!isPrimaryForSlot(player.position, slotDef)) continue;
      if (inSlot.has(player.playerKey)) continue;
      if (tabSet && tabSet.has(player.playerKey)) continue;

      current.push(player.playerKey);
      inSlot.add(player.playerKey);
      tabSet?.add(player.playerKey);
      changed = true;
    }
  }

  const unassignedPlayerKeys = computeUnassignedPlayerKeys(players, slots);
  return { slots, unassignedPlayerKeys, changed };
}
