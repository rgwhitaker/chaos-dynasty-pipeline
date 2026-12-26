export type PickemWeekStatus = "open" | "locked" | "scored";
export type PickemGameCategory = "pvp" | "member_vs_ranked" | "top25" | "member_game";
export type PickemPickSide = "home" | "away";
export type PickemPickMode = "straight" | "ats";
export type PickemPickResultStatus = "pending" | "win" | "loss" | "push";
export type SurvivorPickResultStatus = "pending" | "survived" | "eliminated" | "void";

export interface PickemCoachInfo {
  discordUserId: string | null;
  memberUserId: number;
  teamKey: number;
  teamName: string;
  displayName: string;
  gamertag: string;
  logoSlug?: string;
}

export interface PickemWeekRow {
  id: string;
  dynastyId: string;
  leagueId: number;
  seasonYear: number;
  weekIndex: number;
  weekLabel: string;
  status: PickemWeekStatus;
  lockAt: string | null;
  tiebreakerGameKey: number | null;
  tiebreakerActualTotal: number | null;
  reminderMessageId: string | null;
  reminderPostedAt: string | null;
  resultsMessageId: string | null;
  resultsPostedAt: string | null;
  openedAt: string;
  scoredAt: string | null;
}

export interface PickemGameRow {
  id?: string;
  dynastyId: string;
  seasonYear: number;
  weekIndex: number;
  gameKey: number;
  sortOrder: number;
  category: PickemGameCategory;
  homeTeamKey: number;
  homeTeamName: string;
  homeCoachName: string | null;
  homeRank: number | null;
  awayTeamKey: number;
  awayTeamName: string;
  awayCoachName: string | null;
  awayRank: number | null;
  spreadHome: number | null;
  overUnder: number | null;
  isTiebreaker: boolean;
  isPlayed: boolean;
  homeScore: number | null;
  awayScore: number | null;
  winnerTeamKey: number | null;
  atsWinnerSide: "home" | "away" | "push" | null;
  commissionerOverride: boolean;
}

export interface PickemPickRow {
  id?: string;
  dynastyId: string;
  seasonYear: number;
  weekIndex: number;
  gameKey: number;
  discordUserId: string;
  coachDisplayName: string;
  coachTeamKey: number | null;
  pickedTeamKey: number;
  pickedSide: PickemPickSide;
  pickMode: PickemPickMode;
  resultStatus: PickemPickResultStatus;
  pointsAwarded: number;
  commissionerOverride: boolean;
  submittedAt: string;
  updatedAt: string;
}

export interface PickemTiebreakerRow {
  id?: string;
  dynastyId: string;
  seasonYear: number;
  weekIndex: number;
  discordUserId: string;
  coachDisplayName: string;
  predictedTotal: number;
  updatedAt: string;
}

export interface SurvivorSettingsRow {
  dynastyId: string;
  seasonYear: number;
  maxStrikes: number;
  allowTeamReuse: boolean;
  updatedByDiscordId: string | null;
  updatedAt: string;
}

export interface SurvivorPickRow {
  id?: string;
  dynastyId: string;
  seasonYear: number;
  weekIndex: number;
  weekLabel: string;
  discordUserId: string;
  coachDisplayName: string;
  coachTeamKey: number | null;
  gameKey: number;
  pickedTeamKey: number;
  pickedTeamName: string;
  opponentTeamName: string;
  resultStatus: SurvivorPickResultStatus;
  strikesAdded: number;
  commissionerOverride: boolean;
  submittedAt: string;
  updatedAt: string;
}

export interface WeeklyLeaderboardEntry {
  discordUserId: string;
  coachDisplayName: string;
  coachTeamKey: number | null;
  points: number;
  wins: number;
  losses: number;
  pushes: number;
  pending: number;
  picksCount: number;
  tiebreakerPrediction: number | null;
  tiebreakerDiff: number | null;
  rank: number;
  isWinner: boolean;
}

export interface SeasonLeaderboardEntry {
  discordUserId: string;
  coachDisplayName: string;
  coachTeamKey: number | null;
  totalPoints: number;
  wins: number;
  losses: number;
  pushes: number;
  winPct: number;
  weeklyWins: number;
  weeksPlayed: number;
  rank: number;
}

export interface SurvivorTeamUsage {
  weekIndex: number;
  weekLabel: string;
  teamKey: number;
  teamName: string;
  opponentTeamName: string;
  resultStatus: SurvivorPickResultStatus;
  strikesAdded: number;
}

export interface SurvivorBoardMember {
  discordUserId: string | null;
  coachDisplayName: string;
  coachTeamKey: number;
  coachTeamName: string;
  logoSlug?: string;
  strikes: number;
  maxStrikes: number;
  alive: boolean;
  eliminatedWeekIndex: number | null;
  eliminatedWeekLabel: string | null;
  survivedWeeks: number;
  usedTeams: SurvivorTeamUsage[];
  currentWeekPick: {
    gameKey: number;
    pickedTeamKey: number;
    pickedTeamName: string;
    opponentTeamName: string;
    resultStatus: SurvivorPickResultStatus;
    hidden: boolean;
  } | null;
}

export interface SurvivorSelectableTeam {
  gameKey: number;
  teamKey: number;
  teamName: string;
  teamRank: number | null;
  coachName: string | null;
  opponentTeamKey: number;
  opponentTeamName: string;
  opponentRank: number | null;
  opponentCoachName: string | null;
  isHome: boolean;
  spreadForTeam: number | null;
  isPlayed: boolean;
  alreadyUsed: boolean;
  logoSlug?: string;
}

export interface WeekLockState {
  locked: boolean;
  reason: "scored" | "manual_lock" | "deadline_passed" | "games_started" | "open";
  lockAtIso: string | null;
}
