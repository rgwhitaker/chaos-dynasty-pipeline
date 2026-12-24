import type { Game, HistoryEntry, Member, Standing } from "cfb27-dynasty";
import {
  buildCoachDisplayNameByTeamKey,
  buildCoachDisplayNameMap,
  coachDisplayNameForMember,
  type CoachNameLink,
} from "@/lib/dynasty/coachName";
import {
  compareEloPeriods,
  DEFAULT_ELO_K_FACTOR,
  ELO_START_RATING,
  replayEloGames,
  type EloCoach,
  type EloGame,
  type EloHistoryEntry,
  type EloSide,
} from "@/lib/elo";
import { parseSeasonScopeParam } from "@/lib/season/scope";
import type { SeasonScope, SeasonStatus, SeasonSummary } from "@/lib/season/types";
import { ELO_OFFSEASON_REVERSION } from "@/lib/season/rollover";
import {
  formatInGameWeekLabel,
  isSyncAccount,
  toTeamPageSlug,
  type RawCoachMember,
} from "./dashboardHelpers";

/*
 * Pure helpers for the /history page. No I/O lives here so every rule can be
 * unit tested: query parsing, coach registry, game normalization, records,
 * Elo series, champions, and the rivalry matrix.
 */

export const HISTORY_TABS = ["overview", "records", "elo", "champions", "rivalries"] as const;
export type HistoryTab = (typeof HISTORY_TABS)[number];

export const HISTORY_TAB_LABELS: Record<HistoryTab, string> = {
  overview: "Overview",
  records: "Career Records",
  elo: "Elo Trends",
  champions: "Champions & Awards",
  rivalries: "Rivalries",
};

export const USER_CONFERENCES: readonly string[] = ["SEC", "Big Ten", "ACC"];

export const DAY_ONE_RECORDS_NOTE =
  "Season 1 Week 0 baseline; records update automatically after each completed game.";
export const SEASON_ARCHIVE_BANNER =
  "Season archive ready: completed seasons will be added here automatically after each National Championship and rollover.";
export const NO_UPCOMING_PVP_COPY = "No user-vs-user games scheduled yet.";
export const DATA_UNAVAILABLE_NOTE = "Live data temporarily unavailable";
export const STARTING_LINE_CALLOUT = "Starting Line: 1500 Baseline (Season 1 Week 0)";
export const TO_BE_CROWNED = "To Be Crowned";

/* ================================================================ */
/* Query parsing                                                       */
/* ================================================================ */

export type QueryValue = string | string[] | undefined;

/** Next.js can hand repeated query params over as arrays; use the first value. */
export function firstQueryValue(value: QueryValue): string | undefined {
  if (Array.isArray(value)) {
    const first = value.find((v) => typeof v === "string");
    return typeof first === "string" ? first : undefined;
  }
  return typeof value === "string" ? value : undefined;
}

export function parseHistoryTab(value: QueryValue): HistoryTab {
  const raw = (firstQueryValue(value) ?? "").trim().toLowerCase();
  return (HISTORY_TABS as readonly string[]).includes(raw) ? (raw as HistoryTab) : "overview";
}

export interface HistorySeasonScope {
  scope: SeasonScope;
  scopeParam: string;
  isAllTime: boolean;
  seasonYears: number[];
  warning?: string;
}

/**
 * Resolve ?season= for the history page. Missing means All-Time (this is a
 * history page). Parsing itself is delegated to the Shared Season Context
 * Service parser. Unlike resolveSeasonScopeList, All-Time keeps archived
 * seasons so completed history stays visible.
 */
export function resolveHistorySeasonScope(
  seasonValue: QueryValue,
  seasons: readonly SeasonSummary[],
  activeSeasonYear: number,
): HistorySeasonScope {
  const raw = firstQueryValue(seasonValue);
  const known: SeasonSummary[] = seasons.length > 0
    ? [...seasons]
    : [{
        dynastyId: "",
        leagueId: null,
        seasonYear: activeSeasonYear,
        seasonNumber: 1,
        status: "active",
        startedAt: null,
        completedAt: null,
        championTeamName: null,
        championCoachName: null,
      }];

  let scope: SeasonScope;
  let warning: string | undefined;
  if (raw === undefined || raw.trim() === "") {
    scope = { mode: "all_time" };
  } else {
    const parsed = parseSeasonScopeParam(raw, known);
    scope = parsed.scope;
    warning = parsed.warning;
    if (scope.mode === "active" && warning && /^\d{4}$/.test(raw.trim()) && seasons.length === 0 && Number(raw.trim()) === activeSeasonYear) {
      scope = { mode: "season", seasonYear: Number(raw.trim()) };
      warning = undefined;
    }
  }

  const allYears = [...new Set(known.map((s) => s.seasonYear))].sort((a, b) => a - b);
  if (!allYears.includes(activeSeasonYear) && activeSeasonYear > 0) {
    allYears.push(activeSeasonYear);
    allYears.sort((a, b) => a - b);
  }

  if (scope.mode === "all_time") {
    return { scope, scopeParam: "all", isAllTime: true, seasonYears: allYears, warning };
  }
  if (scope.mode === "season") {
    return {
      scope,
      scopeParam: String(scope.seasonYear),
      isAllTime: false,
      seasonYears: [scope.seasonYear],
      warning,
    };
  }
  return {
    scope,
    scopeParam: String(activeSeasonYear),
    isAllTime: false,
    seasonYears: [activeSeasonYear],
    warning,
  };
}

export function buildHistoryHref(tab: HistoryTab, scopeParam: string): string {
  const params = new URLSearchParams();
  if (tab !== "overview") params.set("tab", tab);
  params.set("season", scopeParam);
  return "/history?" + params.toString();
}

/* ================================================================ */
/* Coach registry                                                      */
/* ================================================================ */

export interface HistoryCoach {
  memberUserId: number;
  teamKey: number;
  userName: string;
  coachName: string;
  teamName: string;
  teamSlug: string;
  conference: string;
  discordUserId?: string;
}

export interface HistoryLink extends CoachNameLink {
  discordUserId?: string;
}

