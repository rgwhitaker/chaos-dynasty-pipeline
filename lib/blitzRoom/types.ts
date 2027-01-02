import type { EpisodeAgenda } from "./agenda";
import type { VinnyBettingBoard } from "./bettingBoard";
import type { BlitzPlayerInsights } from "./playerInsights";
import type { ReadinessResult } from "./readiness";
import type { BlitzScoutingPacket } from "./scouting";

export type BlitzSpeaker = "moe" | "ice" | "vinny" | "dev";

export type BlitzMode = "preseason_pilot" | "preseason" | "regular" | "postseason";

export type BlitzSegment = "intro" | "cold_open" | "rounds" | "vinny" | "close" | "disclosure";

export type BlitzEpisodeStatus =
  | "queued"
  | "claiming"
  | "generating"
  | "delivered"
  | "failed"
  | "skipped_no_tts"
  | "skipped_offseason"
  | "preview_ready"
  | "needs_commissioner_review";

export type BlitzTriggerSource = "week_advance" | "reconcile" | "commissioner_pilot";

export type BlitzPickResult = "win" | "loss" | "push" | "pending" | "void";

export type BlitzBoardKind = "pvp_lines" | "cpu_chalk" | "opening_futures";

export type TotalBasis = "team_scoring" | "league_average" | "ratings_and_speed" | "none";

export type BlitzXpostEventType =
  | "major_upset"
  | "close_loss_robbery"
  | "elo_surge"
  | "stat_dunk"
  | "blown_cover"
  | "receipt_pull"
  | "record_book_break";

export type BlitzXpostStatus =
  | "pending"
  | "claimed"
  | "posted"
  | "failed"
  | "suppressed_cap"
  | "suppressed_cooldown";

export interface BlitzCoachPacket {
  name: string;
  team: string;
  teamId: number;
  conference?: string | null;
  elo: number | null;
  eloRank: number | null;
  eloChange: number | null;
  apRank: number | null;
  ovr: number | null;
  offense: number | null;
  defense: number | null;
  record: string | null;
  conferenceRecord?: string | null;
  wins?: number | null;
  losses?: number | null;
}

export interface BlitzGameResult {
  gameKey: string;
  seasonYear: number;
  weekIndex: number;
  weekLabel: string;
  isPvp: boolean;
  homeTeam: string;
  awayTeam: string;
  homeCoach: string | null;
  awayCoach: string | null;
  homeScore: number;
  awayScore: number;
  homeRank: number | null;
  awayRank: number | null;
  bowlName: string | null;
  boxScoreNotes: string[];
}

export interface BlitzSwing {
  headline: string;
  coachName: string;
  teamName: string;
  eloChange: number | null;
  gameKey: string | null;
}

export interface BlitzPvpLine {
  gameId: string;
  homeTeamId: number;
  awayTeamId: number;
  homeTeamName: string;
  awayTeamName: string;
  homeCoachName: string | null;
  awayCoachName: string | null;
  spreadHome: number;
  spokenSpread: string;
  overUnder: number | null;
  totalBasis?: TotalBasis;
  moneylineHome?: string | null;
  moneylineAway?: string | null;
  pickedSide: "home" | "away";
  pickedTeamName: string;
  pickedOu: "over" | "under" | null;
  isBestBet: boolean;
  isLookahead: boolean;
  isCpuSpotlight: boolean;
  edgePoints: number;
  vinnyNote: string;
}

export interface BlitzCpuSpotlight {
  gameId: string;
  coachName: string;
  coachTeamName: string;
  cpuTeamName: string;
  cpuRank: number | null;
  ovrGap: number | null;
  line: BlitzPvpLine;
  reason: string;
}

export interface BlitzGradedPickSummary {
  matchup: string;
  spreadHome: number;
  overUnder: number | null;
  pickedSide: "home" | "away";
  pickedOu: "over" | "under" | null;
  finalScore: string;
  atsResult: BlitzPickResult;
  ouResult: BlitzPickResult;
  blownCoverBy: number | null;
  blownCoverOwner: string | null;
}

export interface BlitzOpeningFuture {
  coach: string;
  team: string;
  titleOddsLabel: string;
  seasonWinTotal: number;
}

export interface BlitzMemoryRecentEpisode {
  weekLabel: string;
  mode: BlitzMode;
  summaryBullets: string[];
  keyQuotes: Array<{ speaker: BlitzSpeaker; quote: string }>;
}

export interface BlitzMemoryNarrative {
  type: "running_joke" | "grudge" | "storyline";
  subjectCoach: string | null;
  subjectTeam: string | null;
  title: string;
  detail: string;
  originWeekLabel: string | null;
}

export interface BlitzMemoryHostTake {
  speaker: BlitzSpeaker;
  subjectCoach: string | null;
  stance: string;
  outcome: "open" | "vindicated" | "exposed" | "pushed";
  receiptNote: string | null;
  episodeWeekLabel: string;
}

export interface BlitzMemoryVinnyLedger {
  seasonRecord: { ats: string; ou: string };
  lockOfTheWeekHistory: Array<{ weekLabel: string; pick: string; result: string }>;
  recentBlownCovers: Array<{
    weekLabel: string;
    matchup: string;
    line: string;
    finalScore: string;
    missedBy: number;
    coach: string | null;
  }>;
}

export interface BlitzMemory {
  recentEpisodes: BlitzMemoryRecentEpisode[];
  narratives: BlitzMemoryNarrative[];
  hostTakes: BlitzMemoryHostTake[];
  vinnyLedger: BlitzMemoryVinnyLedger;
}

