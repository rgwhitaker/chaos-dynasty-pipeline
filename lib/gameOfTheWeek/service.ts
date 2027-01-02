import { filterActiveRecords } from "@/lib/records/types";
import { cache } from "react";
import { gunzipSync } from "node:zlib";
import type { Game, Standing } from "cfb27-dynasty";
import { getLeagueConfig } from "@/bot/config";
import { isDynastySyncAccount, resolveCoachDisplayName } from "@/bot/dynastyMembers";
import { getDynastyApiClient, getDynastyStatusSnapshot } from "@/bot/dynastyStatus";
import { getSeasonContextService } from "@/bot/seasonContext";
import { getDynastyMemberLinkStore } from "@/bot/store/dynastyMemberLinks";
import { getMatchupPreviewStore } from "@/bot/store/matchupPreviewStore";
import { getRecordBookStore } from "@/bot/store/recordBookStore";
import { teamLogoSlug } from "@/bot/ui/teamLogos";
import { isSeasonContextReadsEnabled } from "@/lib/season";
import { FULL_ROSTER_ENDPOINT, FULL_ROSTER_SCOPE } from "@/lib/season/fullRosterStorage";
import { getSupabaseServiceClient, hasSupabaseServiceCredentials } from "@/lib/supabase/service";
import { loadCurrentPeriodKey, loadScheduleData, teamAccentColor, type NavMeta } from "@/lib/website/dashboardData";
import { getOrLoad } from "@/lib/website/periodCache";
import { loadSportsbookPageData } from "@/lib/website/sportsbookSources";
import {
  classifyTier,
  matchupLabel,
  nextAutoState,
  resolveOverride,
  selectGameOfTheWeek,
  weekLabelFor,
  type GameOfTheWeekTier,
  type GotwCandidateInput,
} from "./selection";
import { getGameOfTheWeekStore, type GameOfTheWeekRow, type GameOfTheWeekStore } from "./store";

export interface GotwCoach {
  memberUserId: number;
  teamKey: number;
  coachName: string;
  teamName: string;
  elo: number | null;
  record: string;
}

export interface GotwLeagueData {
  dynastyId: string;
  leagueId: number;
  seasonYear: number;
  currentWeekIndex: number;
  nav: NavMeta;
  games: Game[];
  coaches: GotwCoach[];
  standings: Standing[];
  lines: Map<number, { spreadHome: number; overUnder: number | null }>;
  recordsByTeamKey: Map<number, string[]>;
}

export interface GotwSideView {
  teamKey: number;
  teamName: string;
  coachName: string | null;
  isMember: boolean;
  rank: number | null;
  elo: number | null;
  record: string | null;
  score: number | null;
  logoSlug: string;
  accent: string;
  keyPlayers: Array<{ name: string; position: string; overall: number; devTrait: string | null }>;
}

export interface GotwGameView {
  gameKey: number;
  seasonYear: number;
  weekIndex: number;
  weekLabel: string;
  played: boolean;
  tier: GameOfTheWeekTier;
  reason: string;
  commissionerOverride: boolean;
  matchup: string;
  date: string;
  home: GotwSideView;
  away: GotwSideView;
  line: { spreadHome: number; overUnder: number | null; favoriteText: string } | null;
  headToHead: { meetings: number; homeWins: number; awayWins: number; ties: number; text: string } | null;
  recordStakes: string[];
  watchPartyHref: string | null;
  pickemFeatured: boolean;
  recap: null | {
    headline: string;
    winnerText: string;
    quarters: Array<{ label: string; away: number; home: number }>;
    teamStats: Array<{ label: string; away: string; home: string }>;
    topPerformers: Array<{ side: "home" | "away"; name: string; line: string }>;
  };
}

export interface GotwPageData {
  nav: NavMeta;
  currentWeekIndex: number;
  currentWeekLabel: string;
  featured: GotwGameView | null;
  archive: GotwGameView[];
  candidates: Array<{ gameKey: number; weekIndex: number; weekLabel: string; matchup: string; tier: GameOfTheWeekTier | null }>;
}

