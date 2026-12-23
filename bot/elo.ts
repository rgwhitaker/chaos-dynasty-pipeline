import { NotFoundError } from "cfb27-dynasty";
import type { DynastyClient, Game, HistoryEntry } from "cfb27-dynasty";
import type { Client } from "discord.js";
import { fetchSendableTextChannel } from "@/bot/channels";
import { areEloMovementNotesEnabled, getAnnounceChannelId, getEloKFactor } from "@/bot/config";
import { getDynastyApiClient } from "@/bot/dynastyStatus";
import type { DynastyStatusSnapshot } from "@/bot/dynastyStatus";
import {
  confirmCoachName,
  detectCoachNameChanges,
  detectMemberChanges,
  ingestHistory,
  ingestSchedule,
  latestCompletedPeriod,
  reconcileCoaches,
  transferMemberResults,
} from "@/bot/eloLedger";
import type { ConfirmCoachResult, EloMember } from "@/bot/eloLedger";
import { logBot, logError, logWarn } from "@/bot/logger";
import { getDynastyAdvanceStore } from "@/bot/store/dynastyAdvanceStore";
import { getDynastyMemberLinkStore } from "@/bot/store/dynastyMemberLinks";
import { getEloStore } from "@/bot/store/eloStore";
import type { EloState } from "@/bot/store/eloStore";
import { normalizeDisplayName } from "@/lib/dynasty/coachName";
import { compareEloPeriods, ELO_START_RATING, eloWinProbability, replayEloGames } from "@/lib/elo";
import type { EloCoach, EloHistoryEntry, EloPeriod, EloRating } from "@/lib/elo";

const MAX_COMMIT_ATTEMPTS = 5;
/** Finished seasons rarely change, so only the newest ones are fetched again. */
const LIVE_SEASONS = 2;
const MAX_NOTE_LENGTH = 1_900;

/**
 * Apply a change to the stored results, re-credit them to registered members,
 * and rebuild the ratings. The change runs again if another update wins the race.
 */
async function updateElo(
  leagueId: number, change: (state: EloState) => void, roster: EloMember[] = [],
): Promise<EloState> {
  const store = getEloStore();
  for (let attempt = 0; attempt < MAX_COMMIT_ATTEMPTS; attempt++) {
    const state = await store.load(leagueId);
    const before = JSON.stringify(state);
    // Stored members stay last so the next sync still sees who they replaced.
    state.members = [
      ...toEloMembers(roster).filter(({ user_id }) => !state.members.some((member) => member.user_id === user_id)),
      ...state.members,
    ];
    const links = await getDynastyMemberLinkStore().listForLeague(leagueId);
    const reconcile = () => Object.assign(
      state, reconcileCoaches(state.coaches, state.games, links, state.members),
    );
    reconcile();
    change(state);
    reconcile();
    state.kFactor = getEloKFactor();
    if (state.revision > 0 && JSON.stringify(state) === before) return state;
    if (await store.commit(leagueId, state, replayEloGames(state.games, state.coaches, state.kFactor))) {
      return state;
    }
  }
  throw new Error("Elo ratings kept changing while they were being saved.");
}

/** Re-credit results after a member link changes. */
export async function refreshEloCoaches(leagueId: number): Promise<void> {
  await updateElo(leagueId, () => {});
}

export interface RegisterEloCoachResult {
  result: ConfirmCoachResult;
  coach?: EloCoach;
}

/**
 * Record or confirm a linked member's in-game coach name. Omitting `coachName`
 * confirms the one on file; `confirm: false` only refreshes the mapping.
 */
export async function registerEloCoach(options: {
  leagueId: number;
  discordUserId: string;
  coachName?: string;
  confirm?: boolean;
  members?: EloMember[];
  transferFromMemberId?: number;
}): Promise<RegisterEloCoachResult> {
  let result: ConfirmCoachResult = "saved";
  const state = await updateElo(options.leagueId, (draft) => {
    result = "saved";
    if (options.confirm !== false || options.coachName) {
      const confirmed = confirmCoachName(draft.coaches, options.discordUserId, options.coachName);
      result = confirmed.result;
      draft.coaches = confirmed.coaches;
    }
    if (options.transferFromMemberId !== undefined) {
      draft.games = transferMemberResults(draft.games, options.transferFromMemberId, options.discordUserId,
        result === "saved" ? options.coachName : undefined);
    }
  }, options.members);
  return {
    result,
    coach: state.coaches.find((coach) => coach.active && coach.discordUserId === options.discordUserId),
  };
}

