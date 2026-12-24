import { readRating } from "./scoring";
import { DEPTH_CHART_SLOTS, isPlayerEligibleForSlot } from "./slots";
import type {
  DepthChartPlayer,
  DepthChartRationaleItem,
  DepthChartSlots,
  DepthChartStrategy,
} from "./types";

const DOUBLE_HYPHEN_OR_UNICODE_DASH_RE = new RegExp("(?:\\u002d{2,}|[\\u2013\\u2014\\u2015])", "g");

export function sanitizeTextDashes(input: string): string {
  return input
    .replace(DOUBLE_HYPHEN_OR_UNICODE_DASH_RE, ", ")
    .replace(/,\s*,+/g, ",")
    .replace(/\s+,/g, ",")
    .replace(/[ 	]{2,}/g, " ")
    .trim();
}

export function buildDeterministicRationale(
  players: readonly DepthChartPlayer[],
  slots: DepthChartSlots,
  strategy: DepthChartStrategy,
): DepthChartRationaleItem[] {
  const playerMap = new Map(players.map((p) => [p.playerKey, p]));
  const items: DepthChartRationaleItem[] = [];

  for (const slot of DEPTH_CHART_SLOTS) {
    if (items.length >= 8) break;
    const assigned = slots[slot.id];
    if (!assigned || assigned.length === 0) continue;

    const starter = playerMap.get(assigned[0]);
    if (!starter) continue;

    const eligibleHealthy = players.filter(
      (p) => !p.injured && isPlayerEligibleForSlot(p, slot),
    );
    if (eligibleHealthy.length < 2) continue;

    const highestOvr = [...eligibleHealthy].sort((a, b) => {
      if (b.overall !== a.overall) return b.overall - a.overall;
      return readRating(b, "speed") - readRating(a, "speed");
    })[0];

    const starterSpd = readRating(starter, "speed");
    const backup = assigned.length > 1 ? playerMap.get(assigned[1]) : undefined;

    if (highestOvr && highestOvr.playerKey !== starter.playerKey) {
      const otherSpd = readRating(highestOvr, "speed");
      let reason = "strategy fit";
      if (strategy === "develop_young" && highestOvr.redshirt === "CU") {
        reason = `${highestOvr.name} is redshirting this season`;
      } else if (strategy === "develop_young") {
        reason = `upside (${starter.classYear} ${starter.devTrait} dev trait)`;
      } else if (starterSpd > otherSpd) {
        reason = `speed advantage (${starterSpd} SPD vs ${otherSpd} SPD)`;
      } else {
        reason = "position needle mover ratings";
      }

      items.push({
        slot: slot.id,
        headline: sanitizeTextDashes(`${starter.name} starts at ${slot.label}`).slice(0, 80),
        detail: sanitizeTextDashes(
          `${starter.name} (${starter.overall} OVR, ${starterSpd} SPD) starts ahead of ${highestOvr.name} (${highestOvr.overall} OVR, ${otherSpd} SPD) on ${reason}.`,
        ).slice(0, 240),
        playerKeys: [starter.playerKey, highestOvr.playerKey],
      });
      continue;
    }

    if (backup && !backup.injured) {
      const backupSpd = readRating(backup, "speed");
      const ovrGap = Math.abs(starter.overall - backup.overall);
      const spdGap = Math.abs(starterSpd - backupSpd);
      if (ovrGap <= 2 && spdGap >= 4) {
        const trait =
          starterSpd >= backupSpd
            ? `speed (${starterSpd} SPD vs ${backupSpd} SPD)`
            : `overall polish (${starter.overall} OVR vs ${backup.overall} OVR)`;
        items.push({
          slot: slot.id,
          headline: sanitizeTextDashes(`Close call at ${slot.label}1`).slice(0, 80),
          detail: sanitizeTextDashes(
            `${starter.name} (${starter.overall} OVR, ${starterSpd} SPD) edges ${backup.name} (${backup.overall} OVR, ${backupSpd} SPD) on ${trait}.`,
          ).slice(0, 240),
          playerKeys: [starter.playerKey, backup.playerKey],
        });
      }
    }
  }

  return items;
}

export function buildDeterministicSummary(
  strategy: DepthChartStrategy,
  teamName: string,
): string {
  const label = teamName.trim() || "This roster";
  let text: string;
  switch (strategy) {
    case "speed_is_king":
      text = `${label} leans into explosive speed and acceleration across skill and coverage spots. Faster playmakers get priority at contested jobs while keeping healthy starters on the field.`;
      break;
    case "highest_ovr":
      text = `${label} puts the highest rated players on the field at every position group. Position specific ratings settle tight battles without sacrificing overall floor.`;
      break;
    case "balanced":
      text = `${label} balances overall talent with speed, acceleration, and core position traits. Every unit favors reliable starters while keeping athletic upside in the lineup.`;
      break;
    case "develop_young":
      text = `${label} elevates young high dev trait players into key starting snaps. Players redshirting this season are held back so eligibility stays protected.`;
      break;
  }
  return sanitizeTextDashes(text).slice(0, 320);
}
