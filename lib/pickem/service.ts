import type { Game, Standing } from "cfb27-dynasty";
import { getLeagueConfig } from "@/bot/config";
import { resolveCoachDisplayName, isDynastySyncAccount } from "@/bot/dynastyMembers";
import { getDynastyApiClient, getDynastyStatusSnapshot } from "@/bot/dynastyStatus";
import { resolveEffectiveDeadline } from "@/bot/effectiveDeadline";
import { getSeasonContextService } from "@/bot/seasonContext";
import { getDynastyMemberLinkStore } from "@/bot/store/dynastyMemberLinks";
import { getReadyStore } from "@/bot/store/readyStore";
import { teamLogoSlug } from "@/bot/ui/teamLogos";
import { isSeasonContextReadsEnabled } from "@/lib/season";
import { formatInGameWeekLabel } from "@/lib/season/labels";
import { hasSupabaseServiceCredentials } from "@/lib/supabase/service";
import type { NavMeta } from "@/lib/website/dashboardData";
import { loadSportsbookPageData } from "@/lib/website/sportsbookSources";
import { evaluateWeekLock, isGameLockedForPick } from "./locking";
import {
  computeSeasonLeaderboard,
  computeWeeklyLeaderboard,
  scorePickAgainstGame,
} from "./scoring";
import { buildNotableSlate, computeAtsWinnerSide, type SlateSpreadLine } from "./slate";
import { getPickemStore, type PickemStore } from "./store";
import {
  computeSurvivorBoard,
  scoreSurvivorPickAgainstGame,
  validateSurvivorPick,
} from "./survivor";
import type {
  PickemCoachInfo,
  PickemGameRow,
  PickemPickMode,
  PickemPickRow,
  PickemPickSide,
  PickemTiebreakerRow,
  PickemWeekRow,
  PickemWeekStatus,
  SeasonLeaderboardEntry,
  SurvivorBoardMember,
  SurvivorPickResultStatus,
  SurvivorPickRow,
  SurvivorSelectableTeam,
  SurvivorSettingsRow,
  WeekLockState,
  WeeklyLeaderboardEntry,
} from "./types";

async function safe<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch {
    return fallback;
  }
}

export interface LeaguePickemContext {
  dynastyId: string;
  leagueId: number;
  leagueName: string;
  seasonYear: number;
  currentWeekIndex: number;
  currentWeekLabel: string;
  effectiveDeadlineIso: string | null;
  coaches: PickemCoachInfo[];
  games: Game[];
  rankByTeamKey: Map<number, number>;
  spreadLines: SlateSpreadLine[];
  nav: NavMeta;
}

function buildRankMap(standings: Standing[]): Map<number, number> {
  const map = new Map<number, number>();
  for (const s of standings) {
    const rank = (s as unknown as { poll_rank?: number; rank?: number; ap_rank?: number }).poll_rank
      ?? (s as unknown as { rank?: number }).rank
      ?? (s as unknown as { ap_rank?: number }).ap_rank;
    const teamKey = (s as unknown as { team_key?: number }).team_key;
    if (typeof teamKey === "number" && typeof rank === "number" && rank >= 1 && rank <= 25) {
      map.set(teamKey, rank);
    }
  }
  return map;
}

