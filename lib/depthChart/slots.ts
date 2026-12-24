import type { MetaPositionGroup } from "@/lib/blitzRoom/metaRules";
import type { DepthChartPlayer, DepthChartSlotId, DepthChartSlots, DepthChartTab } from "./types";

export const LIVE_ROSTER_POSITION_CODES = [
  "QB",
  "HB",
  "FB",
  "WR",
  "TE",
  "LT",
  "LG",
  "C",
  "RG",
  "RT",
  "LEDG",
  "REDG",
  "DT",
  "SAM",
  "MIKE",
  "WILL",
  "CB",
  "FS",
  "SS",
  "K",
  "P",
] as const;

export type LiveRosterPositionCode = (typeof LIVE_ROSTER_POSITION_CODES)[number];

export const LIVE_ROSTER_POSITION_CODE_SET: ReadonlySet<string> = new Set(
  LIVE_ROSTER_POSITION_CODES,
);

export type SlotNeedleGroup = MetaPositionGroup | "K" | "P" | "KOS";

export interface DepthChartSlotDef {
  id: DepthChartSlotId;
  tab: DepthChartTab;
  label: string;
  depth: number;
  starterCount: number;
  primaryCodes: readonly LiveRosterPositionCode[];
  fallbackCodes: readonly LiveRosterPositionCode[];
  needleGroup: SlotNeedleGroup;
}

