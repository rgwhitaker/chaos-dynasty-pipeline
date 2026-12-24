export type RumorSeverityTier = "calm" | "uneasy" | "frustrated" | "crash_out";

export type RumorXpostStatus = "pending" | "posted" | "skipped";

export type RumorExclusionReason =
  | "not_member_team"
  | "sync_account"
  | "no_dealbreaker"
  | "unexposed_category_grade"
  | "grade_not_found"
  | "below_min_heat";

export interface HumanCoachTarget {
  teamKey: number;
  teamName: string;
  coachName: string;
  memberUserId: number;
  userName: string;
  conference?: string | null;
}

export interface RawTopSchool {
  team_id?: number;
  team_key?: number;
  name?: string;
  influence?: number;
  influence_this_week?: number;
}

export interface RawRecruitSnapshotItem {
  prospect_key?: number;
  name?: string;
  first_name?: string;
  last_name?: string;
  position?: string;
  archetype?: string;
  stars?: number;
  national_rank?: number | null;
  hometown?: string | null;
  state?: string | null;
  stage?: string;
  committed?: boolean;
  signed?: boolean;
  school?: string | null;
  dealbreaker?: string | null;
  top_schools?: RawTopSchool[];
  transfer?: boolean;
  transfer_from?: string | null;
}

export interface RawSchoolGradeRow {
  rank?: number;
  team_key?: number;
  name?: string;
  letter?: string;
  stat_value?: number;
  rating?: number;
  user_controlled?: boolean;
}

export interface RawSchoolGradeCategory {
  grade?: string;
  changes?: string;
  rows?: RawSchoolGradeRow[];
}

export interface RawPlayingStyleCategory {
  style?: number | string;
  stat?: string;
  archetypes?: string[];
  rows?: RawSchoolGradeRow[];
}

export interface RawProPotentialCategory {
  position_group?: string;
  rows?: RawSchoolGradeRow[];
}

export interface PeriodRecruitingSnapshots {
  recruits: RawRecruitSnapshotItem[];
  schoolGrades: RawSchoolGradeCategory[];
  playingStyleGrades: RawPlayingStyleCategory[];
  proPotentialGrades: RawProPotentialCategory[];
  conferenceByTeamName?: ReadonlyMap<string, string>;
}

export interface RumorWeekOverWeekDiff {
  gradeDroppedSteps: number;
  influenceDelta: number;
  stageEscalated: boolean;
  flippedAway: boolean;
  decommitted: boolean;
  surgingRivalName: string | null;
}

export interface EvaluatedRumorCandidate {
  dedupeKey: string;
  recruitKey: number;
  recruitName: string;
  recruitDisplayName: string;
  recruitPosition: string;
  recruitArchetype: string;
  recruitStars: number;
  recruitStage: string;
  subjectTeamKey: number;
  subjectTeamName: string;
  subjectCoachName: string;
  rivalTeamName: string | null;
  categoryKey: string;
  severityTier: RumorSeverityTier;
  heatScore: number;
  influence: number;
  influenceThisWeek: number;
  schoolRankInRace: number;
  diff: RumorWeekOverWeekDiff;
  signals: Record<string, unknown>;
}

export interface ExcludedRumorCandidate {
  recruitKey: number;
  recruitName: string;
  subjectTeamName: string;
  categoryKey: string;
  reason: RumorExclusionReason;
}

export interface StoredRumorRow {
  id: string;
  dynastyId: string;
  leagueId: number;
  seasonYear: number;
  weekIndex: number;
  periodKey: string;
  weekLabel: string;
  dedupeKey: string;
  recruitKey: number;
  recruitName: string;
  recruitPosition: string;
  recruitStars: number;
  recruitStage: string;
  subjectTeamKey: number;
  subjectTeamName: string;
  subjectCoachName: string;
  rivalTeamName: string | null;
  categoryKey: string;
  severityTier: RumorSeverityTier;
  heatScore: number;
  headline: string;
  rumorText: string;
  personaId: string;
  signalsJson: Record<string, unknown>;
  xpostStatus: RumorXpostStatus;
  discordChannelId: string | null;
  discordMessageId: string | null;
  postedAt: string | null;
  createdAt: string;
  updatedAt: string;
}