export async function loadLeaguePickemContext(): Promise<LeaguePickemContext> {
  const cfg = getLeagueConfig();
  const [snapshot, leagueResp, standingsResp] = await Promise.all([
    safe(() => getDynastyStatusSnapshot({ cacheMaxAgeMs: 15_000, timeoutMs: 8_000 }), undefined),
    safe(() => getDynastyApiClient().getLeague({ timeoutMs: 8_000 }), undefined),
    safe(() => getDynastyApiClient().listStandings(undefined, { timeoutMs: 8_000 }), undefined),
  ]);

  const league = leagueResp?.data;
  const leagueId = league?.league_id ?? snapshot?.response.league_id ?? 0;
  const dynastyId = cfg.dynastyId || String(leagueId || "default");
  const supaReady = hasSupabaseServiceCredentials();

  const seasonCtx =
    supaReady && isSeasonContextReadsEnabled()
      ? await safe(() => getSeasonContextService().getActiveSeasonContext(dynastyId), undefined)
      : undefined;

  const seasonYear =
    seasonCtx?.seasonYear ??
    snapshot?.response.period.season ??
    league?.calendar_year ??
    league?.seasons?.[0] ??
    2026;
  const currentWeekIndex = seasonCtx?.weekIndex ?? 1;
  const currentWeekLabel = formatInGameWeekLabel(currentWeekIndex);

  let effectiveDeadlineIso: string | null = null;
  if (seasonCtx?.effectiveDeadline?.kind === "deadline") {
    effectiveDeadlineIso = seasonCtx.effectiveDeadline.iso;
  } else if (supaReady) {
    const weekState = await safe(() => getReadyStore().getWeekState(), undefined);
    if (weekState) {
      const eff = resolveEffectiveDeadline({ week: weekState });
      if (eff.kind === "deadline") {
        effectiveDeadlineIso = eff.iso;
      }
    }
  }

  const [links, scheduleResp, sbData] = await Promise.all([
    leagueId > 0 && supaReady
      ? safe(() => getDynastyMemberLinkStore().listForLeague(leagueId), [])
      : Promise.resolve([]),
    safe(
      () => getDynastyApiClient().listSchedule({ season: seasonYear }, { timeoutMs: 8_000 }),
      undefined,
    ),
    safe(() => loadSportsbookPageData(undefined), undefined),
  ]);

  const linkByMemberId = new Map(links.map((l) => [l.memberUserId, l]));
  const linkByTeamKey = new Map(links.map((l) => [l.teamKey, l]));

  const coaches: PickemCoachInfo[] = [];
  if (snapshot?.response.data) {
    for (const m of snapshot.response.data) {
      if (isDynastySyncAccount(m)) continue;
      const link = linkByMemberId.get(m.user_id) ?? linkByTeamKey.get(m.team_key);
      const displayName = resolveCoachDisplayName({
        displayName: link?.displayName,
        userName: m.user_name,
      });
      coaches.push({
        discordUserId: link?.discordUserId ?? null,
        memberUserId: m.user_id,
        teamKey: m.team_key,
        teamName: m.team_name,
        displayName,
        gamertag: m.user_name,
        logoSlug: teamLogoSlug(m.team_name),
      });
    }
  }

  const spreadLines: SlateSpreadLine[] = [];
  if (sbData?.board?.pvpHeadlineBoard) {
    for (const g of sbData.board.pvpHeadlineBoard) {
      const parsedKey = Number(g.gameId);
      spreadLines.push({
        gameKey: Number.isFinite(parsedKey) ? parsedKey : undefined,
        homeTeamName: g.homeTeamName,
        awayTeamName: g.awayTeamName,
        spreadHome: g.spreadHome,
        overUnder: g.overUnder,
      });
    }
  }

  const syncKind: "Light" | "Weekly" =
    (league?.seasons?.length ?? 0) > 0 ? "Weekly" : "Light";

  return {
    dynastyId,
    leagueId,
    leagueName: league?.name ?? "ChaosTwo",
    seasonYear,
    currentWeekIndex,
    currentWeekLabel,
    effectiveDeadlineIso,
    coaches,
    games: scheduleResp?.data ?? [],
    rankByTeamKey: buildRankMap(standingsResp?.data ?? []),
    spreadLines,
    nav: {
      weekLabel: currentWeekLabel,
      syncKind,
      leagueName: league?.name ?? "ChaosTwo",
      seasonYear,
    },
  };
}

export interface SyncWeekResult {
  week: PickemWeekRow;
  games: PickemGameRow[];
  newlyScored: boolean;
}