export function buildCoachRegistry(input: {
  members: readonly (RawCoachMember | Member)[];
  links: readonly HistoryLink[];
  standings: readonly Pick<Standing, "team_key" | "name" | "conference">[];
  eloCoaches?: readonly EloCoach[];
}): HistoryCoach[] {
  const byMember = buildCoachDisplayNameMap(input.links);
  const byTeam = buildCoachDisplayNameByTeamKey(input.links);
  const discordByMember = new Map<number, string>();
  for (const link of input.links) {
    if (link.discordUserId) discordByMember.set(link.memberUserId, link.discordUserId);
  }
  for (const coach of input.eloCoaches ?? []) {
    if (!discordByMember.has(coach.memberUserId)) {
      discordByMember.set(coach.memberUserId, coach.discordUserId);
    }
  }
  const confByTeam = new Map<number, string>();
  const confByName = new Map<string, string>();
  for (const s of input.standings) {
    confByTeam.set(s.team_key, s.conference);
    confByName.set(s.name.trim().toLowerCase(), s.conference);
  }

  const seen = new Set<number>();
  const coaches: HistoryCoach[] = [];
  for (const m of input.members) {
    if (isSyncAccount(m.user_name)) continue;
    if (m.user_id < 0 || seen.has(m.user_id)) continue;
    seen.add(m.user_id);
    const discordUserId = discordByMember.get(m.user_id);
    coaches.push({
      memberUserId: m.user_id,
      teamKey: m.team_key,
      userName: m.user_name,
      coachName: coachDisplayNameForMember(m, byMember, byTeam),
      teamName: m.team_name,
      teamSlug: toTeamPageSlug(m.team_name),
      conference: confByTeam.get(m.team_key) ?? confByName.get(m.team_name.trim().toLowerCase()) ?? "FBS",
      ...(discordUserId ? { discordUserId } : {}),
    });
  }
  return coaches;
}

/** Resolve a game or history side to one of the registered coaches. */
export interface CoachResolver {
  coaches: HistoryCoach[];
  byMember: Map<number, HistoryCoach>;
  byUserName: Map<string, HistoryCoach>;
  byDiscord: Map<string, HistoryCoach>;
  byTeamKey: Map<number, HistoryCoach>;
  byTeamName: Map<string, HistoryCoach>;
}

function normName(value?: string | null): string {
  return (value ?? "").replace(/\./g, "").trim().replace(/\s+/g, " ").toLowerCase();
}

export function buildCoachResolver(coaches: readonly HistoryCoach[]): CoachResolver {
  const r: CoachResolver = {
    coaches: [...coaches],
    byMember: new Map(),
    byUserName: new Map(),
    byDiscord: new Map(),
    byTeamKey: new Map(),
    byTeamName: new Map(),
  };
  for (const c of coaches) {
    r.byMember.set(c.memberUserId, c);
    r.byUserName.set(normName(c.userName), c);
    r.byUserName.set(normName(c.coachName), c);
    if (c.discordUserId) r.byDiscord.set(c.discordUserId, c);
    r.byTeamKey.set(c.teamKey, c);
    r.byTeamName.set(normName(c.teamName), c);
  }
  return r;
}

/* ================================================================ */
/* Normalized games                                                    */
/* ================================================================ */

export type HistoryGameKind =
  | "conference_game"
  | "non_conference"
  | "conference_championship"
  | "postseason"
  | "unknown";

export interface HistoryGameSide {
  memberUserId?: number;
  userName?: string;
  discordUserId?: string;
  teamKey: number;
  teamName: string;
  score?: number;
  isCoach: boolean;
}

export interface HistoryGame {
  gameKey: string;
  season: number;
  stage: 0 | 1 | 2 | 3;
  week: number;
  weekLabel: string;
  kind: HistoryGameKind;
  sides: [HistoryGameSide, HistoryGameSide];
  winnerIndex: 0 | 1 | 2;
  played: true;
  bowlName?: string;
  displayedWeek?: string;
}

export interface UpcomingPvpGame {
  gameKey: string;
  season: number;
  week: number;
  weekLabel: string;
  coachA: number;
  coachB: number;
  teamA: string;
  teamB: string;
}

function toStage(stage: number): 0 | 1 | 2 | 3 {
  return stage === 1 || stage === 2 || stage === 3 ? stage : 0;
}

/** Same stage rules the Elo ledger uses when it ingests schedule games. */
export function stageOfScheduleGame(game: Pick<Game, "displayed_week" | "bowl_name">): 0 | 1 | 2 | 3 {
  const label = (game.displayed_week ?? "") + " " + (game.bowl_name ?? "");
  if (/national\s+champ/i.test(label)) return 3;
  if (/champ/i.test(label)) return 1;
  if (game.bowl_name || /bowl|playoff|cfp|quarter|semi/i.test(label)) return 2;
  return 0;
}

/**
 * Classify a completed game. For regular season games the current standings
 * conferences are used as a proxy for past seasons, since the API does not
 * expose historical conference membership.
 */
export function classifyHistoryGame(
  stage: number,
  sides: readonly [{ teamKey: number; teamName: string }, { teamKey: number; teamName: string }],
  conferenceByTeamKey: ReadonlyMap<number, string>,
  conferenceByTeamName?: ReadonlyMap<string, string>,
): HistoryGameKind {
  if (stage === 1) return "conference_championship";
  if (stage === 2 || stage === 3) return "postseason";
  const conf = (s: { teamKey: number; teamName: string }) =>
    conferenceByTeamKey.get(s.teamKey) ?? conferenceByTeamName?.get(normName(s.teamName));
  const a = conf(sides[0]);
  const b = conf(sides[1]);
  if (!a || !b) return "unknown";
  return normName(a) === normName(b) ? "conference_game" : "non_conference";
}

function sideIsSync(userName?: string): boolean {
  return isSyncAccount(userName);
}

