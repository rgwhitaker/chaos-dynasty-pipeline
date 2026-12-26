import type {
  HallOfFameCriterionKey,
  HallOfFameProposalDraft,
  SeasonCloseCoachMetrics,
} from "./types";

export interface HallOfFameCriterionRule {
  key: HallOfFameCriterionKey;
  label: string;
  summary: string;
  automatic: boolean;
}

export const HOF_CRITERIA_RULES: readonly HallOfFameCriterionRule[] = [
  {
    key: "national_champion",
    label: "National Champion",
    summary: "Won the CFP National Championship at the close of a dynasty season.",
    automatic: true,
  },
  {
    key: "season_wins_leader",
    label: "Season Wins Leader",
    summary: "Finished a season with the highest win total among league coaches (minimum 10 wins).",
    automatic: true,
  },
  {
    key: "elo_reign",
    label: "Elo Sovereign",
    summary:
      "Held the #1 Elo ranking for at least 6 weeks (or at least half of completed weeks, minimum 4) in a season, or reached a peak Elo of 1650 or higher.",
    automatic: true,
  },
  {
    key: "record_book_legend",
    label: "Record Book Legend",
    summary: "Held 3 or more active League Record Book entries at season close.",
    automatic: true,
  },
  {
    key: "career_milestone",
    label: "Dynasty Milestone",
    summary: "Crossed a career win milestone (25, 50, or 100 career wins) across Chaos Dynasty seasons.",
    automatic: true,
  },
  {
    key: "commissioner_citation",
    label: "Commissioner Citation",
    summary:
      "Manual induction by the Commissioner with a written citation recognizing lasting league impact or iconic runs.",
    automatic: false,
  },
];

export const SEASON_WINS_LEADER_MIN = 10;
export const ELO_REIGN_PEAK_THRESHOLD = 1650;
export const ELO_REIGN_MIN_WEEKS = 6;
export const RECORD_BOOK_LEGEND_MIN = 3;
export const CAREER_WIN_MILESTONES = [100, 50, 25] as const;

export function buildProposalIdempotencyKey(input: {
  gameVersion: string;
  dynastyId: string;
  seasonYear: number;
  coachId: string;
  criterionKey: HallOfFameCriterionKey;
  suffix?: string;
}): string {
  const base = `${input.gameVersion}:${input.dynastyId}:${input.seasonYear}:${input.coachId}:${input.criterionKey}`;
  return input.suffix ? `${base}:${input.suffix}` : base;
}

/**
 * Deterministic Hall of Fame proposal evaluator run at season close.
 * Never auto-publishes: every returned draft must be queued as status = "pending"
 * for Commissioner approval in /commissioner.
 */