export async function syncPickemWeek(
  ctx: LeaguePickemContext,
  weekIndex: number,
  store: PickemStore = getPickemStore(),
): Promise<SyncWeekResult> {
  const weekLabel = formatInGameWeekLabel(weekIndex);
  const existingWeek = await store.getWeek(ctx.dynastyId, ctx.seasonYear, weekIndex);
  const existingGames = await store.listGamesForWeek(ctx.dynastyId, ctx.seasonYear, weekIndex);
  const existingByGameKey = new Map(existingGames.map((g) => [g.gameKey, g]));

  const freshSlate = buildNotableSlate({
    dynastyId: ctx.dynastyId,
    seasonYear: ctx.seasonYear,
    weekIndex,
    games: ctx.games,
    coaches: ctx.coaches,
    rankByTeamKey: ctx.rankByTeamKey,
    spreadLines: ctx.spreadLines,
  });

  /* Preserve commissioner overrides and locked spreads on existing games. */
  const mergedGames: PickemGameRow[] = freshSlate.map((g) => {
    const prev = existingByGameKey.get(g.gameKey);
    if (!prev) return g;
    const spreadHome = prev.spreadHome ?? g.spreadHome;
    const overUnder = prev.overUnder ?? g.overUnder;
    if (prev.commissionerOverride) {
      return {
        ...g,
        spreadHome,
        overUnder,
        isTiebreaker: prev.isTiebreaker,
        isPlayed: prev.isPlayed,
        homeScore: prev.homeScore,
        awayScore: prev.awayScore,
        winnerTeamKey: prev.winnerTeamKey,
        atsWinnerSide: prev.atsWinnerSide,
        commissionerOverride: true,
      };
    }
    const atsWinnerSide =
      g.isPlayed && g.homeScore !== null && g.awayScore !== null
        ? computeAtsWinnerSide(g.homeScore, g.awayScore, spreadHome)
        : null;
    return {
      ...g,
      spreadHome,
      overUnder,
      isTiebreaker: prev.isTiebreaker,
      atsWinnerSide,
    };
  });

  if (mergedGames.length > 0 && !mergedGames.some((g) => g.isTiebreaker)) {
    mergedGames[0].isTiebreaker = true;
  }

  await store.upsertGames(mergedGames);

  const tbGame = mergedGames.find((g) => g.isTiebreaker) ?? mergedGames[0] ?? null;
  const tbActual =
    tbGame && tbGame.isPlayed && tbGame.homeScore !== null && tbGame.awayScore !== null
      ? tbGame.homeScore + tbGame.awayScore
      : existingWeek?.tiebreakerActualTotal ?? null;

  const allPlayed = mergedGames.length > 0 && mergedGames.every((g) => g.isPlayed);
  const wasScored = existingWeek?.status === "scored";
  const nextStatus: PickemWeekStatus = allPlayed
    ? "scored"
    : existingWeek?.status ?? "open";
  const lockAt =
    weekIndex === ctx.currentWeekIndex
      ? (ctx.effectiveDeadlineIso ?? existingWeek?.lockAt ?? null)
      : (existingWeek?.lockAt ?? null);

  const savedWeek = await store.upsertWeek({
    dynastyId: ctx.dynastyId,
    leagueId: ctx.leagueId,
    seasonYear: ctx.seasonYear,
    weekIndex,
    weekLabel,
    status: nextStatus,
    lockAt,
    tiebreakerGameKey: tbGame?.gameKey ?? existingWeek?.tiebreakerGameKey ?? null,
    tiebreakerActualTotal: tbActual,
    scoredAt: allPlayed ? (existingWeek?.scoredAt ?? new Date().toISOString()) : existingWeek?.scoredAt ?? null,
  });

  /* Score Pick'em picks for any played games in this week. */
  const picks = await store.listPicksForWeek(ctx.dynastyId, ctx.seasonYear, weekIndex);
  const gameMap = new Map(mergedGames.map((g) => [g.gameKey, g]));
  const updatedPicks: PickemPickRow[] = [];

  for (const pick of picks) {
    if (pick.commissionerOverride) continue;
    const game = gameMap.get(pick.gameKey);
    if (!game) continue;
    const outcome = scorePickAgainstGame(game, pick);
    if (
      outcome.resultStatus !== pick.resultStatus ||
      outcome.pointsAwarded !== pick.pointsAwarded
    ) {
      updatedPicks.push({
        ...pick,
        resultStatus: outcome.resultStatus,
        pointsAwarded: outcome.pointsAwarded,
      });
    }
  }
  if (updatedPicks.length > 0) {
    await store.upsertPicks(updatedPicks);
  }

  /* Score Survivor picks for this week against all schedule games (not just notable slate). */
  const seasonSurvPicks = await store.listSeasonSurvivorPicks(ctx.dynastyId, ctx.seasonYear);
  const weekSurvPicks = seasonSurvPicks.filter((p) => p.weekIndex === weekIndex);
  const scheduleByKey = new Map(ctx.games.map((g) => [g.key, g]));
  const updatedSurv: SurvivorPickRow[] = [];

  for (const sp of weekSurvPicks) {
    if (sp.commissionerOverride) continue;
    const game = scheduleByKey.get(sp.gameKey);
    if (!game) continue;
    const outcome = scoreSurvivorPickAgainstGame(game, sp.pickedTeamKey);
    if (
      outcome.resultStatus !== sp.resultStatus ||
      outcome.strikesAdded !== sp.strikesAdded
    ) {
      updatedSurv.push({
        ...sp,
        resultStatus: outcome.resultStatus,
        strikesAdded: outcome.strikesAdded,
      });
    }
  }
  if (updatedSurv.length > 0) {
    await store.upsertSurvivorPicks(updatedSurv);
  }

  return {
    week: savedWeek,
    games: mergedGames,
    newlyScored: allPlayed && !wasScored,
  };
}

export interface PickemPageData {
  nav: NavMeta;
  seasonYear: number;
  currentWeekIndex: number;
  activeWeek: PickemWeekRow;
  weeks: PickemWeekRow[];
  lockState: WeekLockState;
  games: PickemGameRow[];
  viewerPicks: PickemPickRow[];
  viewerTiebreaker: PickemTiebreakerRow | null;
  revealedPicks: PickemPickRow[];
  weeklyLeaderboard: WeeklyLeaderboardEntry[];
  seasonLeaderboard: SeasonLeaderboardEntry[];
  coaches: PickemCoachInfo[];
  storageReady: boolean;
}