export const DEPTH_CHART_SLOTS: readonly DepthChartSlotDef[] = [
  /* Offense (10 slots) */
  { id: "QB", tab: "offense", label: "QB", depth: 2, starterCount: 1, primaryCodes: ["QB"], fallbackCodes: [], needleGroup: "QB" },
  { id: "HB", tab: "offense", label: "HB", depth: 3, starterCount: 1, primaryCodes: ["HB"], fallbackCodes: ["FB"], needleGroup: "RB" },
  { id: "FB", tab: "offense", label: "FB", depth: 1, starterCount: 1, primaryCodes: ["FB"], fallbackCodes: ["HB", "TE"], needleGroup: "RB" },
  { id: "WR", tab: "offense", label: "WR", depth: 5, starterCount: 3, primaryCodes: ["WR"], fallbackCodes: ["TE"], needleGroup: "WR" },
  { id: "TE", tab: "offense", label: "TE", depth: 2, starterCount: 1, primaryCodes: ["TE"], fallbackCodes: ["FB"], needleGroup: "TE" },
  { id: "LT", tab: "offense", label: "LT", depth: 2, starterCount: 1, primaryCodes: ["LT"], fallbackCodes: ["RT"], needleGroup: "OL" },
  { id: "LG", tab: "offense", label: "LG", depth: 2, starterCount: 1, primaryCodes: ["LG"], fallbackCodes: ["RG", "C"], needleGroup: "OL" },
  { id: "C", tab: "offense", label: "C", depth: 2, starterCount: 1, primaryCodes: ["C"], fallbackCodes: ["LG", "RG"], needleGroup: "OL" },
  { id: "RG", tab: "offense", label: "RG", depth: 2, starterCount: 1, primaryCodes: ["RG"], fallbackCodes: ["LG", "C"], needleGroup: "OL" },
  { id: "RT", tab: "offense", label: "RT", depth: 2, starterCount: 1, primaryCodes: ["RT"], fallbackCodes: ["LT"], needleGroup: "OL" },

  /* Defense (9 slots) */
  { id: "LEDG", tab: "defense", label: "LEDG", depth: 2, starterCount: 1, primaryCodes: ["LEDG"], fallbackCodes: ["REDG", "DT"], needleGroup: "EDGE_DL" },
  { id: "DT", tab: "defense", label: "DT", depth: 3, starterCount: 2, primaryCodes: ["DT"], fallbackCodes: ["LEDG", "REDG"], needleGroup: "EDGE_DL" },
  { id: "REDG", tab: "defense", label: "REDG", depth: 2, starterCount: 1, primaryCodes: ["REDG"], fallbackCodes: ["LEDG", "DT"], needleGroup: "EDGE_DL" },
  { id: "SAM", tab: "defense", label: "SAM", depth: 2, starterCount: 1, primaryCodes: ["SAM"], fallbackCodes: ["WILL", "MIKE"], needleGroup: "LB" },
  { id: "MIKE", tab: "defense", label: "MIKE", depth: 2, starterCount: 1, primaryCodes: ["MIKE"], fallbackCodes: ["WILL", "SAM"], needleGroup: "LB" },
  { id: "WILL", tab: "defense", label: "WILL", depth: 2, starterCount: 1, primaryCodes: ["WILL"], fallbackCodes: ["SAM", "MIKE"], needleGroup: "LB" },
  { id: "CB", tab: "defense", label: "CB", depth: 5, starterCount: 2, primaryCodes: ["CB"], fallbackCodes: ["FS", "SS"], needleGroup: "CB" },
  { id: "FS", tab: "defense", label: "FS", depth: 2, starterCount: 1, primaryCodes: ["FS"], fallbackCodes: ["SS"], needleGroup: "S" },
  { id: "SS", tab: "defense", label: "SS", depth: 2, starterCount: 1, primaryCodes: ["SS"], fallbackCodes: ["FS"], needleGroup: "S" },

  /* Special Teams (3 slots) */
  { id: "K", tab: "special_teams", label: "K", depth: 1, starterCount: 1, primaryCodes: ["K"], fallbackCodes: ["P"], needleGroup: "K" },
  { id: "P", tab: "special_teams", label: "P", depth: 1, starterCount: 1, primaryCodes: ["P"], fallbackCodes: ["K"], needleGroup: "P" },
  { id: "KOS", tab: "special_teams", label: "KOS", depth: 1, starterCount: 1, primaryCodes: ["K"], fallbackCodes: ["P"], needleGroup: "KOS" },

  /* Specialists (10 slots) */
  { id: "RLE", tab: "specialists", label: "RLE", depth: 2, starterCount: 1, primaryCodes: ["LEDG"], fallbackCodes: ["REDG", "DT"], needleGroup: "EDGE_DL" },
  { id: "RRE", tab: "specialists", label: "RRE", depth: 2, starterCount: 1, primaryCodes: ["REDG"], fallbackCodes: ["LEDG", "DT"], needleGroup: "EDGE_DL" },
  { id: "RDT", tab: "specialists", label: "RDT", depth: 2, starterCount: 1, primaryCodes: ["DT"], fallbackCodes: ["LEDG", "REDG"], needleGroup: "EDGE_DL" },
  { id: "SUBLB", tab: "specialists", label: "SUBLB", depth: 2, starterCount: 1, primaryCodes: ["WILL", "SAM"], fallbackCodes: ["MIKE", "SS"], needleGroup: "LB" },
  { id: "SLWR", tab: "specialists", label: "SLWR", depth: 2, starterCount: 1, primaryCodes: ["WR"], fallbackCodes: ["TE", "HB"], needleGroup: "WR" },
  { id: "SLCB", tab: "specialists", label: "SLCB", depth: 2, starterCount: 1, primaryCodes: ["CB"], fallbackCodes: ["FS", "SS"], needleGroup: "CB" },
  { id: "3DRB", tab: "specialists", label: "3DRB", depth: 2, starterCount: 1, primaryCodes: ["HB"], fallbackCodes: ["FB", "WR"], needleGroup: "RB" },
  { id: "PWHB", tab: "specialists", label: "PWHB", depth: 2, starterCount: 1, primaryCodes: ["HB"], fallbackCodes: ["FB"], needleGroup: "RB" },
  { id: "KR", tab: "specialists", label: "KR", depth: 2, starterCount: 1, primaryCodes: ["HB", "WR"], fallbackCodes: ["CB", "FS"], needleGroup: "WR" },
  { id: "PR", tab: "specialists", label: "PR", depth: 2, starterCount: 1, primaryCodes: ["WR", "CB"], fallbackCodes: ["HB", "FS"], needleGroup: "WR" },
] as const;

export const DEPTH_CHART_SLOT_BY_ID: Readonly<Record<DepthChartSlotId, DepthChartSlotDef>> =
  Object.fromEntries(DEPTH_CHART_SLOTS.map((slot) => [slot.id, slot])) as Record<
    DepthChartSlotId,
    DepthChartSlotDef
  >;

export const DEPTH_CHART_SLOT_ID_SET: ReadonlySet<string> = new Set(
  DEPTH_CHART_SLOTS.map((slot) => slot.id),
);

