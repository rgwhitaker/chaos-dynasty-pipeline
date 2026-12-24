import { compareScoredPlayers, scorePlayerForSlot } from "./scoring";
import {
  createEmptySlots,
  DEPTH_CHART_SLOTS,
  getSlotsForTab,
  isFallbackForSlot,
  isPlayerEligibleForSlot,
  isPrimaryForSlot,
  type DepthChartSlotDef,
} from "./slots";
import type {
  DepthChartPlayer,
  DepthChartSlotId,
  DepthChartSlots,
  DepthChartStrategy,
  DepthChartTab,
} from "./types";

interface CandidatePair {
  slot: DepthChartSlotDef;
  player: DepthChartPlayer;
  score: number;
}

function assignExclusiveTab(
  tab: DepthChartTab,
  players: readonly DepthChartPlayer[],
  strategy: DepthChartStrategy,
  result: DepthChartSlots,
): void {
  const tabSlots = getSlotsForTab(tab);
  const assignedInTab = new Set<number>();

  const runPass = (injuredFlag: boolean, mode: "primary" | "fallback") => {
    const pairs: CandidatePair[] = [];
    for (const slot of tabSlots) {
      if (result[slot.id].length >= slot.depth) continue;
      for (const player of players) {
        if (player.injured !== injuredFlag) continue;
        if (assignedInTab.has(player.playerKey)) continue;
        const matches =
          mode === "primary"
            ? isPrimaryForSlot(player.position, slot)
            : isFallbackForSlot(player.position, slot);
        if (!matches) continue;
        pairs.push({
          slot,
          player,
          score: scorePlayerForSlot(player, slot, strategy),
        });
      }
    }

    pairs.sort((a, b) => {
      const cmp = compareScoredPlayers(a, b);
      if (cmp !== 0) return cmp;
      return a.slot.id.localeCompare(b.slot.id);
    });

    for (const pair of pairs) {
      if (assignedInTab.has(pair.player.playerKey)) continue;
      const list = result[pair.slot.id];
      if (list.length >= pair.slot.depth) continue;
      list.push(pair.player.playerKey);
      assignedInTab.add(pair.player.playerKey);
    }
  };

  /* Healthy primary -> healthy fallback -> injured primary -> injured fallback */
  runPass(false, "primary");
  runPass(false, "fallback");
  runPass(true, "primary");
  runPass(true, "fallback");
}

function assignIndependentSlot(
  slot: DepthChartSlotDef,
  players: readonly DepthChartPlayer[],
  strategy: DepthChartStrategy,
): number[] {
  const picked: number[] = [];
  const used = new Set<number>();

  const runPass = (injuredFlag: boolean, mode: "primary" | "fallback") => {
    if (picked.length >= slot.depth) return;
    const candidates = players
      .filter((player) => {
        if (player.injured !== injuredFlag) return false;
        if (used.has(player.playerKey)) return false;
        return mode === "primary"
          ? isPrimaryForSlot(player.position, slot)
          : isFallbackForSlot(player.position, slot);
      })
      .map((player) => ({
        player,
        score: scorePlayerForSlot(player, slot, strategy),
      }))
      .sort(compareScoredPlayers);

    for (const item of candidates) {
      if (picked.length >= slot.depth) break;
      picked.push(item.player.playerKey);
      used.add(item.player.playerKey);
    }
  };

  runPass(false, "primary");
  runPass(false, "fallback");
  runPass(true, "primary");
  runPass(true, "fallback");

  return picked;
}

export function buildDeterministicDepthChart(
  players: readonly DepthChartPlayer[],
  strategy: DepthChartStrategy,
): DepthChartSlots {
  const result = createEmptySlots();

  assignExclusiveTab("offense", players, strategy, result);
  assignExclusiveTab("defense", players, strategy, result);

  for (const slot of DEPTH_CHART_SLOTS) {
    if (slot.tab === "offense" || slot.tab === "defense") continue;
    result[slot.id] = assignIndependentSlot(slot, players, strategy);
  }

  return result;
}

export function rankSlotCandidates(
  players: readonly DepthChartPlayer[],
  slot: DepthChartSlotDef,
  strategy: DepthChartStrategy,
  assignedKeys: readonly number[] = [],
  limit?: number,
): DepthChartPlayer[] {
  const maxCandidates = limit ?? Math.min(slot.depth + 3, 8);
  const eligible = players
    .filter((player) => isPlayerEligibleForSlot(player, slot))
    .map((player) => ({
      player,
      score: scorePlayerForSlot(player, slot, strategy),
      isPrimary: isPrimaryForSlot(player.position, slot),
    }))
    .sort((a, b) => {
      if (a.player.injured !== b.player.injured) return a.player.injured ? 1 : -1;
      if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
      return compareScoredPlayers(a, b);
    })
    .map((item) => item.player);

  const top = eligible.slice(0, maxCandidates);
  const topSet = new Set(top.map((p) => p.playerKey));

  if (assignedKeys.length > 0) {
    const playerByKey = new Map(eligible.map((p) => [p.playerKey, p]));
    for (const key of assignedKeys) {
      if (!topSet.has(key)) {
        const assignedPlayer = playerByKey.get(key);
        if (assignedPlayer) {
          top.push(assignedPlayer);
          topSet.add(key);
        }
      }
    }
  }

  return top;
}

export function buildAllSlotCandidates(
  players: readonly DepthChartPlayer[],
  deterministicSlots: DepthChartSlots,
  strategy: DepthChartStrategy,
): Record<DepthChartSlotId, DepthChartPlayer[]> {
  const out = {} as Record<DepthChartSlotId, DepthChartPlayer[]>;
  for (const slot of DEPTH_CHART_SLOTS) {
    out[slot.id] = rankSlotCandidates(players, slot, strategy, deterministicSlots[slot.id]);
  }
  return out;
}
