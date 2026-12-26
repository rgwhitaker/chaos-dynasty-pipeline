import type { Game } from "cfb27-dynasty";
import { isSyncAccount } from "@/lib/website/dashboardHelpers";
import type {
  PickemCoachInfo,
  SurvivorBoardMember,
  SurvivorPickResultStatus,
  SurvivorPickRow,
  SurvivorTeamUsage,
} from "./types";

export interface ValidateSurvivorPickInput {
  discordUserId: string;
  weekIndex: number;
  pickedTeamKey: number;
  priorPicks: SurvivorPickRow[];
  maxStrikes: number;
  allowTeamReuse: boolean;
  gamePlayed: boolean;
  weekLocked: boolean;
}

export type ValidateSurvivorPickResult =
  | { ok: true }
  | { ok: false; error: string };

export function validateSurvivorPick(
  input: ValidateSurvivorPickInput,
): ValidateSurvivorPickResult {
  if (input.weekLocked || input.gamePlayed) {
    return { ok: false, error: "Survivor picks are locked for this week." };
  }

  const userPicks = input.priorPicks.filter(
    (p) => p.discordUserId === input.discordUserId && p.weekIndex !== input.weekIndex,
  );

  const priorStrikes = userPicks.reduce((sum, p) => sum + p.strikesAdded, 0);
  if (priorStrikes >= input.maxStrikes) {
    return {
      ok: false,
      error: "You have been eliminated from the Survivor pool for this season.",
    };
  }

  if (!input.allowTeamReuse) {
    const reused = userPicks.find(
      (p) => p.pickedTeamKey === input.pickedTeamKey && p.resultStatus !== "void",
    );
    if (reused) {
      return {
        ok: false,
        error: `You already used ${reused.pickedTeamName} in ${reused.weekLabel}. Each team can only be picked once per season.`,
      };
    }
  }

  return { ok: true };
}

export function scoreSurvivorPickAgainstGame(
  game: Pick<Game, "played" | "home" | "away">,
  pickedTeamKey: number,
): { resultStatus: SurvivorPickResultStatus; strikesAdded: number } {
  if (!game.played) {
    return { resultStatus: "pending", strikesAdded: 0 };
  }
  const homeScore = game.home.score;
  const awayScore = game.away.score;
  if (homeScore === awayScore) {
    return { resultStatus: "void", strikesAdded: 0 };
  }
  const winnerKey = homeScore > awayScore ? game.home.team_key : game.away.team_key;
  if (winnerKey === pickedTeamKey) {
    return { resultStatus: "survived", strikesAdded: 0 };
  }
  return { resultStatus: "eliminated", strikesAdded: 1 };
}

export interface ComputeSurvivorBoardInput {
  coaches: PickemCoachInfo[];
  allPicks: SurvivorPickRow[];
  maxStrikes: number;
  currentWeekIndex: number;
  currentWeekLocked: boolean;
  viewerDiscordUserId: string | null;
}

export function computeSurvivorBoard(input: ComputeSurvivorBoardInput): SurvivorBoardMember[] {
  const humanCoaches = input.coaches.filter((c) => !isSyncAccount(c.gamertag));
  const picksByUser = new Map<string, SurvivorPickRow[]>();

  for (const pick of input.allPicks) {
    const list = picksByUser.get(pick.discordUserId) ?? [];
    list.push(pick);
    picksByUser.set(pick.discordUserId, list);
  }

  const members: SurvivorBoardMember[] = humanCoaches.map((coach) => {
    const userPicks = coach.discordUserId ? [...(picksByUser.get(coach.discordUserId) ?? [])] : [];
    userPicks.sort((a, b) => a.weekIndex - b.weekIndex);

    let strikes = 0;
    let eliminatedWeekIndex: number | null = null;
    let eliminatedWeekLabel: string | null = null;
    let survivedWeeks = 0;

    const usedTeams: SurvivorTeamUsage[] = [];
    let currentWeekPick: SurvivorBoardMember["currentWeekPick"] = null;

    for (const p of userPicks) {
      strikes += p.strikesAdded;
      if (p.resultStatus === "survived") {
        survivedWeeks += 1;
      }
      if (strikes >= input.maxStrikes && eliminatedWeekIndex === null) {
        eliminatedWeekIndex = p.weekIndex;
        eliminatedWeekLabel = p.weekLabel;
      }

      const isCurrentWeek = p.weekIndex === input.currentWeekIndex;
      const isOwnPick =
        input.viewerDiscordUserId !== null && p.discordUserId === input.viewerDiscordUserId;
      const shouldHide = isCurrentWeek && !input.currentWeekLocked && !isOwnPick;

      if (isCurrentWeek) {
        currentWeekPick = {
          gameKey: p.gameKey,
          pickedTeamKey: shouldHide ? 0 : p.pickedTeamKey,
          pickedTeamName: shouldHide ? "Locked in" : p.pickedTeamName,
          opponentTeamName: shouldHide ? "" : p.opponentTeamName,
          resultStatus: p.resultStatus,
          hidden: shouldHide,
        };
      }

      if (!shouldHide) {
        usedTeams.push({
          weekIndex: p.weekIndex,
          weekLabel: p.weekLabel,
          teamKey: p.pickedTeamKey,
          teamName: p.pickedTeamName,
          opponentTeamName: p.opponentTeamName,
          resultStatus: p.resultStatus,
          strikesAdded: p.strikesAdded,
        });
      }
    }

    return {
      discordUserId: coach.discordUserId,
      coachDisplayName: coach.displayName,
      coachTeamKey: coach.teamKey,
      coachTeamName: coach.teamName,
      logoSlug: coach.logoSlug,
      strikes,
      maxStrikes: input.maxStrikes,
      alive: strikes < input.maxStrikes,
      eliminatedWeekIndex,
      eliminatedWeekLabel,
      survivedWeeks,
      usedTeams,
      currentWeekPick,
    };
  });

  members.sort((a, b) => {
    if (a.alive !== b.alive) return a.alive ? -1 : 1;
    if (a.strikes !== b.strikes) return a.strikes - b.strikes;
    if (b.survivedWeeks !== a.survivedWeeks) return b.survivedWeeks - a.survivedWeeks;
    return a.coachDisplayName.localeCompare(b.coachDisplayName);
  });

  return members;
}