async function safe<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch {
    return fallback;
  }
}

function top25(rank: unknown): number | null {
  return typeof rank === "number" && rank >= 1 && rank <= 25 ? rank : null;
}

export async function loadGotwLeagueData(options: { includeSportsbook?: boolean } = {}): Promise<GotwLeagueData> {
  const cfg = getLeagueConfig();
  const dynastyId = cfg.dynastyId || "default";
  const supaReady = hasSupabaseServiceCredentials();
  const [schedule, snapshot, standingsResp] = await Promise.all([
    loadScheduleData(),
    safe(() => getDynastyStatusSnapshot({ cacheMaxAgeMs: 30_000, timeoutMs: 8_000 }), undefined),
    safe(() => getDynastyApiClient().listStandings(undefined, { timeoutMs: 8_000 }), undefined),
  ]);
  const leagueId = snapshot?.response.league_id ?? 0;
  const seasonYear = schedule.nav.seasonYear;
  const seasonCtx =
    supaReady && isSeasonContextReadsEnabled()
      ? await safe(() => getSeasonContextService().getActiveSeasonContext(dynastyId), undefined)
      : undefined;
  const currentWeekIndex = seasonCtx?.weekIndex ?? 2;

  const links =
    leagueId > 0 && supaReady ? await safe(() => getDynastyMemberLinkStore().listForLeague(leagueId), []) : [];
  const coaches: GotwCoach[] = schedule.coaches
    .filter((c) => !isDynastySyncAccount({ user_name: c.coachName }))
    .map((c) => {
      const link = links.find((l) => l.memberUserId === c.memberUserId);
      return {
        memberUserId: c.memberUserId,
        teamKey: c.teamKey,
        coachName: resolveCoachDisplayName({ displayName: link?.displayName, userName: c.coachName }),
        teamName: c.teamName,
        elo: Number.isFinite(c.elo) ? Math.round(c.elo) : null,
        record: c.record,
      };
    })
    .filter((c) => !/^pc-sync-01$/i.test(c.coachName));

  const scheduleResp = await safe(
    () => getDynastyApiClient().listSchedule({ season: seasonYear }, { timeoutMs: 8_000 }),
    undefined,
  );

  const lines = new Map<number, { spreadHome: number; overUnder: number | null }>();
  const book = options.includeSportsbook === false ? null : await safe(() => loadSportsbookPageData(undefined), null);
  if (book?.board) {
    for (const line of [...book.board.pvpHeadlineBoard, ...book.board.weeklyLines, ...book.board.lookaheadLines]) {
      const key = Number(line.gameId);
      if (Number.isFinite(key) && !lines.has(key)) {
        lines.set(key, { spreadHome: line.spreadHome, overUnder: line.overUnder });
      }
    }
  }

  const recordsByTeamKey = new Map<number, string[]>();
  const records = supaReady && leagueId ? await safe(() => getRecordBookStore().listRecords(leagueId).then(filterActiveRecords), []) : [];
  for (const r of records) {
    if (r.holderTeamKey === undefined || r.holderTeamKey === null) continue;
    const list = recordsByTeamKey.get(r.holderTeamKey) ?? [];
    list.push(r.displayLabel + " (" + r.displayValue + ")");
    recordsByTeamKey.set(r.holderTeamKey, list);
  }

  return {
    dynastyId,
    leagueId,
    seasonYear,
    currentWeekIndex,
    nav: schedule.nav,
    games: scheduleResp?.data ?? [],
    coaches,
    standings: standingsResp?.data ?? [],
    lines,
    recordsByTeamKey,
  };
}

function coachForSide(side: Game["home"], data: GotwLeagueData): GotwCoach | null {
  if (side.user_id === -1) return null;
  if (side.user_name && isDynastySyncAccount({ user_name: side.user_name })) return null;
  return (
    data.coaches.find((c) => c.memberUserId === side.user_id) ??
    data.coaches.find((c) => c.teamKey === side.team_key) ??
    null
  );
}