export async function loadPickemPageData(
  viewerDiscordUserId: string | null,
  requestedWeekIndex?: number,
): Promise<PickemPageData> {
  const ctx = await loadLeaguePickemContext();
  const targetWeek =
    typeof requestedWeekIndex === "number" && Number.isInteger(requestedWeekIndex) && requestedWeekIndex >= 0
      ? requestedWeekIndex
      : ctx.currentWeekIndex;

  if (!hasSupabaseServiceCredentials()) {
    const games = buildNotableSlate({
      dynastyId: ctx.dynastyId,
      seasonYear: ctx.seasonYear,
      weekIndex: targetWeek,
      games: ctx.games,
      coaches: ctx.coaches,
      rankByTeamKey: ctx.rankByTeamKey,
      spreadLines: ctx.spreadLines,
    });
    const fallbackWeek: PickemWeekRow = {
      id: "local",
      dynastyId: ctx.dynastyId,
      leagueId: ctx.leagueId,
      seasonYear: ctx.seasonYear,
      weekIndex: targetWeek,
      weekLabel: formatInGameWeekLabel(targetWeek),
      status: "open",
      lockAt: ctx.effectiveDeadlineIso,
      tiebreakerGameKey: games[0]?.gameKey ?? null,
      tiebreakerActualTotal: null,
      reminderMessageId: null,
      reminderPostedAt: null,
      resultsMessageId: null,
      resultsPostedAt: null,
      openedAt: new Date().toISOString(),
      scoredAt: null,
    };
    return {
      nav: ctx.nav,
      seasonYear: ctx.seasonYear,
      currentWeekIndex: ctx.currentWeekIndex,
      activeWeek: fallbackWeek,
      weeks: [fallbackWeek],
      lockState: evaluateWeekLock({
        weekStatus: fallbackWeek.status,
        lockAtIso: fallbackWeek.lockAt,
        games,
      }),
      games,
      viewerPicks: [],
      viewerTiebreaker: null,
      revealedPicks: [],
      weeklyLeaderboard: [],
      seasonLeaderboard: [],
      coaches: ctx.coaches,
      storageReady: false,
    };
  }

  const store = getPickemStore();
  /* Always keep the current week synced and open; also sync the requested week if different. */
  const currentSync = await syncPickemWeek(ctx, ctx.currentWeekIndex, store);
  const activeSync =
    targetWeek === ctx.currentWeekIndex
      ? currentSync
      : await syncPickemWeek(ctx, targetWeek, store);

  const [weeks, weekPicks, weekTiebreakers, seasonPicks, seasonTiebreakers] = await Promise.all([
    store.listWeeks(ctx.dynastyId, ctx.seasonYear),
    store.listPicksForWeek(ctx.dynastyId, ctx.seasonYear, activeSync.week.weekIndex),
    store.listTiebreakersForWeek(ctx.dynastyId, ctx.seasonYear, activeSync.week.weekIndex),
    store.listSeasonPicks(ctx.dynastyId, ctx.seasonYear),
    store.listSeasonTiebreakers(ctx.dynastyId, ctx.seasonYear),
  ]);

  const lockState = evaluateWeekLock({
    weekStatus: activeSync.week.status,
    lockAtIso: activeSync.week.lockAt,
    games: activeSync.games,
  });

  const viewerPicks = viewerDiscordUserId
    ? weekPicks.filter((p) => p.discordUserId === viewerDiscordUserId)
    : [];
  const viewerTiebreaker = viewerDiscordUserId
    ? (weekTiebreakers.find((tb) => tb.discordUserId === viewerDiscordUserId) ?? null)
    : null;

  const revealedPicks = lockState.locked
    ? weekPicks
    : viewerPicks;

  const actualTotalByWeek = new Map(
    weeks.map((w) => [w.weekIndex, w.tiebreakerActualTotal]),
  );

  const weeklyLeaderboard = computeWeeklyLeaderboard(
    weekPicks,
    weekTiebreakers,
    activeSync.week.tiebreakerActualTotal,
  );
  const seasonLeaderboard = computeSeasonLeaderboard(
    seasonPicks,
    seasonTiebreakers,
    actualTotalByWeek,
  );

  return {
    nav: ctx.nav,
    seasonYear: ctx.seasonYear,
    currentWeekIndex: ctx.currentWeekIndex,
    activeWeek: activeSync.week,
    weeks,
    lockState,
    games: activeSync.games,
    viewerPicks,
    viewerTiebreaker,
    revealedPicks,
    weeklyLeaderboard,
    seasonLeaderboard,
    coaches: ctx.coaches,
    storageReady: true,
  };
}

export interface SurvivorPageData {
  nav: NavMeta;
  seasonYear: number;
  currentWeekIndex: number;
  activeWeek: PickemWeekRow;
  weeks: PickemWeekRow[];
  lockState: WeekLockState;
  settings: SurvivorSettingsRow;
  board: SurvivorBoardMember[];
  selectableTeams: SurvivorSelectableTeam[];
  viewerAlive: boolean;
  viewerStrikes: number;
  viewerCurrentPick: SurvivorPickRow | null;
  storageReady: boolean;
}

