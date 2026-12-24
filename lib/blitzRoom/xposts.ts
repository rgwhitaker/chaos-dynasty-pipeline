import {
  BLITZ_ROOM_PERSONALITIES,
  CFB_MEDIA_PERSONALITIES,
  getCommentaryPersonalityById,
  type CommentaryPersonality,
} from "@/lib/commentary/personalities";
import { selectPersonality } from "@/lib/commentary/rotation";
import { isChampionshipOrDraftWeek } from "./mode";
import type { BlitzSpeaker, BlitzXpostEventType } from "./types";

export const XPOST_COOLDOWN_MS = 3 * 60 * 60 * 1000;
export const XPOST_POST_ADVANCE_QUIET_MS = 30 * 60 * 1000;

export const XPOST_EVENT_PRIORITY: Readonly<Record<BlitzXpostEventType, number>> = Object.freeze({
  blown_cover: 1,
  major_upset: 2,
  close_loss_robbery: 3,
  elo_surge: 4,
  receipt_pull: 5,
  stat_dunk: 6,
  record_book_break: 7,
});

export const WEEKLY_RUMOR_MILL_RESERVED_SLOTS = 1;

/**
 * Base weekly #lobby X-post cap for Record Book and Blitz Room combined
 * (excluding the +1 slot reserved for Recruiting Rumor Mill):
 * 2/week normally, 3 on Championship or Draft weeks.
 */
export function getBaseWeeklyNonRumorXpostCap(weekIndex: number): number {
  return isChampionshipOrDraftWeek(weekIndex) ? 3 : 2;
}

/**
 * Shared weekly #lobby X-post cap across Record Book, Chaos Blitz Room,
 * and Recruiting Rumor Mill combined: 3/week normally, 4 on Championship or Draft weeks.
 * The extra slot is reserved for rumor_mill posts.
 */
export function getSharedWeeklyXpostCap(weekIndex: number): number {
  return getBaseWeeklyNonRumorXpostCap(weekIndex) + WEEKLY_RUMOR_MILL_RESERVED_SLOTS;
}

export function getRemainingSharedXpostSlots(options: {
  weekIndex: number;
  recordBookPostedCount: number;
  blitzPostedCount: number;
  rumorPostedCount?: number;
}): number {
  const cap = getSharedWeeklyXpostCap(options.weekIndex);
  const used =
    Math.max(0, options.recordBookPostedCount) +
    Math.max(0, options.blitzPostedCount) +
    Math.max(0, options.rumorPostedCount ?? 0);
  return Math.max(0, cap - used);
}

export function getRemainingNonRumorXpostSlots(options: {
  weekIndex: number;
  recordBookPostedCount: number;
  blitzPostedCount: number;
}): number {
  const baseCap = getBaseWeeklyNonRumorXpostCap(options.weekIndex);
  const used = Math.max(0, options.recordBookPostedCount) + Math.max(0, options.blitzPostedCount);
  return Math.max(0, baseCap - used);
}

export interface DetectedBlitzEvent {
  dedupeKey: string;
  eventType: BlitzXpostEventType;
  magnitude: number;
  weekLabel: string;
  seasonYear: number;
  stageIndex: number;
  weekIndex: number;
  subjectCoach?: string;
  subjectTeam?: string;
  headline: string;
  comparisonLeft: string;
  comparisonRight: string;
  facts: Record<string, unknown>;
  allowedNumbers: string[];
  requiredNames: string[];
}

export function sortDetectedBlitzEvents(events: readonly DetectedBlitzEvent[]): DetectedBlitzEvent[] {
  return [...events].sort((a, b) => {
    const pDiff = XPOST_EVENT_PRIORITY[a.eventType] - XPOST_EVENT_PRIORITY[b.eventType];
    if (pDiff !== 0) return pDiff;
    if (b.magnitude !== a.magnitude) return b.magnitude - a.magnitude;
    return a.dedupeKey.localeCompare(b.dedupeKey);
  });
}