export function evaluateSeasonHallOfFameProposals(input: {
  gameVersion: string;
  dynastyId: string;
  seasonYear: number;
  coaches: readonly SeasonCloseCoachMetrics[];
}): HallOfFameProposalDraft[] {
  const proposals: HallOfFameProposalDraft[] = [];
  if (input.coaches.length === 0) return proposals;

  const maxWins = Math.max(...input.coaches.map((c) => c.seasonWins));

  for (const coach of input.coaches) {
    const schools = [{ name: coach.schoolName, slug: coach.schoolSlug }];
    const yearsLabel = String(input.seasonYear);

    /* 1. National Champion */
    if (coach.isNationalChampion) {
      const achievements = [
        `${input.seasonYear} CFP National Champion with ${coach.schoolName}`,
        `Finished ${coach.seasonWins}-${coach.seasonLosses} on the season`,
      ];
      if (coach.championResult) {
        achievements.push(`Title game: ${coach.championResult}`);
      }
      proposals.push({
        coachId: coach.coachId,
        gameVersion: input.gameVersion,
        dynastyId: input.dynastyId,
        seasonYear: input.seasonYear,
        yearsLabel,
        schools,
        criterionKey: "national_champion",
        criterionLabel: "National Champion",
        headline: `${input.seasonYear} National Champion (${coach.schoolName})`,
        achievements,
        snapshotAvatarUrl: coach.avatarUrl,
        snapshotDisplayName: coach.displayName,
        idempotencyKey: buildProposalIdempotencyKey({
          gameVersion: input.gameVersion,
          dynastyId: input.dynastyId,
          seasonYear: input.seasonYear,
          coachId: coach.coachId,
          criterionKey: "national_champion",
        }),
      });
    }

    /* 2. Season Wins Leader (min 10 wins) */
    if (maxWins >= SEASON_WINS_LEADER_MIN && coach.seasonWins === maxWins) {
      proposals.push({
        coachId: coach.coachId,
        gameVersion: input.gameVersion,
        dynastyId: input.dynastyId,
        seasonYear: input.seasonYear,
        yearsLabel,
        schools,
        criterionKey: "season_wins_leader",
        criterionLabel: "Season Wins Leader",
        headline: `${input.seasonYear} League Wins Leader (${coach.seasonWins}-${coach.seasonLosses})`,
        achievements: [
          `Led the league with ${coach.seasonWins} wins at ${coach.schoolName}`,
          `Season record: ${coach.seasonWins}-${coach.seasonLosses}`,
        ],
        snapshotAvatarUrl: coach.avatarUrl,
        snapshotDisplayName: coach.displayName,
        idempotencyKey: buildProposalIdempotencyKey({
          gameVersion: input.gameVersion,
          dynastyId: input.dynastyId,
          seasonYear: input.seasonYear,
          coachId: coach.coachId,
          criterionKey: "season_wins_leader",
        }),
      });
    }

    /* 3. Elo Sovereign */
    const halfSeasonWeeks = coach.totalSeasonWeeks > 0 ? Math.ceil(coach.totalSeasonWeeks / 2) : ELO_REIGN_MIN_WEEKS;
    const heldTopLongEnough =
      coach.weeksAtEloOne >= ELO_REIGN_MIN_WEEKS ||
      (coach.weeksAtEloOne >= 4 && coach.weeksAtEloOne >= halfSeasonWeeks);
    const hitPeakThreshold = coach.peakElo >= ELO_REIGN_PEAK_THRESHOLD;
    if (heldTopLongEnough || hitPeakThreshold) {
      const achievements: string[] = [];
      if (heldTopLongEnough) {
        achievements.push(`Held #1 Elo for ${coach.weeksAtEloOne} weeks in ${input.seasonYear}`);
      }
      if (hitPeakThreshold) {
        achievements.push(`Reached peak Elo of ${Math.round(coach.peakElo)}`);
      }
      proposals.push({
        coachId: coach.coachId,
        gameVersion: input.gameVersion,
        dynastyId: input.dynastyId,
        seasonYear: input.seasonYear,
        yearsLabel,
        schools,
        criterionKey: "elo_reign",
        criterionLabel: "Elo Sovereign",
        headline: `${input.seasonYear} Elo Sovereign (Peak ${Math.round(coach.peakElo)})`,
        achievements,
        snapshotAvatarUrl: coach.avatarUrl,
        snapshotDisplayName: coach.displayName,
        idempotencyKey: buildProposalIdempotencyKey({
          gameVersion: input.gameVersion,
          dynastyId: input.dynastyId,
          seasonYear: input.seasonYear,
          coachId: coach.coachId,
          criterionKey: "elo_reign",
        }),
      });
    }

    /* 4. Record Book Legend */
    if (coach.recordBookCount >= RECORD_BOOK_LEGEND_MIN) {
      const achievements = [
        `Held ${coach.recordBookCount} active League Record Book entries at close of ${input.seasonYear}`,
        ...(coach.recordHighlights ?? []).slice(0, 3),
      ];
      proposals.push({
        coachId: coach.coachId,
        gameVersion: input.gameVersion,
        dynastyId: input.dynastyId,
        seasonYear: input.seasonYear,
        yearsLabel,
        schools,
        criterionKey: "record_book_legend",
        criterionLabel: "Record Book Legend",
        headline: `Record Book Legend (${coach.recordBookCount} Records)`,
        achievements,
        snapshotAvatarUrl: coach.avatarUrl,
        snapshotDisplayName: coach.displayName,
        idempotencyKey: buildProposalIdempotencyKey({
          gameVersion: input.gameVersion,
          dynastyId: input.dynastyId,
          seasonYear: input.seasonYear,
          coachId: coach.coachId,
          criterionKey: "record_book_legend",
        }),
      });
    }

    /* 5. Career Win Milestone */
    const milestone = CAREER_WIN_MILESTONES.find((m) => coach.careerWins >= m);
    if (milestone) {
      proposals.push({
        coachId: coach.coachId,
        gameVersion: input.gameVersion,
        dynastyId: input.dynastyId,
        seasonYear: input.seasonYear,
        yearsLabel,
        schools,
        criterionKey: "career_milestone",
        criterionLabel: "Dynasty Milestone",
        headline: `${milestone}-Win Career Milestone`,
        achievements: [
          `Reached ${coach.careerWins} career victories across Chaos Dynasty`,
          `Active program: ${coach.schoolName}`,
        ],
        snapshotAvatarUrl: coach.avatarUrl,
        snapshotDisplayName: coach.displayName,
        idempotencyKey: buildProposalIdempotencyKey({
          gameVersion: input.gameVersion,
          dynastyId: input.dynastyId,
          seasonYear: input.seasonYear,
          coachId: coach.coachId,
          criterionKey: "career_milestone",
          suffix: `${milestone}w`,
        }),
      });
    }
  }

  return proposals;
}