export async function loadSurvivorPageData(
  viewerDiscordUserId: string | null,
  requestedWeekIndex?: number,
): Promise<SurvivorPageData> {
  const ctx = await loadLeaguePickemContext();
  const targetWeek =
    typeof requestedWeekIndex === "number" && Number.isInteger(requestedWeekIndex) && requestedWeekIndex >= 0
      ? requestedWeekIndex
      : ctx.currentWeekIndex;

  const store = hasSupabaseServiceCredentials() ? getPickemStore() : null;
  let activeWeek: PickemWeekRow;
  let weeks: PickemWeekRow[] = [];
  let settings: SurvivorSettingsRow = {
    dynastyId: ctx.dynastyId,
    seasonYear: ctx.seasonYear,
    maxStrikes: 1,
    allowTeamReuse: false,
    updatedByDiscordId: null,
    updatedAt: new Date().toISOString(),
  };
  let allPicks: SurvivorPickRow[] = [];
  let weekGamesForLock: PickemGameRow[] = [];

  if (store) {
    const currentSync = await syncPickemWeek(ctx, ctx.currentWeekIndex, store);
    const activeSync =
      targetWeek === ctx.currentWeekIndex
        ? currentSync
        : await syncPickemWeek(ctx, targetWeek, store);
    activeWeek = activeSync.week;
    weekGamesForLock = activeSync.games;
    [weeks, settings, allPicks] = await Promise.all([
      store.listWeeks(ctx.dynastyId, ctx.seasonYear),
      store.getSurvivorSettings(ctx.dynastyId, ctx.seasonYear),
      store.listSeasonSurvivorPicks(ctx.dynastyId, ctx.seasonYear),
    ]);
  } else {
    activeWeek = {
      id: "local",
      dynastyId: ctx.dynastyId,
      leagueId: ctx.leagueId,
      seasonYear: ctx.seasonYear,
      weekIndex: targetWeek,
      weekLabel: formatInGameWeekLabel(targetWeek),
      status: "open",
      lockAt: ctx.effectiveDeadlineIso,
      tiebreakerGameKey: null,
      tiebreakerActualTotal: null,
      reminderMessageId: null,
      reminderPostedAt: null,
      resultsMessageId: null,
      resultsPostedAt: null,
      openedAt: new Date().toISOString(),
      scoredAt: null,
    };
    weeks = [activeWeek];
  }

  const lockState = evaluateWeekLock({
    weekStatus: activeWeek.status,
    lockAtIso: activeWeek.lockAt,
    games: weekGamesForLock,
  });

  const board = computeSurvivorBoard({
    coaches: ctx.coaches,
    allPicks,
    maxStrikes: settings.maxStrikes,
    currentWeekIndex: activeWeek.weekIndex,
    currentWeekLocked: lockState.locked,
    viewerDiscordUserId,
  });

  const usedByViewer = new Set<number>();
  let viewerStrikes = 0;
  let viewerCurrentPick: SurvivorPickRow | null = null;
  if (viewerDiscordUserId) {
    for (const p of allPicks) {
      if (p.discordUserId !== viewerDiscordUserId) continue;
      viewerStrikes += p.strikesAdded;
      if (p.weekIndex === activeWeek.weekIndex) {
        viewerCurrentPick = p;
      } else if (p.resultStatus !== "void") {
        usedByViewer.add(p.pickedTeamKey);
      }
    }
  }

  const coachByTeamKey = new Map(ctx.coaches.map((c) => [c.teamKey, c]));
  const spreadByGameKey = new Map(
    weekGamesForLock.map((g) => [g.gameKey, g.spreadHome]),
  );

  const weekSchedule = ctx.games.filter((g) => g.week === activeWeek.weekIndex);
  const selectableTeams: SurvivorSelectableTeam[] = [];

  for (const g of weekSchedule) {
    const spreadHome = spreadByGameKey.get(g.key) ?? null;
    const homeCoach = coachByTeamKey.get(g.home.team_key)?.displayName ?? null;
    const awayCoach = coachByTeamKey.get(g.away.team_key)?.displayName ?? null;
    const homeRank = g.home.rank_at_game && g.home.rank_at_game <= 25
      ? g.home.rank_at_game
      : (ctx.rankByTeamKey.get(g.home.team_key) ?? null);
    const awayRank = g.away.rank_at_game && g.away.rank_at_game <= 25
      ? g.away.rank_at_game
      : (ctx.rankByTeamKey.get(g.away.team_key) ?? null);

    selectableTeams.push({
      gameKey: g.key,
      teamKey: g.home.team_key,
      teamName: g.home.team,
      teamRank: homeRank,
      coachName: homeCoach,
      opponentTeamKey: g.away.team_key,
      opponentTeamName: g.away.team,
      opponentRank: awayRank,
      opponentCoachName: awayCoach,
      isHome: true,
      spreadForTeam: spreadHome,
      isPlayed: Boolean(g.played),
      alreadyUsed: !settings.allowTeamReuse && usedByViewer.has(g.home.team_key),
      logoSlug: teamLogoSlug(g.home.team),
    });

    selectableTeams.push({
      gameKey: g.key,
      teamKey: g.away.team_key,
      teamName: g.away.team,
      teamRank: awayRank,
      coachName: awayCoach,
      opponentTeamKey: g.home.team_key,
      opponentTeamName: g.home.team,
      opponentRank: homeRank,
      opponentCoachName: homeCoach,
      isHome: false,
      spreadForTeam: spreadHome !== null ? Number((-spreadHome).toFixed(1)) : null,
      isPlayed: Boolean(g.played),
      alreadyUsed: !settings.allowTeamReuse && usedByViewer.has(g.away.team_key),
      logoSlug: teamLogoSlug(g.away.team),
    });
  }

  selectableTeams.sort((a, b) => {
    const aHuman = a.coachName ? 0 : 1;
    const bHuman = b.coachName ? 0 : 1;
    if (aHuman !== bHuman) return aHuman - bHuman;
    const aRank = a.teamRank ?? 99;
    const bRank = b.teamRank ?? 99;
    if (aRank !== bRank) return aRank - bRank;
    return a.teamName.localeCompare(b.teamName);
  });

  return {
    nav: ctx.nav,
    seasonYear: ctx.seasonYear,
    currentWeekIndex: ctx.currentWeekIndex,
    activeWeek,
    weeks,
    lockState,
    settings,
    board,
    selectableTeams,
    viewerAlive: viewerStrikes < settings.maxStrikes,
    viewerStrikes,
    viewerCurrentPick,
    storageReady: Boolean(store),
  };
}

