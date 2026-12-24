import { ELO_STAGE } from "@/lib/elo";
import { findWeekIndexByName, getWeekByIndex } from "@/lib/weekSchedule";
import { formatInGameWeekLabelFromRaw } from "./labels";
import type { SeasonPhase, WebsiteSeasonPhaseId } from "./types";

/**
 * Canonical derived Elo stage index for a WEEK_SCHEDULE index.
 * Parity with lib/blitzRoom/mode.ts stageIndexForWeek:
 * - 0..16 (Preseason, Week 0..Week 15): 0 (regular)
 * - 17 (Conference Championships): 1
 * - 18..20 (Bowl Week 1..3): 2
 * - 21..22 (National Championship, End of Season Recap): 3
 * - 23..30 (Players Leaving..Offseason): 0
 */
export function stageIndexForScheduleIndex(weekIndex: number): number {
  if (weekIndex === 17) return ELO_STAGE.conferenceChampionship;
  if (weekIndex >= 18 && weekIndex <= 20) return ELO_STAGE.postseason;
  if (weekIndex === 21 || weekIndex === 22) return ELO_STAGE.nationalChampionship;
  return ELO_STAGE.regular;
}

/**
 * Canonical season phase classifier matching Section 3.4:
 * - 0: preseason
 * - 1..16 (Week 0..Week 15): regular
 * - 17 (Conference Championships): conference_championship
 * - 18..22 (Bowl Week 1..3, National Championship, End of Season Recap): bowl_cfp
 * - 23..30 (Players Leaving..Offseason): offseason
 */
export function classifySeasonPhase(_stageIndex: number, weekIndex: number): SeasonPhase {
  if (weekIndex <= 0) return "preseason";
  if (weekIndex >= 1 && weekIndex <= 16) return "regular";
  if (weekIndex === 17) return "conference_championship";
  if (weekIndex >= 18 && weekIndex <= 22) return "bowl_cfp";
  return "offseason";
}

/**
 * Whether games are played during the given schedule index.
 */
export function isPlayableWeek(weekIndex: number): boolean {
  return getWeekByIndex(weekIndex)?.isGameWeek ?? false;
}

/**
 * Map canonical SeasonPhase to the website phase stepper id.
 */
export function toWebsitePhaseId(phase: SeasonPhase): WebsiteSeasonPhaseId {
  switch (phase) {
    case "preseason":
      return "preseason";
    case "regular":
      return "regular";
    case "conference_championship":
      return "conf_champs";
    case "bowl_cfp":
      return "bowls_cfp";
    case "offseason":
      return "offseason";
  }
}

/**
 * Classify a free-form week label into canonical SeasonPhase.
 * Week 0 is regular season; End of Season Recap is bowl_cfp.
 */
export function classifySeasonPhaseFromLabel(weekLabel?: string | null): SeasonPhase {
  const trimmed = (weekLabel ?? "").trim();
  if (!trimmed) return "preseason";

  const canonicalLabel = formatInGameWeekLabelFromRaw(trimmed);
  const idx = findWeekIndexByName(canonicalLabel);
  if (idx >= 0) {
    return classifySeasonPhase(stageIndexForScheduleIndex(idx), idx);
  }

  const lower = canonicalLabel.toLowerCase();
  if (lower.includes("preseason")) return "preseason";
  if (lower.includes("conference champ") || lower.includes("conf champ") || lower === "ccg") {
    return "conference_championship";
  }
  if (
    lower.includes("bowl") ||
    lower.includes("national champ") ||
    lower.includes("end of season recap") ||
    lower.includes("playoff") ||
    lower.includes("cfp") ||
    lower.includes("postseason")
  ) {
    return "bowl_cfp";
  }
  if (
    lower.includes("offseason") ||
    lower.includes("players leaving") ||
    lower.includes("portal") ||
    lower.includes("draft") ||
    lower.includes("signing day") ||
    lower.includes("position changes") ||
    lower.includes("training") ||
    lower.includes("encourage transfers")
  ) {
    return "offseason";
  }
  return "regular";
}