function meetingsBetween(games: Game[], a: number, b: number, beforeWeek: number) {
  let aWins = 0;
  let bWins = 0;
  let ties = 0;
  let meetings = 0;
  for (const g of games) {
    if (!g.played) continue;
    if (g.week >= beforeWeek && g.season >= 0) {
      // Only count meetings before this game's week within the season, plus earlier seasons.
    }
    const keys = [g.home.team_key, g.away.team_key];
    if (!keys.includes(a) || !keys.includes(b) || a === b) continue;
    meetings += 1;
    if (g.home.score === g.away.score) ties += 1;
    else {
      const winner = g.home.score > g.away.score ? g.home.team_key : g.away.team_key;
      if (winner === a) aWins += 1;
      else bWins += 1;
    }
  }
  return { meetings, aWins, bWins, ties };
}

export function buildWeekCandidates(data: GotwLeagueData, weekIndex: number): Array<{ game: Game; input: GotwCandidateInput }> {
  const standingByTeam = new Map(data.standings.map((s) => [s.team_key, s]));
  const out: Array<{ game: Game; input: GotwCandidateInput }> = [];
  for (const g of data.games) {
    if (g.week !== weekIndex || g.kind === "cpu_vs_cpu") continue;
    const homeCoach = coachForSide(g.home, data);
    const awayCoach = coachForSide(g.away, data);
    if (!homeCoach && !awayCoach) continue;
    const side = (s: Game["home"], coach: GotwCoach | null) => {
      const st = standingByTeam.get(s.team_key);
      const rank = g.played ? (top25(s.rank_at_game) ?? top25(st?.rank)) : (top25(st?.rank) ?? top25(s.rank_at_game));
      return {
        teamKey: s.team_key,
        teamName: s.team,
        memberUserId: coach ? coach.memberUserId : null,
        coachName: coach ? coach.coachName : null,
        rank,
        elo: coach ? coach.elo : null,
        record: st?.record ?? coach?.record ?? null,
        score: g.played ? s.score : null,
      };
    };
    const stakes =
      (data.recordsByTeamKey.get(g.home.team_key)?.length ?? 0) + (data.recordsByTeamKey.get(g.away.team_key)?.length ?? 0);
    const prior = meetingsBetween(
      data.games.filter((x) => x.season < g.season || x.week < g.week),
      g.home.team_key,
      g.away.team_key,
      g.week,
    );
    out.push({
      game: g,
      input: {
        gameKey: g.key,
        weekIndex,
        played: Boolean(g.played),
        home: side(g.home, homeCoach),
        away: side(g.away, awayCoach),
        spreadHome: data.lines.get(g.key)?.spreadHome ?? null,
        recordStakes: stakes,
        rivalry: prior.meetings >= 2,
      },
    });
  }
  return out;
}

/** Stores the automatic pick for a week if missing. Never replaces a Commissioner override or an existing pick. */
export async function ensureWeekSelection(
  data: GotwLeagueData,
  weekIndex: number,
  store: GameOfTheWeekStore | null = getGameOfTheWeekStore(),
): Promise<GameOfTheWeekRow | null> {
  if (!store) return null;
  const existing = await safe(() => store.get(data.dynastyId, data.seasonYear, weekIndex), null);
  if (existing) return existing;
  const candidates = buildWeekCandidates(data, weekIndex);
  const auto = selectGameOfTheWeek(candidates.map((c) => c.input));
  if (!auto) return null;
  const next = nextAutoState(null, auto);
  const row = {
    dynastyId: data.dynastyId,
    seasonYear: data.seasonYear,
    weekIndex,
    gameKey: next.gameKey,
    autoGameKey: next.autoGameKey,
    tier: auto.tier,
    reason: auto.reason,
    commissionerOverride: false,
    overriddenBy: null,
    overriddenAt: null,
  };
  await store.upsert(row);
  return { ...row, updatedAt: new Date().toISOString() };
}

