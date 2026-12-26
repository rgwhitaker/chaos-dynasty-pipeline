import { normalizeScheduleWeekIndex } from "@/bot/weekAdvanceCardData";
import { formatGranularWeekLabel } from "@/lib/season/labels";
/**
 * Pure Watch Party rules: who may do what, poll locking, live expiry and go live dedupe.
 */

export interface WatchActor {
  signedIn: boolean;
  discordUserId: string | null;
  /** Signed in and linked to one of the league's coaches. */
  isLeagueCoach: boolean;
  isCommissioner: boolean;
}

export type RuleResult = { ok: true } | { ok: false; status: 401 | 403; error: string };

const SIGN_IN: RuleResult = { ok: false, status: 401, error: "Sign in with Discord is required." };

/** League members are linked coaches or the Commissioner. */
export function isLeagueMember(actor: WatchActor): boolean {
  return actor.signedIn && Boolean(actor.discordUserId) && (actor.isLeagueCoach || actor.isCommissioner);
}

export function canVoteOrReact(actor: WatchActor): RuleResult {
  if (!actor.signedIn || !actor.discordUserId) return SIGN_IN;
  if (!isLeagueMember(actor)) {
    return { ok: false, status: 403, error: "Only league members can vote or react." };
  }
  return { ok: true };
}

/** A coach manages their own channels. The Commissioner can manage anyone's. */
export function canManageStreams(actor: WatchActor, targetDiscordUserId: string): RuleResult {
  if (!actor.signedIn || !actor.discordUserId) return SIGN_IN;
  if (actor.isCommissioner) return { ok: true };
  if (!actor.isLeagueCoach) {
    return { ok: false, status: 403, error: "Only league coaches can link a stream." };
  }
  if (actor.discordUserId !== targetDiscordUserId) {
    return { ok: false, status: 403, error: "You can only change your own stream channels." };
  }
  return { ok: true };
}

/** Going live or ending a stream follows the same ownership rule as channels. */
export const canControlLive = canManageStreams;

export function canSaveVod(
  actor: WatchActor,
  gameCoachDiscordIds: readonly (string | null | undefined)[],
): RuleResult {
  if (!actor.signedIn || !actor.discordUserId) return SIGN_IN;
  if (actor.isCommissioner) return { ok: true };
  if (actor.isLeagueCoach && gameCoachDiscordIds.includes(actor.discordUserId)) return { ok: true };
  return { ok: false, status: 403, error: "Only the coaches in this game or the Commissioner can add a recording." };
}

export type PollLockReason = "final" | "week_passed" | null;

export interface PollLockInput {
  played: boolean;
  gameWeekIndex: number;
  currentWeekIndex: number | null;
}

/** The poll locks once the sync records the final score, or once the league moves past that week. */
export function pollLockReason(input: PollLockInput): PollLockReason {
  if (input.played) return "final";
  if (input.currentWeekIndex !== null && input.gameWeekIndex < input.currentWeekIndex) return "week_passed";
  return null;
}

export function isPollLocked(input: PollLockInput): boolean {
  return pollLockReason(input) !== null;
}

export const MANUAL_LIVE_TTL_MS = 6 * 60 * 60 * 1000;
export const DETECTED_LIVE_GRACE_MS = 10 * 60 * 1000;

export interface LiveRowLike {
  isLive: boolean;
  source: "manual" | "twitch" | "youtube" | "kick";
  expiresAt: string | null;
  updatedAt: string;
}

/** Manual live flags expire after the TTL. Detected flags expire if detection stops refreshing them. */
export function isLiveNow(row: LiveRowLike, nowMs: number = Date.now()): boolean {
  if (!row.isLive) return false;
  if (row.expiresAt) {
    const expires = Date.parse(row.expiresAt);
    if (Number.isFinite(expires) && expires <= nowMs) return false;
  }
  if (row.source !== "manual") {
    const updated = Date.parse(row.updatedAt);
    if (Number.isFinite(updated) && nowMs - updated > DETECTED_LIVE_GRACE_MS) return false;
  }
  return true;
}

export interface LiveCoachGame {
  gameKey: number;
  weekIndex: number;
  played: boolean;
  coachDiscordIds: readonly string[];
}

/**
 * Pick the PvP game a coach going live is most likely streaming:
 * an explicit choice if valid, otherwise their unplayed PvP game nearest the current week.
 */