export interface BlitzEpisodePacket {
  mode: BlitzMode;
  seasonYear: number;
  weekIndex: number;
  weekLabel: string;
  previousWeekLabel: string | null;
  coaches: BlitzCoachPacket[];
  lastWeek: {
    completedGames: number;
    results: BlitzGameResult[];
    biggestSwing: BlitzSwing | null;
  };
  rounds: Array<{ topic: string; game: BlitzGameResult; receipts: string[] }>;
  vinny: {
    gradedPicks: BlitzGradedPickSummary[];
    seasonRecord: { ats: string; ou: string };
    upcomingPvp: BlitzPvpLine[];
    cpuSpotlight: BlitzCpuSpotlight | null;
    futures: BlitzOpeningFuture[] | null;
    boardKind: BlitzBoardKind;
  };
  h2h: Array<{
    teamA: string;
    teamB: string;
    meetings: Array<{ seasonYear: number; weekLabel: string; score: string }>;
  }>;
  recruiting: Array<{ fact: string }>;
  memory: BlitzMemory;
  /** Player spotlights, unit and speed matchups, and regular season usage. Omitted when no player data exists. */
  players?: BlitzPlayerInsights;
  /** Deterministic phase-aware episode agenda (DBM-38). */
  agenda?: EpisodeAgenda;
  /** Deep roster positional profiles and two-sided matchup comparisons (DBM-38). */
  scouting?: BlitzScoutingPacket;
  /** Structured Vinny Castellano betting board with PvP headline billing (DBM-38). */
  bettingBoard?: VinnyBettingBoard;
  /** Pre-script Data-Readiness Gate outcome (DBM-38). */
  readiness?: ReadinessResult;
  /** This week's featured Game of the Week, so the hosts can preview it. */
  gameOfTheWeek?: {
    gameKey: number;
    weekLabel: string;
    matchup: string;
    reason: string;
    homeTeam: string;
    awayTeam: string;
  };
  allowedNumbers: string[];
  allowedNames: string[];
}

export interface BlitzScriptTurn {
  speaker: BlitzSpeaker;
  text: string;
  pause_after_ms?: number;
  segment?: BlitzSegment;
  agendaSegmentId?: string;
  /** Detailed screenplay section, distinguishing deep dives, previews and individual bits. */
  sectionKey?: string;
}

export interface BlitzScript {
  title: string;
  summary: string;
  showNotes: string[];
  turns: BlitzScriptTurn[];
}

export interface QualityGateFailure {
  code: string;
  stage: "stage_a" | "stage_b";
  turnIndex?: number;
  speaker?: BlitzSpeaker;
  detail: string;
}

export interface QualityGateAttemptRecord {
  attempt: number;
  script: BlitzScript | null;
  stageAPassed: boolean;
  stageBPassed: boolean | null;
  failures: QualityGateFailure[];
}

export type BlitzHoldReason = "quality_gate" | "data_readiness" | "script_approval";

export interface QualityGateReport {
  passed: boolean;
  attempts: QualityGateAttemptRecord[];
  holdReason?: BlitzHoldReason;
  approvedBy?: string;
  approvedAt?: string;
  engine?: "v1" | "v2";
  v2RunLog?: Record<string, unknown>;
}

export interface BlitzEpisodeRow {
  id: string;
  dynastyId: string;
  leagueId: number | null;
  episodeKey: string;
  periodKey: string | null;
  seasonYear: number;
  stageIndex: number;
  weekIndex: number;
  episodeType: BlitzMode;
  episodeRevision: number;
  isDryRun: boolean;
  triggerSource: BlitzTriggerSource;
  previousWeekIndex: number | null;
  weekLabel: string;
  title: string | null;
  summary: string | null;
  showNotes: string | null;
  status: BlitzEpisodeStatus;
  qualityGateReport: QualityGateReport | null;
  scriptAttempts: number;
  memoryExtractedAt: string | null;
  packetJson: BlitzEpisodePacket | null;
  scriptJson: BlitzScript | null;
  transcriptText: string | null;
  durationSec: number | null;
  audioBytes: number | null;
  ttsProvider: string | null;
  storagePath: string | null;
  audioUrl: string | null;
  storageError: string | null;
  discordChannelId: string | null;
  discordMessageId: string | null;
  attempts: number;
  errorMessage: string | null;
  claimToken: string | null;
  leaseUntil: string | null;
  nextAttemptAt: string;
  deliveredAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BlitzPvpPickRow {
  id: string;
  episodeId: string;
  dynastyId: string;
  seasonYear: number;
  stageIndex: number;
  weekIndex: number;
  gameId: string;
  isLookahead: boolean;
  isCpuSpotlight: boolean;
  homeTeamId: number;
  awayTeamId: number;
  homeTeamName: string;
  awayTeamName: string;
  homeCoachName: string | null;
  awayCoachName: string | null;
  spreadHome: number;
  overUnder: number | null;
  pickedSide: "home" | "away";
  pickedOu: "over" | "under" | null;
  isBestBet: boolean;
  vinnyNote: string | null;
  homeScore: number | null;
  awayScore: number | null;
  atsResult: BlitzPickResult;
  ouResult: BlitzPickResult;
  blownCoverBy: number | null;
  gradedAt: string | null;
  createdAt: string;
}

export interface BlitzXpostRow {
  id: string;
  leagueId: number;
  seasonYear: number;
  stageIndex: number;
  weekIndex: number;
  dedupeKey: string;
  eventType: BlitzXpostEventType;
  eventFacts: Record<string, unknown>;
  personalityId: string | null;
  copyText: string | null;
  status: BlitzXpostStatus;
  attempts: number;
  claimToken: string | null;
  leaseUntil: string | null;
  discordChannelId: string | null;
  discordMessageId: string | null;
  lastError: string | null;
  postedAt: string | null;
  createdAt: string;
  updatedAt: string;
}