function eloSideToHistorySide(side: EloSide): HistoryGameSide {
  const member = side.memberUserId !== undefined && side.memberUserId >= 0 ? side.memberUserId : undefined;
  const hasUser = Boolean(side.userName && side.userName.trim()) || member !== undefined || Boolean(side.discordUserId);
  return {
    ...(member !== undefined ? { memberUserId: member } : {}),
    ...(side.userName ? { userName: side.userName } : {}),
    ...(side.discordUserId ? { discordUserId: side.discordUserId } : {}),
    teamKey: side.teamKey,
    teamName: side.team,
    ...(side.score !== undefined ? { score: side.score } : {}),
    isCoach: hasUser && !sideIsSync(side.userName),
  };
}

function scheduleWeekLabel(game: Pick<Game, "displayed_week" | "bowl_name" | "week">): string {
  const base = formatInGameWeekLabel(game.displayed_week || "Week " + game.week);
  const bowl = game.bowl_name?.trim();
  if (bowl && !base.toLowerCase().includes(bowl.toLowerCase())) return bowl;
  return base;
}

/**
 * True when a played stage 1 or stage 3 schedule game is the same title game as an
 * existing history: ledger row for that season. Mirrors findScheduleGame in
 * bot/eloLedger.ts: same season, same winner and loser sides, and either the same
 * stage or the same scores. Ties are never matched.
 */
function sameTitleSide(history: HistoryGameSide, schedule: HistoryGameSide): boolean {
  if (history.userName && schedule.userName) {
    return normName(history.userName) === normName(schedule.userName);
  }
  return history.teamKey > 0 && schedule.teamKey > 0
    ? history.teamKey === schedule.teamKey
    : normName(history.teamName) === normName(schedule.teamName);
}

function duplicatesHistoryTitleGame(
  season: number,
  stage: number,
  sides: readonly [HistoryGameSide, HistoryGameSide],
  winnerIndex: 0 | 1 | 2,
  existing: Iterable<HistoryGame>,
): boolean {
  if (stage !== 1 && stage !== 3) return false;
  if (winnerIndex === 0) return false;
  const [schedWinner, schedLoser] = winnerIndex === 1 ? sides : [sides[1], sides[0]];
  const candidates: { row: HistoryGame; winner: HistoryGameSide; loser: HistoryGameSide }[] = [];
  for (const row of existing) {
    if (!row.gameKey.startsWith("history:")) continue;
    if (row.season !== season || row.winnerIndex === 0) continue;
    const [winner, loser] = row.winnerIndex === 1 ? row.sides : [row.sides[1], row.sides[0]];
    if (sameTitleSide(winner, schedWinner) && sameTitleSide(loser, schedLoser)) {
      candidates.push({ row, winner, loser });
    }
  }
  if (candidates.some((c) => c.row.stage === stage)) return true;
  return candidates.some(
    (c) =>
      c.winner.score !== undefined &&
      c.loser.score !== undefined &&
      c.winner.score === schedWinner.score &&
      c.loser.score === schedLoser.score,
  );
}

/**
 * Merge completed games in priority order: elo_games first (all seasons,
 * including PvP championships that only appear in /v1/history), then schedule
 * games for coach vs CPU results. Dedupe by full gameKey; elo_games wins.
 */
export function buildHistoryGames(input: {
  eloGames: readonly EloGame[];
  schedules: readonly (readonly Game[])[];
  standings: readonly Pick<Standing, "team_key" | "name" | "conference">[];
}): HistoryGame[] {
  const confByTeam = new Map<number, string>();
  const confByName = new Map<string, string>();
  for (const s of input.standings) {
    confByTeam.set(s.team_key, s.conference);
    confByName.set(normName(s.name), s.conference);
  }

  const merged = new Map<string, HistoryGame>();
  for (const g of input.eloGames) {
    if (sideIsSync(g.sideOne.userName) || sideIsSync(g.sideTwo.userName)) continue;
    const sides: [HistoryGameSide, HistoryGameSide] = [
      eloSideToHistorySide(g.sideOne),
      eloSideToHistorySide(g.sideTwo),
    ];
    if (sides[0].score === 0 && sides[1].score === 0) continue;
    const stage = toStage(g.stage);
    merged.set(g.gameKey, {
      gameKey: g.gameKey,
      season: g.season,
      stage,
      week: g.week,
      weekLabel: formatInGameWeekLabel(g.weekLabel || "Week " + g.week),
      kind: classifyHistoryGame(stage, sides, confByTeam, confByName),
      sides,
      winnerIndex: g.winner,
      played: true,
    });
  }

  for (const schedule of input.schedules) {
    for (const g of schedule) {
      if (g.played !== true) continue;
      const home = g.home;
      const away = g.away;
      if ((home.score ?? 0) === 0 && (away.score ?? 0) === 0) continue;
      if (sideIsSync(home.user_name) || sideIsSync(away.user_name)) continue;
      const homeUser = home.user_id > 0;
      const awayUser = away.user_id > 0;
      if (!homeUser && !awayUser) continue;
      const gameKey = "schedule:" + g.season + ":" + g.key;
      if (merged.has(gameKey)) continue;
      const stage = stageOfScheduleGame(g);
      const toSide = (s: Game["home"]): HistoryGameSide => ({
        ...(s.user_id > 0 ? { memberUserId: s.user_id } : {}),
        ...(s.user_name ? { userName: s.user_name } : {}),
        teamKey: s.team_key,
        teamName: s.team,
        score: s.score,
        isCoach: s.user_id > 0 && !sideIsSync(s.user_name),
      });
      const sides: [HistoryGameSide, HistoryGameSide] = [toSide(home), toSide(away)];
      const scheduleWinner: 0 | 1 | 2 = home.score === away.score ? 0 : home.score > away.score ? 1 : 2;
      if (duplicatesHistoryTitleGame(g.season, stage, sides, scheduleWinner, merged.values())) continue;
      merged.set(gameKey, {
        gameKey,
        season: g.season,
        stage,
        week: g.week,
        weekLabel: scheduleWeekLabel(g),
        kind: classifyHistoryGame(stage, sides, confByTeam, confByName),
        sides,
        winnerIndex: scheduleWinner,
        played: true,
        ...(g.bowl_name ? { bowlName: g.bowl_name } : {}),
        displayedWeek: g.displayed_week,
      });
    }
  }

  return [...merged.values()].sort(
    (a, b) => compareEloPeriods(a, b) || a.gameKey.localeCompare(b.gameKey),
  );
}