export function pickGameForLiveCoach(
  coachDiscordId: string,
  games: readonly LiveCoachGame[],
  currentWeekIndex: number | null,
  explicitGameKey?: number | null,
): number | null {
  const mine = games.filter((g) => g.coachDiscordIds.includes(coachDiscordId));
  if (explicitGameKey) {
    return mine.some((g) => g.gameKey === explicitGameKey) ? explicitGameKey : null;
  }
  const open = mine.filter((g) => !g.played);
  if (open.length === 0) return null;
  const current = currentWeekIndex ?? 0;
  const sorted = [...open].sort((a, b) => {
    const da = Math.abs(a.weekIndex - current);
    const db = Math.abs(b.weekIndex - current);
    return da - db || a.weekIndex - b.weekIndex || a.gameKey - b.gameKey;
  });
  return sorted[0]?.gameKey ?? null;
}

/** Unposted go-live claims expire after 10 minutes so a crashed process cannot wedge alerts. */
export const LIVE_POST_CLAIM_TTL_MS = 10 * 60 * 1000;

/** Returns true when a go-live claim has never been posted and is older than the TTL. */
export function isLivePostClaimStale(
  claimedAt: string | null | undefined,
  postedAt: string | null | undefined,
  nowMs = Date.now(),
  ttlMs = LIVE_POST_CLAIM_TTL_MS,
): boolean {
  if (postedAt) return false;
  if (!claimedAt) return true;
  const claimedMs = Date.parse(claimedAt);
  if (!Number.isFinite(claimedMs)) return true;
  return nowMs - claimedMs >= ttlMs;
}

export interface LivePostClaimStore {
  /** Insert a claim for the game. Resolves true only for the first caller. */
  claimLivePost(gameKey: number): Promise<boolean>;
  completeLivePost(gameKey: number, channelId: string, messageId: string): Promise<void>;
  releaseLivePost(gameKey: number): Promise<void>;
}

export interface LivePostSender {
  send(gameKey: number): Promise<{ channelId: string; messageId: string } | null>;
}

export type LivePostOutcome = "posted" | "duplicate" | "failed";

/** Post at most one go live message per game. */
export async function postLiveAnnouncementOnce(
  store: LivePostClaimStore,
  sender: LivePostSender,
  gameKey: number,
): Promise<LivePostOutcome> {
  const claimed = await store.claimLivePost(gameKey);
  if (!claimed) return "duplicate";
  try {
    const sent = await sender.send(gameKey);
    if (!sent) {
      await store.releaseLivePost(gameKey);
      return "failed";
    }
    await store.completeLivePost(gameKey, sent.channelId, sent.messageId);
    return "posted";
  } catch (error) {
    await store.releaseLivePost(gameKey).catch(() => undefined);
    throw error;
  }
}

export const REACTIONS = ["fire", "eyes", "shock", "clap"] as const;
export type ReactionKey = (typeof REACTIONS)[number];

export function isReactionKey(value: unknown): value is ReactionKey {
  return typeof value === "string" && (REACTIONS as readonly string[]).includes(value);
}

export function isPollPick(value: unknown): value is "home" | "away" {
  return value === "home" || value === "away";
}

/** Matches "@bot who's live", "who is live?", "whos live now", "live now". */
export function isWhoIsLivePrompt(prompt: string): boolean {
  const cleaned = prompt
    .toLowerCase()
    .replace(/[^a-z'\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return /^(who'?s|who is|whos) (live|streaming)( now| right now)?$/.test(cleaned) || /^(live now|streams|who'?s on stream)$/.test(cleaned);
}

/**
 * Resolve Watch Party week index and granular CFB 27 display label.
 * API week 1 corresponds to schedule index 1 ("Week 0"), so missing displayed_week
 * uses formatGranularWeekLabel(weekIndex) instead of off-by-one "Week " + apiWeek.
 */
export function resolveWatchPartyWeek(
  displayedWeek: string | null | undefined,
  apiWeek: number,
  season: number,
): { weekIndex: number; weekLabel: string } {
  const trimmed = displayedWeek?.trim();
  const weekIndex = (trimmed ? normalizeScheduleWeekIndex(trimmed, season) : undefined) ?? apiWeek;
  return {
    weekIndex,
    weekLabel: formatGranularWeekLabel(weekIndex),
  };
}
