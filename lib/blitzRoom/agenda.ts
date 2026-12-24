/**
 * Phase-Aware Deterministic Episode Agenda Planner for The Chaos Blitz Room (DBM-38).
 *
 * Builds an EpisodeAgenda for the exact season moment before any script LLM call.
 * Covers all 7 moments:
 * - week0_kickoff
 * - week1_everyone_back
 * - midseason
 * - conference_championship
 * - army_navy_week
 * - bowl_cfp_postseason
 * - offseason_or_pilot
 */

import type { SeasonPhase } from "@/lib/season/types";
import type { ReadinessInputKey } from "./readiness";
import type { BlitzScoutingPacket, MatchupScoutingPacket } from "./scouting";
import type { BlitzSegment, BlitzSpeaker } from "./types";

export type EpisodeMoment =
  | "week0_kickoff"
  | "week1_everyone_back"
  | "midseason"
  | "conference_championship"
  | "army_navy_week"
  | "bowl_cfp_postseason"
  | "offseason_or_pilot";

export type AgendaTopic =
  | "cold_open"
  | "week_slate"
  | "qb_room_roll_call"
  | "results_recap"
  | "box_score_spotlight"
  | "elo_standings_movers"
  | "playoff_race"
  | "pvp_matchup_scout"
  | "lookahead_scout"
  | "user_vs_cpu_spotlight"
  | "title_stakes"
  | "tiebreakers"
  | "awards_heisman"
  | "cfp_bracket_preview"
  | "postseason_survival"
  | "offseason_wrap"
  | "vinny_board"
  | "close";

export const VALID_AGENDA_TOPICS: ReadonlySet<AgendaTopic> = new Set<AgendaTopic>([
  "cold_open",
  "week_slate",
  "qb_room_roll_call",
  "results_recap",
  "box_score_spotlight",
  "elo_standings_movers",
  "playoff_race",
  "pvp_matchup_scout",
  "lookahead_scout",
  "user_vs_cpu_spotlight",
  "title_stakes",
  "tiebreakers",
  "awards_heisman",
  "cfp_bracket_preview",
  "postseason_survival",
  "offseason_wrap",
  "vinny_board",
  "close",
]);

export interface AgendaSegment {
  id: string;
  segment: BlitzSegment;
  topic: AgendaTopic;
  lead: BlitzSpeaker;
  brief: string;
  requiredMatchupIds: string[];
  requiredComparisonIds: string[];
  requiredInputs: ReadinessInputKey[];
  devLookup: boolean;
  optional: boolean;
}

export interface EpisodeAgenda {
  version: 1;
  moment: EpisodeMoment;
  phase: SeasonPhase;
  weekIndex: number;
  weekLabel: string;
  segments: AgendaSegment[];
  source: "template" | "template_refined";
}

export interface ScheduleGameRef {
  weekIndex: number;
  homeTeam: string;
  awayTeam: string;
  bowlName?: string | null;
}

function isArmyNavyGame(g: ScheduleGameRef): boolean {
  const a = g.homeTeam.toLowerCase();
  const b = g.awayTeam.toLowerCase();
  return (a.includes("army") && b.includes("navy")) || (a.includes("navy") && b.includes("army"));
}

export function resolveEpisodeMoment(input: {
  phase: SeasonPhase;
  weekIndex: number;
  isPilot: boolean;
  schedule: readonly ScheduleGameRef[];
}): EpisodeMoment {
  if (input.isPilot || input.phase === "preseason" || input.phase === "offseason") {
    return "offseason_or_pilot";
  }
  if (input.weekIndex === 1) return "week0_kickoff";
  if (input.weekIndex === 2) return "week1_everyone_back";
  if (input.phase === "conference_championship") return "conference_championship";
  if (input.phase === "bowl_cfp") return "bowl_cfp_postseason";

  if (input.phase === "regular") {
    const thisWeekGames = input.schedule.filter((g) => g.weekIndex === input.weekIndex);
    if (thisWeekGames.some(isArmyNavyGame)) return "army_navy_week";
    if (input.weekIndex === 15) return "army_navy_week";
    return "midseason";
  }

  return "midseason";
}