/** Map a game side to a coach by member id, then Discord id, then user name. */
export function coachForSide(side: HistoryGameSide, resolver: CoachResolver): HistoryCoach | undefined {
  if (!side.isCoach || sideIsSync(side.userName)) return undefined;
  if (side.memberUserId !== undefined) {
    const byId = resolver.byMember.get(side.memberUserId);
    if (byId) return byId;
  }
  if (side.discordUserId) {
    const byDiscord = resolver.byDiscord.get(side.discordUserId);
    if (byDiscord) return byDiscord;
  }
  if (side.userName) {
    const byName = resolver.byUserName.get(normName(side.userName));
    if (byName) return byName;
  }
  return undefined;
}

/** Upcoming user-vs-user games (played false) between two registered coaches. */
export function buildUpcomingPvpGames(
  schedules: readonly (readonly Game[])[],
  resolver: CoachResolver,
): UpcomingPvpGame[] {
  const out: UpcomingPvpGame[] = [];
  const seen = new Set<string>();
  for (const schedule of schedules) {
    for (const g of schedule) {
      if (g.played !== false) continue;
      if (g.kind !== "user_vs_user") continue;
      if (sideIsSync(g.home.user_name) || sideIsSync(g.away.user_name)) continue;
      const a = g.home.user_id > 0 ? resolver.byMember.get(g.home.user_id) : undefined;
      const b = g.away.user_id > 0 ? resolver.byMember.get(g.away.user_id) : undefined;
      if (!a || !b || a.memberUserId === b.memberUserId) continue;
      const gameKey = "schedule:" + g.season + ":" + g.key;
      if (seen.has(gameKey)) continue;
      seen.add(gameKey);
      out.push({
        gameKey,
        season: g.season,
        week: g.week,
        weekLabel: scheduleWeekLabel(g),
        coachA: a.memberUserId,
        coachB: b.memberUserId,
        teamA: g.home.team,
        teamB: g.away.team,
      });
    }
  }
  return out.sort((x, y) => x.season - y.season || x.week - y.week || x.gameKey.localeCompare(y.gameKey));
}

export function inSeasonScope(season: number, seasonYears: readonly number[]): boolean {
  return seasonYears.includes(season);
}

/* ================================================================ */
/* Elo replay and player key mapping                                   */
/* ================================================================ */

export interface EloReplayInput {
  games: readonly EloGame[];
  coaches: readonly EloCoach[];
  kFactor?: number;
}

/** Full ledger replay. Pure carryover between seasons (offseason reversion 0). */
export function replayFullEloLedger(input: EloReplayInput): {
  history: EloHistoryEntry[];
  ratings: ReturnType<typeof replayEloGames>["ratings"];
} {
  return replayEloGames(
    [...input.games],
    [...input.coaches],
    input.kFactor ?? DEFAULT_ELO_K_FACTOR,
    ELO_OFFSEASON_REVERSION,
  );
}

/** Map an Elo player_key to a registered coach; provisional keys that do not resolve are ignored. */
export function coachForPlayerKey(
  playerKey: string,
  resolver: CoachResolver,
  eloCoaches: readonly EloCoach[],
): HistoryCoach | undefined {
  if (playerKey.startsWith("discord:")) {
    const id = playerKey.slice("discord:".length);
    const direct = resolver.byDiscord.get(id);
    if (direct) return direct;
    const eloCoach = eloCoaches.find((c) => c.discordUserId === id);
    if (eloCoach) {
      if (isSyncAccount(eloCoach.userName)) return undefined;
      return resolver.byMember.get(eloCoach.memberUserId);
    }
    return undefined;
  }
  if (playerKey.startsWith("member:")) {
    return resolver.byMember.get(Number(playerKey.slice("member:".length)));
  }
  if (playerKey.startsWith("user:")) {
    const name = playerKey.slice("user:".length);
    if (isSyncAccount(name)) return undefined;
    return resolver.byUserName.get(normName(name));
  }
  return undefined;
}

/* ================================================================ */
/* Formatting                                                          */
/* ================================================================ */

export function formatRecord(wins: number, losses: number, ties = 0): string {
  return ties > 0 ? wins + "-" + losses + "-" + ties : wins + "-" + losses;
}

export function formatWinPct(wins: number, losses: number, ties = 0): string {
  const games = wins + losses + ties;
  if (games === 0) return ".000";
  const pct = (wins + ties * 0.5) / games;
  const fixed = pct.toFixed(3);
  return pct >= 1 ? "1.000" : fixed.replace(/^0/, "");
}

export function formatSigned(n: number): string {
  return n > 0 ? "+" + n : String(n);
}

/* ================================================================ */
/* Panel 1: Career coach records                                       */
/* ================================================================ */

export interface CoachRecordRow {
  memberUserId: number;
  coachName: string;
  teamName: string;
  teamSlug: string;
  conference: string;
  wins: number;
  losses: number;
  ties: number;
  record: string;
  winPct: string;
  winPctValue: number;
  confWins: number;
  confLosses: number;
  confTies: number;
  confRecord: string;
  postWins: number;
  postLosses: number;
  postTies: number;
  postRecord: string;
  streak: string;
  currentElo: number;
  peakElo: number;
  nationalTitles: number;
  conferenceTitles: number;
}

type Outcome = "W" | "L" | "T";

export function computeStreak(results: readonly Outcome[]): string {
  if (results.length === 0) return "none";
  const last = results[results.length - 1];
  let n = 0;
  for (let i = results.length - 1; i >= 0 && results[i] === last; i -= 1) n += 1;
  return last + String(n);
}

function historyCoachForEntry(entry: HistoryEntry, resolver: CoachResolver): HistoryCoach | undefined {
  if (isSyncAccount(entry.team.user)) return undefined;
  if (entry.team.user) {
    const byUser = resolver.byUserName.get(normName(entry.team.user));
    if (byUser) return byUser;
  }
  if (entry.team.team_key > 0) {
    const byKey = resolver.byTeamKey.get(entry.team.team_key);
    if (byKey) return byKey;
  }
  return resolver.byTeamName.get(normName(entry.team.name));
}

