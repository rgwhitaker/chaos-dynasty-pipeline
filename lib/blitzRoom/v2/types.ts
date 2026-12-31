import type { BlitzScript, BlitzSpeaker } from "../types";

export type BlitzScriptEngine = "v1" | "v2";
export type BlitzV2Mode = "showcase" | "week";
export type BitId =
  | "tape_room"
  | "receipts_desk"
  | "coach_on_the_clock"
  | "stat_or_fiction"
  | "mount_dynasty"
  | "revenge_meter"
  | "overrated_underrated"
  | "record_watch"
  | "hot_seat_cool_throne"
  | "mount_rushmore";

export type BlitzV2Topic =
  | "intro"
  | "pvp_deep_dive"
  | "pvp_preview"
  | "vinny"
  | "other"
  | "close"
  | "disclosure"
  | `bit:${BitId}`;

export interface CoachSummary {
  preferredName: string;
  team: string;
  teamKey: number;
  memberUserId: number;
  record: string | null;
  elo: number | null;
  eloRank: number | null;
  apRank: number | null;
}

export interface NormalizedTeamBox {
  team: string;
  abbrev: string;
  score: number;
  quarters: number[];
  rank: number | null;
  totalYards: number;
  yardsPerPlay: number;
  passYards: number;
  rushYards: number;
  completions: number;
  passAttempts: number;
  passTd: number;
  rushes: number;
  rushTd: number;
  turnovers: number;
  interceptions: number;
  fumblesLost: number;
  thirdDownConversions: number;
  thirdDowns: number;
  fourthDownConversions: number;
  fourthDowns: number;
  redZoneTd: number;
  redZoneFg: number;
  redZonePct: number;
  possessionSeconds: number;
  penalties: number;
  penaltyYards: number;
}

export interface NormalizedPlayerLine {
  key: number;
  shortName: string;
  fullName: string;
  teamKey: number;
  teamAbbrev: string;
  position: string | null;
  statLine: string;
  passing?: { comp: number; att: number; yards: number; td: number; int: number };
  rushing?: { att: number; yards: number; td: number; long: number };
  receiving?: { rec: number; yards: number; td: number; long: number };
  defense?: { tackles: number; tfl: number; sacks: number; int: number; ff: number; pbu: number; td: number };
  kicking?: { fgm: number; fga: number; fgLong: number; xpm: number; xpa: number };
}

export interface TeamTopPlayers {
  passing: NormalizedPlayerLine[];
  rushing: NormalizedPlayerLine[];
  receiving: NormalizedPlayerLine[];
  defense: NormalizedPlayerLine[];
  kicking: NormalizedPlayerLine[];
}

export interface PvpDeepDiveGame {
  gameKey: number;
  weekIndex: number;
  weekLabel: string;
  date: string | null;
  awayTeam: string;
  awayTeamKey: number;
  awayCoach: string;
  awayRankAtGame: number | null;
  homeTeam: string;
  homeTeamKey: number;
  homeCoach: string;
  homeRankAtGame: number | null;
  awayScore: number;
  homeScore: number;
  overtime: boolean;
  quarters: { away: number[]; home: number[] } | null;
  teamBox: { away: NormalizedTeamBox; home: NormalizedTeamBox } | null;
  topPlayers: { away: TeamTopPlayers; home: TeamTopPlayers } | null;
  elo: {
    awayBefore: number | null;
    awayAfter: number | null;
    homeBefore: number | null;
    homeAfter: number | null;
    awayWinProb: number | null;
    homeWinProb: number | null;
  } | null;
  h2hBefore: Array<{ weekLabel: string; summary: string }>;
  recordsSet: Array<{ label: string; holder: string; value: string; eventKind: string }>;
  vinnyPick: {
    spreadHome: number;
    overUnder: number | null;
    pickedSide: "home" | "away";
    pickedOu: "over" | "under" | null;
    atsResult: string | null;
    ouResult: string | null;
  } | null;
  boxScoreSource: "getGame" | "snapshot_delta" | "unavailable";
}

export interface RecentGameSummary {
  gameKey: number;
  weekLabel: string;
  opponent: string;
  homeOrAway: "home" | "away";
  teamScore: number;
  opponentScore: number;
  result: "W" | "L" | "T";
  topPerformers: string[];
}