/** Runs on sync gate release: pick this week's Game of the Week and backfill earlier weeks for the archive. */
export async function selectGameOfTheWeekForGate(gate: { weekIndex: number }): Promise<void> {
  const store = getGameOfTheWeekStore();
  if (!store) return;
  const data = await loadGotwLeagueData();
  const weeks = new Set<number>(data.games.filter((g) => g.kind !== "cpu_vs_cpu" && g.week <= gate.weekIndex).map((g) => g.week));
  weeks.add(gate.weekIndex);
  for (const wk of [...weeks].sort((a, b) => a - b)) {
    await ensureWeekSelection(data, wk, store).catch(() => null);
  }
}

export async function applyCommissionerOverride(input: {
  weekIndex: number;
  gameKey: number | null;
  commissionerDiscordId: string;
}): Promise<{ ok: true; row: GameOfTheWeekRow | null } | { ok: false; status: number; error: string }> {
  const store = getGameOfTheWeekStore();
  if (!store) return { ok: false, status: 503, error: "Storage is not configured." };
  const data = await loadGotwLeagueData();
  const candidates = buildWeekCandidates(data, input.weekIndex);
  const decision = resolveOverride(input.gameKey, candidates.map((c) => c.game.key));
  if (!decision.ok) return decision;
  const auto = selectGameOfTheWeek(candidates.map((c) => c.input));
  const existing = await store.get(data.dynastyId, data.seasonYear, input.weekIndex);
  if (decision.clear) {
    if (!auto) return { ok: false, status: 400, error: "No member games this week." };
    const row = {
      dynastyId: data.dynastyId,
      seasonYear: data.seasonYear,
      weekIndex: input.weekIndex,
      gameKey: auto.gameKey,
      autoGameKey: auto.gameKey,
      tier: auto.tier,
      reason: auto.reason,
      commissionerOverride: false,
      overriddenBy: null,
      overriddenAt: null,
    };
    await store.upsert(row);
    return { ok: true, row: { ...row, updatedAt: new Date().toISOString() } };
  }
  const chosen = candidates.find((c) => c.game.key === decision.gameKey)!;
  const tier = classifyTier(chosen.input) ?? "member_game";
  const row = {
    dynastyId: data.dynastyId,
    seasonYear: data.seasonYear,
    weekIndex: input.weekIndex,
    gameKey: decision.gameKey,
    autoGameKey: auto?.gameKey ?? existing?.autoGameKey ?? null,
    tier,
    reason: "Picked by the Commissioner. " + matchupLabel(chosen.input) + ".",
    commissionerOverride: true,
    overriddenBy: input.commissionerDiscordId,
    overriddenAt: new Date().toISOString(),
  };
  await store.upsert(row);
  return { ok: true, row: { ...row, updatedAt: row.overriddenAt } };
}

interface RosterPlayerLite {
  team_key?: number;
  team_name?: string;
  school?: string;
  name?: string;
  first_name?: string;
  last_name?: string;
  position?: string;
  overall?: number;
  dev_trait?: string;
}

let rosterCache: { at: number; players: RosterPlayerLite[] } | null = null;

async function loadRosterSnapshot(): Promise<RosterPlayerLite[]> {
  if (!hasSupabaseServiceCredentials()) return [];
  if (rosterCache && Date.now() - rosterCache.at < 10 * 60_000) return rosterCache.players;
  try {
    const client = getSupabaseServiceClient();
    const { data: idx } = await client
      .from("dynasty_period_storage_objects")
      .select("storage_bucket, storage_path")
      .eq("endpoint", FULL_ROSTER_ENDPOINT)
      .eq("scope", FULL_ROSTER_SCOPE)
      .order("season_year", { ascending: false })
      .order("week_index", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!idx?.storage_bucket || !idx?.storage_path) return [];
    const { data: blob } = await client.storage.from(String(idx.storage_bucket)).download(String(idx.storage_path));
    if (!blob) return [];
    const parsed = JSON.parse(gunzipSync(Buffer.from(await blob.arrayBuffer())).toString("utf8")) as unknown;
    const players = Array.isArray(parsed)
      ? (parsed as RosterPlayerLite[])
      : parsed && typeof parsed === "object" && Array.isArray((parsed as { data?: unknown }).data)
        ? ((parsed as { data: RosterPlayerLite[] }).data)
        : [];
    rosterCache = { at: Date.now(), players };
    return players;
  } catch {
    return [];
  }
}