export function buildCoachRecords(input: {
  coaches: readonly HistoryCoach[];
  games: readonly HistoryGame[];
  history: readonly HistoryEntry[];
  eloHistory: readonly EloHistoryEntry[];
  eloCoaches: readonly EloCoach[];
  seasonYears: readonly number[];
  resolver: CoachResolver;
}): CoachRecordRow[] {
  const { resolver } = input;
  const rows = new Map<number, CoachRecordRow>();
  const results = new Map<number, Outcome[]>();
  for (const c of input.coaches) {
    rows.set(c.memberUserId, {
      memberUserId: c.memberUserId,
      coachName: c.coachName,
      teamName: c.teamName,
      teamSlug: c.teamSlug,
      conference: c.conference,
      wins: 0, losses: 0, ties: 0,
      record: "0-0", winPct: ".000", winPctValue: 0,
      confWins: 0, confLosses: 0, confTies: 0, confRecord: "0-0",
      postWins: 0, postLosses: 0, postTies: 0, postRecord: "0-0",
      streak: "none",
      currentElo: ELO_START_RATING,
      peakElo: ELO_START_RATING,
      nationalTitles: 0,
      conferenceTitles: 0,
    });
    results.set(c.memberUserId, []);
  }

  const games = [...input.games]
    .filter((g) => g.played === true && inSeasonScope(g.season, input.seasonYears))
    .sort((a, b) => compareEloPeriods(a, b) || a.gameKey.localeCompare(b.gameKey));

  for (const g of games) {
    for (const idx of [0, 1] as const) {
      const coach = coachForSide(g.sides[idx], resolver);
      if (!coach) continue;
      const row = rows.get(coach.memberUserId);
      if (!row) continue;
      const outcome: Outcome = g.winnerIndex === 0 ? "T" : g.winnerIndex === idx + 1 ? "W" : "L";
      if (outcome === "W") row.wins++;
      else if (outcome === "L") row.losses++;
      else row.ties++;
      if (g.kind === "conference_game" || g.kind === "conference_championship") {
        if (outcome === "W") row.confWins++;
        else if (outcome === "L") row.confLosses++;
        else row.confTies++;
      } else if (g.kind === "postseason") {
        if (outcome === "W") row.postWins++;
        else if (outcome === "L") row.postLosses++;
        else row.postTies++;
      }
      results.get(coach.memberUserId)?.push(outcome);
    }
  }

  // Elo: current is the last rating_after in scope; peak is the max since the 1500 baseline.
  const scopedElo = input.eloHistory.filter((h) => inSeasonScope(h.season, input.seasonYears));
  for (const h of scopedElo) {
    const coach = coachForPlayerKey(h.playerKey, resolver, input.eloCoaches);
    if (!coach) continue;
    const row = rows.get(coach.memberUserId);
    if (!row) continue;
    row.currentElo = Math.round(h.ratingAfter);
    row.peakElo = Math.max(row.peakElo, Math.round(h.ratingAfter), ELO_START_RATING);
  }

  for (const entry of input.history) {
    if (!inSeasonScope(entry.season, input.seasonYears)) continue;
    if (entry.kind !== "national_championship" && entry.kind !== "conference_championship") continue;
    const coach = historyCoachForEntry(entry, resolver);
    if (!coach) continue;
    const row = rows.get(coach.memberUserId);
    if (!row) continue;
    if (entry.kind === "national_championship") row.nationalTitles++;
    else row.conferenceTitles++;
  }

  for (const row of rows.values()) {
    row.record = formatRecord(row.wins, row.losses, row.ties);
    row.winPct = formatWinPct(row.wins, row.losses, row.ties);
    const played = row.wins + row.losses + row.ties;
    row.winPctValue = played === 0 ? 0 : (row.wins + row.ties * 0.5) / played;
    row.confRecord = formatRecord(row.confWins, row.confLosses, row.confTies);
    row.postRecord = formatRecord(row.postWins, row.postLosses, row.postTies);
    row.streak = computeStreak(results.get(row.memberUserId) ?? []);
    row.peakElo = Math.max(row.peakElo, ELO_START_RATING);
  }

  return sortCoachRecords([...rows.values()]);
}

export function sortCoachRecords(rows: readonly CoachRecordRow[]): CoachRecordRow[] {
  return [...rows].sort(
    (a, b) => b.currentElo - a.currentElo || b.wins - a.wins || a.coachName.localeCompare(b.coachName),
  );
}

/* ================================================================ */
/* Panel 2: Multi-season Elo trends                                    */
/* ================================================================ */

export interface EloSeriesPoint {
  key: string;
  season: number;
  seasonNumber: number;
  stage: number;
  week: number;
  label: string;
  isBaseline: boolean;
  /** True for the first point of a new season after the baseline. */
  seasonBoundary: boolean;
  values: Record<string, number>;
}

export interface EloSeriesCoach {
  memberUserId: number;
  coachName: string;
}

export interface EloSeries {
  points: EloSeriesPoint[];
  coaches: EloSeriesCoach[];
  hasGames: boolean;
  baseline: number;
}