export interface PreviewTeamSide {
  team: string;
  teamKey: number;
  coach: string;
  memberUserId: number;
  homeOrAway: "home" | "away";
  record: string | null;
  apRank: number | null;
  elo: number | null;
  eloRank: number | null;
  recentEloMoves: Array<{ weekLabel: string; opponent: string; delta: number; ratingAfter: number }>;
  seasonTeamStats: Record<string, number | string | null> | null;
  seasonPlayerLeaders: Array<{ name: string; position: string; statLine: string }>;
  lastGames: RecentGameSummary[];
  injuries: Array<{ name: string; position: string; status: string }>;
}

export interface PvpPreviewGame {
  bowlName?: string;
  gameKey: number;
  weekIndex: number;
  weekLabel: string;
  away: PreviewTeamSide;
  home: PreviewTeamSide;
  h2hThisSeason: Array<{ weekLabel: string; summary: string }>;
  h2hNote: string;
  vinnyLine: {
    spreadHome: number | null;
    overUnder: number | null;
    favoriteTeam: string | null;
    pickedSide: "home" | "away" | null;
    pickedTeam: string | null;
    pickedOu: "over" | "under" | null;
    note: string | null;
  } | null;
  scoutingFacts: string[];
  excludedCompletedResult: boolean;
}

export interface BitDefinition {
  id: BitId;
  name: string;
  description: string;
  requiredData: string[];
  hasData(sheet: FactSheet): { ok: boolean; reason?: string };
  factsFor(sheet: FactSheet): Record<string, unknown>;
}

export interface LiveBitsPlan {
  selected: BitId[];
  episodeKey: string;
  hotSeat: { hot: string[]; cool: string[] };
  rushmore: {
    topic: string;
    kind: "dynasty" | "outside";
    candidates: string[];
    lotteryOrder: string[];
    standings: string;
  } | null;
  season: import("./liveBits").SeasonDynastySection;
}

export interface BitPlan {
  mode: "single" | "all";
  selected: Array<{ id: BitId; name: string; description: string; facts: Record<string, unknown> }>;
  skipped: Array<{ id: BitId; reason: string }>;
}

export interface FactSheet {
  version: 1;
  mode: BlitzV2Mode;
  seasonYear: number;
  episodeWeekIndex: number;
  episodeWeekLabel: string;
  perspective: {
    asOfPeriodId: number | null;
    previewTreatsUnplayedAsUpcoming: true;
  };
  coaches: CoachSummary[];
  weekFraming?: { framing: string | null; byes: string[] };
  conferenceStandings?: Array<{
    conference: string;
    teams: Array<{ name: string; coach: string | null; record: string }>;
  }>;
  lastPvpWeek: {
    weekIndex: number;
    weekLabel: string;
    games: PvpDeepDiveGame[];
  };
  pvpHistory: PvpDeepDiveGame[];
  thisWeekPvp: {
    weekIndex: number;
    weekLabel: string;
    games: PvpPreviewGame[];
    lookahead: boolean;
  };
  otherResults: Array<{
    weekLabel: string;
    awayTeam: string;
    awayScore: number;
    homeTeam: string;
    homeScore: number;
    coaches: string[];
  }>;
  records: {
    available: boolean;
    items: Array<{
      label: string;
      holder: string;
      value: string;
      weekLabel: string | null;
      status: "broken" | "tied" | "threatened" | "standing";
    }>;
  };
  vinny: {
    gradedPicks: unknown[];
    seasonRecord: { ats: string; ou: string };
    upcomingLines: unknown[];
    ledger: unknown;
  };
  memory: {
    available: boolean;
    recentEpisodes: unknown[];
    narratives: unknown[];
    hostTakes: unknown[];
  };
  dailyDrive: {
    available: boolean;
    facts: string[];
  };
  bits: BitPlan;
  liveBits?: LiveBitsPlan;
  unavailable: Array<{ section: string; reason: string }>;
  allowedNumbers: string[];
  allowedNames: string[];
  playerNames: string[];
}

export interface ModelCallLog {
  purpose: "write" | "fact_check" | "line_rewrite" | "length_rewrite" | "regenerate" | "talking_points";
  requestedModel: string;
  resolvedModel: string | null;
  reasoningEffort: string | null;
  reasoningRetriedWithout: boolean;
  promptTokens: number;
  completionTokens: number;
  reasoningTokens: number | null;
  costUsd: number;
  durationMs: number;
  ok: boolean;
  errorClass: string | null;
  errorMessage: string | null;
}

