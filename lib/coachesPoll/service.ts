import type { Standing } from "cfb27-dynasty";
import { getDynastyApiClient } from "@/bot/dynastyStatus";
import { formatGranularWeekLabel } from "@/lib/season/labels";
import { hasSupabaseServiceCredentials } from "@/lib/supabase/service";
import type { NavMeta } from "@/lib/website/dashboardData";
import { loadLeaguePickemContext } from "@/lib/pickem/service";
import type { PickemCoachInfo } from "@/lib/pickem/types";
import { evaluatePollLock, type PollLockState, type PollOverride } from "./locking";
import {
  apTeamsMissingFromConsensus,
  computeConsensus,
  validateBallot,
  type ConsensusRow,
  type PollBallot,
  type PollTeam,
} from "./scoring";
import { getCoachesPollStore, type ApRankEntry, type CoachesPollStore, type PollWeekRow } from "./store";

async function safe<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch {
    return fallback;
  }
}

export interface PollVoter {
  discordUserId: string | null;
  displayName: string;
  teamName: string;
  voted: boolean;
}

export interface RevealedBallot {
  coachDisplayName: string;
  rankings: Array<{ rank: number; teamName: string }>;
}

export interface CoachesPollPageData {
  nav: NavMeta;
  seasonYear: number;
  currentWeekIndex: number;
  activeWeekIndex: number;
  activeWeekLabel: string;
  weeks: Array<{ weekIndex: number; weekLabel: string }>;
  lockState: PollLockState;
  commissionerOverride: PollOverride;
  teams: PollTeam[];
  defaultTeamKeys: number[];
  viewerBallot: Array<{ rank: number; teamKey: number; teamName: string }> | null;
  viewerIsMember: boolean;
  consensus: ConsensusRow[];
  apTop25: ApRankEntry[];
  apMissing: Array<{ teamKey: number; teamName: string; apRank: number }>;
  voters: PollVoter[];
  revealedBallots: RevealedBallot[] | null;
  ballotCount: number;
  hasPreviousPoll: boolean;
  storageReady: boolean;
}

interface PollContext {
  dynastyId: string;
  seasonYear: number;
  currentWeekIndex: number;
  effectiveDeadlineIso: string | null;
  coaches: PickemCoachInfo[];
  nav: NavMeta;
  standings: Standing[];
}

async function loadPollContext(): Promise<PollContext> {
  const [ctx, standingsResp] = await Promise.all([
    loadLeaguePickemContext(),
    safe(() => getDynastyApiClient().listStandings(undefined, { timeoutMs: 8_000 }), undefined),
  ]);
  return {
    dynastyId: ctx.dynastyId,
    seasonYear: ctx.seasonYear,
    currentWeekIndex: ctx.currentWeekIndex,
    effectiveDeadlineIso: ctx.effectiveDeadlineIso,
    coaches: ctx.coaches,
    nav: ctx.nav,
    standings: standingsResp?.data ?? [],
  };
}

function buildTeams(standings: Standing[], coaches: PickemCoachInfo[]): PollTeam[] {
  const memberByTeamKey = new Map(coaches.map((c) => [c.teamKey, c.displayName]));
  return standings
    .map((s) => ({
      teamKey: s.team_key,
      teamName: s.name,
      conference: s.conference,
      apRank: typeof s.rank === "number" && s.rank >= 1 && s.rank <= 25 ? s.rank : null,
      record: s.record,
      isMemberTeam: memberByTeamKey.has(s.team_key),
      memberName: memberByTeamKey.get(s.team_key) ?? null,
    }))
    .sort((a, b) => a.teamName.localeCompare(b.teamName));
}

function liveApTop25(standings: Standing[]): ApRankEntry[] {
  return standings
    .filter((s) => typeof s.rank === "number" && s.rank >= 1 && s.rank <= 25)
    .map((s) => ({ teamKey: s.team_key, teamName: s.name, apRank: s.rank }))
    .sort((a, b) => a.apRank - b.apRank);
}

async function ensureWeek(
  ctx: PollContext,
  weekIndex: number,
  store: CoachesPollStore,
): Promise<PollWeekRow> {
  const existing = await store.getWeek(ctx.dynastyId, ctx.seasonYear, weekIndex);
  const isCurrent = weekIndex === ctx.currentWeekIndex;
  const liveAp = liveApTop25(ctx.standings);
  const lockAt = isCurrent ? (ctx.effectiveDeadlineIso ?? existing?.lockAt ?? null) : (existing?.lockAt ?? null);
  const apRanks = isCurrent && liveAp.length > 0 ? liveAp : (existing?.apRanks ?? liveAp);
  const unchanged =
    existing &&
    existing.lockAt === lockAt &&
    JSON.stringify(existing.apRanks) === JSON.stringify(apRanks);
  if (unchanged && existing) return existing;
  return store.upsertWeek({
    dynastyId: ctx.dynastyId,
    seasonYear: ctx.seasonYear,
    weekIndex,
    weekLabel: formatGranularWeekLabel(weekIndex),
    lockAt,
    apRanks,
  });
}

