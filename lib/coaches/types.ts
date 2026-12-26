export interface CoachIdentity {
  id: string;
  discordUserId: string;
  slug: string;
  displayName: string;
  gamertag: string | null;
  avatarUrl: string | null;
  avatarStoragePath: string | null;
  avatarUpdatedAt: string | null;
  bio: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CoachTenure {
  id: string;
  coachId: string;
  gameVersion: string;
  dynastyId: string;
  leagueId: number | null;
  memberUserId: number | null;
  teamKey: number | null;
  schoolName: string;
  schoolSlug: string | null;
  startSeasonYear: number;
  endSeasonYear: number | null;
  isActive: boolean;
  notes: string | null;
}

export interface CoachWithTenures extends CoachIdentity {
  tenures: CoachTenure[];
  activeTenure: CoachTenure | null;
}

export interface AvatarGenerationOption {
  index: number;
  storagePath: string;
  publicUrl: string;
  variantLabel: string;
}

export type AvatarGenerationStatus = "generated" | "selected" | "discarded" | "failed";
export type AvatarGenerationApproach = "image_edit" | "vision_fallback";

export interface CoachAvatarGeneration {
  id: string;
  coachId: string;
  requestedByDiscordId: string;
  sourceStoragePath: string | null;
  status: AvatarGenerationStatus;
  model: string;
  approach: AvatarGenerationApproach;
  options: AvatarGenerationOption[];
  selectedIndex: number | null;
  imageCount: number;
  estimatedCostUsd: number;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CoachHeadToHeadRow {
  opponentSlug: string;
  opponentDiscordUserId: string;
  opponentName: string;
  opponentAvatarUrl: string | null;
  opponentSchoolName: string;
  opponentSchoolSlug: string | null;
  wins: number;
  losses: number;
  ties: number;
  pointsFor: number;
  pointsAgainst: number;
}

export interface CoachEloPoint {
  sequence: number;
  season: number;
  week: number;
  weekLabel: string;
  rating: number;
}

export interface CoachRecordBookEntry {
  recordKey: string;
  category: string;
  label: string;
  displayValue: string;
  season: number | null;
  weekLabel: string | null;
  holderTeamName: string | null;
}

export interface CoachRecruitingClassRow {
  seasonYear: number;
  rank: number | null;
  totalCommits: number;
  fiveStars: number;
  fourStars: number;
  threeStars: number;
  points: number | null;
  schoolName: string;
}

export interface CoachTitleOrAward {
  kind: "national_championship" | "hall_of_fame" | "season_award";
  seasonYear: number | null;
  gameVersion: string;
  title: string;
  detail: string;
}

export interface CoachMention {
  id: string;
  source: "rumor_mill" | "blitz_room";
  headline: string;
  body: string;
  personaName: string;
  periodLabel: string;
  createdAt: string;
}

export interface CoachSummaryCard {
  id: string;
  slug: string;
  discordUserId: string;
  displayName: string;
  gamertag: string | null;
  avatarUrl: string | null;
  schoolName: string;
  schoolSlug: string | null;
  gameVersion: string;
  careerWins: number;
  careerLosses: number;
  careerTies: number;
  seasonWins: number;
  seasonLosses: number;
  seasonTies: number;
  currentElo: number | null;
  peakElo: number | null;
  recordCount: number;
  titleCount: number;
  tenureCount: number;
  hofCount: number;
}

export interface CoachProfileData {
  nav: {
    weekLabel: string;
    syncKind: "Light" | "Weekly";
    leagueName: string;
    seasonYear: number;
  };
  coach: CoachWithTenures;
  currentSchoolName: string;
  currentSchoolSlug: string | null;
  careerRecord: { wins: number; losses: number; ties: number; winPct: number };
  seasonRecord: { seasonYear: number; wins: number; losses: number; ties: number; winPct: number };
  elo: {
    current: number | null;
    peak: number | null;
    rank: number | null;
    points: CoachEloPoint[];
  };
  headToHead: CoachHeadToHeadRow[];
  recordBookEntries: CoachRecordBookEntry[];
  recruitingClasses: CoachRecruitingClassRow[];
  titlesAndAwards: CoachTitleOrAward[];
  mentions: CoachMention[];
  canEditAvatar: boolean;
  avatarRateLimit: {
    dailyUsed: number;
    dailyLimit: number;
    monthlyUsed: number;
    monthlyLimit: number;
  };
  latestGeneration: CoachAvatarGeneration | null;
}
