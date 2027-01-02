import { activeRecordKeys, filterActiveRecords } from "@/lib/records/types";
import { getCommentaryPersonalityById } from "@/lib/commentary/personalities";
import { SEVERITY_HEAT_LABELS } from "@/lib/rumorMill/config";
import type { RumorSeverityTier } from "@/lib/rumorMill/types";
import { normalizeDisplayName } from "@/lib/dynasty/coachName";
import { formatInGameWeekLabel, formatInGameWeekLabelFromRaw } from "@/lib/season/labels";
import type { SeasonScope, SeasonSummary } from "@/lib/season/types";
import {
  DYNASTY_SYNC_ACCOUNT_NAME,
  formatEtTimestamp,
  isSyncAccount,
} from "./dashboardHelpers";

/**
 * Home Dashboard X-post feed.
 *
 * Sources (verified against supabase/migrations and supabase/schema.sql):
 * - public.dynasty_blitz_xposts: Chaos Blitz Room midweek persona X-posts.
 * - public.league_record_events: League Record Book broadcast persona alerts.
 * - public.dynasty_rumor_mill: Recruiting Rumor Mill "Recruiting Buzz" X-posts.
 * The first two are the "posted" halves of the shared public.dynasty_commentary_posts view.
 */

export const BLITZ_XPOST_TABLE = "dynasty_blitz_xposts";
export const RECORD_BOOK_EVENT_TABLE = "league_record_events";
export const RUMOR_MILL_TABLE = "dynasty_rumor_mill";
export const RUMOR_MILL_HREF = "/rumor-mill";

export const BLITZ_XPOST_FEED_COLUMNS = [
  "id",
  "league_id",
  "season_year",
  "stage_index",
  "week_index",
  "event_type",
  "event_facts",
  "personality_id",
  "copy_text",
  "status",
  "posted_at",
] as const;

export const RECORD_BOOK_XPOST_FEED_COLUMNS = [
  "id",
  "league_id",
  "record_key",
  "event_kind",
  "season",
  "period_id",
  "week_label",
  "game_key",
  "holder_user_name",
  "holder_team_name",
  "opponent_user_name",
  "opponent_team_name",
  "new_display_value",
  "persona_id",
  "broadcast_copy",
  "alert_status",
  "posted_at",
] as const;

/**
 * Deliberately excludes category_key, signals_json and heat_score so no grade
 * or scoring detail can reach the page. Only the severity tier maps to a plain
 * words heat label.
 */
export const RUMOR_MILL_XPOST_FEED_COLUMNS = [
  "id",
  "league_id",
  "season_year",
  "week_index",
  "week_label",
  "recruit_name",
  "recruit_position",
  "recruit_stars",
  "subject_team_name",
  "subject_coach_name",
  "severity_tier",
  "rumor_text",
  "persona_id",
  "xpost_status",
  "posted_at",
] as const;

export const BLITZ_XPOST_FEED_SELECT = BLITZ_XPOST_FEED_COLUMNS.join(", ");
export const RECORD_BOOK_XPOST_FEED_SELECT = RECORD_BOOK_XPOST_FEED_COLUMNS.join(", ");
export const RUMOR_MILL_XPOST_FEED_SELECT = RUMOR_MILL_XPOST_FEED_COLUMNS.join(", ");

export const XPOST_FEED_DEFAULT_LIMIT = 8;
const XPOST_FEED_FETCH_LIMIT = 40;

export type XpostFeedSource = "blitz_room" | "record_book" | "rumor_mill";

export interface XpostFeedItem {
  id: string;
  source: XpostFeedSource;
  sourceLabel: string;
  personaId: string | null;
  personaName: string;
  personaHandle: string;
  monogram: string;
  postedAt: string | null;
  postedAtText: string;
  text: string;
  seasonYear: number;
  weekLabel: string;
  contextLabel: string;
  gameContext?: string;
  /** Optional link for the source tag, used by Rumor Mill posts. */
  href?: string;
}

export interface XpostFeedSeasonOption {
  seasonYear: number;
  seasonNumber: number;
  label: string;
  href: string;
  selected: boolean;
}