export interface SubmitPickemInput {
  weekIndex: number;
  picks: Array<{
    gameKey: number;
    pickedSide: PickemPickSide;
    pickMode: PickemPickMode;
  }>;
  tiebreakerTotal?: number | null;
}

export async function submitMemberPickemPicks(
  member: {
    discordUserId: string;
    displayName: string;
    teamKey: number;
  },
  input: SubmitPickemInput,
): Promise<{ ok: true; savedCount: number } | { ok: false; status: number; error: string }> {
  const ctx = await loadLeaguePickemContext();
  const store = getPickemStore();
  const synced = await syncPickemWeek(ctx, input.weekIndex, store);

  const lockState = evaluateWeekLock({
    weekStatus: synced.week.status,
    lockAtIso: synced.week.lockAt,
    games: synced.games,
  });

  if (lockState.locked) {
    return {
      ok: false,
      status: 409,
      error: `Picks are locked for ${synced.week.weekLabel}.`,
    };
  }

  const gameByKey = new Map(synced.games.map((g) => [g.gameKey, g]));
  const nowIso = new Date().toISOString();
  const rowsToSave: PickemPickRow[] = [];

  for (const item of input.picks) {
    const game = gameByKey.get(item.gameKey);
    if (!game) {
      return { ok: false, status: 400, error: `Game ${item.gameKey} is not on this week's slate.` };
    }
    if (isGameLockedForPick(lockState, game)) {
      return {
        ok: false,
        status: 409,
        error: `${game.awayTeamName} at ${game.homeTeamName} has already started and is locked.`,
      };
    }
    const mode: PickemPickMode =
      item.pickMode === "ats" && game.spreadHome !== null ? "ats" : "straight";
    const pickedTeamKey = item.pickedSide === "home" ? game.homeTeamKey : game.awayTeamKey;

    rowsToSave.push({
      dynastyId: ctx.dynastyId,
      seasonYear: ctx.seasonYear,
      weekIndex: synced.week.weekIndex,
      gameKey: game.gameKey,
      discordUserId: member.discordUserId,
      coachDisplayName: member.displayName,
      coachTeamKey: member.teamKey,
      pickedTeamKey,
      pickedSide: item.pickedSide,
      pickMode: mode,
      resultStatus: "pending",
      pointsAwarded: 0,
      commissionerOverride: false,
      submittedAt: nowIso,
      updatedAt: nowIso,
    });
  }

  await store.upsertPicks(rowsToSave);

  if (
    typeof input.tiebreakerTotal === "number" &&
    Number.isInteger(input.tiebreakerTotal) &&
    input.tiebreakerTotal >= 0 &&
    input.tiebreakerTotal <= 250
  ) {
    await store.upsertTiebreaker({
      dynastyId: ctx.dynastyId,
      seasonYear: ctx.seasonYear,
      weekIndex: synced.week.weekIndex,
      discordUserId: member.discordUserId,
      coachDisplayName: member.displayName,
      predictedTotal: input.tiebreakerTotal,
      updatedAt: nowIso,
    });
  }

  return { ok: true, savedCount: rowsToSave.length };
}

export interface SubmitSurvivorInput {
  weekIndex: number;
  gameKey: number;
  pickedTeamKey: number;
}