export function routePersonalityForBlitzEvent(options: {
  eventType: BlitzXpostEventType;
  recentIds?: readonly string[];
  usedIds?: ReadonlySet<string>;
  seed: string;
  allowCfbMediaEcho?: boolean;
}): CommentaryPersonality {
  const byId = (ids: readonly BlitzSpeaker[]): CommentaryPersonality[] =>
    ids
      .map((id) => getCommentaryPersonalityById(id))
      .filter((p): p is CommentaryPersonality => Boolean(p));

  let pool: readonly CommentaryPersonality[];
  switch (options.eventType) {
    case "major_upset":
      pool = byId(["moe", "ice"]);
      break;
    case "close_loss_robbery":
      pool = byId(["moe"]);
      break;
    case "elo_surge":
      pool = byId(["ice"]);
      break;
    case "stat_dunk":
      pool = byId(["ice", "dev"]);
      break;
    case "blown_cover":
      pool = byId(["vinny"]);
      break;
    case "receipt_pull":
      pool = byId(["dev"]);
      break;
    case "record_book_break":
      pool = options.allowCfbMediaEcho
        ? [...byId(["dev"]), ...CFB_MEDIA_PERSONALITIES]
        : byId(["dev"]);
      break;
    default:
      pool = BLITZ_ROOM_PERSONALITIES;
  }

  return selectPersonality({
    pool,
    recentIds: options.recentIds,
    usedIds: options.usedIds,
    seed: options.seed,
  });
}

export function isWithinCooldownOrQuietWindow(options: {
  nowMs: number;
  lastBlitzXpostAtMs?: number | null;
  lastAdvanceOrEpisodeAtMs?: number | null;
}): { blocked: boolean; reason?: string } {
  if (
    options.lastBlitzXpostAtMs &&
    options.nowMs - options.lastBlitzXpostAtMs < XPOST_COOLDOWN_MS
  ) {
    return { blocked: true, reason: "3-hour Blitz X-post cooldown active" };
  }
  if (
    options.lastAdvanceOrEpisodeAtMs &&
    options.nowMs - options.lastAdvanceOrEpisodeAtMs < XPOST_POST_ADVANCE_QUIET_MS
  ) {
    return { blocked: true, reason: "30-minute post-advance quiet window active" };
  }
  return { blocked: false };
}

export function buildFallbackBlitzXpostCopy(
  personality: CommentaryPersonality,
  event: DetectedBlitzEvent,
): string {
  const lead = personality.leadPhrases[0] ?? "Receipts.";
  const raw =
    lead +
    " " +
    event.headline +
    " in " +
    event.weekLabel +
    ". " +
    event.comparisonLeft +
    " vs " +
    event.comparisonRight +
    ".";
  return raw.length <= 240 ? raw : raw.slice(0, 237).trimEnd() + "...";
}

export interface DetectBlitzEventsInput {
  seasonYear: number;
  stageIndex: number;
  weekIndex: number;
  weekLabel: string;
  games: ReadonlyArray<{
    key: string;
    homeTeam: string;
    awayTeam: string;
    homeCoach: string | null;
    awayCoach: string | null;
    homeScore: number;
    awayScore: number;
    homeRank: number | null;
    awayRank: number | null;
    homePregameElo?: number | null;
    awayPregameElo?: number | null;
  }>;
  eloSurges?: ReadonlyArray<{
    coachName: string;
    teamName: string;
    ratingChange: number;
    rankChange: number;
    newRating: number;
  }>;
  gradedPicks?: ReadonlyArray<{
    gameId: string;
    matchup: string;
    spreadHome: number;
    overUnder: number | null;
    finalScore: string;
    blownCoverBy: number | null;
    totalDiff: number | null;
    coachName?: string | null;
  }>;
}

