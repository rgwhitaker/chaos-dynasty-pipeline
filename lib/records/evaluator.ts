import {
  activeRecordKeys,
  getRecordDefinition,
  type LeagueRecordEventRow,
  type LeagueRecordRow,
  type RecordAlertStatus,
  type RecordCandidate,
  type RecordDefinition,
  type RecordEventKind,
} from "./types";
import { isDynastySeasonYear } from "./dynastyScope";

export interface EvaluateRecordBatchInput {
  leagueId: number;
  season: number;
  periodId: number;
  weekLabel: string;
  apiPeriodKey: string;
  /** True when evaluating during the league's first season (Season 1 single-season records seed silently). */
  isFirstSeason?: boolean;
  /** Backstop: candidates whose season is missing or before this dynasty year are skipped entirely. */
  dynastyStartYear?: number;
  /** Existing records keyed by recordKey. */
  existingRecords: ReadonlyMap<string, LeagueRecordRow>;
  candidates: readonly RecordCandidate[];
  nowIso?: string;
}

export interface EvaluatedRecordResult {
  upsertedRecords: LeagueRecordRow[];
  events: Array<Omit<LeagueRecordEventRow, "id" | "createdAt" | "updatedAt">>;
  weeklyCap: number;
}

const TIER_BASE_SCORE: Record<1 | 2 | 3, number> = {
  1: 300,
  2: 200,
  3: 100,
};

export function getWeeklyAlertCap(weekLabel: string): number {
  const lower = weekLabel.toLowerCase();
  if (
    lower.includes("national championship") ||
    lower.includes("offseason") ||
    lower.includes("draft") ||
    lower.includes("players leaving")
  ) {
    return 3;
  }
  return 2;
}

function clearsHistoricDebut(def: RecordDefinition, value: number): boolean {
  if (def.historicDebutThreshold === undefined) return false;
  return def.comparison === "lower"
    ? value <= def.historicDebutThreshold
    : value >= def.historicDebutThreshold;
}

function meetsMinSample(def: RecordDefinition, candidate: RecordCandidate): boolean {
  if (def.key === "pvp_win_pct" && def.minSample !== undefined) {
    return Number(candidate.metadata?.games ?? 0) >= def.minSample;
  }
  if (def.minSample !== undefined) {
    if (def.comparison === "lower") {
      if (candidate.value < def.minSample) return false;
    } else {
      if (candidate.value < def.minSample) return false;
    }
  }
  return true;
}

function beatsExisting(def: RecordDefinition, nextVal: number, currentVal: number): boolean {
  return def.comparison === "lower" ? nextVal < currentVal : nextVal > currentVal;
}

function directionalImprovement(def: RecordDefinition, nextVal: number, anchorVal: number): number {
  return def.comparison === "lower" ? anchorVal - nextVal : nextVal - anchorVal;
}

export function computePriorityScore(
  def: RecordDefinition,
  candidate: RecordCandidate,
  isTakeover: boolean,
  previousValue?: number,
): number {
  let score = TIER_BASE_SCORE[def.priorityTier];
  if (isTakeover) score += 25;
  if (candidate.matchupContext === "pvp") score += 20;
  else if (candidate.matchupContext === "ranked") score += 10;

  if (previousValue !== undefined) {
    const denom = Math.max(1, Math.abs(previousValue));
    const rel = Math.abs(candidate.value - previousValue) / denom;
    score += Math.min(50, Math.max(0, rel * 50));
  }

  return Math.round(score * 100) / 100;
}