function topComparisonIds(matchup: MatchupScoutingPacket | undefined, limit = 4): string[] {
  if (!matchup) return [];
  return matchup.comparisons.slice(0, limit).map((c) => c.id);
}

function matchupLabel(m: MatchupScoutingPacket): string {
  const away = m.away.coach ? m.away.coach + " (" + m.away.team + ")" : m.away.team;
  const home = m.home.coach ? m.home.coach + " (" + m.home.team + ")" : m.home.team;
  return away + " at " + home + " (" + m.weekLabel + ")";
}

export interface BuildEpisodeAgendaInput {
  phase: SeasonPhase;
  weekIndex: number;
  weekLabel: string;
  isPilot: boolean;
  schedule: readonly ScheduleGameRef[];
  scouting?: BlitzScoutingPacket;
  hasCompletedLastWeekGames?: boolean;
}

export function buildEpisodeAgenda(input: BuildEpisodeAgendaInput): EpisodeAgenda {
  const moment = resolveEpisodeMoment({
    phase: input.phase,
    weekIndex: input.weekIndex,
    isPilot: input.isPilot,
    schedule: input.schedule,
  });

  const allMatchups = input.scouting?.matchups ?? [];
  const currentPvp = allMatchups.filter((m) => !m.isLookahead && m.kind === "user_vs_user");
  const currentCpu = allMatchups.filter((m) => !m.isLookahead && m.kind === "user_vs_cpu");
  const lookaheads = allMatchups.filter((m) => m.isLookahead && m.kind === "user_vs_user");

  const segments: AgendaSegment[] = [];
  let seq = 1;
  const add = (seg: Omit<AgendaSegment, "id">) => {
    segments.push({ id: "s" + seq, ...seg });
    seq += 1;
  };

  const vinnyBrief =
    "Vinny Castellano leads with PvP matchup headline odds first (spread, moneyline, and dynamic Over/Under totals for current and lookahead user-vs-user games, plus team totals and player props when real stats exist), then National Title and real-conference futures, Win Totals, Make/Miss CFP, Lock of the Week, Fade, and one benign celebrity anecdote.";

  if (moment === "week0_kickoff") {
    add({
      segment: "cold_open",
      topic: "cold_open",
      lead: "moe",
      brief: "Week 0 kickoff appetizer: name who plays in Week 0 and who is on bye waiting for Week 1.",
      requiredMatchupIds: [],
      requiredComparisonIds: [],
      requiredInputs: ["schedule", "standings"],
      devLookup: false,
      optional: false,
    });
    add({
      segment: "rounds",
      topic: "qb_room_roll_call",
      lead: "ice",
      brief: "QB room roll call across the 7 user teams using real QB1 throw power and mobility bands from the scouting packet.",
      requiredMatchupIds: [],
      requiredComparisonIds: [],
      requiredInputs: ["user_rosters"],
      devLookup: true,
      optional: false,
    });
    if (lookaheads[0]) {
      add({
        segment: "rounds",
        topic: "lookahead_scout",
        lead: "moe",
        brief: "Marquee early PvP lookahead scout for " + matchupLabel(lookaheads[0]) + " with two-sided speed and trench unit comparisons.",
        requiredMatchupIds: [lookaheads[0].gameId],
        requiredComparisonIds: topComparisonIds(lookaheads[0]),
        requiredInputs: ["user_rosters", "pvp_comparisons"],
        devLookup: true,
        optional: false,
      });
    }
    if (currentCpu[0]) {
      add({
        segment: "rounds",
        topic: "user_vs_cpu_spotlight",
        lead: "ice",
        brief: "Week 0 game spotlight for " + matchupLabel(currentCpu[0]) + ". Describe user roster only when the CPU opponent has no roster data.",
        requiredMatchupIds: [currentCpu[0].gameId],
        requiredComparisonIds: [],
        requiredInputs: ["schedule", "user_rosters"],
        devLookup: false,
        optional: false,
      });
    }
    if (lookaheads[1]) {
      add({
        segment: "rounds",
        topic: "lookahead_scout",
        lead: "ice",
        brief: "Optional second PvP lookahead scout for " + matchupLabel(lookaheads[1]) + " with named speed matchups on both sides.",
        requiredMatchupIds: [lookaheads[1].gameId],
        requiredComparisonIds: topComparisonIds(lookaheads[1]),
        requiredInputs: ["user_rosters", "pvp_comparisons"],
        devLookup: true,
        optional: true,
      });
    }
    add({
      segment: "vinny",
      topic: "vinny_board",
      lead: "vinny",
      brief: vinnyBrief,
      requiredMatchupIds: lookaheads.slice(0, 2).map((m) => m.gameId),
      requiredComparisonIds: [],
      requiredInputs: ["betting_board", "standings"],
      devLookup: false,
      optional: false,
    });
    add({
      segment: "close",
      topic: "close",
      lead: "moe",
      brief: "Tight close pointing ahead to Week 1 when all 7 coaches take the field.",
      requiredMatchupIds: [],
      requiredComparisonIds: [],
      requiredInputs: [],
      devLookup: false,
      optional: false,
    });
  } else if (moment === "week1_everyone_back") {
    add({
      segment: "cold_open",
      topic: "cold_open",
      lead: "moe",
      brief: "Week 1 everyone is back: full 7-coach slate opens and Week 0 results recap if played.",
      requiredMatchupIds: [],
      requiredComparisonIds: [],
      requiredInputs: ["schedule", "standings"],
      devLookup: false,
      optional: false,
    });
    add({
      segment: "rounds",
      topic: "week_slate",
      lead: "ice",
      brief: "Walk through the Week 1 slate across all 7 user teams at team level for CPU opponents without rosters.",
      requiredMatchupIds: currentCpu.slice(0, 3).map((m) => m.gameId),
      requiredComparisonIds: [],
      requiredInputs: ["schedule", "user_rosters"],
      devLookup: false,
      optional: false,
    });
    const scoutTarget = currentPvp[0] ?? lookaheads[0];
    if (scoutTarget) {
      add({
        segment: "rounds",
        topic: currentPvp[0] ? "pvp_matchup_scout" : "lookahead_scout",
        lead: "moe",
        brief: "Two-sided PvP scout for " + matchupLabel(scoutTarget) + " leading with speed verdicts and trench needle movers.",
        requiredMatchupIds: [scoutTarget.gameId],
        requiredComparisonIds: topComparisonIds(scoutTarget),
        requiredInputs: ["user_rosters", "pvp_comparisons"],
        devLookup: true,
        optional: false,
      });
    }
    add({
      segment: "vinny",
      topic: "vinny_board",
      lead: "vinny",
      brief: vinnyBrief,
      requiredMatchupIds: [...currentPvp, ...lookaheads].slice(0, 2).map((m) => m.gameId),
      requiredComparisonIds: [],
      requiredInputs: ["betting_board", "standings"],
      devLookup: false,
      optional: false,
    });
    add({
      segment: "close",
      topic: "close",
      lead: "moe",
      brief: "Quick sign off setting up the first full weekend of league action.",
      requiredMatchupIds: [],
      requiredComparisonIds: [],
      requiredInputs: [],
      devLookup: false,
      optional: false,
    });
  } else if (moment === "conference_championship") {
    add({
      segment: "cold_open",
      topic: "cold_open",
      lead: "moe",
      brief: "Conference Championship Week open: title games, championship stakes, and CFP bids on the line.",
      requiredMatchupIds: [],
      requiredComparisonIds: [],
      requiredInputs: ["schedule", "standings"],
      devLookup: false,
      optional: false,
    });
    add({
      segment: "rounds",
      topic: "title_stakes",
      lead: "ice",
      brief: "Conference title matchups, tiebreaker paths from conference_record, and CFP implications.",
      requiredMatchupIds: [],
      requiredComparisonIds: [],
      requiredInputs: ["standings", "elo"],
      devLookup: false,
      optional: false,
    });
    if (currentPvp[0]) {
      add({
        segment: "rounds",
        topic: "pvp_matchup_scout",
        lead: "moe",
        brief: "Championship PvP scout for " + matchupLabel(currentPvp[0]) + " with two-sided speed and trench comparisons.",
        requiredMatchupIds: [currentPvp[0].gameId],
        requiredComparisonIds: topComparisonIds(currentPvp[0]),
        requiredInputs: ["user_rosters", "pvp_comparisons"],
        devLookup: true,
        optional: false,
      });
    }
    add({
      segment: "vinny",
      topic: "vinny_board",
      lead: "vinny",
      brief: vinnyBrief,
      requiredMatchupIds: currentPvp.map((m) => m.gameId),
      requiredComparisonIds: [],
      requiredInputs: ["betting_board", "standings"],
      devLookup: false,
      optional: false,
    });
    add({
      segment: "close",
      topic: "close",
      lead: "moe",
      brief: "Sign off heading into Selection Sunday and postseason play.",
      requiredMatchupIds: [],
      requiredComparisonIds: [],
      requiredInputs: [],
      devLookup: false,
      optional: false,
    });
  } else if (moment === "army_navy_week") {
    add({
      segment: "cold_open",
      topic: "cold_open",
      lead: "moe",
      brief: "Army-Navy Week transition framing between regular season finales and the postseason.",
      requiredMatchupIds: [],
      requiredComparisonIds: [],
      requiredInputs: ["schedule", "standings"],
      devLookup: false,
      optional: false,
    });
    add({
      segment: "rounds",
      topic: "awards_heisman",
      lead: "ice",
      brief: "Heisman and awards watch plus Elo and standings recap heading into bowl season.",
      requiredMatchupIds: [],
      requiredComparisonIds: [],
      requiredInputs: ["standings", "elo"],
      devLookup: true,
      optional: false,
    });
    add({
      segment: "rounds",
      topic: "cfp_bracket_preview",
      lead: "moe",
      brief: "CFP bracket preview and remaining user playoff stakes.",
      requiredMatchupIds: [],
      requiredComparisonIds: [],
      requiredInputs: ["standings", "elo"],
      devLookup: false,
      optional: false,
    });
    add({
      segment: "vinny",
      topic: "vinny_board",
      lead: "vinny",
      brief: vinnyBrief,
      requiredMatchupIds: [],
      requiredComparisonIds: [],
      requiredInputs: ["betting_board", "standings"],
      devLookup: false,
      optional: false,
    });
    add({
      segment: "close",
      topic: "close",
      lead: "moe",
      brief: "Sign off pointing straight to Bowl and CFP kickoff.",
      requiredMatchupIds: [],
      requiredComparisonIds: [],
      requiredInputs: [],
      devLookup: false,
      optional: false,
    });
  } else if (moment === "bowl_cfp_postseason") {
    add({
      segment: "cold_open",
      topic: "cold_open",
      lead: "moe",
      brief: "Postseason open: bracket and bowl matchups with win-or-go-home survival stakes.",
      requiredMatchupIds: [],
      requiredComparisonIds: [],
      requiredInputs: ["schedule", "standings"],
      devLookup: false,
      optional: false,
    });
    add({
      segment: "rounds",
      topic: "postseason_survival",
      lead: "ice",
      brief: "Postseason survival check for every user team still alive plus last round results.",
      requiredMatchupIds: [],
      requiredComparisonIds: [],
      requiredInputs: ["standings", "elo"],
      devLookup: false,
      optional: false,
    });
    if (currentPvp[0]) {
      add({
        segment: "rounds",
        topic: "pvp_matchup_scout",
        lead: "moe",
        brief: "Postseason PvP scout for " + matchupLabel(currentPvp[0]) + " with named speed and trench comparisons.",
        requiredMatchupIds: [currentPvp[0].gameId],
        requiredComparisonIds: topComparisonIds(currentPvp[0]),
        requiredInputs: ["user_rosters", "pvp_comparisons"],
        devLookup: true,
        optional: false,
      });
    }
    add({
      segment: "vinny",
      topic: "vinny_board",
      lead: "vinny",
      brief: vinnyBrief,
      requiredMatchupIds: currentPvp.map((m) => m.gameId),
      requiredComparisonIds: [],
      requiredInputs: ["betting_board", "standings"],
      devLookup: false,
      optional: false,
    });
    add({
      segment: "close",
      topic: "close",
      lead: "moe",
      brief: "Postseason sign off looking ahead to the next round.",
      requiredMatchupIds: [],
      requiredComparisonIds: [],
      requiredInputs: [],
      devLookup: false,
      optional: false,
    });
  } else if (moment === "offseason_or_pilot") {
    add({
      segment: "intro",
      topic: "cold_open",
      lead: "moe",
      brief: "Preseason pilot or offseason wrap introducing the crew, roster storylines, and season outlook.",
      requiredMatchupIds: [],
      requiredComparisonIds: [],
      requiredInputs: ["schedule", "standings"],
      devLookup: false,
      optional: false,
    });
    add({
      segment: "rounds",
      topic: "offseason_wrap",
      lead: "ice",
      brief: "Roster turnover, recruiting notes, and QB room highlights across the 7 user programs.",
      requiredMatchupIds: [],
      requiredComparisonIds: [],
      requiredInputs: ["user_rosters"],
      devLookup: false,
      optional: false,
    });
    if (lookaheads[0]) {
      add({
        segment: "rounds",
        topic: "lookahead_scout",
        lead: "moe",
        brief: "Early marquee PvP lookahead scout for " + matchupLabel(lookaheads[0]) + " with named speed matchups.",
        requiredMatchupIds: [lookaheads[0].gameId],
        requiredComparisonIds: topComparisonIds(lookaheads[0]),
        requiredInputs: ["user_rosters", "pvp_comparisons"],
        devLookup: true,
        optional: true,
      });
    }
    add({
      segment: "vinny",
      topic: "vinny_board",
      lead: "vinny",
      brief: vinnyBrief,
      requiredMatchupIds: lookaheads.slice(0, 2).map((m) => m.gameId),
      requiredComparisonIds: [],
      requiredInputs: ["betting_board", "standings"],
      devLookup: false,
      optional: false,
    });
    add({
      segment: "close",
      topic: "close",
      lead: "moe",
      brief: "Close setting up the upcoming season kickoff.",
      requiredMatchupIds: [],
      requiredComparisonIds: [],
      requiredInputs: [],
      devLookup: false,
      optional: false,
    });
  } else {
    /* midseason (Week 3+) */
    add({
      segment: "cold_open",
      topic: "cold_open",
      lead: "moe",
      brief: input.weekLabel + " cold open reacting to the biggest swing from last week.",
      requiredMatchupIds: [],
      requiredComparisonIds: [],
      requiredInputs: ["schedule", "standings"],
      devLookup: false,
      optional: false,
    });
    add({
      segment: "rounds",
      topic: "results_recap",
      lead: "ice",
      brief: "Last week results recap, box score spotlights, and Elo plus standings movers.",
      requiredMatchupIds: [],
      requiredComparisonIds: [],
      requiredInputs: input.hasCompletedLastWeekGames ? ["last_week_results", "elo"] : ["standings", "elo"],
      devLookup: false,
      optional: false,
    });
    add({
      segment: "rounds",
      topic: "playoff_race",
      lead: "ice",
      brief: "Midseason playoff race and conference standings pressure check.",
      requiredMatchupIds: [],
      requiredComparisonIds: [],
      requiredInputs: ["standings", "elo"],
      devLookup: false,
      optional: true,
    });
    if (currentPvp[0]) {
      add({
        segment: "rounds",
        topic: "pvp_matchup_scout",
        lead: "moe",
        brief: "Current week PvP scout for " + matchupLabel(currentPvp[0]) + " with two-sided speed verdicts and usage stats.",
        requiredMatchupIds: [currentPvp[0].gameId],
        requiredComparisonIds: topComparisonIds(currentPvp[0]),
        requiredInputs: ["user_rosters", "pvp_comparisons"],
        devLookup: true,
        optional: false,
      });
    }
    if (lookaheads[0]) {
      add({
        segment: "rounds",
        topic: "lookahead_scout",
        lead: "ice",
        brief: "Upcoming PvP lookahead scout for " + matchupLabel(lookaheads[0]) + ".",
        requiredMatchupIds: [lookaheads[0].gameId],
        requiredComparisonIds: topComparisonIds(lookaheads[0]),
        requiredInputs: ["user_rosters", "pvp_comparisons"],
        devLookup: true,
        optional: true,
      });
    }
    add({
      segment: "vinny",
      topic: "vinny_board",
      lead: "vinny",
      brief: "Vinny graded receipts first, then " + vinnyBrief,
      requiredMatchupIds: [...currentPvp, ...lookaheads].slice(0, 2).map((m) => m.gameId),
      requiredComparisonIds: [],
      requiredInputs: ["betting_board", "standings"],
      devLookup: false,
      optional: false,
    });
    add({
      segment: "close",
      topic: "close",
      lead: "moe",
      brief: "Tight sign off looking ahead to next week.",
      requiredMatchupIds: [],
      requiredComparisonIds: [],
      requiredInputs: [],
      devLookup: false,
      optional: false,
    });
  }

  return {
    version: 1,
    moment,
    phase: input.phase,
    weekIndex: input.weekIndex,
    weekLabel: input.weekLabel,
    segments,
    source: "template",
  };
}

