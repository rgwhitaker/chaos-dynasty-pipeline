export type HallOfFameStatus = "pending" | "approved" | "rejected";
export type HallOfFameSource = "auto_proposal" | "commissioner_manual";

export type HallOfFameCriterionKey =
  | "national_champion"
  | "season_wins_leader"
  | "elo_reign"
  | "record_book_legend"
  | "career_milestone"
  | "commissioner_citation";

export interface HallOfFameSchool {
  name: string;
  slug: string | null;
}

export interface HallOfFameInductee {
  id: string;
  coachId: string;
  coachSlug?: string;
  status: HallOfFameStatus;
  source: HallOfFameSource;
  gameVersion: string;
  dynastyId: string | null;
  seasonYear: number | null;
  yearsLabel: string;
  schools: HallOfFameSchool[];
  criterionKey: HallOfFameCriterionKey | string;
  criterionLabel: string;
  headline: string;
  achievements: string[];
  citation: string | null;
  snapshotAvatarUrl: string | null;
  snapshotDisplayName: string;
  proposedAt: string;
  reviewedAt: string | null;
  reviewedByDiscordId: string | null;
  reviewNote: string | null;
  idempotencyKey: string | null;
}

export interface HallOfFameProposalDraft {
  coachId: string;
  gameVersion: string;
  dynastyId: string | null;
  seasonYear: number;
  yearsLabel: string;
  schools: HallOfFameSchool[];
  criterionKey: HallOfFameCriterionKey;
  criterionLabel: string;
  headline: string;
  achievements: string[];
  snapshotAvatarUrl: string | null;
  snapshotDisplayName: string;
  idempotencyKey: string;
}

export interface SeasonCloseCoachMetrics {
  coachId: string;
  displayName: string;
  avatarUrl: string | null;
  schoolName: string;
  schoolSlug: string | null;
  seasonWins: number;
  seasonLosses: number;
  careerWins: number;
  isNationalChampion: boolean;
  championResult?: string | null;
  weeksAtEloOne: number;
  totalSeasonWeeks: number;
  peakElo: number;
  recordBookCount: number;
  recordHighlights?: string[];
}