export function buildEloSeries(input: {
  coaches: readonly HistoryCoach[];
  eloHistory: readonly EloHistoryEntry[];
  eloCoaches: readonly EloCoach[];
  resolver: CoachResolver;
  seasonYears: readonly number[];
  seasonNumberByYear: ReadonlyMap<number, number>;
  firstSeasonYear: number;
}): EloSeries {
  const coaches = [...input.coaches].sort((a, b) => a.coachName.localeCompare(b.coachName));
  const seasonNumber = (year: number) =>
    input.seasonNumberByYear.get(year) ?? Math.max(1, year - input.firstSeasonYear + 1);

  const byCoach = new Map<number, EloHistoryEntry[]>();
  for (const h of input.eloHistory) {
    const coach = coachForPlayerKey(h.playerKey, input.resolver, input.eloCoaches);
    if (!coach) continue;
    const list = byCoach.get(coach.memberUserId) ?? [];
    list.push(h);
    byCoach.set(coach.memberUserId, list);
  }
  for (const list of byCoach.values()) list.sort((a, b) => a.sequence - b.sequence);

  const periods = new Map<string, { season: number; stage: number; week: number; weekLabel: string }>();
  for (const list of byCoach.values()) {
    for (const h of list) {
      const key = h.season + ":" + h.stage + ":" + h.week;
      if (!periods.has(key)) {
        periods.set(key, { season: h.season, stage: h.stage, week: h.week, weekLabel: h.weekLabel });
      }
    }
  }
  const ordered = [...periods.values()].sort(compareEloPeriods);

  const ratingAt = (memberUserId: number, period: { season: number; stage: number; week: number } | undefined) => {
    let value = ELO_START_RATING;
    if (!period) return value;
    for (const h of byCoach.get(memberUserId) ?? []) {
      if (compareEloPeriods(h, period) <= 0) value = h.ratingAfter;
      else break;
    }
    return value;
  };

  const points: EloSeriesPoint[] = [];
  const baselineSeason = ordered[0]?.season ?? input.firstSeasonYear;
  const baselineValues: Record<string, number> = {};
  for (const c of coaches) baselineValues[String(c.memberUserId)] = ELO_START_RATING;
  points.push({
    key: "start",
    season: baselineSeason,
    seasonNumber: seasonNumber(baselineSeason),
    stage: -1,
    week: -1,
    label: "Season " + seasonNumber(baselineSeason) + " Week 0",
    isBaseline: true,
    seasonBoundary: false,
    values: baselineValues,
  });

  let prevSeason: number | undefined = baselineSeason;
  for (const p of ordered) {
    const values: Record<string, number> = {};
    for (const c of coaches) values[String(c.memberUserId)] = Math.round(ratingAt(c.memberUserId, p));
    points.push({
      key: p.season + ":" + p.stage + ":" + p.week,
      season: p.season,
      seasonNumber: seasonNumber(p.season),
      stage: p.stage,
      week: p.week,
      label: formatInGameWeekLabel(p.weekLabel || "Week " + p.week),
      isBaseline: false,
      seasonBoundary: prevSeason !== undefined && p.season !== prevSeason,
      values,
    });
    prevSeason = p.season;
  }

  let sliced = points;
  const scopeSet = new Set(input.seasonYears);
  const allSeasonsInSeries = points.every((p) => scopeSet.has(p.season));
  if (!allSeasonsInSeries) {
    const firstIdx = points.findIndex((p) => scopeSet.has(p.season));
    if (firstIdx === -1) {
      // Scope season has no rated games: show the carried in value only.
      const target = Math.min(...input.seasonYears);
      const before = points.filter((p) => p.season < target);
      const carried = before[before.length - 1] ?? points[0];
      sliced = [{
        ...carried,
        key: "carried:" + target,
        season: target,
        seasonNumber: seasonNumber(target),
        label: "Season " + seasonNumber(target) + " Start",
        isBaseline: true,
        seasonBoundary: false,
      }];
    } else {
      const inScope = points.filter((p, i) => i >= firstIdx && scopeSet.has(p.season));
      if (firstIdx > 0) {
        const carried = points[firstIdx - 1];
        const firstInScope = points[firstIdx];
        sliced = [{
          ...carried,
          key: "carried:" + firstInScope.season,
          season: firstInScope.season,
          seasonNumber: firstInScope.seasonNumber,
          label: "Season " + firstInScope.seasonNumber + " Start",
          isBaseline: true,
          seasonBoundary: false,
        }, ...inScope.map((p) => ({ ...p, seasonBoundary: p.season !== firstInScope.season ? p.seasonBoundary : false }))];
      } else {
        sliced = inScope;
      }
    }
  }

  return {
    points: sliced,
    coaches: coaches.map((c) => ({ memberUserId: c.memberUserId, coachName: c.coachName })),
    hasGames: sliced.some((p) => !p.isBaseline),
    baseline: ELO_START_RATING,
  };
}

/* ================================================================ */
/* Panel 3: Championship and award history                             */
/* ================================================================ */

export interface ChampionSlot {
  label: string;
  teamName?: string;
  coachName?: string;
  opponentName?: string;
  result?: string;
  crowned: boolean;
}

export interface AwardSlot {
  title: string;
  name?: string;
  position?: string;
  teamName?: string;
  coachName?: string;
  isHeisman: boolean;
}

export interface PostseasonAppearance {
  coachName: string;
  teamName: string;
  furthestRound: string;
  isBowl: boolean;
}

export interface SeasonChampionCard {
  seasonYear: number;
  seasonNumber: number;
  status: SeasonStatus;
  statusLabel: string;
  nationalChampion: ChampionSlot;
  conferenceChampions: ChampionSlot[];
  postseason: PostseasonAppearance[];
  awards: AwardSlot[];
  heisman: AwardSlot;
}

function statusLabel(status: SeasonStatus): string {
  if (status === "completed") return "Completed";
  if (status === "archived") return "Archived";
  return "In Progress";
}

function roundRank(label: string): number {
  const l = label.toLowerCase();
  if (/national\s+champ/.test(l)) return 5;
  if (/semi/.test(l)) return 4;
  if (/quarter/.test(l)) return 3;
  if (/first\s+round|round\s+1|playoff/.test(l)) return 2;
  return 1;
}

