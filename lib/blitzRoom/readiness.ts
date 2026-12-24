/**
 * Pre-script Data-Readiness Gate for The Chaos Blitz Room (DBM-38 Section 5.5).
 *
 * Runs after packet, scouting, bettingBoard, and agenda are built, and BEFORE any
 * script LLM call. Downgrades ONLY explicitly optional segments; holds otherwise.
 */

import type { EpisodeAgenda } from "./agenda";
import type { VinnyBettingBoard } from "./bettingBoard";
import type { BlitzScoutingPacket } from "./scouting";

export type ReadinessInputKey =
  | "schedule"
  | "standings"
  | "user_rosters"
  | "pvp_comparisons"
  | "last_week_results"
  | "player_stats"
  | "elo"
  | "betting_board";

export interface ReadinessMissingItem {
  segmentId: string;
  input: ReadinessInputKey;
  detail: string;
}

export interface ReadinessResult {
  status: "ready" | "downgraded" | "hold";
  missing: ReadinessMissingItem[];
  droppedSegmentIds: string[];
  checkedAt: string;
}

export interface EvaluateReadinessInput {
  agenda: EpisodeAgenda;
  scouting?: BlitzScoutingPacket;
  bettingBoard?: VinnyBettingBoard;
  scheduleCount: number;
  standingsCount: number;
  userTeamCount: number;
  lastWeekCompletedGames: number;
  playerStatsCount: number;
  eloCount: number;
  rosterFetchFailed?: boolean;
  nowIso?: string;
}

export function evaluateEpisodeReadiness(input: EvaluateReadinessInput): {
  readiness: ReadinessResult;
  effectiveAgenda: EpisodeAgenda;
} {
  const checkedAt = input.nowIso ?? new Date().toISOString();
  const missing: ReadinessMissingItem[] = [];
  const segmentMissingOptionalOnly = new Set<string>();
  const segmentMissingRequired = new Set<string>();

  const userProfiles = (input.scouting?.teams ?? []).filter((t) => t.isUserTeam);
  const missingUserRosters = userProfiles.filter((t) => !t.rosterAvailable).map((t) => t.team);
  const allUserRostersReady =
    !input.rosterFetchFailed &&
    input.userTeamCount > 0 &&
    userProfiles.length >= input.userTeamCount &&
    missingUserRosters.length === 0;

  const matchupById = new Map((input.scouting?.matchups ?? []).map((m) => [m.gameId, m]));

  for (const seg of input.agenda.segments) {
    const segIssues: ReadinessMissingItem[] = [];

    for (const reqInput of seg.requiredInputs) {
      if (reqInput === "schedule" && input.scheduleCount <= 0) {
        segIssues.push({ segmentId: seg.id, input: "schedule", detail: "Schedule data is empty." });
      } else if (reqInput === "standings" && input.standingsCount <= 0) {
        segIssues.push({ segmentId: seg.id, input: "standings", detail: "Standings data is empty." });
      } else if (reqInput === "betting_board" && !input.bettingBoard) {
        segIssues.push({ segmentId: seg.id, input: "betting_board", detail: "Vinny betting board is missing." });
      } else if (reqInput === "user_rosters" && !allUserRostersReady) {
        const detail = input.rosterFetchFailed
          ? "Dynasty API /v1/rosters fetch failed."
          : missingUserRosters.length > 0
            ? "Missing roster data for user teams: " + missingUserRosters.join(", ") + "."
            : "User team rosters are unavailable.";
        segIssues.push({ segmentId: seg.id, input: "user_rosters", detail });
      } else if (reqInput === "pvp_comparisons") {
        for (const mId of seg.requiredMatchupIds) {
          const m = matchupById.get(mId);
          const count = m?.comparisons.length ?? 0;
          if (count < 2) {
            segIssues.push({
              segmentId: seg.id,
              input: "pvp_comparisons",
              detail: "Matchup " + mId + " has only " + count + " two-sided comparisons (need at least 2).",
            });
          }
        }
      } else if (reqInput === "last_week_results" && input.lastWeekCompletedGames <= 0) {
        segIssues.push({
          segmentId: seg.id,
          input: "last_week_results",
          detail: "No completed last-week results found for recap segment.",
        });
      } else if (reqInput === "player_stats" && input.playerStatsCount <= 0) {
        segIssues.push({
          segmentId: seg.id,
          input: "player_stats",
          detail: "Player stats are unavailable.",
        });
      } else if (reqInput === "elo" && input.eloCount <= 0) {
        segIssues.push({
          segmentId: seg.id,
          input: "elo",
          detail: "Elo rankings are unavailable.",
        });
      }
    }

    if (segIssues.length > 0) {
      missing.push(...segIssues);
      if (seg.optional) {
        segmentMissingOptionalOnly.add(seg.id);
      } else {
        segmentMissingRequired.add(seg.id);
      }
    }
  }

  if (segmentMissingRequired.size > 0) {
    return {
      readiness: {
        status: "hold",
        missing,
        droppedSegmentIds: [],
        checkedAt,
      },
      effectiveAgenda: input.agenda,
    };
  }

  if (segmentMissingOptionalOnly.size > 0) {
    const droppedSegmentIds = Array.from(segmentMissingOptionalOnly);
    return {
      readiness: {
        status: "downgraded",
        missing,
        droppedSegmentIds,
        checkedAt,
      },
      effectiveAgenda: {
        ...input.agenda,
        segments: input.agenda.segments.filter((s) => !segmentMissingOptionalOnly.has(s.id)),
      },
    };
  }

  return {
    readiness: {
      status: "ready",
      missing: [],
      droppedSegmentIds: [],
      checkedAt,
    },
    effectiveAgenda: input.agenda,
  };
}
