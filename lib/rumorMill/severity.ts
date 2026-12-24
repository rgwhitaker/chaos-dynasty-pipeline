import { RUMOR_SEVERITY_CONFIG, type RumorSeverityConfig } from "./config";
import type {
  EvaluatedRumorCandidate,
  ExcludedRumorCandidate,
  HumanCoachTarget,
  PeriodRecruitingSnapshots,
  RawPlayingStyleCategory,
  RawProPotentialCategory,
  RawRecruitSnapshotItem,
  RawSchoolGradeCategory,
  RumorSeverityTier,
  RumorWeekOverWeekDiff,
} from "./types";

const SYNC_ACCOUNT_NAME = "pc-sync-01";

const PLAYING_STYLE_POSITION_MAP: Readonly<Record<string, string>> = Object.freeze({
  QB: "QB",
  HB: "HB",
  RB: "HB",
  FB: "FB",
  WR: "WR",
  TE: "TE",
  LT: "OT",
  RT: "OT",
  OT: "OT",
  LG: "G",
  RG: "G",
  G: "G",
  C: "C",
  LE: "EDGE",
  RE: "EDGE",
  LEDG: "EDGE",
  REDG: "EDGE",
  EDGE: "EDGE",
  DT: "DT",
  LOLB: "OLB",
  ROLB: "OLB",
  SAM: "OLB",
  WILL: "OLB",
  OLB: "OLB",
  MLB: "MIKE",
  MIKE: "MIKE",
  CB: "CB",
  FS: "S",
  SS: "S",
  S: "S",
  K: "KP",
  P: "KP",
  KP: "KP",
});

const PRO_POTENTIAL_POSITION_MAP: Readonly<Record<string, string>> = Object.freeze({
  QB: "QB",
  HB: "RB",
  RB: "RB",
  FB: "RB",
  WR: "WR",
  TE: "TE",
  LT: "OL",
  LG: "OL",
  C: "OL",
  RG: "OL",
  RT: "OL",
  OT: "OL",
  G: "OL",
  LE: "DL",
  RE: "DL",
  LEDG: "DL",
  REDG: "DL",
  EDGE: "DL",
  DT: "DL",
  LOLB: "LB",
  MLB: "LB",
  ROLB: "LB",
  OLB: "LB",
  MIKE: "LB",
  SAM: "LB",
  WILL: "LB",
  CB: "DB",
  FS: "DB",
  SS: "DB",
  S: "DB",
  K: "K",
  P: "P",
  LS: "LS",
});

function normalizeName(raw?: string | null): string {
  return String(raw ?? "").trim().toLowerCase();
}

export function normalizeLetterGrade(raw?: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().toUpperCase();
  if (cleaned in RUMOR_SEVERITY_CONFIG.letterToBaseHeat) {
    return cleaned;
  }
  return null;
}

export function formatRecruitFullName(recruit: RawRecruitSnapshotItem): string {
  const first = String(recruit.first_name ?? "").trim();
  const last = String(recruit.last_name ?? "").trim();
  if (first && last) return first + " " + last;
  return String(recruit.name ?? "Unknown Recruit").trim();
}