export interface EloRanking extends EloRating {
  discordUserId: string;
  rank: number;
  coachName: string;
  userName: string;
  memberUserId: number;
  coachNameConfirmed: boolean;
  /** Movement in the latest rated week; 0 for coaches who did not play. */
  ratingChange: number;
  /** Places gained (positive) or lost in the latest rated week. */
  rankChange: number;
}

export interface EloRankings {
  leagueId: number;
  kFactor: number;
  latestWeek?: EloPeriod & { weekLabel: string };
  /** Registered coaches, best first. */
  rankings: EloRanking[];
  /** Provisional ratings for coaches who have not registered. */
  unregistered: EloRating[];
  /** Newest first. */
  recentChanges: Array<EloHistoryEntry & { name: string; opponentName: string }>;
}

function byRating(a: { rating: number; name: string }, b: { rating: number; name: string }): number {
  return b.rating - a.rating || a.name.localeCompare(b.name);
}

/**
 * Current ordered rankings with recent movement, for chat, notes, and matchup
 * previews. Undefined until the backfill has finished, so callers never see
 * ratings built from part of the league's history.
 */
export async function getEloRankings(leagueId?: number): Promise<EloRankings | undefined> {
  const data = await getEloStore().loadRankings(leagueId);
  if (!data?.backfilledAt) return undefined;

  const latest = data.history.at(-1);
  const weekly = new Map<string, number>();
  for (const entry of data.history) {
    if (!latest || compareEloPeriods(entry, latest) !== 0) continue;
    weekly.set(entry.playerKey,
      (weekly.get(entry.playerKey) ?? 0) + entry.ratingAfter - entry.ratingBefore);
  }

  let displayByDiscord = new Map<string, string>();
  let displayByMember = new Map<number, string>();
  try {
    const links = await getDynastyMemberLinkStore().listForLeague(data.leagueId);
    displayByDiscord = new Map(
      links.flatMap((link) => {
        const name = normalizeDisplayName(link.displayName);
        return name ? [[link.discordUserId, name] as [string, string]] : [];
      }),
    );
    displayByMember = new Map(
      links.flatMap((link) => {
        const name = normalizeDisplayName(link.displayName);
        return name ? [[link.memberUserId, name] as [number, string]] : [];
      }),
    );
  } catch (error) {
    logError("Failed to load Dynasty member links for Elo rankings; falling back to stored coach names", error);
  }

  const coaches = new Map(data.coaches.filter((coach) => coach.active)
    .map((coach) => [coach.discordUserId, coach]));
  const registered = data.ratings.flatMap((rating) => {
    const coach = rating.discordUserId ? coaches.get(rating.discordUserId) : undefined;
    if (!coach) return [];
    const preferredName =
      displayByDiscord.get(coach.discordUserId) ??
      displayByMember.get(coach.memberUserId) ??
      coach.coachName;
    return [{
      ...rating,
      discordUserId: coach.discordUserId,
      name: preferredName,
      coachName: preferredName,
      userName: coach.userName,
      memberUserId: coach.memberUserId,
      coachNameConfirmed: coach.confirmed,
      ratingChange: weekly.get(rating.playerKey) ?? 0,
    }];
  }).sort(byRating);
  const previousOrder = registered
    .map((entry) => ({ ...entry, rating: entry.rating - entry.ratingChange }))
    .sort(byRating)
    .map((entry) => entry.discordUserId);
  const names = new Map(
    data.ratings.map((rating) => {
      const coach = rating.discordUserId ? coaches.get(rating.discordUserId) : undefined;
      const preferredName = coach
        ? (displayByDiscord.get(coach.discordUserId) ??
           displayByMember.get(coach.memberUserId) ??
           rating.name)
        : rating.name;
      return [rating.playerKey, preferredName];
    }),
  );

  return {
    leagueId: data.leagueId,
    kFactor: data.kFactor,
    ...(latest ? { latestWeek: {
      season: latest.season, stage: latest.stage, week: latest.week, weekLabel: latest.weekLabel,
    } } : {}),
    rankings: registered.map((entry, index) => ({
      ...entry,
      rank: index + 1,
      rankChange: previousOrder.indexOf(entry.discordUserId) - index,
    })),
    unregistered: data.ratings.filter((rating) => !rating.discordUserId).sort(byRating),
    recentChanges: [...data.history].reverse().map((entry) => ({
      ...entry,
      name: names.get(entry.playerKey) ?? "Unknown",
      opponentName: names.get(entry.opponentKey) ?? "Unknown",
    })),
  };
}