export interface XpostFeedData {
  items: XpostFeedItem[];
  scopeMode: SeasonScope["mode"];
  scopeLabel: string;
  seasonOptions: XpostFeedSeasonOption[];
  allTimeHref: string;
  allTimeSelected: boolean;
  activeHref: string;
  emptyTitle: string;
  emptyDetail: string;
}

export interface RawBlitzXpostFeedRow {
  id: string;
  league_id?: number | null;
  season_year: number;
  stage_index?: number | null;
  week_index: number;
  event_type?: string | null;
  event_facts?: Record<string, unknown> | null;
  personality_id?: string | null;
  copy_text?: string | null;
  status?: string | null;
  posted_at?: string | null;
}

export interface RawRecordBookXpostFeedRow {
  id: string;
  league_id?: number | null;
  record_key?: string | null;
  event_kind?: string | null;
  season: number;
  period_id?: number | null;
  week_label?: string | null;
  game_key?: string | null;
  holder_user_name?: string | null;
  holder_team_name?: string | null;
  opponent_user_name?: string | null;
  opponent_team_name?: string | null;
  new_display_value?: string | null;
  persona_id?: string | null;
  broadcast_copy?: string | null;
  alert_status?: string | null;
  posted_at?: string | null;
}

export interface RawRumorMillXpostFeedRow {
  id: string;
  league_id?: number | null;
  season_year: number;
  week_index?: number | null;
  week_label?: string | null;
  recruit_name?: string | null;
  recruit_position?: string | null;
  recruit_stars?: number | null;
  subject_team_name?: string | null;
  subject_coach_name?: string | null;
  severity_tier?: string | null;
  rumor_text?: string | null;
  persona_id?: string | null;
  xpost_status?: string | null;
  posted_at?: string | null;
}

export interface CoachNameAlias {
  /** Raw Dynasty API gamertag as it may appear in stored post copy. */
  userName: string;
  /** Preferred display name (dynasty_member_links.display_name) or gamertag. */
  displayName: string;
}

const BLITZ_EVENT_LABELS: Readonly<Record<string, string>> = Object.freeze({
  major_upset: "Major upset",
  close_loss_robbery: "Close loss",
  elo_surge: "Elo surge",
  stat_dunk: "Stat spotlight",
  blown_cover: "Blown cover",
  receipt_pull: "Receipts",
  record_book_break: "Record Book",
});

const RECORD_EVENT_LABELS: Readonly<Record<string, string>> = Object.freeze({
  established: "Record established",
  broken: "Record broken",
  tied: "Record tied",
  extended: "Record extended",
});

const FALLBACK_PERSONA_NAME = "Chaos Dynasty Broadcast";
const FALLBACK_PERSONA_HANDLE = "@ChaosDynasty";
const SYNC_ACCOUNT_REPLACEMENT = "CPU";

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function str(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return undefined;
}

/**
 * Build gamertag to preferred display name aliases from Dynasty API members and
 * dynasty_member_links rows. The sync account pc-sync-01 maps to "CPU".
 */
export function buildCoachNameAliases(
  members: readonly { user_id: number; team_key?: number; user_name: string }[],
  links: readonly { memberUserId: number; teamKey: number; displayName?: string | null }[],
): CoachNameAlias[] {
  const byMember = new Map<number, string>();
  const byTeam = new Map<number, string>();
  for (const link of links) {
    const normalized = normalizeDisplayName(link.displayName);
    if (!normalized) continue;
    byMember.set(link.memberUserId, normalized);
    byTeam.set(link.teamKey, normalized);
  }
  const aliases: CoachNameAlias[] = [{ userName: DYNASTY_SYNC_ACCOUNT_NAME, displayName: SYNC_ACCOUNT_REPLACEMENT }];
  for (const m of members) {
    const userName = (m.user_name ?? "").trim();
    if (!userName || isSyncAccount(userName)) continue;
    const preferred =
      byMember.get(m.user_id) ?? (m.team_key !== undefined ? byTeam.get(m.team_key) : undefined);
    if (preferred && preferred !== userName) {
      aliases.push({ userName, displayName: preferred });
    }
  }
  return aliases;
}