export function lookupSchoolGradeForRecruit(input: {
  recruit: RawRecruitSnapshotItem;
  teamKey: number;
  teamName: string;
  conference?: string | null;
  snapshots: PeriodRecruitingSnapshots;
}): { letter: string | null; rank: number | null; statLabel?: string } {
  const category = normalizeName(input.recruit.dealbreaker);
  if (!category) return { letter: null, rank: null };

  const matchRow = (rows?: { team_key?: number; name?: string; letter?: string; rank?: number }[]) => {
    if (!Array.isArray(rows)) return undefined;
    return rows.find(
      (r) =>
        (r.team_key !== undefined && Number(r.team_key) === input.teamKey) ||
        normalizeName(r.name) === normalizeName(input.teamName),
    );
  };

  if (category === "playing style") {
    const rawPos = String(input.recruit.position ?? "").trim().toUpperCase();
    const rawArch = String(input.recruit.archetype ?? "").trim();
    if (!rawArch) return { letter: null, rank: null };

    const normPos = PLAYING_STYLE_POSITION_MAP[rawPos] ?? rawPos;
    const exactKey = (normPos + " - " + rawArch).toLowerCase();

    let bucket: RawPlayingStyleCategory | undefined = input.snapshots.playingStyleGrades.find(
      (cat) =>
        Array.isArray(cat.archetypes) &&
        cat.archetypes.some((a) => a.trim().toLowerCase() === exactKey),
    );

    /* Fallback for ATH prospects whose archetype matches a position bucket suffix. */
    if (!bucket && rawPos === "ATH") {
      const suffix = " - " + rawArch.toLowerCase();
      bucket = input.snapshots.playingStyleGrades.find(
        (cat) =>
          Array.isArray(cat.archetypes) &&
          cat.archetypes.some((a) => a.trim().toLowerCase().endsWith(suffix)),
      );
    }

    const row = matchRow(bucket?.rows);
    return {
      letter: normalizeLetterGrade(row?.letter),
      rank: typeof row?.rank === "number" ? row.rank : null,
      statLabel: bucket?.stat,
    };
  }

  if (category === "pro potential") {
    const rawPos = String(input.recruit.position ?? "").trim().toUpperCase();
    const posGroup = PRO_POTENTIAL_POSITION_MAP[rawPos] ?? rawPos;
    const bucket: RawProPotentialCategory | undefined = input.snapshots.proPotentialGrades.find(
      (cat) => String(cat.position_group ?? "").trim().toUpperCase() === posGroup,
    );
    const row = matchRow(bucket?.rows);
    return {
      letter: normalizeLetterGrade(row?.letter),
      rank: typeof row?.rank === "number" ? row.rank : null,
    };
  }

  if (category === "conference prestige") {
    const conf =
      input.conference ??
      input.snapshots.conferenceByTeamName?.get(normalizeName(input.teamName)) ??
      null;
    if (!conf) return { letter: null, rank: null };
    const bucket: RawSchoolGradeCategory | undefined = input.snapshots.schoolGrades.find(
      (cat) => normalizeName(cat.grade) === "conference prestige",
    );
    const row = bucket?.rows?.find((r) => normalizeName(r.name) === normalizeName(conf));
    return {
      letter: normalizeLetterGrade(row?.letter),
      rank: typeof row?.rank === "number" ? row.rank : null,
    };
  }

  const bucket: RawSchoolGradeCategory | undefined = input.snapshots.schoolGrades.find(
    (cat) => normalizeName(cat.grade) === category,
  );
  const row = matchRow(bucket?.rows);
  return {
    letter: normalizeLetterGrade(row?.letter),
    rank: typeof row?.rank === "number" ? row.rank : null,
  };
}

export function classifyHeatToSeverityTier(
  heatScore: number,
  config: RumorSeverityConfig = RUMOR_SEVERITY_CONFIG,
): RumorSeverityTier {
  if (heatScore >= config.tierThresholds.crashOut) return "crash_out";
  if (heatScore >= config.tierThresholds.frustrated) return "frustrated";
  if (heatScore >= config.tierThresholds.uneasy) return "uneasy";
  return "calm";
}

export function computeSeverityFromSignals(input: {
  letter: string | null;
  stars: number;
  stage: string;
  influence: number;
  schoolRankInRace: number;
  rivalOutgaining: boolean;
  diff: RumorWeekOverWeekDiff;
  config?: RumorSeverityConfig;
}): { heatScore: number; severityTier: RumorSeverityTier; baseTier: RumorSeverityTier } {
  const cfg = input.config ?? RUMOR_SEVERITY_CONFIG;
  const normLetter = normalizeLetterGrade(input.letter);
  const baseTier: RumorSeverityTier = normLetter ? (cfg.letterToBaseTier[normLetter] ?? "calm") : "calm";
  let score = normLetter ? (cfg.letterToBaseHeat[normLetter] ?? 0) : 0;

  score += cfg.starBonus[input.stars] ?? 0;
  score += cfg.stageBonus[normalizeName(input.stage)] ?? 0;
  score += cfg.raceRankBonus[input.schoolRankInRace] ?? 0;

  if (input.influence >= cfg.highInfluenceThreshold) {
    score += cfg.highInfluenceBonus;
  }
  if (input.rivalOutgaining) {
    score += cfg.rivalSurgeBonus;
  }
  if (input.diff.gradeDroppedSteps > 0) {
    score += input.diff.gradeDroppedSteps * cfg.gradeDropStepBonus;
  }
  if (input.diff.influenceDelta < -15) {
    score += cfg.influenceDropBonus;
  }
  if (input.diff.decommitted) {
    score += cfg.decommitBonus;
  }
  if (input.diff.flippedAway) {
    score += cfg.flipAwayBonus;
  }

  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  const severityTier = classifyHeatToSeverityTier(clamped, cfg);
  return { heatScore: clamped, severityTier, baseTier };
}