export const EXCLUSIVE_TABS: ReadonlySet<DepthChartTab> = new Set(["offense", "defense"]);

export function getSlotsForTab(tab: DepthChartTab): readonly DepthChartSlotDef[] {
  return DEPTH_CHART_SLOTS.filter((slot) => slot.tab === tab);
}

export function isKnownSlotId(value: string): value is DepthChartSlotId {
  return DEPTH_CHART_SLOT_ID_SET.has(value);
}

export function isPrimaryForSlot(position: string, slot: DepthChartSlotDef): boolean {
  const norm = position.trim().toUpperCase();
  return (slot.primaryCodes as readonly string[]).includes(norm);
}

export function isFallbackForSlot(position: string, slot: DepthChartSlotDef): boolean {
  const norm = position.trim().toUpperCase();
  return (slot.fallbackCodes as readonly string[]).includes(norm);
}

export function isPlayerEligibleForSlot(
  player: Pick<DepthChartPlayer, "position">,
  slot: DepthChartSlotDef,
): boolean {
  return isPrimaryForSlot(player.position, slot) || isFallbackForSlot(player.position, slot);
}

export function createEmptySlots(): DepthChartSlots {
  const out = {} as DepthChartSlots;
  for (const slot of DEPTH_CHART_SLOTS) {
    out[slot.id] = [];
  }
  return out;
}

export interface SlotValidationResult {
  ok: boolean;
  errors: string[];
  normalized: DepthChartSlots | null;
}

export function validateManualSlots(
  rawSlots: unknown,
  players: readonly DepthChartPlayer[],
): SlotValidationResult {
  const errors: string[] = [];
  if (!rawSlots || typeof rawSlots !== "object" || Array.isArray(rawSlots)) {
    return { ok: false, errors: ["slots must be an object keyed by slot id."], normalized: null };
  }

  const playerMap = new Map<number, DepthChartPlayer>();
  for (const player of players) {
    playerMap.set(player.playerKey, player);
  }

  const rawEntries = Object.entries(rawSlots as Record<string, unknown>);
  for (const [key] of rawEntries) {
    if (!isKnownSlotId(key)) {
      errors.push(`Unknown slot id: ${key}.`);
    }
  }

  const normalized = createEmptySlots();
  const seenPerExclusiveTab = new Map<DepthChartTab, Map<number, DepthChartSlotId>>([
    ["offense", new Map()],
    ["defense", new Map()],
  ]);

  for (const slot of DEPTH_CHART_SLOTS) {
    const rawList = (rawSlots as Record<string, unknown>)[slot.id];
    if (rawList === undefined) {
      normalized[slot.id] = [];
      continue;
    }
    if (!Array.isArray(rawList)) {
      errors.push(`Slot ${slot.id} must be an array of player keys.`);
      continue;
    }
    if (rawList.length > slot.depth) {
      errors.push(`Slot ${slot.id} exceeds max depth ${slot.depth}.`);
    }

    const seenInSlot = new Set<number>();
    const validatedList: number[] = [];

    for (const item of rawList) {
      if (typeof item !== "number" || !Number.isInteger(item)) {
        errors.push(`Slot ${slot.id} contains a non-integer playerKey.`);
        continue;
      }
      const player = playerMap.get(item);
      if (!player) {
        errors.push(`Slot ${slot.id} references unknown playerKey ${item}.`);
        continue;
      }
      if (!isPlayerEligibleForSlot(player, slot)) {
        errors.push(
          `Player ${item} (${player.position}) is not eligible for slot ${slot.id}.`,
        );
        continue;
      }
      if (seenInSlot.has(item)) {
        errors.push(`Duplicate playerKey ${item} in slot ${slot.id}.`);
        continue;
      }
      seenInSlot.add(item);

      const tabSeen = seenPerExclusiveTab.get(slot.tab);
      if (tabSeen) {
        const existingSlot = tabSeen.get(item);
        if (existingSlot) {
          errors.push(
            `Player ${item} cannot appear in both ${existingSlot} and ${slot.id} within ${slot.tab}.`,
          );
          continue;
        }
        tabSeen.set(item, slot.id);
      }

      validatedList.push(item);
    }

    normalized[slot.id] = validatedList;
  }

  return {
    ok: errors.length === 0,
    errors,
    normalized: errors.length === 0 ? normalized : null,
  };
}