function keyPlayersFor(players: RosterPlayerLite[], teamKey: number, teamName: string) {
  const norm = (s: string | undefined) => (s ?? "").trim().toLowerCase();
  const mine = players.filter(
    (p) => p.team_key === teamKey || norm(p.team_name) === norm(teamName) || norm(p.school) === norm(teamName),
  );
  const sorted = [...mine].sort((a, b) => (b.overall ?? 0) - (a.overall ?? 0));
  const picks: RosterPlayerLite[] = [];
  const qb = sorted.find((p) => (p.position ?? "").toUpperCase() === "QB");
  if (qb) picks.push(qb);
  for (const p of sorted) {
    if (picks.length >= 3) break;
    if (!picks.includes(p)) picks.push(p);
  }
  return picks.map((p) => ({
    name: p.name ?? [p.first_name, p.last_name].filter(Boolean).join(" ") ?? "Player",
    position: p.position ?? "",
    overall: p.overall ?? 0,
    devTrait: p.dev_trait ?? null,
  }));
}

function num(obj: Record<string, unknown> | undefined, key: string): number | null {
  const v = obj?.[key];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function buildRecap(game: Game, box: Record<string, unknown> | undefined, view: { home: GotwSideView; away: GotwSideView }) {
  const awayScore = game.away.score;
  const homeScore = game.home.score;
  const winnerSide = homeScore === awayScore ? null : homeScore > awayScore ? view.home : view.away;
  const winnerText = winnerSide
    ? (winnerSide.coachName ? winnerSide.coachName + "'s " : "") + winnerSide.teamName + " won " + Math.max(homeScore, awayScore) + " to " + Math.min(homeScore, awayScore) + "."
    : "The game ended in a tie.";
  const headline = view.away.teamName + " " + awayScore + ", " + view.home.teamName + " " + homeScore;
  const quarters: Array<{ label: string; away: number; home: number }> = [];
  const teamStats: Array<{ label: string; away: string; home: string }> = [];
  const topPerformers: Array<{ side: "home" | "away"; name: string; line: string }> = [];
  const homeBox = box?.Home as { Quarters?: number[]; Stats?: Record<string, unknown> } | undefined;
  const awayBox = box?.Away as { Quarters?: number[]; Stats?: Record<string, unknown> } | undefined;
  if (homeBox?.Quarters && awayBox?.Quarters) {
    const labels = ["Q1", "Q2", "Q3", "Q4", "OT"];
    for (let i = 0; i < Math.max(homeBox.Quarters.length, awayBox.Quarters.length); i += 1) {
      const h = homeBox.Quarters[i] ?? 0;
      const a = awayBox.Quarters[i] ?? 0;
      if (i >= 4 && h === 0 && a === 0) continue;
      quarters.push({ label: labels[i] ?? "OT", away: a, home: h });
    }
  }
  const statDefs: Array<[string, string, boolean]> = [
    ["Total yards", "offYardsGained", false],
    ["Passing yards", "offPassYards", false],
    ["Rushing yards", "offRushYards", false],
    ["First downs", "offFirstdown", false],
    ["Turnovers", "turnovers", false],
    ["Third down", "thirdDownConversions", true],
  ];
  for (const [label, key, third] of statDefs) {
    if (third) {
      const hc = num(homeBox?.Stats, "thirdDownConversions");
      const ha = num(homeBox?.Stats, "thirdDowns");
      const ac = num(awayBox?.Stats, "thirdDownConversions");
      const aa = num(awayBox?.Stats, "thirdDowns");
      if (hc !== null && ac !== null) teamStats.push({ label, away: ac + " of " + (aa ?? 0), home: hc + " of " + (ha ?? 0) });
      continue;
    }
    const h = num(homeBox?.Stats, key);
    const a = num(awayBox?.Stats, key);
    if (h !== null && a !== null) teamStats.push({ label, away: String(a), home: String(h) });
  }
  const players = Array.isArray(box?.Players) ? (box!.Players as Array<Record<string, unknown>>) : [];
  const homeKey = game.home.team_key;
  for (const sideName of ["away", "home"] as const) {
    const teamKey = sideName === "home" ? homeKey : game.away.team_key;
    const teamPlayers = players.filter((p) => Number(p.Team) === teamKey);
    const best = (stat: string) =>
      [...teamPlayers].sort(
        (a, b) => (num(b.Stats as Record<string, unknown>, stat) ?? 0) - (num(a.Stats as Record<string, unknown>, stat) ?? 0),
      )[0];
    const passer = best("passYards");
    const rusher = best("rushYards");
    const receiver = best("recYards");
    const add = (p: Record<string, unknown> | undefined, stat: string, unit: string) => {
      const v = p ? num(p.Stats as Record<string, unknown>, stat) : null;
      if (p && v !== null && v > 0) topPerformers.push({ side: sideName, name: String(p.Name ?? "Player"), line: v + " " + unit });
    };
    add(passer, "passYards", "passing yards");
    add(rusher, "rushYards", "rushing yards");
    add(receiver, "recYards", "receiving yards");
  }
  return { headline, winnerText, quarters, teamStats, topPerformers };
}

async function buildGameView(
  data: GotwLeagueData,
  row: GameOfTheWeekRow,
  roster: RosterPlayerLite[],
  pickemFeaturedKeys: Set<number>,
): Promise<GotwGameView | null> {
  const candidates = buildWeekCandidates(data, row.weekIndex);
  const found = candidates.find((c) => c.game.key === row.gameKey);
  if (!found) return null;
  const { game, input } = found;
  const mkSide = async (s: GotwSideInputView, raw: Game["home"]): Promise<GotwSideView> => ({
    teamKey: s.teamKey,
    teamName: s.teamName,
    coachName: s.coachName,
    isMember: s.memberUserId !== null,
    rank: s.rank,
    elo: s.elo,
    record: s.record,
    score: game.played ? raw.score : null,
    logoSlug: teamLogoSlug(s.teamName) ?? "",
    accent: teamAccentColor(s.teamName),
    keyPlayers: keyPlayersFor(roster, s.teamKey, s.teamName),
  });
  const home = await mkSide(input.home, game.home);
  const away = await mkSide(input.away, game.away);

  const lineRaw = data.lines.get(game.key) ?? null;
  let line: GotwGameView["line"] = null;
  if (lineRaw) {
    const sp = lineRaw.spreadHome;
    const favoriteText =
      sp === 0
        ? "Pick'em"
        : sp < 0
          ? game.home.team + " by " + Math.abs(sp).toFixed(1)
          : game.away.team + " by " + sp.toFixed(1);
    line = { spreadHome: sp, overUnder: lineRaw.overUnder, favoriteText };
  }

  let headToHead: GotwGameView["headToHead"] = null;
  const previews = await safe(() => getMatchupPreviewStore().listForWeek(game.season, game.week), []);
  const preview = previews.find(
    (p) =>
      (p.homeTeamKey === game.home.team_key && p.awayTeamKey === game.away.team_key) ||
      (p.homeTeamKey === game.away.team_key && p.awayTeamKey === game.home.team_key),
  );
  const prior = meetingsBetween(
    data.games.filter((x) => x.key !== game.key && (x.season < game.season || x.week < game.week)),
    game.home.team_key,
    game.away.team_key,
    game.week,
  );
  let homeWins = prior.aWins;
  let awayWins = prior.bWins;
  let ties = prior.ties;
  let meetings = prior.meetings;
  if (meetings === 0 && preview?.headToHead) {
    const flipped = preview.homeTeamKey !== game.home.team_key;
    homeWins = flipped ? preview.headToHead.losses : preview.headToHead.wins;
    awayWins = flipped ? preview.headToHead.wins : preview.headToHead.losses;
    ties = preview.headToHead.ties;
    meetings = homeWins + awayWins + ties;
  }
  headToHead = {
    meetings,
    homeWins,
    awayWins,
    ties,
    text:
      meetings === 0
        ? "First meeting on record this dynasty."
        : game.home.team + " leads " + homeWins + " to " + awayWins + (ties ? " with " + ties + " tie" + (ties === 1 ? "" : "s") : "") +
          (awayWins > homeWins ? "" : ""),
  };
  if (meetings > 0 && awayWins > homeWins) {
    headToHead.text = game.away.team + " leads " + awayWins + " to " + homeWins + (ties ? " with " + ties + " tie" + (ties === 1 ? "" : "s") : "");
  } else if (meetings > 0 && awayWins === homeWins) {
    headToHead.text = "Series tied " + homeWins + " to " + awayWins + (ties ? " with " + ties + " tie" + (ties === 1 ? "" : "s") : "");
  }

  const recordStakes: string[] = [];
  for (const [sideView] of [[home], [away]] as Array<[GotwSideView]>) {
    for (const rec of data.recordsByTeamKey.get(sideView.teamKey) ?? []) {
      recordStakes.push(sideView.teamName + " holds " + rec);
    }
  }

  let recap: GotwGameView["recap"] = null;
  if (game.played) {
    let box: Record<string, unknown> | undefined;
    if (game.has_box_score) {
      const detail = await safe(() => getDynastyApiClient().getGame(game.key, undefined, { timeoutMs: 8_000 }), undefined);
      box = detail?.data.box_score;
    }
    recap = buildRecap(game, box, { home, away });
  }

  const isPvp = home.isMember && away.isMember;
  return {
    gameKey: game.key,
    seasonYear: data.seasonYear,
    weekIndex: row.weekIndex,
    weekLabel: weekLabelFor(row.weekIndex),
    played: Boolean(game.played),
    tier: row.tier,
    reason: row.reason,
    commissionerOverride: row.commissionerOverride,
    matchup: matchupLabel(input),
    date: game.date,
    home,
    away,
    line,
    headToHead,
    recordStakes: recordStakes.slice(0, 6),
    watchPartyHref: isPvp ? "/watch/" + game.key : null,
    pickemFeatured: pickemFeaturedKeys.has(game.key),
    recap,
  };
}

type GotwSideInputView = GotwCandidateInput["home"];

async function pickemKeysForWeek(data: GotwLeagueData, weekIndex: number): Promise<Set<number>> {
  if (!hasSupabaseServiceCredentials()) return new Set();
  try {
    const client = getSupabaseServiceClient();
    const { data: rows } = await client
      .from("pickem_games")
      .select("game_key")
      .eq("dynasty_id", data.dynastyId)
      .eq("season_year", data.seasonYear)
      .eq("week_index", weekIndex);
    return new Set((rows ?? []).map((r: { game_key: number | string }) => Number(r.game_key)));
  } catch {
    return new Set();
  }
}

export async function loadGameOfTheWeekPageData(): Promise<GotwPageData> {
  const data = await loadGotwLeagueData();
  const store = getGameOfTheWeekStore();
  const current = data.currentWeekIndex;
  // Backfill earlier weeks so the archive fills in even before the next gate release.
  const weeks = [...new Set(data.games.filter((g) => g.kind !== "cpu_vs_cpu" && g.week <= current).map((g) => g.week))];
  for (const wk of weeks.sort((a, b) => a - b)) {
    await ensureWeekSelection(data, wk, store).catch(() => null);
  }
  const rows = store ? await safe(() => store.listSeason(data.dynastyId, data.seasonYear), []) : [];
  const roster = await loadRosterSnapshot();
  const views: GotwGameView[] = [];
  for (const row of rows.filter((r) => r.weekIndex <= current)) {
    const keys = await pickemKeysForWeek(data, row.weekIndex);
    const view = await buildGameView(data, row, roster, keys);
    if (view) views.push(view);
  }
  const featured = views.find((v) => v.weekIndex === current) ?? views[0] ?? null;
  const archive = views.filter((v) => v !== featured && (v.played || v.weekIndex < current));
  const candidates = buildWeekCandidates(data, current).map((c) => ({
    gameKey: c.game.key,
    weekIndex: current,
    weekLabel: weekLabelFor(current),
    matchup: matchupLabel(c.input),
    tier: classifyTier(c.input),
  }));
  return {
    nav: data.nav,
    currentWeekIndex: current,
    currentWeekLabel: weekLabelFor(current),
    featured,
    archive,
    candidates,
  };
}

/** Lightweight read for the home card and content hooks. */
export async function loadCurrentGameOfTheWeek(): Promise<GotwGameView | null> {
  const page = await loadGameOfTheWeekPageData();
  return page.featured;
}

/** Stored pick for a week, used by the Blitz Room and Daily Drive hooks. */
export async function getStoredGameOfTheWeekKey(seasonYear: number, weekIndex: number): Promise<number | null> {
  const store = getGameOfTheWeekStore();
  if (!store) return null;
  const row = await safe(() => store.get(getLeagueConfig().dynastyId || "default", seasonYear, weekIndex), null);
  return row?.gameKey ?? null;
}

/**
 * Light Game of the Week read for the home card.
 * Reads the stored rows once, picks the current week row with the same fallback
 * as the full page, and builds only that view. It never writes, never builds
 * archive views, and loads the sportsbook only when the current week has no
 * stored row and the automatic pick has to be computed in memory.
 */
async function computeLightGameOfTheWeek(): Promise<GotwGameView | null> {
  const store = getGameOfTheWeekStore();
  const schedule = await loadScheduleData();
  const stored = store
    ? await safe(() => store.listSeason(getLeagueConfig().dynastyId || "default", schedule.nav.seasonYear), [])
    : [];
  const probe = await loadGotwLeagueData({ includeSportsbook: false });
  const current = probe.currentWeekIndex;
  const rows = stored.filter((r) => r.weekIndex <= current);
  const hasCurrent = rows.some((r) => r.weekIndex === current);
  const data = hasCurrent || !store ? probe : await loadGotwLeagueData();

  const effective: GameOfTheWeekRow[] = [...rows];
  if (store) {
    const weeks = [...new Set(data.games.filter((g) => g.kind !== "cpu_vs_cpu" && g.week <= current).map((g) => g.week))];
    for (const wk of weeks.sort((a, b) => a - b)) {
      if (effective.some((r) => r.weekIndex === wk)) continue;
      const candidates = buildWeekCandidates(data, wk);
      const auto = selectGameOfTheWeek(candidates.map((c) => c.input));
      if (!auto) continue;
      const next = nextAutoState(null, auto);
      effective.push({
        dynastyId: data.dynastyId,
        seasonYear: data.seasonYear,
        weekIndex: wk,
        gameKey: next.gameKey,
        autoGameKey: next.autoGameKey,
        tier: auto.tier,
        reason: auto.reason,
        commissionerOverride: false,
        overriddenBy: null,
        overriddenAt: null,
        updatedAt: "",
      });
    }
  }
  effective.sort((a, b) => b.weekIndex - a.weekIndex);

  const roster = await loadRosterSnapshot();
  const build = async (row: GameOfTheWeekRow) => {
    const keys = await pickemKeysForWeek(data, row.weekIndex);
    return buildGameView(data, row, roster, keys);
  };
  const currentRow = effective.find((r) => r.weekIndex === current);
  if (currentRow) {
    const view = await build(currentRow);
    if (view) return view;
  }
  for (const row of effective) {
    if (row === currentRow) continue;
    const view = await build(row);
    if (view) return view;
  }
  return null;
}

const loadLightCached = cache(async (): Promise<GotwGameView | null> => {
  const periodKey = await loadCurrentPeriodKey().catch(() => undefined);
  const result = await getOrLoad("gotwLight", periodKey, () => computeLightGameOfTheWeek(), undefined);
  return result.value;
});

export async function loadCurrentGameOfTheWeekLight(): Promise<GotwGameView | null> {
  return loadLightCached();
}