/** Replace coach gamertags with preferred display names and hide pc-sync-01. */
export function applyCoachDisplayNames(text: string, aliases: readonly CoachNameAlias[]): string {
  let out = text;
  const sorted = [...aliases].sort((a, b) => b.userName.length - a.userName.length);
  for (const alias of sorted) {
    const name = alias.userName.trim();
    if (!name || name === alias.displayName) continue;
    const flags = isSyncAccount(name) ? "gi" : "g";
    const re = new RegExp("(^|[^\\p{L}\\p{N}_])" + escapeRegExp(name) + "(?=$|[^\\p{L}\\p{N}_])", flags + "u");
    out = out.replace(re, (_m, lead: string) => lead + alias.displayName);
  }
  // Catch any remaining sync account spelling variants.
  out = out.replace(/pc-sync-01/gi, SYNC_ACCOUNT_REPLACEMENT);
  return out;
}

function personaFor(id: string | null | undefined): {
  personaId: string | null;
  personaName: string;
  personaHandle: string;
  monogram: string;
} {
  const p = getCommentaryPersonalityById(id ?? undefined);
  if (!p) {
    return {
      personaId: id ?? null,
      personaName: FALLBACK_PERSONA_NAME,
      personaHandle: FALLBACK_PERSONA_HANDLE,
      monogram: "CD",
    };
  }
  return {
    personaId: p.id,
    personaName: p.displayName,
    personaHandle: p.handle,
    monogram: p.monogram,
  };
}

function blitzGameContext(facts: Record<string, unknown> | null | undefined): string | undefined {
  if (!facts) return undefined;
  const scoreStr = str(facts.scoreStr);
  if (scoreStr) return scoreStr;
  const matchup = str(facts.matchup);
  const finalScore = str(facts.finalScore);
  if (matchup && finalScore) return matchup + " (" + finalScore + ")";
  if (matchup) return matchup;
  const home = str(facts.homeTeamName);
  const away = str(facts.awayTeamName);
  if (home && away) {
    const hs = str(facts.homeScore);
    const as = str(facts.awayScore);
    return hs && as ? away + " " + as + " at " + home + " " + hs : away + " at " + home;
  }
  const coach = str(facts.coachName);
  const team = str(facts.teamName);
  if (coach && team) return coach + " (" + team + ")";
  return team ?? coach;
}

function safeWeekLabelFromIndex(weekIndex: number | null | undefined): string {
  if (typeof weekIndex !== "number" || !Number.isInteger(weekIndex) || weekIndex < 0) return "Preseason Setup";
  try {
    return formatInGameWeekLabel(weekIndex);
  } catch {
    return "Preseason Setup";
  }
}

export function mapBlitzXpostRow(
  row: RawBlitzXpostFeedRow,
  aliases: readonly CoachNameAlias[] = [],
): XpostFeedItem | null {
  if (row.status && row.status !== "posted") return null;
  const text = (row.copy_text ?? "").trim();
  if (!text) return null;
  const weekLabel = safeWeekLabelFromIndex(row.week_index);
  const eventLabel = row.event_type ? BLITZ_EVENT_LABELS[row.event_type] : undefined;
  const game = blitzGameContext(row.event_facts);
  return {
    id: "blitz:" + row.id,
    source: "blitz_room",
    sourceLabel: "Chaos Blitz Room",
    ...personaFor(row.personality_id),
    postedAt: row.posted_at ?? null,
    postedAtText: formatEtTimestamp(row.posted_at) ?? "Time unavailable",
    text: applyCoachDisplayNames(text, aliases),
    seasonYear: Number(row.season_year),
    weekLabel,
    contextLabel: ["Season " + row.season_year, weekLabel, eventLabel].filter(Boolean).join(" · "),
    gameContext: game ? applyCoachDisplayNames(game, aliases) : undefined,
  };
}