export function detectBlitzEvents(input: DetectBlitzEventsInput): DetectedBlitzEvent[] {
  const detected: DetectedBlitzEvent[] = [];

  for (const g of input.games) {
    const homeWon = g.homeScore > g.awayScore;
    const winnerTeam = homeWon ? g.homeTeam : g.awayTeam;
    const loserTeam = homeWon ? g.awayTeam : g.homeTeam;
    const winnerCoach = homeWon ? g.homeCoach : g.awayCoach;
    const loserCoach = homeWon ? g.awayCoach : g.homeCoach;
    const winnerRank = homeWon ? g.homeRank : g.awayRank;
    const loserRank = homeWon ? g.awayRank : g.homeRank;
    const winnerElo = homeWon ? g.homePregameElo : g.awayPregameElo;
    const loserElo = homeWon ? g.awayPregameElo : g.homePregameElo;
    const margin = Math.abs(g.homeScore - g.awayScore);
    const scoreStr = g.homeTeam + " " + g.homeScore + ", " + g.awayTeam + " " + g.awayScore;

    const eloUpsetGap =
      winnerElo != null && loserElo != null ? loserElo - winnerElo : 0;
    const rankUpset = loserRank != null && loserRank <= 25 && (winnerRank == null || winnerRank > 25);

    if (eloUpsetGap >= 100 || rankUpset) {
      const winnerLabel = winnerCoach ? winnerCoach + " (" + winnerTeam + ")" : winnerTeam;
      const loserLabel = loserCoach ? loserCoach + " (" + loserTeam + ")" : loserTeam;
      detected.push({
        dedupeKey: ["major_upset", input.seasonYear, input.stageIndex, input.weekIndex, g.key].join(":"),
        eventType: "major_upset",
        magnitude: Math.max(eloUpsetGap, rankUpset ? 120 - (loserRank ?? 25) : 0),
        weekLabel: input.weekLabel,
        seasonYear: input.seasonYear,
        stageIndex: input.stageIndex,
        weekIndex: input.weekIndex,
        subjectCoach: winnerCoach ?? loserCoach ?? undefined,
        subjectTeam: winnerTeam,
        headline: winnerLabel + " stunned " + loserLabel + " (" + g.homeScore + " to " + g.awayScore + ")",
        comparisonLeft: scoreStr,
        comparisonRight: rankUpset ? "Unranked over No. " + loserRank : "Elo gap " + Math.round(eloUpsetGap),
        facts: { gameKey: g.key, scoreStr, winnerLabel, loserLabel, eloUpsetGap, loserRank },
        allowedNumbers: [
          String(g.homeScore),
          String(g.awayScore),
          String(margin),
          ...(loserRank != null ? [String(loserRank)] : []),
          ...(eloUpsetGap > 0 ? [String(Math.round(eloUpsetGap))] : []),
        ],
        requiredNames: [winnerTeam, loserTeam, ...(winnerCoach ? [winnerCoach] : []), ...(loserCoach ? [loserCoach] : [])],
      });
    }

    if (loserCoach && margin <= 3) {
      detected.push({
        dedupeKey: ["close_loss_robbery", input.seasonYear, input.stageIndex, input.weekIndex, g.key].join(":"),
        eventType: "close_loss_robbery",
        magnitude: 10 - margin,
        weekLabel: input.weekLabel,
        seasonYear: input.seasonYear,
        stageIndex: input.stageIndex,
        weekIndex: input.weekIndex,
        subjectCoach: loserCoach,
        subjectTeam: loserTeam,
        headline: loserCoach + " (" + loserTeam + ") dropped a " + margin + "-point heartbreaker to " + winnerTeam,
        comparisonLeft: scoreStr,
        comparisonRight: "Margin: " + margin + " pts",
        facts: { gameKey: g.key, scoreStr, loserCoach, loserTeam, winnerTeam, margin },
        allowedNumbers: [String(g.homeScore), String(g.awayScore), String(margin)],
        requiredNames: [loserCoach, loserTeam, winnerTeam],
      });
    }
  }

  for (const surge of input.eloSurges ?? []) {
    if (surge.ratingChange >= 40 || surge.rankChange >= 2) {
      detected.push({
        dedupeKey: ["elo_surge", input.seasonYear, input.stageIndex, input.weekIndex, surge.coachName.toLowerCase()].join(":"),
        eventType: "elo_surge",
        magnitude: Math.max(surge.ratingChange, surge.rankChange * 20),
        weekLabel: input.weekLabel,
        seasonYear: input.seasonYear,
        stageIndex: input.stageIndex,
        weekIndex: input.weekIndex,
        subjectCoach: surge.coachName,
        subjectTeam: surge.teamName,
        headline: surge.coachName + " (" + surge.teamName + ") surged +" + Math.round(surge.ratingChange) + " Elo to " + Math.round(surge.newRating),
        comparisonLeft: "+" + Math.round(surge.ratingChange) + " Elo",
        comparisonRight: "Now " + Math.round(surge.newRating) + " Elo",
        facts: { ...surge },
        allowedNumbers: [
          String(Math.round(surge.ratingChange)),
          String(Math.round(surge.newRating)),
          String(surge.rankChange),
        ],
        requiredNames: [surge.coachName, surge.teamName],
      });
    }
  }

  for (const pick of input.gradedPicks ?? []) {
    const spreadMiss = pick.blownCoverBy ?? 0;
    const totalMiss = pick.totalDiff ?? 0;
    if (spreadMiss >= 7 || totalMiss >= 10) {
      detected.push({
        dedupeKey: ["blown_cover", input.seasonYear, input.stageIndex, input.weekIndex, pick.gameId].join(":"),
        eventType: "blown_cover",
        magnitude: Math.max(spreadMiss, totalMiss),
        weekLabel: input.weekLabel,
        seasonYear: input.seasonYear,
        stageIndex: input.stageIndex,
        weekIndex: input.weekIndex,
        subjectCoach: pick.coachName ?? undefined,
        headline: pick.matchup + " blew the number by " + Math.max(spreadMiss, totalMiss).toFixed(1) + " points",
        comparisonLeft: "Line " + pick.spreadHome.toFixed(1) + (pick.overUnder !== null ? " / O/U " + pick.overUnder.toFixed(1) : ""),
        comparisonRight: "Final " + pick.finalScore,
        facts: { ...pick },
        allowedNumbers: [
          pick.spreadHome.toFixed(1),
          Math.abs(pick.spreadHome).toFixed(1),
          ...(pick.overUnder !== null ? [pick.overUnder.toFixed(1)] : []),
          ...(spreadMiss > 0 ? [spreadMiss.toFixed(1)] : []),
          ...(totalMiss > 0 ? [totalMiss.toFixed(1)] : []),
          ...(pick.finalScore.match(/\d+/g) ?? []),
        ],
        requiredNames: [pick.matchup.split(" ")[0] ?? "", ...(pick.coachName ? [pick.coachName] : [])].filter(Boolean),
      });
    }
  }

  return sortDetectedBlitzEvents(detected);
}

