import {
  classifyLbSpeed,
  classifyQbMobility,
  classifyThrowPower,
  classifyWrSpeed,
  POSITION_META_PRIORITY,
} from "@/lib/blitzRoom/metaRules";
import { isFallbackForSlot, type DepthChartSlotDef } from "./slots";
import type { DepthChartPlayer, DepthChartStrategy } from "./types";

const CLASS_DEV_BONUS: Readonly<Record<string, number>> = {
  FR: 100,
  SO: 80,
  JR: 55,
  SR: 30,
};

const TRAIT_DEV_BONUS: Readonly<Record<string, number>> = {
  ELITE: 20,
  STAR: 12,
  IMPACT: 6,
  NORMAL: 0,
};

export function readRating(player: DepthChartPlayer, key: keyof DepthChartPlayer["ratings"]): number {
  const val = player.ratings[key];
  return typeof val === "number" && Number.isFinite(val) ? val : 0;
}

export function computeNeedleAvg(player: DepthChartPlayer, slot: DepthChartSlotDef): number {
  if (slot.needleGroup === "K" || slot.needleGroup === "P") {
    const kp = readRating(player, "kickPower");
    const ka = readRating(player, "kickAccuracy");
    return (kp + ka) / 2;
  }
  if (slot.needleGroup === "KOS") {
    const kp = readRating(player, "kickPower");
    const ka = readRating(player, "kickAccuracy");
    return kp * 0.65 + ka * 0.35;
  }

  const priority = POSITION_META_PRIORITY[slot.needleGroup];
  const keys = priority.needleMovers;
  if (keys.length === 0) return player.overall;

  let sum = 0;
  for (const key of keys) {
    sum += readRating(player, key);
  }
  return sum / keys.length;
}

export function computeDevelopmentScore(player: DepthChartPlayer): number {
  const classScore = CLASS_DEV_BONUS[player.classYear.toUpperCase()] ?? 30;
  const traitScore = TRAIT_DEV_BONUS[player.devTrait.toUpperCase()] ?? 0;
  return Math.min(100, classScore + traitScore);
}

function computeSpeedIsKingBandBonus(player: DepthChartPlayer, slot: DepthChartSlotDef): number {
  const speed = readRating(player, "speed");
  const throwPower = readRating(player, "throwPower");
  let bonus = 0;

  if (slot.id === "WR" || slot.id === "SLWR" || slot.id === "CB" || slot.id === "SLCB") {
    if (classifyWrSpeed(speed)?.band === "elite") {
      bonus += 6;
    }
  } else if (slot.id === "SAM" || slot.id === "MIKE" || slot.id === "WILL" || slot.id === "SUBLB") {
    if (classifyLbSpeed(speed)?.band === "sideline_to_sideline") {
      bonus += 4;
    }
  } else if (slot.id === "QB") {
    const tp = classifyThrowPower(throwPower);
    if (tp && (tp.band === "cannon" || tp.band === "real_arm")) {
      bonus += 4;
    }
    const mob = classifyQbMobility(speed);
    if (mob && (mob.band === "dual_threat" || mob.band === "scrambler")) {
      bonus += 2;
    }
  }

  return bonus;
}

export function scorePlayerForSlot(
  player: DepthChartPlayer,
  slot: DepthChartSlotDef,
  strategy: DepthChartStrategy,
): number {
  const speed = readRating(player, "speed");
  const acceleration = readRating(player, "acceleration");
  const overall = player.overall;
  const needleAvg = computeNeedleAvg(player, slot);

  let score: number;
  switch (strategy) {
    case "speed_is_king":
      score =
        0.45 * speed +
        0.2 * acceleration +
        0.2 * needleAvg +
        0.15 * overall +
        computeSpeedIsKingBandBonus(player, slot);
      break;
    case "highest_ovr":
      score = 0.8 * overall + 0.2 * needleAvg;
      break;
    case "balanced":
      score = 0.4 * overall + 0.25 * speed + 0.1 * acceleration + 0.25 * needleAvg;
      break;
    case "develop_young": {
      const devScore = computeDevelopmentScore(player);
      const redshirtPenalty = player.redshirt === "CU" ? 25 : 0;
      score = 0.35 * overall + 0.2 * speed + 0.25 * needleAvg + 0.2 * devScore - redshirtPenalty;
      break;
    }
  }

  if (isFallbackForSlot(player.position, slot)) {
    score -= 4;
  }

  return Math.round(score * 1000) / 1000;
}

export function compareScoredPlayers(
  a: { player: DepthChartPlayer; score: number },
  b: { player: DepthChartPlayer; score: number },
): number {
  if (b.score !== a.score) return b.score - a.score;
  const speedDiff = readRating(b.player, "speed") - readRating(a.player, "speed");
  if (speedDiff !== 0) return speedDiff;
  const accDiff = readRating(b.player, "acceleration") - readRating(a.player, "acceleration");
  if (accDiff !== 0) return accDiff;
  if (b.player.overall !== a.player.overall) return b.player.overall - a.player.overall;
  return a.player.playerKey - b.player.playerKey;
}
