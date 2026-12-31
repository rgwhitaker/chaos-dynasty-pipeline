import { classifySeasonPhase, isPlayableWeek, stageIndexForScheduleIndex } from "@/lib/season/phase";
import type { DynastyScheduleRow } from "./readOnlySources";
import type { CoachSummary } from "./types";

export function previousGameWeekIndex(episodeWeekIndex: number): number | null {
  for (let week = episodeWeekIndex - 1; week >= 0; week -= 1) {
    if (isPlayableWeek(week)) return week;
  }
  return null;
}

export function specialWeekFraming(weekIndex: number): string | null {
  const phase = classifySeasonPhase(stageIndexForScheduleIndex(weekIndex), weekIndex);
  if (phase === "regular") {
    if (weekIndex === 1) return "Season opener week.";
    if (weekIndex === 16) return "Final week of the regular season. Conference title spots and bowl hopes are on the line.";
    return null;
  }
  if (phase === "conference_championship") return "Conference Championship week.";
  if (phase === "bowl_cfp") {
    if (weekIndex >= 18 && weekIndex <= 20) return "Bowl season, Bowl Week " + (weekIndex - 17) + ".";
    if (weekIndex === 21) return "National Championship week.";
    if (weekIndex === 22) return "End of season recap. Look back at the whole season.";
  }
  return null;
}

export function detectByes(
  weekIndex: number,
  coaches: readonly CoachSummary[],
  schedule: readonly DynastyScheduleRow[],
  weekOf: (row: DynastyScheduleRow) => number,
): string[] {
  if (!isPlayableWeek(weekIndex) || schedule.length === 0) return [];
  const current = schedule.filter((row) => weekOf(row) === weekIndex);
  const byes: string[] = [];
  for (const coach of coaches) {
    const scheduled = current.some((row) =>
      [row.home, row.away].some(
        (side) =>
          side &&
          (Number(side.team_key) === Number(coach.teamKey) ||
            (coach.memberUserId && side.user_id != null && Number(side.user_id) === Number(coach.memberUserId))),
      ),
    );
    if (!scheduled) {
      const name = coach.preferredName.toLowerCase() === "ribfalcon" ? "Rob" : coach.preferredName;
      byes.push(name + "'s " + coach.team + " is on a bye this week.");
    }
  }
  return byes;
}