/*
 * Mid-week stagger: Chaos Blitz Room X-posts never fire on advance day and never burst.
 * Each week gets deterministic, seeded fire times spread across the active week window.
 */
export const XPOST_WEEK_START_QUIET_MS = 6 * 60 * 60 * 1000;
export const XPOST_PRE_DEADLINE_BUFFER_MS = 4 * 60 * 60 * 1000;
export const XPOST_NO_DEADLINE_WINDOW_END_MS = 42 * 60 * 60 * 1000;
export const XPOST_MIN_STAGGER_GAP_MS = 12 * 60 * 60 * 1000;

/** Deterministic hash of a seed string to a fraction in [0, 1). */
export function seededUnitFraction(seed: string): number {
  let hash = 2166136261;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  // Final avalanche so nearby seeds (slot 0 vs slot 1) spread apart.
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 2246822507);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 3266489909);
  hash ^= hash >>> 16;
  return (hash >>> 0) / 4294967296;
}

/**
 * Returns the sorted fire times (epoch ms) for this week's Blitz Room X-post slots.
 * Window: [weekStartedAt + 6h, deadline minus 4h], or [weekStartedAt + 6h, weekStartedAt + 42h]
 * when no deadline is set. Slots are random within the window but always at least 12h apart.
 * If the window is too short for every slot, later slots are dropped.
 */