export function mapRecordBookXpostRow(
  row: RawRecordBookXpostFeedRow,
  aliases: readonly CoachNameAlias[] = [],
): XpostFeedItem | null {
  if (row.alert_status && row.alert_status !== "posted") return null;
  const text = (row.broadcast_copy ?? "").trim();
  if (!text) return null;
  const rawLabel = (row.week_label ?? "").trim();
  const weekLabel = rawLabel
    ? formatInGameWeekLabelFromRaw(rawLabel)
    : safeWeekLabelFromIndex(row.period_id ?? undefined);
  const eventLabel = row.event_kind ? RECORD_EVENT_LABELS[row.event_kind] : undefined;
  const holderSync = isSyncAccount(row.holder_user_name);
  const holder = holderSync ? undefined : str(row.holder_team_name);
  const opponent = isSyncAccount(row.opponent_user_name) ? undefined : str(row.opponent_team_name);
  const value = str(row.new_display_value);
  const gameParts = [holder && opponent ? holder + " vs " + opponent : holder, value].filter(Boolean);
  const game = gameParts.length > 0 ? gameParts.join(" · ") : undefined;
  return {
    id: "record:" + row.id,
    source: "record_book",
    sourceLabel: "League Record Book",
    ...personaFor(row.persona_id),
    postedAt: row.posted_at ?? null,
    postedAtText: formatEtTimestamp(row.posted_at) ?? "Time unavailable",
    text: applyCoachDisplayNames(text, aliases),
    seasonYear: Number(row.season),
    weekLabel,
    contextLabel: ["Season " + row.season, weekLabel, eventLabel ?? "Record Book"].filter(Boolean).join(" · "),
    gameContext: game ? applyCoachDisplayNames(game, aliases) : undefined,
  };
}


const RUMOR_HEAT_FALLBACK = "Recruiting Buzz";

function rumorHeatLabel(tier: string | null | undefined): string {
  if (tier && tier in SEVERITY_HEAT_LABELS) {
    return SEVERITY_HEAT_LABELS[tier as RumorSeverityTier];
  }
  return RUMOR_HEAT_FALLBACK;
}

function rumorRecruitLine(row: RawRumorMillXpostFeedRow): string | undefined {
  const name = str(row.recruit_name);
  if (!name) return undefined;
  const stars =
    typeof row.recruit_stars === "number" && row.recruit_stars >= 1 && row.recruit_stars <= 5
      ? row.recruit_stars + "-star"
      : undefined;
  return [stars, str(row.recruit_position), name].filter(Boolean).join(" ");
}

/** Only rumors whose X-post actually went out (xpost_status posted with a posted time). */
export function mapRumorMillXpostRow(
  row: RawRumorMillXpostFeedRow,
  aliases: readonly CoachNameAlias[] = [],
): XpostFeedItem | null {
  if (row.xpost_status !== "posted" || !row.posted_at) return null;
  const text = (row.rumor_text ?? "").trim();
  if (!text) return null;
  const rawLabel = (row.week_label ?? "").trim();
  const weekLabel = rawLabel
    ? formatInGameWeekLabelFromRaw(rawLabel)
    : safeWeekLabelFromIndex(row.week_index ?? undefined);
  const team = str(row.subject_team_name);
  const coachRaw = str(row.subject_coach_name);
  const coach = coachRaw ? applyCoachDisplayNames(coachRaw, aliases) : undefined;
  const schoolCoach = team && coach ? team + " (" + coach + ")" : team ?? coach;
  const context = [rumorRecruitLine(row), schoolCoach].filter(Boolean).join(" · ");
  return {
    id: "rumor:" + row.id,
    source: "rumor_mill",
    sourceLabel: "Recruiting Buzz",
    ...personaFor(row.persona_id),
    postedAt: row.posted_at,
    postedAtText: formatEtTimestamp(row.posted_at) ?? "Time unavailable",
    text: applyCoachDisplayNames(text, aliases),
    seasonYear: Number(row.season_year),
    weekLabel,
    contextLabel: ["Season " + row.season_year, weekLabel, rumorHeatLabel(row.severity_tier)]
      .filter(Boolean)
      .join(" · "),
    // Coach name is already aliased above; aliasing again would double a replacement like Coach Tony.
    gameContext: context || undefined,
    href: RUMOR_MILL_HREF,
  };
}