export function buildChampionCards(input: {
  seasons: readonly SeasonSummary[];
  activeSeasonYear: number;
  history: readonly HistoryEntry[];
  games: readonly HistoryGame[];
  resolver: CoachResolver;
  seasonYears: readonly number[];
}): SeasonChampionCard[] {
  const { resolver } = input;
  const registry = new Map<number, SeasonSummary>();
  for (const s of input.seasons) registry.set(s.seasonYear, s);
  if (!registry.has(input.activeSeasonYear)) {
    registry.set(input.activeSeasonYear, {
      dynastyId: "",
      leagueId: null,
      seasonYear: input.activeSeasonYear,
      seasonNumber: 1,
      status: "active",
      startedAt: null,
      completedAt: null,
      championTeamName: null,
      championCoachName: null,
    });
  }
  const firstYear = Math.min(...registry.keys());

  const coachLabel = (entry: HistoryEntry): string | undefined => historyCoachForEntry(entry, resolver)?.coachName;

  const cards: SeasonChampionCard[] = [];
  for (const s of [...registry.values()].sort((a, b) => b.seasonYear - a.seasonYear)) {
    if (!inSeasonScope(s.seasonYear, input.seasonYears)) continue;
    const entries = input.history.filter((e) => e.season === s.seasonYear);
    const seasonNumber = s.seasonNumber || Math.max(1, s.seasonYear - firstYear + 1);

    const natty = entries.find((e) => e.kind === "national_championship");
    let nationalChampion: ChampionSlot;
    if (natty) {
      nationalChampion = {
        label: "National Champion",
        teamName: natty.team.name,
        ...(coachLabel(natty) ? { coachName: coachLabel(natty) } : {}),
        ...(natty.opponent?.name ? { opponentName: natty.opponent.name } : {}),
        ...(natty.result ? { result: natty.result } : {}),
        crowned: true,
      };
    } else if (s.championTeamName) {
      const storedCoach = s.championCoachName?.trim();
      const byStoredName = storedCoach && !isSyncAccount(storedCoach)
        ? resolver.byUserName.get(normName(storedCoach)) ??
          resolver.coaches.find((c) => normName(c.coachName) === normName(storedCoach))
        : undefined;
      const coach = byStoredName ?? resolver.byTeamName.get(normName(s.championTeamName));
      const fallbackCoachName = coach?.coachName ?? (storedCoach && !isSyncAccount(storedCoach) ? storedCoach : undefined);
      nationalChampion = {
        label: "National Champion",
        teamName: s.championTeamName,
        ...(fallbackCoachName ? { coachName: fallbackCoachName } : {}),
        crowned: true,
      };
    } else {
      nationalChampion = { label: "National Champion", crowned: false };
    }

    const confEntries = entries.filter((e) => e.kind === "conference_championship");
    const conferenceChampions: ChampionSlot[] = [];
    const used = new Set<HistoryEntry>();
    for (const conf of USER_CONFERENCES) {
      const entry = confEntries.find((e) => normName(e.conference) === normName(conf));
      if (entry) {
        used.add(entry);
        conferenceChampions.push({
          label: conf + " Champion",
          teamName: entry.team.name,
          ...(coachLabel(entry) ? { coachName: coachLabel(entry) } : {}),
          ...(entry.opponent?.name ? { opponentName: entry.opponent.name } : {}),
          ...(entry.result ? { result: entry.result } : {}),
          crowned: true,
        });
      } else {
        conferenceChampions.push({ label: conf + " Champion", crowned: false });
      }
    }
    for (const entry of confEntries) {
      if (used.has(entry)) continue;
      const coach = coachLabel(entry);
      if (!coach) continue;
      conferenceChampions.push({
        label: (entry.conference || "Conference") + " Champion",
        teamName: entry.team.name,
        coachName: coach,
        ...(entry.opponent?.name ? { opponentName: entry.opponent.name } : {}),
        ...(entry.result ? { result: entry.result } : {}),
        crowned: true,
      });
    }

    const best = new Map<number, PostseasonAppearance & { rank: number }>();
    for (const g of input.games) {
      if (g.season !== s.seasonYear || g.played !== true) continue;
      const postseason = g.stage === 2 || g.stage === 3 || Boolean(g.bowlName);
      if (!postseason) continue;
      const round = g.bowlName?.trim() || g.weekLabel;
      for (const side of g.sides) {
        const coach = coachForSide(side, resolver);
        if (!coach) continue;
        const rank = g.stage === 3 ? 5 : roundRank(round);
        const prev = best.get(coach.memberUserId);
        if (!prev || rank > prev.rank) {
          best.set(coach.memberUserId, {
            coachName: coach.coachName,
            teamName: side.teamName,
            furthestRound: round,
            isBowl: Boolean(g.bowlName) && !/playoff|cfp|champ|semi|quarter/i.test(round),
            rank,
          });
        }
      }
    }
    const postseason = [...best.values()]
      .sort((a, b) => b.rank - a.rank || a.coachName.localeCompare(b.coachName))
      .map((p) => ({
        coachName: p.coachName,
        teamName: p.teamName,
        furthestRound: p.furthestRound,
        isBowl: p.isBowl,
      }));

    const awardEntries = entries.filter((e) => e.kind === "award");
    const awards: AwardSlot[] = awardEntries
      .map((e) => ({
        title: e.title,
        ...(e.name ? { name: e.name } : {}),
        ...(e.position ? { position: e.position } : {}),
        teamName: e.team.name,
        ...(coachLabel(e) ? { coachName: coachLabel(e) } : {}),
        isHeisman: /heisman/i.test(e.title),
      }))
      .sort((a, b) => Number(b.isHeisman) - Number(a.isHeisman) || a.title.localeCompare(b.title));
    const heisman: AwardSlot = awards.find((a) => a.isHeisman) ?? { title: "Heisman Trophy", isHeisman: true };

    cards.push({
      seasonYear: s.seasonYear,
      seasonNumber,
      status: s.status,
      statusLabel: statusLabel(s.status),
      nationalChampion,
      conferenceChampions,
      postseason,
      awards: awards.filter((a) => !a.isHeisman),
      heisman,
    });
  }
  return cards;
}

/* ================================================================ */
/* Panel 4: Rivalries                                                  */
/* ================================================================ */

export interface RivalryCell {
  wins: number;
  losses: number;
  ties: number;
  record: string;
  diagonal: boolean;
  leader: "row" | "column" | "even";
  scheduledLabel?: string;
}

export interface RivalryMatrixCoach {
  memberUserId: number;
  coachName: string;
}

export interface RivalryMatrix {
  coaches: RivalryMatrixCoach[];
  cells: Record<string, Record<string, RivalryCell>>;
  totalMeetings: number;
}