export async function loadCoachesPollPageData(
  viewerDiscordUserId: string | null,
  requestedWeekIndex?: number,
): Promise<CoachesPollPageData> {
  const ctx = await loadPollContext();
  const targetWeek =
    typeof requestedWeekIndex === "number" && Number.isInteger(requestedWeekIndex) && requestedWeekIndex >= 0
      ? requestedWeekIndex
      : ctx.currentWeekIndex;
  const teams = buildTeams(ctx.standings, ctx.coaches);
  const defaultTeamKeys = [
    ...liveApTop25(ctx.standings).map((t) => t.teamKey),
    ...teams.filter((t) => t.isMemberTeam && t.apRank === null).map((t) => t.teamKey),
  ];
  const viewerIsMember =
    viewerDiscordUserId !== null && ctx.coaches.some((c) => c.discordUserId === viewerDiscordUserId);

  const base = {
    nav: ctx.nav,
    seasonYear: ctx.seasonYear,
    currentWeekIndex: ctx.currentWeekIndex,
    activeWeekIndex: targetWeek,
    activeWeekLabel: formatGranularWeekLabel(targetWeek),
    teams,
    defaultTeamKeys,
    viewerIsMember,
  };

  if (!hasSupabaseServiceCredentials()) {
    const apTop25 = liveApTop25(ctx.standings);
    return {
      ...base,
      weeks: [{ weekIndex: targetWeek, weekLabel: formatGranularWeekLabel(targetWeek) }],
      lockState: evaluatePollLock({
        weekIndex: targetWeek,
        currentWeekIndex: ctx.currentWeekIndex,
        lockAtIso: ctx.effectiveDeadlineIso,
        commissionerOverride: null,
      }),
      commissionerOverride: null,
      viewerBallot: null,
      consensus: [],
      apTop25,
      apMissing: apTop25,
      voters: ctx.coaches.map((c) => ({ discordUserId: c.discordUserId, displayName: c.displayName, teamName: c.teamName, voted: false })),
      revealedBallots: null,
      ballotCount: 0,
      hasPreviousPoll: false,
      storageReady: false,
    };
  }

  const store = getCoachesPollStore();
  if (targetWeek === ctx.currentWeekIndex || !(await store.getWeek(ctx.dynastyId, ctx.seasonYear, targetWeek))) {
    await ensureWeek(ctx, targetWeek, store);
  }
  if (targetWeek !== ctx.currentWeekIndex) {
    await ensureWeek(ctx, ctx.currentWeekIndex, store);
  }
  const week = (await store.getWeek(ctx.dynastyId, ctx.seasonYear, targetWeek)) as PollWeekRow;

  const [weeks, ballots, prevBallots] = await Promise.all([
    store.listWeeks(ctx.dynastyId, ctx.seasonYear),
    store.listBallots(ctx.dynastyId, ctx.seasonYear, targetWeek),
    targetWeek > 0 ? store.listBallots(ctx.dynastyId, ctx.seasonYear, targetWeek - 1) : Promise.resolve([]),
  ]);

  const lockState = evaluatePollLock({
    weekIndex: targetWeek,
    currentWeekIndex: ctx.currentWeekIndex,
    lockAtIso: week.lockAt,
    commissionerOverride: week.commissionerOverride,
  });

  const apTop25 = week.apRanks.length > 0 ? week.apRanks : liveApTop25(ctx.standings);
  const apMap = new Map(apTop25.map((a) => [a.teamKey, a.apRank]));

  const previousConsensus =
    prevBallots.length > 0
      ? computeConsensus(prevBallots as PollBallot[], null, new Map()).map((r) => ({ teamKey: r.teamKey, rank: r.rank }))
      : null;
  const consensus = computeConsensus(ballots as PollBallot[], previousConsensus, apMap);

  const votedIds = new Set(ballots.map((b) => b.discordUserId));
  const voters: PollVoter[] = ctx.coaches.map((c) => ({
    discordUserId: c.discordUserId,
    displayName: c.displayName,
    teamName: c.teamName,
    voted: c.discordUserId !== null && votedIds.has(c.discordUserId),
  }));

  const viewerRow = viewerDiscordUserId ? ballots.find((b) => b.discordUserId === viewerDiscordUserId) : undefined;

  const orderByCoach = new Map(ctx.coaches.map((c, i) => [c.discordUserId ?? `${i}`, i]));
  const revealedBallots = lockState.locked
    ? [...ballots]
        .sort((a, b) => (orderByCoach.get(a.discordUserId) ?? 99) - (orderByCoach.get(b.discordUserId) ?? 99))
        .map((b) => ({
          coachDisplayName: b.coachDisplayName,
          rankings: b.rankings.map((r) => ({ rank: r.rank, teamName: r.teamName })),
        }))
    : null;

  const weekOptions = weeks.map((w) => ({ weekIndex: w.weekIndex, weekLabel: w.weekLabel }));
  if (!weekOptions.some((w) => w.weekIndex === ctx.currentWeekIndex)) {
    weekOptions.push({ weekIndex: ctx.currentWeekIndex, weekLabel: formatGranularWeekLabel(ctx.currentWeekIndex) });
  }
  weekOptions.sort((a, b) => a.weekIndex - b.weekIndex);

  return {
    ...base,
    weeks: weekOptions,
    lockState,
    commissionerOverride: week.commissionerOverride,
    viewerBallot: viewerRow ? viewerRow.rankings : null,
    consensus,
    apTop25,
    apMissing: apTeamsMissingFromConsensus(consensus, apTop25),
    voters,
    revealedBallots,
    ballotCount: ballots.length,
    hasPreviousPoll: previousConsensus !== null,
    storageReady: true,
  };
}