export interface FactCheckIssue {
  turnIndex: number;
  severity: "hard" | "soft";
  kind:
    | "unverified_stat"
    | "unverified_name"
    | "wrong_result"
    | "invented_play"
    | "safety"
    | "format"
    | "other";
  quote: string;
  problem: string;
  suggestedFix: string | null;
  removable: boolean;
}

export interface FactCheckClaim {
  turnIndex: number;
  quote: string;
  kind: "stat" | "name" | "result";
  verified: boolean;
  factRef: string | null;
}

export interface FactCheckResult {
  verdict: "pass" | "fix" | "fail";
  issues: FactCheckIssue[];
  claims: FactCheckClaim[];
  call: ModelCallLog;
  parseError?: string;
  modelClaimsCount?: number;
}

export interface BlockedCallEntry {
  at: string;
  channel: "fetch" | "supabase_db" | "supabase_storage";
  method: string;
  target: string;
  reason: string;
}

export interface V2ScriptBundle {
  script: BlitzScript;
  topics: BlitzV2Topic[];
}

export interface KeepCheckIssue {
  code: string;
  severity: "hard" | "soft";
  turnIndex: number | null;
  detail: string;
}

export interface HoldReport {
  held: true;
  reasonCodes: string[];
  hardIssueCount: number;
  softIssueCount: number;
  flaggedTurnIndexes: number[];
  costGuardTriggered: boolean;
  attempts: number;
  summary: string;
}

export interface RunLog {
  writer?: { requestedModel: string; resolvedModel: string | null; reasoningEffort: string };
  frozenInput?: { factSheetPath: string; talkingPointsPath: string; factSheetSha256: string; talkingPointsSha256: string; note: string };
  mode: BlitzV2Mode;
  episodeWeekIndex: number;
  episodeWeekLabel: string;
  gitHead: string;
  startedAt: string;
  finishedAt: string;
  stageDurationsMs: Record<string, number>;
  attempts: number;
  modelCalls: ModelCallLog[];
  totalModelCostUsd: number;
  costCapUsd: number;
  costGuardTriggered: boolean;
  costCapOverride: boolean;
  projectedCosts: Array<{
    purpose: string;
    spentBeforeUsd: number;
    estimatedCallUsd: number;
    projectedUsd: number;
    capUsd: number;
    allowed: boolean;
  }>;
  ttsProvider: string | null;
  ttsChars: number;
  ttsEstimatedCostUsd: number;
  audio: {
    rendered: boolean;
    path: string | null;
    durationSec: number | null;
    bytes: number | null;
    usedIntro: boolean;
    usedSting: boolean;
    reasonIfSkipped?: string;
  };
  held: boolean;
  holdReasonCodes: string[];
  blockedCalls: BlockedCallEntry[];
  notes: string[];
}

export interface FactCheckPassLog {
  passNumber: number;
  stage: string;
  verdict: "pass" | "fix" | "fail";
  hardIssues: number;
  softIssues: number;
  issues: FactCheckIssue[];
  fixesApplied: Array<{ turnIndex: number; quote: string; replacement: string }>;
  sentencesRemoved: Array<{ turnIndex: number; quote: string }>;
  claimsCount: number;
  unverifiedClaimsCount: number;
}

export interface FactCheckReport {
  finalVerdict: "pass" | "fail";
  passes: FactCheckPassLog[];
  finalClaims: FactCheckClaim[];
  finalUnverifiedClaims: FactCheckClaim[];
  finalIssues: FactCheckIssue[];
}

export interface ScoringMetricResult {
  metric: string;
  threshold: string;
  oldValue: number | string | null;
  newValue: number | string | null;
  pass: boolean | null;
  reportOnly?: boolean;
  methodNote?: string;
}

export interface ScoringReport {
  episodeWeekLabel: string;
  oldEpisodeKey: string | null;
  generatedAt: string;
  overallPass: boolean;
  metrics: ScoringMetricResult[];
  details: {
    repeatedPhrasesOld: string[];
    repeatedPhrasesNew: string[];
    sampleLineMatchesOld: string[];
    sampleLineMatchesNew: string[];
    knownCopiedLinesReport: Record<string, { oldCount: number; newCount: number }>;
    distinctPlayersOld: string[];
    distinctPlayersNew: string[];
    unverifiedNumbersNew: string[];
    pvpShareMethod: string;
  };
}

export type SpeakerNameMap = Readonly<Record<BlitzSpeaker, string>>;