export interface RivalryLogEntry {
  gameKey: string;
  season: number;
  seasonNumber: number;
  weekLabel: string;
  coachA: number;
  coachB: number;
  coachAName: string;
  coachBName: string;
  teamA: string;
  teamB: string;
  scoreA?: number;
  scoreB?: number;
  winnerId: number | "tie";
  winnerName: string;
  eloSwing?: string;
  sortStage: number;
  sortWeek: number;
}

/** Elo swing "winner first", looked up by the full elo_games game_key. */
export function formatEloSwing(
  gameKey: string,
  eloHistory: readonly EloHistoryEntry[],
  winnerIsSideOne: boolean | undefined,
): string | undefined {
  const rows = eloHistory.filter((h) => h.gameKey === gameKey);
  if (rows.length === 0) return undefined;
  const swings = rows.map((h) => Math.round(h.ratingAfter - h.ratingBefore));
  const winnerSwing = Math.max(...swings);
  const loserSwing = Math.min(...swings);
  if (winnerIsSideOne === undefined) return formatSigned(swings[0]) + " / " + formatSigned(swings[1] ?? -swings[0]);
  return formatSigned(winnerSwing) + " / " + formatSigned(loserSwing);
}

export function buildRivalryMatrix(input: {
  coaches: readonly HistoryCoach[];
  games: readonly HistoryGame[];
  resolver: CoachResolver;
  seasonYears: readonly number[];
  upcoming?: readonly UpcomingPvpGame[];
}): RivalryMatrix {
  const ordered = [...input.coaches].sort((a, b) => a.coachName.localeCompare(b.coachName));
  const cells: Record<string, Record<string, RivalryCell>> = {};
  for (const a of ordered) {
    cells[String(a.memberUserId)] = {};
    for (const b of ordered) {
      cells[String(a.memberUserId)][String(b.memberUserId)] = {
        wins: 0, losses: 0, ties: 0, record: "0-0",
        diagonal: a.memberUserId === b.memberUserId,
        leader: "even",
      };
    }
  }
  let totalMeetings = 0;
  const seen = new Set<string>();
  for (const g of input.games) {
    if (g.played !== true || !inSeasonScope(g.season, input.seasonYears)) continue;
    if (seen.has(g.gameKey)) continue;
    const a = coachForSide(g.sides[0], input.resolver);
    const b = coachForSide(g.sides[1], input.resolver);
    if (!a || !b || a.memberUserId === b.memberUserId) continue;
    seen.add(g.gameKey);
    totalMeetings++;
    const ca = cells[String(a.memberUserId)][String(b.memberUserId)];
    const cb = cells[String(b.memberUserId)][String(a.memberUserId)];
    if (g.winnerIndex === 1) { ca.wins++; cb.losses++; }
    else if (g.winnerIndex === 2) { ca.losses++; cb.wins++; }
    else { ca.ties++; cb.ties++; }
  }
  for (const u of input.upcoming ?? []) {
    if (!inSeasonScope(u.season, input.seasonYears)) continue;
    const label = "Scheduled " + u.weekLabel;
    const ab = cells[String(u.coachA)]?.[String(u.coachB)];
    const ba = cells[String(u.coachB)]?.[String(u.coachA)];
    if (ab && !ab.scheduledLabel) ab.scheduledLabel = label;
    if (ba && !ba.scheduledLabel) ba.scheduledLabel = label;
  }
  for (const a of ordered) {
    for (const b of ordered) {
      const cell = cells[String(a.memberUserId)][String(b.memberUserId)];
      cell.record = formatRecord(cell.wins, cell.losses, cell.ties);
      cell.leader = cell.wins > cell.losses ? "row" : cell.losses > cell.wins ? "column" : "even";
    }
  }
  return {
    coaches: ordered.map((c) => ({ memberUserId: c.memberUserId, coachName: c.coachName })),
    cells,
    totalMeetings,
  };
}

export function buildRivalryLog(input: {
  games: readonly HistoryGame[];
  resolver: CoachResolver;
  seasonYears: readonly number[];
  eloHistory: readonly EloHistoryEntry[];
  seasonNumberByYear: ReadonlyMap<number, number>;
  firstSeasonYear: number;
}): RivalryLogEntry[] {
  const out: RivalryLogEntry[] = [];
  const seen = new Set<string>();
  for (const g of input.games) {
    if (g.played !== true || !inSeasonScope(g.season, input.seasonYears)) continue;
    if (seen.has(g.gameKey)) continue;
    const a = coachForSide(g.sides[0], input.resolver);
    const b = coachForSide(g.sides[1], input.resolver);
    if (!a || !b || a.memberUserId === b.memberUserId) continue;
    seen.add(g.gameKey);
    const winnerId: number | "tie" = g.winnerIndex === 0 ? "tie" : g.winnerIndex === 1 ? a.memberUserId : b.memberUserId;
    const swing = formatEloSwing(g.gameKey, input.eloHistory, g.winnerIndex === 0 ? undefined : g.winnerIndex === 1);
    out.push({
      gameKey: g.gameKey,
      season: g.season,
      seasonNumber: input.seasonNumberByYear.get(g.season) ?? Math.max(1, g.season - input.firstSeasonYear + 1),
      weekLabel: g.weekLabel,
      coachA: a.memberUserId,
      coachB: b.memberUserId,
      coachAName: a.coachName,
      coachBName: b.coachName,
      teamA: g.sides[0].teamName,
      teamB: g.sides[1].teamName,
      ...(g.sides[0].score !== undefined ? { scoreA: g.sides[0].score } : {}),
      ...(g.sides[1].score !== undefined ? { scoreB: g.sides[1].score } : {}),
      winnerId,
      winnerName: winnerId === "tie" ? "Tie" : winnerId === a.memberUserId ? a.coachName : b.coachName,
      ...(swing ? { eloSwing: swing } : {}),
      sortStage: g.stage,
      sortWeek: g.week,
    });
  }
  return out.sort(
    (x, y) => y.season - x.season || y.sortStage - x.sortStage || y.sortWeek - x.sortWeek || y.gameKey.localeCompare(x.gameKey),
  );
}