export interface EloMatchup {
  coachOne: EloRanking;
  coachTwo: EloRanking;
  coachOneWinProbability: number;
  coachTwoWinProbability: number;
}

/** Win probabilities for two registered Discord members, for matchup previews. */
export function getEloMatchup(
  rankings: EloRankings, discordUserOne: string, discordUserTwo: string,
): EloMatchup | undefined {
  const coachOne = rankings.rankings.find((entry) => entry.discordUserId === discordUserOne);
  const coachTwo = rankings.rankings.find((entry) => entry.discordUserId === discordUserTwo);
  if (!coachOne || !coachTwo || coachOne === coachTwo) return undefined;
  const probability = eloWinProbability(coachOne.rating, coachTwo.rating);
  return {
    coachOne, coachTwo, coachOneWinProbability: probability, coachTwoWinProbability: 1 - probability,
  };
}

function signed(value: number): string {
  const rounded = Math.round(value);
  return rounded > 0 ? `+${rounded}` : String(rounded);
}

/** Rankings as attributed JSON lines for the Grok chat context. */
export function formatEloContext(rankings: EloRankings, teams: ReadonlyMap<number, string>): string {
  const week = rankings.latestWeek;
  return [
    `Elo settings: start ${ELO_START_RATING}, K ${rankings.kFactor}. ` +
      (week ? `rating_change and rank_change cover ${week.season} ${week.weekLabel}.` : "No games are rated yet."),
    ...rankings.rankings.map((entry) => JSON.stringify({
      rank: entry.rank,
      coach: entry.coachName,
      user_name: entry.userName,
      discord_user_id: entry.discordUserId,
      current_team: teams.get(entry.memberUserId) ?? null,
      elo: Math.round(entry.rating),
      record: `${entry.wins}-${entry.losses}${entry.ties ? `-${entry.ties}` : ""}`,
      rating_change: Math.round(entry.ratingChange),
      rank_change: entry.rankChange,
    })),
    ...(rankings.unregistered.length ? [
      "Provisional Elo for coaches who have not registered (unranked, JSON):",
      ...rankings.unregistered.map((entry) => JSON.stringify({
        coach: entry.name, elo: Math.round(entry.rating),
        record: `${entry.wins}-${entry.losses}${entry.ties ? `-${entry.ties}` : ""}`,
      })),
    ] : []),
    "Recent Elo changes, newest first (JSON):",
    ...rankings.recentChanges.map((entry) => JSON.stringify({
      season: entry.season, week: entry.weekLabel, coach: entry.name, opponent: entry.opponentName,
      result: entry.result, elo_before: Math.round(entry.ratingBefore), elo_after: Math.round(entry.ratingAfter),
    })),
  ].join("\n");
}

export function formatEloMovementNote(rankings: EloRankings): string | undefined {
  const week = rankings.latestWeek;
  const movers = rankings.rankings.filter((entry) => entry.ratingChange !== 0);
  if (!week || !movers.length) return undefined;
  let note = `**Elo movement: ${week.season} ${week.weekLabel}**`;
  for (const entry of movers) {
    const places = entry.rankChange > 0 ? `, up ${entry.rankChange}`
      : entry.rankChange < 0 ? `, down ${-entry.rankChange}` : "";
    const line = `\n#${entry.rank} ${entry.coachName}: ${Math.round(entry.rating)} (${signed(entry.ratingChange)}${places})`;
    if (note.length + line.length > MAX_NOTE_LENGTH) break;
    note += line;
  }
  return note;
}

async function postMovementNote(
  client: Client, leagueId: number, period: EloPeriod | undefined, baseline: EloPeriod | undefined,
): Promise<void> {
  if (!areEloMovementNotesEnabled() || !period) return;
  if (baseline && compareEloPeriods(period, baseline) <= 0) return;
  const channelId = getAnnounceChannelId();
  if (!channelId) {
    logWarn("ANNOUNCE_CHANNEL_ID is required to post Elo movement notes.");
    return;
  }
  const rankings = await getEloRankings(leagueId);
  if (!rankings?.latestWeek || compareEloPeriods(rankings.latestWeek, period) !== 0) return;
  const note = formatEloMovementNote(rankings);
  if (!note) return;

  const store = getDynastyAdvanceStore();
  const periodKey = `${leagueId}:${period.season}:elo-${period.stage}-${period.week}`;
  if (!await store.claimNotification(leagueId, periodKey, "elo-movement")) return;
  try {
    const channel = await fetchSendableTextChannel(client, channelId);
    if (!channel) throw new Error("The Elo movement channel is unavailable.");
    await channel.send({ content: note, allowedMentions: { parse: [] } });
    await store.completeNotification(leagueId, periodKey, "elo-movement");
  } catch (error) {
    await store.releaseNotification(leagueId, periodKey, "elo-movement");
    throw error;
  }
}

