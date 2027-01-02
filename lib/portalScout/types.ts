export type PortalScoutMode = "win_now" | "balanced" | "development";

export type PortalDataSourceMode = "portal" | "hs_fallback" | "demo";
export type PortalDemoKind = "simulated_real" | "sample";

export type CompatibilityTier =
  | "great_fit"
  | "solid_fit"
  | "risky"
  | "likely_lockout"
  | "unknown";

export type NilBudgetFitTier = "bargain" | "fair" | "premium" | "unlisted";

export type PortalLeaderboardKey =
  | "all"
  | "top_value"
  | "blazing_speed"
  | "elite_dev"
  | "platinum_abilities"
  | "buy_low_gems"
  | "instant_starters";

export interface PortalAbilityInfo {
  name: string;
  tier: "Platinum" | "Gold" | "Silver" | "Bronze" | string;
}

export interface PortalTopSchool {
  teamKey: number | null;
  name: string;
  influence: number;
  influenceThisWeek: number;
  isMemberSchool: boolean;
  memberCoachName: string | null;
}

export interface PortalProspect {
  prospectKey: number;
  name: string;
  firstName: string;
  lastName: string;
  position: string;
  positionGroup: string;
  archetype: string;
  stars: number;
  nationalRank: number | null;
  positionRank: number | null;
  stateRank: number | null;
  hometown: string;
  state: string;
  height: number | null;
  weight: number | null;
  classLabel: string;
  classYear: "FR" | "SO" | "JR" | "SR" | "HS";
  yearsOfEligibility: number;
  stage: string;
  committed: boolean;
  signed: boolean;
  committedSchool: string | null;
  devTrait: string | null;
  overall: number | null;
  ratings: Record<string, number>;
  abilities: PortalAbilityInfo[];
  skillCapHeadroom: number | null;
  rosterMatched: boolean;
  rosterMatchSeasonNote: string | null;
  desiredNil: number;
  expectedNil: number;
  nilBudgetFit: NilBudgetFitTier;
  nilBudgetFitLabel: string;
  dealbreaker: string;
  topSchools: PortalTopSchool[];
  transfer: boolean;
  transferFrom: string | null;
  transferFromRank: number | null;
  transferFromUserTeam: boolean;
  memberSchoolsInRace: Array<{
    teamKey: number;
    teamName: string;
    coachName: string;
    rankInRace: number;
    influence: number;
  }>;
}

export interface PositionNeedSummary {
  positionGroup: string;
  totalPlayers: number;
  targetDepth: number;
  starterAvgOverall: number;
  topOverall: number;
  seniorsCount: number;
  juniorsCount: number;
  underclassmenCount: number;
  needScore: number;
  needLabel: "Critical Need" | "High Need" | "Moderate Need" | "Depth Only";
  depthGapNote: string;
  topArchetypes: string[];
}

export interface DealbreakerCompatibility {
  category: string;
  plainLabel: string;
  schoolGrade: string | null;
  schoolRank: number | null;
  tier: CompatibilityTier;
  badgeLabel: string;
  explanation: string;
  isGradeExposed: boolean;
}

export interface PortalFitResult {
  scoutScore: number;
  valueScore: number;
  opportunityScore: number;
  fitScore: number;
  rosterNeedScore: number;
  archetypeFitLabel: "Scheme Match" | "Versatile Fit" | "Different Archetype";
  compatibility: DealbreakerCompatibility;
  needLabel: PositionNeedSummary["needLabel"];
  reasons: string[];
}

export interface PortalScoutFilters {
  query?: string;
  position?: string;
  archetype?: string;
  minStars?: number;
  minOverall?: number;
  classYear?: string;
  devTrait?: string;
  transferFrom?: string;
  stage?: string;
  state?: string;
  memberInTopSchools?: "all" | "yes" | "no";
  compatibility?: "all" | CompatibilityTier;
  onlyShortlisted?: boolean;
  leaderboard?: PortalLeaderboardKey;
  sortBy?:
    | "value"
    | "fit"
    | "scout_score"
    | "opportunity"
    | "stars"
    | "overall"
    | "desired_nil"
    | "national_rank"
    | "name";
}

export interface PortalShortlistEntry {
  prospectKey: number;
  prospectName: string;
  position: string;
  archetype: string;
  stars: number;
  transferFrom: string | null;
  desiredNil: number;
  plannedNil: number | null;
  sourceMode: PortalDataSourceMode;
  note: string | null;
  createdAt: string;
}

export interface PortalScoutAiPick {
  prospectKey: number;
  prospectName: string;
  position: string;
  stars: number;
  reason: string;
  tag: string;
}

export interface PortalScoutAiResult {
  mode: PortalScoutMode;
  upsideWeight: number;
  sourceMode: PortalDataSourceMode;
  periodKey: string;
  model: string;
  summary: string;
  picks: PortalScoutAiPick[];
  cached: boolean;
  promptTokens: number | null;
  completionTokens: number | null;
  createdAt: string;
}

export interface PortalCoachSummary {
  discordUserId: string;
  displayName: string;
  teamKey: number;
  teamName: string;
  teamSlug: string | null;
  logoSlug: string | null;
  conference: string | null;
  rosterCount: number;
  rosterSource: "snapshot" | "live" | "none";
}

export interface PortalScoutBoardPayload {
  sourceMode: PortalDataSourceMode;
  demoKind?: PortalDemoKind;
  demoPeriodLabel?: string;
  availableModes: PortalDataSourceMode[];
  portalOpen: boolean;
  portalCount: number;
  hsCount: number;
  periodKey: string;
  weekLabel: string;
  seasonYear: number;
  rosterMatchCount: number;
  signedIn: boolean;
  isMemberCoach: boolean;
  coach: PortalCoachSummary | null;
  positionNeeds: PositionNeedSummary[];
  prospects: PortalProspect[];
  fitByProspectKey: Record<string, PortalFitResult>;
  shortlist: PortalShortlistEntry[];
  cachedAi: PortalScoutAiResult | null;
  filterOptions: {
    positions: string[];
    archetypes: string[];
    transferFromSchools: string[];
    stages: string[];
    states: string[];
    devTraits: string[];
  };
}