export function evaluateRecruitingRumorCandidates(input: {
  humanCoaches: readonly HumanCoachTarget[];
  current: PeriodRecruitingSnapshots;
  previous?: PeriodRecruitingSnapshots | null;
  config?: RumorSeverityConfig;
}): {
  selected: EvaluatedRumorCandidate[];
  allCandidates: EvaluatedRumorCandidate[];
  excluded: ExcludedRumorCandidate[];
} {
  const cfg = input.config ?? RUMOR_SEVERITY_CONFIG;

  /* Strictly filter to active human coaches and never allow pc-sync-01. */
  const activeCoaches = input.humanCoaches.filter(
    (c) => normalizeName(c.userName) !== SYNC_ACCOUNT_NAME && c.teamName.trim().length > 0,
  );
  const coachByTeamName = new Map<string, HumanCoachTarget>();
  for (const coach of activeCoaches) {
    coachByTeamName.set(normalizeName(coach.teamName), coach);
  }

  const prevRecruitByKey = new Map<number, RawRecruitSnapshotItem>();
  if (input.previous?.recruits) {
    for (const pr of input.previous.recruits) {
      if (typeof pr.prospect_key === "number") {
        prevRecruitByKey.set(pr.prospect_key, pr);
      }
    }
  }

  const allCandidates: EvaluatedRumorCandidate[] = [];
  const excluded: ExcludedRumorCandidate[] = [];

  for (const recruit of input.current.recruits) {
    const recruitKey = Number(recruit.prospect_key ?? 0);
    if (!recruitKey) continue;

    const topSchools = Array.isArray(recruit.top_schools) ? recruit.top_schools : [];
    const dealbreakerRaw = String(recruit.dealbreaker ?? "").trim();
    const dealbreakerNorm = normalizeName(dealbreakerRaw);
    const fullName = formatRecruitFullName(recruit);
    const displayName = String(recruit.name ?? fullName).trim();

    for (let idx = 0; idx < topSchools.length; idx++) {
      const schoolEntry = topSchools[idx];
      const schoolName = String(schoolEntry.name ?? "").trim();
      const coach = coachByTeamName.get(normalizeName(schoolName));
      if (!coach) {
        continue;
      }

      if (!dealbreakerNorm) {
        excluded.push({
          recruitKey,
          recruitName: fullName,
          subjectTeamName: coach.teamName,
          categoryKey: "",
          reason: "no_dealbreaker",
        });
        continue;
      }

      const prevRecruit = prevRecruitByKey.get(recruitKey);
      const prevSchoolEntry = prevRecruit?.top_schools?.find(
        (s) => normalizeName(s.name) === normalizeName(coach.teamName),
      );
      const currInfluence = Number(schoolEntry.influence ?? 0);
      const currWeekly = Number(schoolEntry.influence_this_week ?? 0);
      const prevInfluence = prevSchoolEntry ? Number(prevSchoolEntry.influence ?? 0) : currInfluence;

      const rival = topSchools
        .filter((s) => normalizeName(s.name) !== normalizeName(coach.teamName))
        .sort((a, b) => Number(b.influence_this_week ?? 0) - Number(a.influence_this_week ?? 0))[0];
      const rivalName = rival?.name ? String(rival.name).trim() : null;
      const rivalOutgaining = Boolean(rival && Number(rival.influence_this_week ?? 0) > currWeekly);

      const wasCommittedHere =
        Boolean(prevRecruit?.committed) &&
        normalizeName(prevRecruit?.school) === normalizeName(coach.teamName);
      const isCommittedHere =
        Boolean(recruit.committed) &&
        normalizeName(recruit.school) === normalizeName(coach.teamName);
      const decommitted = wasCommittedHere && !recruit.committed;
      const flippedAway = wasCommittedHere && Boolean(recruit.committed) && !isCommittedHere;

      if (cfg.unexposedCategories.has(dealbreakerNorm)) {
        if (!decommitted && !flippedAway) {
          excluded.push({
            recruitKey,
            recruitName: fullName,
            subjectTeamName: coach.teamName,
            categoryKey: dealbreakerRaw,
            reason: "unexposed_category_grade",
          });
          continue;
        }
      }

      const currGrade = lookupSchoolGradeForRecruit({
        recruit,
        teamKey: coach.teamKey,
        teamName: coach.teamName,
        conference: coach.conference,
        snapshots: input.current,
      });

      if (!currGrade.letter && !decommitted && !flippedAway) {
        excluded.push({
          recruitKey,
          recruitName: fullName,
          subjectTeamName: coach.teamName,
          categoryKey: dealbreakerRaw,
          reason: "grade_not_found",
        });
        continue;
      }

      let gradeDroppedSteps = 0;
      if (input.previous && currGrade.letter) {
        const prevGrade = lookupSchoolGradeForRecruit({
          recruit: prevRecruit ?? recruit,
          teamKey: coach.teamKey,
          teamName: coach.teamName,
          conference: coach.conference,
          snapshots: input.previous,
        });
        if (prevGrade.letter) {
          const prevRank = cfg.letterRankOrder[prevGrade.letter] ?? 0;
          const currRank = cfg.letterRankOrder[currGrade.letter] ?? 0;
          if (prevRank > currRank) {
            gradeDroppedSteps = prevRank - currRank;
          }
        }
      }

      const diff: RumorWeekOverWeekDiff = {
        gradeDroppedSteps,
        influenceDelta: currInfluence - prevInfluence,
        stageEscalated: Boolean(prevRecruit && normalizeName(prevRecruit.stage) !== normalizeName(recruit.stage)),
        flippedAway,
        decommitted,
        surgingRivalName: rivalOutgaining ? rivalName : null,
      };

      const { heatScore, severityTier, baseTier } = computeSeverityFromSignals({
        letter: currGrade.letter,
        stars: Number(recruit.stars ?? 3),
        stage: String(recruit.stage ?? "Open"),
        influence: currInfluence,
        schoolRankInRace: idx + 1,
        rivalOutgaining,
        diff,
        config: cfg,
      });

      /* Calm A-range grades are suppressed unless a real week-over-week shock occurred. */
      const hasShock = gradeDroppedSteps > 0 || decommitted || flippedAway;
      if (heatScore < cfg.minEmitHeatScore || (baseTier === "calm" && !hasShock)) {
        excluded.push({
          recruitKey,
          recruitName: fullName,
          subjectTeamName: coach.teamName,
          categoryKey: dealbreakerRaw,
          reason: "below_min_heat",
        });
        continue;
      }

      allCandidates.push({
        dedupeKey: `recruit:${recruitKey}:team:${coach.teamKey}`,
        recruitKey,
        recruitName: fullName,
        recruitDisplayName: displayName,
        recruitPosition: String(recruit.position ?? "ATH").trim(),
        recruitArchetype: String(recruit.archetype ?? "").trim(),
        recruitStars: Number(recruit.stars ?? 3),
        recruitStage: String(recruit.stage ?? "Open").trim(),
        subjectTeamKey: coach.teamKey,
        subjectTeamName: coach.teamName,
        subjectCoachName: coach.coachName,
        rivalTeamName: rivalName,
        categoryKey: dealbreakerRaw,
        severityTier,
        heatScore,
        influence: currInfluence,
        influenceThisWeek: currWeekly,
        schoolRankInRace: idx + 1,
        diff,
        signals: {
          schoolRankInRace: idx + 1,
          influence: currInfluence,
          influenceThisWeek: currWeekly,
          gradeDroppedSteps,
          influenceDelta: diff.influenceDelta,
          decommitted,
          flippedAway,
          rivalOutgaining,
          baseTier,
        },
      });
    }
  }

  /* Sort highest heat first, then stars, then influence, then deterministic dedupeKey. */
  allCandidates.sort((a, b) => {
    if (b.heatScore !== a.heatScore) return b.heatScore - a.heatScore;
    if (b.recruitStars !== a.recruitStars) return b.recruitStars - a.recruitStars;
    if (b.influence !== a.influence) return b.influence - a.influence;
    return a.dedupeKey.localeCompare(b.dedupeKey);
  });

  /* Select diverse set across coaches (and unique recruits) up to maxRumorsPerPeriod. */
  const selected: EvaluatedRumorCandidate[] = [];
  const countByCoach = new Map<string, number>();
  const usedRecruits = new Set<number>();

  for (const cand of allCandidates) {
    if (selected.length >= cfg.maxRumorsPerPeriod) break;
    if (usedRecruits.has(cand.recruitKey)) continue;
    const coachCount = countByCoach.get(cand.subjectCoachName) ?? 0;
    if (coachCount >= cfg.maxRumorsPerCoachPerPeriod) continue;
    selected.push(cand);
    usedRecruits.add(cand.recruitKey);
    countByCoach.set(cand.subjectCoachName, coachCount + 1);
  }

  return { selected, allCandidates, excluded };
}