export function buildXpostFeedItems(input: {
  blitzRows: readonly RawBlitzXpostFeedRow[];
  recordBookRows: readonly RawRecordBookXpostFeedRow[];
  rumorMillRows?: readonly RawRumorMillXpostFeedRow[];
  aliases?: readonly CoachNameAlias[];
  seasonYears?: readonly number[] | null;
  limit?: number;
}): XpostFeedItem[] {
  const aliases = input.aliases ?? [];
  const allowed = input.seasonYears ? new Set(input.seasonYears) : null;
  const items: XpostFeedItem[] = [];
  for (const row of input.blitzRows) {
    const item = mapBlitzXpostRow(row, aliases);
    if (item && (!allowed || allowed.has(item.seasonYear))) items.push(item);
  }
  for (const row of filterActiveRecords(input.recordBookRows)) {
    const item = mapRecordBookXpostRow(row, aliases);
    if (item && (!allowed || allowed.has(item.seasonYear))) items.push(item);
  }
  for (const row of input.rumorMillRows ?? []) {
    const item = mapRumorMillXpostRow(row, aliases);
    if (item && (!allowed || allowed.has(item.seasonYear))) items.push(item);
  }
  items.sort((a, b) => {
    const ta = a.postedAt ? new Date(a.postedAt).getTime() : 0;
    const tb = b.postedAt ? new Date(b.postedAt).getTime() : 0;
    return tb - ta;
  });
  return items.slice(0, Math.max(0, input.limit ?? XPOST_FEED_DEFAULT_LIMIT));
}

export interface ResolvedXpostSeasonScope {
  mode: SeasonScope["mode"];
  /** null means every season (all time). */
  seasonYears: number[] | null;
  label: string;
}

/**
 * Resolve the Home Dashboard ?season= scope for the X-post feed.
 * active (default) shows the current season; all shows every season.
 */
export function resolveXpostSeasonScope(input: {
  scope: SeasonScope;
  activeSeasonYear: number;
  seasons: readonly SeasonSummary[];
  explicitYearFallback?: number;
}): ResolvedXpostSeasonScope {
  const { scope, activeSeasonYear, seasons } = input;
  if (scope.mode === "all_time") {
    return { mode: "all_time", seasonYears: null, label: "All seasons" };
  }
  if (scope.mode === "season") {
    const s = seasons.find((x) => x.seasonYear === scope.seasonYear);
    return {
      mode: "season",
      seasonYears: [scope.seasonYear],
      label: s ? "Season " + s.seasonNumber + " (" + s.seasonYear + ")" : "Season " + scope.seasonYear,
    };
  }
  if (input.explicitYearFallback !== undefined) {
    return {
      mode: "season",
      seasonYears: [input.explicitYearFallback],
      label: "Season " + input.explicitYearFallback,
    };
  }
  const active = seasons.find((x) => x.seasonYear === activeSeasonYear);
  return {
    mode: "active",
    seasonYears: [activeSeasonYear],
    label: active ? "Season " + active.seasonNumber + " (" + activeSeasonYear + ")" : "Season " + activeSeasonYear,
  };
}

export function buildXpostSeasonOptions(
  seasons: readonly SeasonSummary[],
  resolved: ResolvedXpostSeasonScope,
  activeSeasonYear: number,
): XpostFeedSeasonOption[] {
  return [...seasons]
    .filter((s) => s.status !== "archived")
    .sort((a, b) => b.seasonYear - a.seasonYear)
    .map((s) => ({
      seasonYear: s.seasonYear,
      seasonNumber: s.seasonNumber,
      label: "Season " + s.seasonNumber,
      href: s.seasonYear === activeSeasonYear ? "/" : "/?season=" + s.seasonYear,
      selected:
        resolved.mode !== "all_time" && (resolved.seasonYears ?? []).includes(s.seasonYear),
    }));
}