function toEloMembers(members: EloMember[]): EloMember[] {
  return members.map(({ user_id, user_name, team_key, team_name }) =>
    ({ user_id, user_name, team_key, team_name }));
}

const globalForEloSync = globalThis as typeof globalThis & {
  eloSyncRunning?: boolean;
  eloSyncedVersion?: string;
  eloMissingHistoryLogged?: boolean;
};

/** A fresh league's /history returns 404 until the API has read league history. */
function isHistoryNotReadYet(error: unknown): boolean {
  return error instanceof NotFoundError && error.status === 404;
}

/** Fetch what is missing. A failure keeps the seasons read so far, so a backfill can resume. */
async function fetchResults(api: DynastyClient, leagueId: number, syncedSeasons: number[]): Promise<{
  schedules: Map<number, Game[]>; history?: HistoryEntry[]; error?: unknown;
}> {
  const schedules = new Map<number, Game[]>();
  const check = <T extends { league_id: number }>(response: T): T => {
    if (response.league_id !== leagueId) throw new Error("The Dynasty API returned another league's results.");
    return response;
  };
  try {
    const seasons = [...check(await api.listSeasons()).data].sort((a, b) => a - b);
    const live = seasons.slice(-LIVE_SEASONS);
    for (const season of seasons) {
      if (syncedSeasons.includes(season) && !live.includes(season)) continue;
      schedules.set(season, check(await api.listSchedule({ season, user_games: true })).data);
    }
    let history: HistoryEntry[];
    try {
      history = check(await api.listLeagueHistory()).data;
    } catch (historyError) {
      if (!isHistoryNotReadYet(historyError)) throw historyError;
      history = [];
      if (!globalForEloSync.eloMissingHistoryLogged) {
        globalForEloSync.eloMissingHistoryLogged = true;
        logBot("Dynasty API has no league history yet; Elo uses schedule results only.");
      }
    }
    return { schedules, history };
  } catch (error) {
    return { schedules, error };
  }
}

/**
 * Backfill and live updates share this path: read any results that may have
 * changed, then rebuild the ratings. Skipped while the API data is unchanged.
 */
export async function syncEloRankings(client: Client, snapshot: DynastyStatusSnapshot): Promise<void> {
  const { response, links } = snapshot;
  const leagueId = response.league_id;
  const version = JSON.stringify([leagueId, response.data_version,
    links.map((link) => [link.discordUserId, link.memberUserId])]);
  if (globalForEloSync.eloSyncRunning || globalForEloSync.eloSyncedVersion === version) return;
  globalForEloSync.eloSyncRunning = true;
  try {
    const { syncedSeasons } = await getEloStore().load(leagueId);
    const { schedules, history, error } = await fetchResults(getDynastyApiClient(), leagueId, syncedSeasons);
    const completed = latestCompletedPeriod([...schedules.values()].flat());

    let changes: string[] = [];
    let backfilled = false;
    const state = await updateElo(leagueId, (draft) => {
      const previousGames = draft.games;
      changes = detectMemberChanges(draft.members, response.data);
      draft.members = toEloMembers(response.data);
      for (const schedule of schedules.values()) draft.games = ingestSchedule(draft.games, schedule);
      draft.syncedSeasons = [...new Set([...draft.syncedSeasons, ...schedules.keys()])].sort((a, b) => a - b);
      backfilled = false;
      if (!history) return;
      draft.games = ingestHistory(draft.games, history);
      if (draft.backfilledAt) {
        const credited = reconcileCoaches(draft.coaches, draft.games, links, draft.members);
        changes.push(...detectCoachNameChanges(previousGames, credited.games, credited.coaches));
      } else {
        draft.backfilledAt = new Date().toISOString();
        draft.noteBaseline = completed;
        backfilled = true;
      }
    });
    for (const change of changes) logBot(`Coaching change: ${change}. Use /register to update the Elo mapping.`);
    if (error) throw error;
    if (backfilled) logBot(`Elo backfill rated ${state.games.length} user-vs-user games.`);
    globalForEloSync.eloSyncedVersion = version;

    try {
      await postMovementNote(client, leagueId, completed, state.noteBaseline);
    } catch (noteError) {
      globalForEloSync.eloSyncedVersion = undefined;
      logError("Failed to post the Elo movement note", noteError);
    }
  } finally {
    globalForEloSync.eloSyncRunning = false;
  }
}