export function computeStaggeredBlitzXpostTimes(options: {
  leagueId: number;
  seasonYear: number;
  periodKey: string;
  slotCount: number;
  weekStartedAtMs: number;
  deadlineMs?: number | null;
}): number[] {
  const windowStart = options.weekStartedAtMs + XPOST_WEEK_START_QUIET_MS;
  const hasDeadline = options.deadlineMs != null && Number.isFinite(options.deadlineMs);
  const windowEnd = hasDeadline
    ? (options.deadlineMs as number) - XPOST_PRE_DEADLINE_BUFFER_MS
    : options.weekStartedAtMs + XPOST_NO_DEADLINE_WINDOW_END_MS;
  const windowLength = windowEnd - windowStart;
  if (!(windowLength > 0) || options.slotCount <= 0) return [];

  let slotCount = Math.floor(options.slotCount);
  while (slotCount > 1 && windowLength < (slotCount - 1) * XPOST_MIN_STAGGER_GAP_MS) {
    slotCount -= 1;
  }
  if (slotCount > 1 && windowLength < (slotCount - 1) * XPOST_MIN_STAGGER_GAP_MS) return [];

  // Place sorted random offsets in the slack, then add index * 12h so gaps are guaranteed.
  const slack = windowLength - (slotCount - 1) * XPOST_MIN_STAGGER_GAP_MS;
  const offsets: number[] = [];
  for (let slotIndex = 0; slotIndex < slotCount; slotIndex += 1) {
    const seed = [options.leagueId, options.seasonYear, options.periodKey, slotIndex].join(":");
    offsets.push(seededUnitFraction(seed) * slack);
  }
  offsets.sort((a, b) => a - b);
  return offsets.map((offset, index) =>
    Math.round(windowStart + offset + index * XPOST_MIN_STAGGER_GAP_MS),
  );
}

/** True when the next unposted slot's fire time has arrived and the 12h gap is respected. */
export function isStaggeredBlitzXpostDue(options: {
  nowMs: number;
  weekStartedAtMs: number | null | undefined;
  scheduledTimesMs: readonly number[];
  postedBlitzThisWeekCount: number;
  lastBlitzXpostAtMs?: number | null;
}): { due: boolean; reason?: string } {
  const weekStartedAtMs = options.weekStartedAtMs;
  if (weekStartedAtMs == null || !Number.isFinite(weekStartedAtMs)) {
    return { due: false, reason: "week start unknown" };
  }
  if (options.nowMs < weekStartedAtMs + XPOST_WEEK_START_QUIET_MS) {
    return { due: false, reason: "quiet during the first 6 hours after the week started" };
  }
  const nextSlot = options.scheduledTimesMs[Math.max(0, options.postedBlitzThisWeekCount)];
  if (nextSlot == null) {
    return { due: false, reason: "no remaining staggered slot this week" };
  }
  if (options.nowMs < nextSlot) {
    return { due: false, reason: "next staggered slot has not arrived" };
  }
  if (
    options.lastBlitzXpostAtMs != null &&
    options.lastBlitzXpostAtMs >= weekStartedAtMs &&
    options.nowMs - options.lastBlitzXpostAtMs < XPOST_MIN_STAGGER_GAP_MS
  ) {
    return { due: false, reason: "12 hour minimum gap between Blitz Room X-posts" };
  }
  return { due: true };
}