export function emptyXpostFeedCopy(resolved: ResolvedXpostSeasonScope): { title: string; detail: string } {
  if (resolved.mode === "all_time") {
    return {
      title: "No X-posts yet",
      detail: "Broadcast, Blitz Room and Recruiting Buzz takes will show up here once the personas start posting.",
    };
  }
  return {
    title: "No X-posts yet for " + resolved.label,
    detail: "Broadcast, Blitz Room and Recruiting Buzz takes will show up here once the personas start posting this season.",
  };
}

/* Minimal structural Supabase query type so tests can inject a fake client. */
interface QueryResult {
  data: unknown[] | null;
  error: { message: string } | null;
}
interface FilterBuilder extends PromiseLike<QueryResult> {
  eq(column: string, value: unknown): FilterBuilder;
  in(column: string, values: readonly unknown[]): FilterBuilder;
  not(column: string, operator: string, value: unknown): FilterBuilder;
  order(column: string, options?: { ascending?: boolean }): FilterBuilder;
  limit(count: number): FilterBuilder;
}
export interface XpostFeedQueryClient {
  from(table: string): { select(columns: string): FilterBuilder };
}

export interface LoadXpostFeedRowsResult {
  blitzRows: RawBlitzXpostFeedRow[];
  recordBookRows: RawRecordBookXpostFeedRow[];
  rumorMillRows: RawRumorMillXpostFeedRow[];
}

/**
 * Fetch posted X-posts for the given league and season years. Each source fails
 * independently and returns [] so the dashboard never breaks.
 */
export async function loadXpostFeedRows(
  client: XpostFeedQueryClient,
  input: { leagueId: number; seasonYears: readonly number[] | null },
): Promise<LoadXpostFeedRowsResult> {
  const blitzQuery = async (): Promise<RawBlitzXpostFeedRow[]> => {
    try {
      let q = client
        .from(BLITZ_XPOST_TABLE)
        .select(BLITZ_XPOST_FEED_SELECT)
        .eq("league_id", input.leagueId)
        .eq("status", "posted")
        .not("copy_text", "is", null);
      if (input.seasonYears) q = q.in("season_year", input.seasonYears);
      const { data, error } = await q.order("posted_at", { ascending: false }).limit(XPOST_FEED_FETCH_LIMIT);
      if (error || !data) return [];
      return data as RawBlitzXpostFeedRow[];
    } catch {
      return [];
    }
  };
  const recordQuery = async (): Promise<RawRecordBookXpostFeedRow[]> => {
    try {
      let q = client
        .from(RECORD_BOOK_EVENT_TABLE)
        .select(RECORD_BOOK_XPOST_FEED_SELECT)
        .eq("league_id", input.leagueId)
        .eq("alert_status", "posted")
        .in("record_key", activeRecordKeys())
        .not("broadcast_copy", "is", null);
      if (input.seasonYears) q = q.in("season", input.seasonYears);
      const { data, error } = await q.order("posted_at", { ascending: false }).limit(XPOST_FEED_FETCH_LIMIT);
      if (error || !data) return [];
      return data as RawRecordBookXpostFeedRow[];
    } catch {
      return [];
    }
  };
  const rumorQuery = async (): Promise<RawRumorMillXpostFeedRow[]> => {
    try {
      let q = client
        .from(RUMOR_MILL_TABLE)
        .select(RUMOR_MILL_XPOST_FEED_SELECT)
        .eq("league_id", input.leagueId)
        .eq("xpost_status", "posted")
        .not("posted_at", "is", null)
        .not("rumor_text", "is", null);
      if (input.seasonYears) q = q.in("season_year", input.seasonYears);
      const { data, error } = await q.order("posted_at", { ascending: false }).limit(XPOST_FEED_FETCH_LIMIT);
      if (error || !data) return [];
      return data as RawRumorMillXpostFeedRow[];
    } catch {
      return [];
    }
  };
  const [blitzRows, recordBookRows, rumorMillRows] = await Promise.all([blitzQuery(), recordQuery(), rumorQuery()]);
  return { blitzRows, recordBookRows, rumorMillRows };
}