export interface AgendaValidationResult {
  valid: boolean;
  errors: string[];
}

export function validateEpisodeAgenda(
  candidate: EpisodeAgenda,
  baseline?: EpisodeAgenda,
): AgendaValidationResult {
  const errors: string[] = [];
  if (candidate.segments.length === 0) {
    errors.push("Agenda must contain at least one segment.");
  }

  const seenIds = new Set<string>();
  let hasOpen = false;
  let hasVinny = false;
  let hasClose = false;

  for (const seg of candidate.segments) {
    if (seenIds.has(seg.id)) {
      errors.push("Duplicate agenda segment id: " + seg.id);
    }
    seenIds.add(seg.id);

    if (!VALID_AGENDA_TOPICS.has(seg.topic)) {
      errors.push("Unknown agenda topic: " + String(seg.topic));
    }
    if (seg.segment === "cold_open" || seg.segment === "intro" || seg.topic === "cold_open") {
      hasOpen = true;
    }
    if (seg.segment === "vinny" || seg.topic === "vinny_board") {
      hasVinny = true;
    }
    if (seg.segment === "close" || seg.topic === "close") {
      hasClose = true;
    }
  }

  if (!hasOpen) errors.push("Agenda is missing a cold open or intro segment.");
  if (!hasVinny) errors.push("Agenda is missing a Vinny board segment.");
  if (!hasClose) errors.push("Agenda is missing a close segment.");

  if (baseline) {
    for (const req of baseline.segments.filter((s) => !s.optional)) {
      if (!seenIds.has(req.id)) {
        errors.push("Required non-optional segment was dropped: " + req.id + " (" + req.topic + ")");
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}