export interface SubmitBallotResult {
  ok: boolean;
  status?: 400 | 403 | 409 | 503;
  error?: string;
}

export async function submitMemberBallot(
  member: { discordUserId: string; displayName: string; teamKey: number },
  input: { weekIndex: number; teamKeys: unknown },
  storeOverride?: CoachesPollStore,
): Promise<SubmitBallotResult> {
  const ctx = await loadPollContext();
  const store = storeOverride ?? getCoachesPollStore();
  const coach = ctx.coaches.find((c) => c.discordUserId === member.discordUserId);
  if (!coach) {
    return { ok: false, status: 403, error: "Only linked Chaos Dynasty league members can vote in the Coaches Poll." };
  }

  const week = await ensureWeek(ctx, input.weekIndex, store);
  const lock = evaluatePollLock({
    weekIndex: input.weekIndex,
    currentWeekIndex: ctx.currentWeekIndex,
    lockAtIso: week.lockAt,
    commissionerOverride: week.commissionerOverride,
  });
  if (lock.locked) {
    return { ok: false, status: 409, error: "Ballots for this week are locked." };
  }

  const teams = buildTeams(ctx.standings, ctx.coaches);
  if (teams.length === 0) {
    return { ok: false, status: 503, error: "The team list is unavailable right now. Try again shortly." };
  }
  const valid = validateBallot(input.teamKeys, new Map(teams.map((t) => [t.teamKey, t])));
  if (!valid.ok) return { ok: false, status: 400, error: valid.error };

  await store.upsertBallot({
    dynastyId: ctx.dynastyId,
    seasonYear: ctx.seasonYear,
    weekIndex: input.weekIndex,
    discordUserId: member.discordUserId,
    coachDisplayName: coach.displayName || member.displayName,
    coachTeamKey: coach.teamKey,
    rankings: valid.rankings,
  });
  return { ok: true };
}

export interface CommissionerPollWeek {
  weekIndex: number;
  weekLabel: string;
  locked: boolean;
  reason: string;
  commissionerOverride: PollOverride;
  ballotCount: number;
}

export async function loadCommissionerPollState(): Promise<{ currentWeekIndex: number; weeks: CommissionerPollWeek[] }> {
  const ctx = await loadPollContext();
  const store = getCoachesPollStore();
  await ensureWeek(ctx, ctx.currentWeekIndex, store);
  const weeks = await store.listWeeks(ctx.dynastyId, ctx.seasonYear);
  const out: CommissionerPollWeek[] = [];
  for (const w of weeks) {
    const lock = evaluatePollLock({
      weekIndex: w.weekIndex,
      currentWeekIndex: ctx.currentWeekIndex,
      lockAtIso: w.lockAt,
      commissionerOverride: w.commissionerOverride,
    });
    const ballots = await store.listBallots(ctx.dynastyId, ctx.seasonYear, w.weekIndex);
    out.push({
      weekIndex: w.weekIndex,
      weekLabel: w.weekLabel,
      locked: lock.locked,
      reason: lock.reason,
      commissionerOverride: w.commissionerOverride,
      ballotCount: ballots.length,
    });
  }
  return { currentWeekIndex: ctx.currentWeekIndex, weeks: out.reverse() };
}

export async function commissionerSetPollWeek(
  weekIndex: number,
  action: "lock" | "reopen" | "auto",
  commissionerDiscordId: string,
): Promise<void> {
  const ctx = await loadPollContext();
  const store = getCoachesPollStore();
  await ensureWeek(ctx, weekIndex, store);
  const override: PollOverride = action === "lock" ? "locked" : action === "reopen" ? "open" : null;
  await store.setOverride(ctx.dynastyId, ctx.seasonYear, weekIndex, override, commissionerDiscordId);
}