export function evaluateRecordBatch(input: EvaluateRecordBatchInput): EvaluatedRecordResult {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const upsertedRecords: LeagueRecordRow[] = [];
  const rawEvents: Array<Omit<LeagueRecordEventRow, "id" | "createdAt" | "updatedAt">> = [];

  const active = new Set(activeRecordKeys());
  for (const candidate of input.candidates) {
    const def = getRecordDefinition(candidate.recordKey);
    if (!def || !active.has(candidate.recordKey)) continue;

    if (
      input.dynastyStartYear !== undefined &&
      !isDynastySeasonYear(candidate.season, input.dynastyStartYear)
    ) {
      continue;
    }

    if (!meetsMinSample(def, candidate)) continue;

    const existing = input.existingRecords.get(candidate.recordKey);
    const displayValue = candidate.displayValue ?? def.formatValue(candidate.value);

    /* Career eligibility: require >= 2 user seasons unless beating an already-established career baseline */
    if (def.scope === "career" && def.key !== "postseason_wins" && !existing && (candidate.userSeasonCount ?? 0) < 2) {
      continue;
    }

    if (!existing) {
      /* Layer 1: Baseline seeding and Historic Debut gate */
      const isHistoricDebut = clearsHistoricDebut(def, candidate.value);
      const alertStatus: RecordAlertStatus = isHistoricDebut ? "pending" : "suppressed_baseline";
      const priorityScore = computePriorityScore(def, candidate, true);

      const newRow: LeagueRecordRow = {
        leagueId: input.leagueId,
        recordKey: def.key,
        category: def.category,
        scope: def.scope,
        comparison: def.comparison,
        displayLabel: def.displayLabel,
        currentValue: candidate.value,
        displayValue,
        holderKey: candidate.holderKey,
        holderMemberUserId: candidate.holderMemberUserId,
        holderUserName: candidate.holderUserName,
        holderTeamKey: candidate.holderTeamKey,
        holderTeamName: candidate.holderTeamName,
        holderPlayerKey: candidate.holderPlayerKey,
        holderPlayerName: candidate.holderPlayerName,
        holderPosition: candidate.holderPosition,
        opponentMemberUserId: candidate.opponentMemberUserId,
        opponentUserName: candidate.opponentUserName,
        opponentTeamKey: candidate.opponentTeamKey,
        opponentTeamName: candidate.opponentTeamName,
        season: candidate.season,
        weekLabel: candidate.weekLabel,
        apiPeriodKey: candidate.apiPeriodKey,
        gameKey: candidate.gameKey,
        achievedAt: nowIso,
        tiedHolders: [],
        isBaseline: true,
        metadata: candidate.metadata ?? {},
      };
      upsertedRecords.push(newRow);

      rawEvents.push({
        leagueId: input.leagueId,
        recordKey: def.key,
        category: def.category,
        eventKind: "established",
        season: input.season,
        periodId: input.periodId,
        weekLabel: candidate.weekLabel,
        apiPeriodKey: input.apiPeriodKey,
        gameKey: candidate.gameKey,
        holderKey: candidate.holderKey,
        holderMemberUserId: candidate.holderMemberUserId,
        holderUserName: candidate.holderUserName,
        holderTeamKey: candidate.holderTeamKey,
        holderTeamName: candidate.holderTeamName,
        holderPlayerKey: candidate.holderPlayerKey,
        holderPlayerName: candidate.holderPlayerName,
        holderPosition: candidate.holderPosition,
        opponentMemberUserId: candidate.opponentMemberUserId,
        opponentUserName: candidate.opponentUserName,
        opponentTeamName: candidate.opponentTeamName,
        newValue: candidate.value,
        newDisplayValue: displayValue,
        priorityTier: def.priorityTier,
        priorityScore,
        alertStatus,
        attempts: 0,
        metadata: { ...(candidate.metadata ?? {}), historicDebut: isHistoricDebut },
      });
      continue;
    }

    /* Win percentage reflects the current all-time leader, and can fall when that coach loses. */
    if (
      existing &&
      def.key === "pvp_win_pct" &&
      !beatsExisting(def, candidate.value, existing.currentValue)
    ) {
      const sameHolder = candidate.holderKey === existing.holderKey;
      if (
        sameHolder &&
        candidate.value === existing.currentValue &&
        displayValue === existing.displayValue
      ) {
        continue;
      }
      const tieWithDifferentHolder = !sameHolder && candidate.value === existing.currentValue;
      if (!tieWithDifferentHolder) {
        const refreshed: LeagueRecordRow = {
          ...existing,
          currentValue: candidate.value,
          displayValue,
          holderKey: candidate.holderKey,
          holderMemberUserId: candidate.holderMemberUserId,
          holderUserName: candidate.holderUserName,
          holderTeamKey: candidate.holderTeamKey,
          holderTeamName: candidate.holderTeamName,
          opponentMemberUserId: candidate.opponentMemberUserId,
          opponentUserName: candidate.opponentUserName,
          opponentTeamKey: candidate.opponentTeamKey,
          opponentTeamName: candidate.opponentTeamName,
          season: candidate.season,
          weekLabel: candidate.weekLabel,
          apiPeriodKey: candidate.apiPeriodKey,
          gameKey: candidate.gameKey,
          achievedAt: nowIso,
          tiedHolders: [],
          metadata: candidate.metadata ?? {},
        };
        if (!sameHolder) {
          refreshed.brokenFromValue = existing.currentValue;
          refreshed.brokenFromDisplayValue = existing.displayValue;
          refreshed.brokenFromHolderKey = existing.holderKey;
          refreshed.brokenFromMemberUserId = existing.holderMemberUserId;
          refreshed.brokenFromUserName = existing.holderUserName;
          refreshed.brokenFromTeamName = existing.holderTeamName;
          refreshed.brokenFromPlayerName = existing.holderPlayerName;
          refreshed.isBaseline = false;
          rawEvents.push({
            leagueId: input.leagueId,
            recordKey: def.key,
            category: def.category,
            eventKind: "broken",
            season: input.season,
            periodId: input.periodId,
            weekLabel: candidate.weekLabel,
            apiPeriodKey: input.apiPeriodKey,
            gameKey: candidate.gameKey,
            holderKey: candidate.holderKey,
            holderMemberUserId: candidate.holderMemberUserId,
            holderUserName: candidate.holderUserName,
            holderTeamKey: candidate.holderTeamKey,
            holderTeamName: candidate.holderTeamName,
            opponentMemberUserId: candidate.opponentMemberUserId,
            opponentUserName: candidate.opponentUserName,
            opponentTeamName: candidate.opponentTeamName,
            previousValue: existing.currentValue,
            previousDisplayValue: existing.displayValue,
            previousHolderKey: existing.holderKey,
            previousMemberUserId: existing.holderMemberUserId,
            previousUserName: existing.holderUserName,
            previousTeamName: existing.holderTeamName,
            newValue: candidate.value,
            newDisplayValue: displayValue,
            priorityTier: def.priorityTier,
            priorityScore: computePriorityScore(def, candidate, true, existing.currentValue),
            alertStatus: "pending",
            attempts: 0,
            metadata: candidate.metadata ?? {},
          });
        }
        upsertedRecords.push(refreshed);
        continue;
      }
    }

    /* Tie by a different holder */
    if (candidate.value === existing.currentValue && candidate.holderKey !== existing.holderKey) {
      const alreadyTied = existing.tiedHolders.some((t) => t.holderKey === candidate.holderKey);
      if (alreadyTied) continue;

      const updatedTies = [
        ...existing.tiedHolders,
        {
          holderKey: candidate.holderKey,
          memberUserId: candidate.holderMemberUserId,
          userName: candidate.holderUserName,
          teamKey: candidate.holderTeamKey,
          teamName: candidate.holderTeamName,
          playerKey: candidate.holderPlayerKey,
          playerName: candidate.holderPlayerName,
          position: candidate.holderPosition,
          season: candidate.season,
          weekLabel: candidate.weekLabel,
        },
      ];
      upsertedRecords.push({
        ...existing,
        tiedHolders: updatedTies,
      });

      const alertStatus: RecordAlertStatus =
        def.key === "rivalry_most_meetings"
          ? "suppressed_self_extension"
          : def.alertOnTier1Tie
            ? "pending"
            : "rolled_to_digest";
      const priorityScore = computePriorityScore(def, candidate, false, existing.currentValue);
      rawEvents.push({
        leagueId: input.leagueId,
        recordKey: def.key,
        category: def.category,
        eventKind: "tied",
        season: input.season,
        periodId: input.periodId,
        weekLabel: candidate.weekLabel,
        apiPeriodKey: input.apiPeriodKey,
        gameKey: candidate.gameKey,
        holderKey: candidate.holderKey,
        holderMemberUserId: candidate.holderMemberUserId,
        holderUserName: candidate.holderUserName,
        holderTeamKey: candidate.holderTeamKey,
        holderTeamName: candidate.holderTeamName,
        holderPlayerKey: candidate.holderPlayerKey,
        holderPlayerName: candidate.holderPlayerName,
        holderPosition: candidate.holderPosition,
        opponentMemberUserId: candidate.opponentMemberUserId,
        opponentUserName: candidate.opponentUserName,
        opponentTeamName: candidate.opponentTeamName,
        previousValue: existing.currentValue,
        previousDisplayValue: existing.displayValue,
        previousHolderKey: existing.holderKey,
        previousMemberUserId: existing.holderMemberUserId,
        previousUserName: existing.holderUserName,
        previousTeamName: existing.holderTeamName,
        previousPlayerName: existing.holderPlayerName,
        newValue: candidate.value,
        newDisplayValue: displayValue,
        priorityTier: def.priorityTier,
        priorityScore,
        alertStatus,
        attempts: 0,
        metadata: candidate.metadata ?? {},
      });
      continue;
    }

    if (!beatsExisting(def, candidate.value, existing.currentValue)) {
      continue;
    }

    /* Layer 3: New holder takeover vs same-holder self-extension */
    const isSameHolder = candidate.holderKey === existing.holderKey;
    const isSeason1SingleSeasonSilent =
      Boolean(input.isFirstSeason) &&
      def.scope === "single_season" &&
      !clearsHistoricDebut(def, candidate.value);

    let eventKind: RecordEventKind;
    let alertStatus: RecordAlertStatus;
    let updatedRow: LeagueRecordRow;

    if (!isSameHolder) {
      eventKind = "broken";
      alertStatus = isSeason1SingleSeasonSilent ? "suppressed_baseline" : "pending";
      updatedRow = {
        ...existing,
        currentValue: candidate.value,
        displayValue,
        holderKey: candidate.holderKey,
        holderMemberUserId: candidate.holderMemberUserId,
        holderUserName: candidate.holderUserName,
        holderTeamKey: candidate.holderTeamKey,
        holderTeamName: candidate.holderTeamName,
        holderPlayerKey: candidate.holderPlayerKey,
        holderPlayerName: candidate.holderPlayerName,
        holderPosition: candidate.holderPosition,
        opponentMemberUserId: candidate.opponentMemberUserId,
        opponentUserName: candidate.opponentUserName,
        opponentTeamKey: candidate.opponentTeamKey,
        opponentTeamName: candidate.opponentTeamName,
        season: candidate.season,
        weekLabel: candidate.weekLabel,
        apiPeriodKey: candidate.apiPeriodKey,
        gameKey: candidate.gameKey,
        achievedAt: nowIso,
        brokenFromValue: existing.currentValue,
        brokenFromDisplayValue: existing.displayValue,
        brokenFromHolderKey: existing.holderKey,
        brokenFromMemberUserId: existing.holderMemberUserId,
        brokenFromUserName: existing.holderUserName,
        brokenFromTeamName: existing.holderTeamName,
        brokenFromPlayerName: existing.holderPlayerName,
        tiedHolders: [],
        isBaseline: false,
        metadata: candidate.metadata ?? {},
      };
    } else {
      eventKind = "extended";
      const anchor = existing.lastAnnouncedValue ?? existing.currentValue;
      const improvement = directionalImprovement(def, candidate.value, anchor);
      const reachedRankOne = def.key === "recruiting_class_rank" && candidate.value === 1 && anchor > 1;
      const meetsExtension = improvement >= def.minExtensionDelta || reachedRankOne;

      if (isSeason1SingleSeasonSilent) {
        alertStatus = "suppressed_baseline";
      } else if (!meetsExtension) {
        alertStatus = "suppressed_self_extension";
      } else {
        alertStatus = "pending";
      }

      if (def.key === "rivalry_most_meetings") {
        alertStatus = "suppressed_self_extension";
      }

      /* Always silently update currentValue; preserve lastAnnouncedValue until posted or rolled to digest */
      updatedRow = {
        ...existing,
        currentValue: candidate.value,
        displayValue,
        holderTeamKey: candidate.holderTeamKey ?? existing.holderTeamKey,
        holderTeamName: candidate.holderTeamName ?? existing.holderTeamName,
        opponentMemberUserId: candidate.opponentMemberUserId,
        opponentUserName: candidate.opponentUserName,
        opponentTeamKey: candidate.opponentTeamKey,
        opponentTeamName: candidate.opponentTeamName,
        season: candidate.season,
        weekLabel: candidate.weekLabel,
        apiPeriodKey: candidate.apiPeriodKey,
        gameKey: candidate.gameKey,
        achievedAt: nowIso,
        lastAnnouncedValue: existing.lastAnnouncedValue,
        lastAnnouncedAt: existing.lastAnnouncedAt,
        tiedHolders: [],
        metadata: candidate.metadata ?? {},
      };
    }

    upsertedRecords.push(updatedRow);

    const priorityScore = computePriorityScore(
      def,
      candidate,
      !isSameHolder,
      existing.currentValue,
    );

    rawEvents.push({
      leagueId: input.leagueId,
      recordKey: def.key,
      category: def.category,
      eventKind,
      season: input.season,
      periodId: input.periodId,
      weekLabel: candidate.weekLabel,
      apiPeriodKey: input.apiPeriodKey,
      gameKey: candidate.gameKey,
      holderKey: candidate.holderKey,
      holderMemberUserId: candidate.holderMemberUserId,
      holderUserName: candidate.holderUserName,
      holderTeamKey: candidate.holderTeamKey,
      holderTeamName: candidate.holderTeamName,
      holderPlayerKey: candidate.holderPlayerKey,
      holderPlayerName: candidate.holderPlayerName,
      holderPosition: candidate.holderPosition,
      opponentMemberUserId: candidate.opponentMemberUserId,
      opponentUserName: candidate.opponentUserName,
      opponentTeamName: candidate.opponentTeamName,
      previousValue: isSameHolder ? (existing.lastAnnouncedValue ?? existing.currentValue) : existing.currentValue,
      previousDisplayValue: isSameHolder
        ? def.formatValue(existing.lastAnnouncedValue ?? existing.currentValue)
        : existing.displayValue,
      previousHolderKey: existing.holderKey,
      previousMemberUserId: existing.holderMemberUserId,
      previousUserName: existing.holderUserName,
      previousTeamName: existing.holderTeamName,
      previousPlayerName: existing.holderPlayerName,
      newValue: candidate.value,
      newDisplayValue: displayValue,
      priorityTier: def.priorityTier,
      priorityScore,
      alertStatus,
      attempts: 0,
      metadata: candidate.metadata ?? {},
    });
  }

  /* Apply weekly live-card cap (2 regular / 3 championship/draft/offseason) */
  const weeklyCap = getWeeklyAlertCap(input.weekLabel);
  const pendingIndices = rawEvents
    .map((evt, idx) => ({ evt, idx }))
    .filter(({ evt }) => evt.alertStatus === "pending")
    .sort((a, b) => {
      if (b.evt.priorityScore !== a.evt.priorityScore) {
        return b.evt.priorityScore - a.evt.priorityScore;
      }
      return a.evt.recordKey.localeCompare(b.evt.recordKey);
    });

  const overflowSet = new Set(pendingIndices.slice(weeklyCap).map((x) => x.idx));
  const recordByKey = new Map(upsertedRecords.map((r) => [r.recordKey, r]));

  for (const idx of overflowSet) {
    const evt = rawEvents[idx];
    evt.alertStatus = "rolled_to_digest";
    /* Update lastAnnouncedValue on the record so rolled-to-digest marks are not re-announced next tick */
    const rec = recordByKey.get(evt.recordKey);
    if (rec) {
      rec.lastAnnouncedValue = evt.newValue;
      rec.lastAnnouncedAt = nowIso;
    }
  }

  return {
    upsertedRecords,
    events: rawEvents,
    weeklyCap,
  };
}
