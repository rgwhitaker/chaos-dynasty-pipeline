import { MS_PER_HOUR } from "@/bot/time";
import type { GameAssignment, LeagueConfig, ReadySummary, ReadySummaryEntry, WeekState } from "@/lib/types";

export type GameSchedule = Record<string, GameAssignment>;
export type GameScheduleSnapshot = Record<string, GameAssignment | null>;

export function gameScheduleSnapshot(entries: ReadySummaryEntry[]): GameScheduleSnapshot {
  return Object.fromEntries(entries.map((entry) => [entry.team.id, entry.gameAssignment ?? null]));
}

export function assertGameScheduleSnapshot(
  expected: GameScheduleSnapshot | undefined,
  schedule: GameSchedule,
  teamIds: string[],
): void {
  if (expected && (Object.keys(expected).length !== teamIds.length || teamIds.some((id) =>
    !Object.prototype.hasOwnProperty.call(expected, id) || expected[id] !== (schedule[id] ?? null)))) {
    throw new Error("The game schedule changed; refresh and try again.");
  }
}

/** Replace a team's assignment, keeping member matchups reciprocal. */
export function assignGame(
  schedule: GameSchedule,
  teamIds: string[],
  teamId: string,
  assignment: GameAssignment | null,
): { schedule: GameSchedule; changedTeamIds: string[] } {
  if (!teamIds.includes(teamId)) throw new Error("That team no longer exists.");
  if (assignment && assignment !== "BYE" && assignment !== "CPU") {
    if (assignment === teamId || !teamIds.includes(assignment)) {
      throw new Error("Choose a different registered team as the opponent.");
    }
    const opponentGame = schedule[assignment];
    if (opponentGame && opponentGame !== "BYE" && opponentGame !== "CPU" && opponentGame !== teamId) {
      throw new Error("That opponent is already assigned to another member.");
    }
  }

  const next = { ...schedule };
  const changed = new Set<string>();
  const put = (id: string, value: GameAssignment | null) => {
    if ((next[id] ?? null) === value) return;
    changed.add(id);
    if (value === null) delete next[id];
    else next[id] = value;
  };
  const old = next[teamId];
  if (old && old !== "BYE" && old !== "CPU" && old !== assignment && next[old] === teamId) {
    put(old, null);
  }
  put(teamId, assignment);
  if (assignment && assignment !== "BYE" && assignment !== "CPU") put(assignment, teamId);
  return { schedule: next, changedTeamIds: [...changed] };
}

export function isCompleteGameSchedule(entries: ReadySummaryEntry[]): boolean {
  if (entries.length === 0) return false;
  const byId = new Map(entries.map((entry) => [entry.team.id, entry]));
  return entries.every((entry) => {
    const game = entry.gameAssignment;
    if (!game) return false;
    if (game === "BYE" || game === "CPU") return true;
    return game !== entry.team.id && byId.get(game)?.gameAssignment === entry.team.id;
  });
}

export function earlyAdvanceTime(
  entries: ReadySummaryEntry[],
  startedAt?: string,
  scheduleUpdatedAt?: string,
): string | undefined {
  if (!startedAt || !isCompleteGameSchedule(entries)) return undefined;
  const start = Date.parse(startedAt);
  if (!Number.isFinite(start)) return undefined;
  if (entries.some((entry) => entry.gameAssignment !== "BYE" && entry.status !== "READY")) {
    return undefined;
  }
  const changes = [scheduleUpdatedAt, ...entries.filter((entry) => entry.gameAssignment !== "BYE")
    .map((entry) => entry.updatedAt)]
    .filter((value): value is string => Boolean(value))
    .map(Date.parse)
    .filter(Number.isFinite);
  return new Date(Math.max(start + 24 * MS_PER_HOUR, ...changes)).toISOString();
}

export function gameAssignmentLabel(entry: ReadySummaryEntry, entries: ReadySummaryEntry[]): string {
  const game = entry.gameAssignment;
  if (!game) return "Not set";
  if (game === "BYE") return "Bye";
  if (game === "CPU") return "CPU";
  return `vs ${entries.find((candidate) => candidate.team.id === game)?.team.name ?? "unknown team"}`;
}

export function buildGameAwareSummary(
  week: WeekState,
  entries: ReadySummaryEntry[],
  config: LeagueConfig,
): ReadySummary {
  const complete = week.isGameWeek && isCompleteGameSchedule(entries);
  const relevant = week.isGameWeek ? entries.filter((entry) => entry.gameAssignment !== "BYE") : entries;
  const readyCount = relevant.filter((entry) => entry.status === "READY").length;
  const totalCount = relevant.length;
  const requiredCount = complete ? totalCount : (config.advanceThreshold ?? totalCount);
  const earlyAdvanceAt =
    week.isGameWeek && !week.overridePaused && !week.overrideDeadlineSet
      ? earlyAdvanceTime(entries, week.advancedAt, week.gameScheduleUpdatedAt)
      : undefined;
  const earlyMs = earlyAdvanceAt ? Date.parse(earlyAdvanceAt) : NaN;
  const deadlineMs = week.deadline ? Date.parse(week.deadline) : NaN;
  const deadline = week.overridePaused
    ? undefined
    : earlyAdvanceAt && (!Number.isFinite(deadlineMs) || earlyMs < deadlineMs)
      ? earlyAdvanceAt
      : week.deadline;
  return {
    dynastyId: week.dynastyId,
    weekNumber: week.weekNumber,
    weekName: week.weekName,
    isGameWeek: week.isGameWeek,
    originalDeadline: week.deadline,
    startedAt: week.advancedAt,
    gameScheduleUpdatedAt: week.gameScheduleUpdatedAt,
    earlyAdvanceAt,
    gameScheduleComplete: complete,
    deadline,
    phase: week.phase,
    entries,
    readyCount,
    totalCount,
    requiredCount,
    canAdvance: week.isGameWeek
      ? complete && readyCount === totalCount
      : totalCount > 0 && readyCount >= requiredCount,
  };
}