export async function submitMemberSurvivorPick(
  member: {
    discordUserId: string;
    displayName: string;
    teamKey: number;
  },
  input: SubmitSurvivorInput,
): Promise<{ ok: true; pickedTeamName: string } | { ok: false; status: number; error: string }> {
  const ctx = await loadLeaguePickemContext();
  const store = getPickemStore();
  const synced = await syncPickemWeek(ctx, input.weekIndex, store);

  const lockState = evaluateWeekLock({
    weekStatus: synced.week.status,
    lockAtIso: synced.week.lockAt,
    games: synced.games,
  });

  const game = ctx.games.find(
    (g) => g.week === synced.week.weekIndex && g.key === input.gameKey,
  );
  if (!game) {
    return { ok: false, status: 400, error: "Selected game was not found for this week." };
  }

  const isHome = game.home.team_key === input.pickedTeamKey;
  const isAway = game.away.team_key === input.pickedTeamKey;
  if (!isHome && !isAway) {
    return { ok: false, status: 400, error: "Selected team is not in that game." };
  }

  const [settings, priorPicks] = await Promise.all([
    store.getSurvivorSettings(ctx.dynastyId, ctx.seasonYear),
    store.listSeasonSurvivorPicks(ctx.dynastyId, ctx.seasonYear),
  ]);

  const check = validateSurvivorPick({
    discordUserId: member.discordUserId,
    weekIndex: synced.week.weekIndex,
    pickedTeamKey: input.pickedTeamKey,
    priorPicks,
    maxStrikes: settings.maxStrikes,
    allowTeamReuse: settings.allowTeamReuse,
    gamePlayed: Boolean(game.played),
    weekLocked: lockState.locked,
  });

  if (!check.ok) {
    return { ok: false, status: 409, error: check.error };
  }

  const pickedTeamName = isHome ? game.home.team : game.away.team;
  const opponentTeamName = isHome ? game.away.team : game.home.team;
  const nowIso = new Date().toISOString();

  await store.upsertSurvivorPick({
    dynastyId: ctx.dynastyId,
    seasonYear: ctx.seasonYear,
    weekIndex: synced.week.weekIndex,
    weekLabel: synced.week.weekLabel,
    discordUserId: member.discordUserId,
    coachDisplayName: member.displayName,
    coachTeamKey: member.teamKey,
    gameKey: game.key,
    pickedTeamKey: input.pickedTeamKey,
    pickedTeamName,
    opponentTeamName,
    resultStatus: "pending",
    strikesAdded: 0,
    commissionerOverride: false,
    submittedAt: nowIso,
    updatedAt: nowIso,
  });

  return { ok: true, pickedTeamName };
}

/* Commissioner console helpers */

export interface CommissionerPickemState {
  seasonYear: number;
  currentWeekIndex: number;
  weeks: PickemWeekRow[];
  games: PickemGameRow[];
  picks: PickemPickRow[];
  survivorSettings: SurvivorSettingsRow;
  survivorPicks: SurvivorPickRow[];
  coaches: PickemCoachInfo[];
}

export async function loadCommissionerPickemState(
  requestedWeekIndex?: number,
): Promise<CommissionerPickemState> {
  const ctx = await loadLeaguePickemContext();
  const store = getPickemStore();
  const targetWeek =
    typeof requestedWeekIndex === "number" && Number.isInteger(requestedWeekIndex) && requestedWeekIndex >= 0
      ? requestedWeekIndex
      : ctx.currentWeekIndex;

  await syncPickemWeek(ctx, targetWeek, store);
  const [weeks, games, picks, survivorSettings, survivorPicks] = await Promise.all([
    store.listWeeks(ctx.dynastyId, ctx.seasonYear),
    store.listGamesForWeek(ctx.dynastyId, ctx.seasonYear, targetWeek),
    store.listPicksForWeek(ctx.dynastyId, ctx.seasonYear, targetWeek),
    store.getSurvivorSettings(ctx.dynastyId, ctx.seasonYear),
    store.listSeasonSurvivorPicks(ctx.dynastyId, ctx.seasonYear),
  ]);

  return {
    seasonYear: ctx.seasonYear,
    currentWeekIndex: targetWeek,
    weeks,
    games,
    picks,
    survivorSettings,
    survivorPicks,
    coaches: ctx.coaches,
  };
}

export async function commissionerSetSurvivorStrikes(
  commissionerDiscordId: string,
  maxStrikes: number,
  allowTeamReuse?: boolean,
): Promise<SurvivorSettingsRow> {
  const ctx = await loadLeaguePickemContext();
  const store = getPickemStore();
  const clamped = Math.max(1, Math.min(5, Math.trunc(maxStrikes)));
  const existing = await store.getSurvivorSettings(ctx.dynastyId, ctx.seasonYear);
  return store.upsertSurvivorSettings({
    dynastyId: ctx.dynastyId,
    seasonYear: ctx.seasonYear,
    maxStrikes: clamped,
    allowTeamReuse: allowTeamReuse ?? existing.allowTeamReuse,
    updatedByDiscordId: commissionerDiscordId,
  });
}

export async function commissionerOverrideGameResult(input: {
  weekIndex: number;
  gameKey: number;
  homeScore: number;
  awayScore: number;
}): Promise<void> {
  const ctx = await loadLeaguePickemContext();
  const store = getPickemStore();
  const games = await store.listGamesForWeek(ctx.dynastyId, ctx.seasonYear, input.weekIndex);
  const target = games.find((g) => g.gameKey === input.gameKey);
  if (!target) {
    throw new Error("Game not found in this week's Pick'em slate.");
  }

  const winnerTeamKey =
    input.homeScore === input.awayScore
      ? null
      : input.homeScore > input.awayScore
        ? target.homeTeamKey
        : target.awayTeamKey;
  const atsWinnerSide = computeAtsWinnerSide(input.homeScore, input.awayScore, target.spreadHome);

  const updatedGame: PickemGameRow = {
    ...target,
    isPlayed: true,
    homeScore: input.homeScore,
    awayScore: input.awayScore,
    winnerTeamKey,
    atsWinnerSide,
    commissionerOverride: true,
  };
  await store.upsertGames([updatedGame]);

  /* Re-score Pick'em picks for this game. */
  const picks = await store.listPicksForWeek(ctx.dynastyId, ctx.seasonYear, input.weekIndex);
  const affected = picks.filter((p) => p.gameKey === input.gameKey && !p.commissionerOverride);
  const rescored = affected.map((p) => {
    const outcome = scorePickAgainstGame(updatedGame, p);
    return {
      ...p,
      resultStatus: outcome.resultStatus,
      pointsAwarded: outcome.pointsAwarded,
    };
  });
  if (rescored.length > 0) {
    await store.upsertPicks(rescored);
  }

  /* Update tiebreaker actual total if this was the tiebreaker game. */
  if (updatedGame.isTiebreaker) {
    await store.upsertWeek({
      dynastyId: ctx.dynastyId,
      leagueId: ctx.leagueId,
      seasonYear: ctx.seasonYear,
      weekIndex: input.weekIndex,
      weekLabel: formatInGameWeekLabel(input.weekIndex),
      tiebreakerActualTotal: input.homeScore + input.awayScore,
    });
  }
}

export async function commissionerOverridePickemPick(input: {
  weekIndex: number;
  gameKey: number;
  discordUserId: string;
  pickedSide: PickemPickSide;
  pickMode?: PickemPickMode;
}): Promise<void> {
  const ctx = await loadLeaguePickemContext();
  const store = getPickemStore();
  const [games, picks] = await Promise.all([
    store.listGamesForWeek(ctx.dynastyId, ctx.seasonYear, input.weekIndex),
    store.listPicksForWeek(ctx.dynastyId, ctx.seasonYear, input.weekIndex),
  ]);
  const game = games.find((g) => g.gameKey === input.gameKey);
  if (!game) throw new Error("Game not found in this week's slate.");

  const coach = ctx.coaches.find((c) => c.discordUserId === input.discordUserId);
  const existing = picks.find(
    (p) => p.gameKey === input.gameKey && p.discordUserId === input.discordUserId,
  );
  const mode: PickemPickMode =
    input.pickMode ?? existing?.pickMode ?? "straight";
  const pickedTeamKey = input.pickedSide === "home" ? game.homeTeamKey : game.awayTeamKey;
  const outcome = scorePickAgainstGame(game, {
    pickedTeamKey,
    pickedSide: input.pickedSide,
    pickMode: mode,
  });
  const nowIso = new Date().toISOString();

  await store.upsertPicks([
    {
      dynastyId: ctx.dynastyId,
      seasonYear: ctx.seasonYear,
      weekIndex: input.weekIndex,
      gameKey: game.gameKey,
      discordUserId: input.discordUserId,
      coachDisplayName: coach?.displayName ?? existing?.coachDisplayName ?? input.discordUserId,
      coachTeamKey: coach?.teamKey ?? existing?.coachTeamKey ?? null,
      pickedTeamKey,
      pickedSide: input.pickedSide,
      pickMode: mode,
      resultStatus: outcome.resultStatus,
      pointsAwarded: outcome.pointsAwarded,
      commissionerOverride: true,
      submittedAt: existing?.submittedAt ?? nowIso,
      updatedAt: nowIso,
    },
  ]);
}

export async function commissionerOverrideSurvivorPick(input: {
  weekIndex: number;
  discordUserId: string;
  resultStatus: SurvivorPickResultStatus;
  strikesAdded: number;
}): Promise<void> {
  const ctx = await loadLeaguePickemContext();
  const store = getPickemStore();
  const picks = await store.listSeasonSurvivorPicks(ctx.dynastyId, ctx.seasonYear);
  const existing = picks.find(
    (p) => p.weekIndex === input.weekIndex && p.discordUserId === input.discordUserId,
  );
  if (!existing) {
    throw new Error("Survivor pick not found for that coach and week.");
  }
  await store.upsertSurvivorPick({
    ...existing,
    resultStatus: input.resultStatus,
    strikesAdded: input.strikesAdded === 1 ? 1 : 0,
    commissionerOverride: true,
    updatedAt: new Date().toISOString(),
  });
}

export async function commissionerSetWeekStatus(
  weekIndex: number,
  status: PickemWeekStatus,
): Promise<PickemWeekRow> {
  const ctx = await loadLeaguePickemContext();
  const store = getPickemStore();
  return store.upsertWeek({
    dynastyId: ctx.dynastyId,
    leagueId: ctx.leagueId,
    seasonYear: ctx.seasonYear,
    weekIndex,
    weekLabel: formatInGameWeekLabel(weekIndex),
    status,
  });
}

export async function commissionerResetWeek(weekIndex: number): Promise<void> {
  const ctx = await loadLeaguePickemContext();
  const store = getPickemStore();
  await store.resetWeek(ctx.dynastyId, ctx.seasonYear, weekIndex);
  await syncPickemWeek(ctx, weekIndex, store);
}
