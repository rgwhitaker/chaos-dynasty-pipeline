/**
 * Server loader for /sportsbook (Vinny's Betting Board).
 *
 * Resolution order: stored episode board for the current period, then a live
 * board built on the server (active season only). The tracked record always
 * comes live from dynasty_blitz_pvp_picks. Read only: never writes or grades.
 */

import { formatInGameWeekLabel } from "@/lib/season/labels";
import type { SeasonSummary } from "@/lib/season/types";
import { buildSportsbookBoard, type SportsbookCoachInput, type SportsbookGameInput } from "./sportsbookBoard";
import {
  buildSportsbookIdentity,
  normalizeBoardForDisplay,
  type SportsbookIdentity,
  type SportsbookIdentityLink,
  type SportsbookIdentityMember,
} from "./sportsbookIdentity";
import { formatEtTimestamp, resolveSportsbookScope, type RawParam } from "./sportsbookParams";
import {
  buildSportsbookLedger,
  computeSportsbookRecord,
  type SportsbookPickRowInput,
} from "./sportsbookRecord";
import {
  buildTeamUnits,
  edgePillFromStoredMatchup,
  edgePillFromVerdicts,
  matchupSpeedVerdicts,
  teamUnitsFromStoredProfile,
  type SportsbookRosterPlayer,
} from "./sportsbookScouting";
import {
  isVinnyBettingBoardShape,
  type SportsbookBoard,
  type SportsbookPageData,
  type SportsbookPlayerProp,
} from "./sportsbookTypes";

export const ELIGIBLE_EPISODE_STATUSES: ReadonlySet<string> = new Set([
  "delivered",
  "needs_commissioner_review",
  "preview_ready",
]);

export interface SportsbookEpisodeCandidate {
  id: string;
  periodKey: string | null;
  seasonYear: number;
  stageIndex: number;
  weekIndex: number;
  weekLabel: string;
  status: string;
  isDryRun: boolean;
  episodeRevision: number;
  packetJson: Record<string, unknown> | null;
  updatedAt: string | null;
  deliveredAt: string | null;
}

export interface SportsbookActivePeriod {
  seasonYear: number;
  stageIndex: number;
  weekIndex: number;
  apiPeriodKey: string | null;
  lastSyncedAt: string | null;
}

export function mapRawEpisodeRow(row: Record<string, unknown>): SportsbookEpisodeCandidate {
  const packet = row.packet_json && typeof row.packet_json === "object" ? (row.packet_json as Record<string, unknown>) : null;
  return {
    id: String(row.id ?? ""),
    periodKey: row.period_key ? String(row.period_key) : null,
    seasonYear: Number(row.season_year ?? 0),
    stageIndex: Number(row.stage_index ?? 0),
    weekIndex: Number(row.week_index ?? 0),
    weekLabel: String(row.week_label ?? ""),
    status: String(row.status ?? ""),
    isDryRun: Boolean(row.is_dry_run),
    episodeRevision: Number(row.episode_revision ?? 0),
    packetJson: packet,
    updatedAt: row.updated_at ? String(row.updated_at) : null,
    deliveredAt: row.delivered_at ? String(row.delivered_at) : null,
  };
}

function timeOf(iso: string | null): number {
  if (!iso) return 0;
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? 0 : t;
}

export function episodeMatchesActivePeriod(ep: SportsbookEpisodeCandidate, active: SportsbookActivePeriod): boolean {
  if (ep.seasonYear !== active.seasonYear) return false;
  if (ep.periodKey && active.apiPeriodKey) return ep.periodKey === active.apiPeriodKey;
  return ep.stageIndex === active.stageIndex && ep.weekIndex === active.weekIndex;
}

/**
 * Pick the latest eligible episode carrying a valid bettingBoard.
 * Active season requires a current period match; a past season takes the latest of that season.
 */
export function selectEpisodeBoard(
  episodes: readonly SportsbookEpisodeCandidate[],
  options: { seasonYear: number; isActiveSeason: boolean; active: SportsbookActivePeriod | null },
): { episode: SportsbookEpisodeCandidate; board: SportsbookBoard } | null {
  const eligible = episodes
    .filter((ep) => ep.seasonYear === options.seasonYear)
    .filter((ep) => !ep.isDryRun && ELIGIBLE_EPISODE_STATUSES.has(ep.status) && ep.packetJson !== null)
    .sort((a, b) => timeOf(b.updatedAt) - timeOf(a.updatedAt) || b.episodeRevision - a.episodeRevision);
  for (const ep of eligible) {
    const board = ep.packetJson?.bettingBoard;
    if (!isVinnyBettingBoardShape(board)) continue;
    if (options.isActiveSeason) {
      if (!options.active) continue;
      if (!episodeMatchesActivePeriod(ep, options.active)) continue;
    }
    return { episode: ep, board };
  }
  return null;
}

export interface SportsbookLiveInputs {
  coaches: SportsbookCoachInput[];
  games: SportsbookGameInput[];
  roster: SportsbookRosterPlayer[];
  playerStats: Array<{ player_key: number; team_key: number; name: string; position: string; stats?: Record<string, number> | null }>;
}

export interface SportsbookDeps {
  hasCredentials: () => boolean;
  dynastyId: () => string;
  listSeasons: (dynastyId: string) => Promise<SeasonSummary[]>;
  getActivePeriod: (dynastyId: string) => Promise<SportsbookActivePeriod | null>;
  loadIdentity: () => Promise<{
    members: SportsbookIdentityMember[];
    links: SportsbookIdentityLink[];
    leagueId: number | null;
    seasonYear: number | null;
    pulledAt: string | null;
  }>;
  loadEpisodes: (dynastyId: string, seasonYear: number) => Promise<SportsbookEpisodeCandidate[]>;
  loadEdgePills?: (episode: SportsbookEpisodeCandidate) => Promise<Record<string, string>>;
  refreshEpisodes?: (dynastyId: string, seasonYear: number) => void;
  isVersionChanged?: (error: unknown) => boolean;
  loadSeasonPicks: (dynastyId: string, seasonYear: number) => Promise<SportsbookPickRowInput[]>;
  loadLiveInputs: (seasonYear: number, identity: SportsbookIdentity, leagueId: number | null) => Promise<SportsbookLiveInputs>;
}


const EMPTY_RECORD = { ats: "0-0-0", ou: "0-0-0", atsCounts: { wins: 0, losses: 0, pushes: 0 }, ouCounts: { wins: 0, losses: 0, pushes: 0 } };

function unavailable(seasonYear: number, weekLabel: string, extra: Partial<SportsbookPageData> = {}): SportsbookPageData {
  return {
    seasonYear,
    weekLabel,
    isActiveSeason: true,
    source: "unavailable",
    sourceBadge: "Board Unavailable",
    freshnessIso: null,
    freshnessLabelEt: null,
    board: null,
    record: EMPTY_RECORD,
    ledger: [],
    propsActive: false,
    edgePills: {},
    unavailableMessage: "Vinny's board is temporarily unavailable",
    ...extra,
  };
}

export function storedEdgePills(packet: Record<string, unknown> | null): Record<string, string> {
  const out: Record<string, string> = {};
  const scouting = packet?.scouting as Record<string, unknown> | undefined;
  const matchups = Array.isArray(scouting?.matchups) ? (scouting?.matchups as Array<Record<string, unknown>>) : [];
  for (const m of matchups) {
    const pill = edgePillFromStoredMatchup(m);
    if (pill && typeof m.gameId === "string") out[m.gameId] = pill;
  }
  return out;
}

function storedPropsActive(packet: Record<string, unknown> | null, board: SportsbookBoard): boolean {
  /* Real played game player stats: stored props or team totals exist, or the packet
     player insights carry season usage outside preseason modes. */
  const hasProps = Array.isArray(board.playerProps) && board.playerProps.length > 0;
  const hasTeamTotals = Array.isArray(board.pvpTeamTotals) && board.pvpTeamTotals.length > 0;
  if (hasProps || hasTeamTotals) return true;
  const mode = typeof packet?.mode === "string" ? packet.mode : "";
  const players = packet?.players as Record<string, unknown> | undefined;
  const usage = players && Array.isArray(players.usageLeaders) ? (players.usageLeaders as unknown[]) : [];
  return mode !== "" && mode !== "preseason" && mode !== "preseason_pilot" && usage.length > 0;
}

export async function loadSportsbookData(
  rawSeason: RawParam,
  deps: SportsbookDeps,
): Promise<SportsbookPageData> {
  if (!deps.hasCredentials()) return unavailable(0, "");
  const dynastyId = deps.dynastyId();

  let identityRaw: Awaited<ReturnType<SportsbookDeps["loadIdentity"]>> | null = null;
  try {
    identityRaw = await deps.loadIdentity();
  } catch {
    identityRaw = null;
  }

  const [seasons, activeCtx] = await Promise.all([
    deps.listSeasons(dynastyId).catch(() => []),
    deps.getActivePeriod(dynastyId).catch(() => null),
  ]);

  const activeSeasonYear = activeCtx?.seasonYear ?? identityRaw?.seasonYear ?? seasons[0]?.seasonYear ?? 0;
  const scope = resolveSportsbookScope(rawSeason, seasons, activeSeasonYear);
  const seasonYear = scope.seasonYear;

  const active: SportsbookActivePeriod = activeCtx ?? {
    seasonYear: activeSeasonYear,
    stageIndex: 0,
    weekIndex: 0,
    apiPeriodKey: null,
    lastSyncedAt: identityRaw?.pulledAt ?? null,
  };
  const isActiveSeason = scope.isActiveSeason;
  const weekIndexForLabel = isActiveSeason ? active.weekIndex : 0;

  const identity = buildSportsbookIdentity(identityRaw?.members ?? [], identityRaw?.links ?? []);
  identity.memberUserIdByTeam = new Map((identityRaw?.members ?? []).map((m) => [m.team_key, m.user_id]));

  const picks = await deps.loadSeasonPicks(dynastyId, seasonYear).catch(() => []);
  const exclusions = { syncTeamIds: identity.syncTeamIds };
  const record = computeSportsbookRecord(picks, exclusions);
  const ledger = buildSportsbookLedger(picks, exclusions, {
    coachForTeam: (teamId, stored) => identity.coachByTeam.get(teamId) ?? stored,
  });

  let hit: ReturnType<typeof selectEpisodeBoard> = null;
  let edgePills: Record<string, string> = {};
  let episodeError = false;
  let episodeInconsistent = false;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const episodes = await deps.loadEpisodes(dynastyId, seasonYear).catch(() => []);
    hit = selectEpisodeBoard(episodes, { seasonYear, isActiveSeason, active: isActiveSeason ? active : null });
    if (!hit) break;
    if (!deps.loadEdgePills) {
      edgePills = storedEdgePills(hit.episode.packetJson);
      break;
    }
    try {
      edgePills = await deps.loadEdgePills(hit.episode);
      episodeInconsistent = false;
      break;
    } catch (error) {
      if (!deps.isVersionChanged?.(error)) {
        episodeError = true;
        episodeInconsistent = false;
        break;
      }
      episodeInconsistent = true;
      deps.refreshEpisodes?.(dynastyId, seasonYear);
    }
  }

  const base = {
    seasonYear,
    isActiveSeason,
    record,
    ledger,
    scopeWarning: scope.warning,
    scopeNote: scope.note,
  };

  if (episodeError || episodeInconsistent) {
    return unavailable(seasonYear, formatInGameWeekLabel(weekIndexForLabel), { ...base });
  }

  if (hit) {
    const normalized = normalizeBoardForDisplay(hit.board, identity);
    const board = normalized.board;
    board.seasonRecord = { ats: record.ats, ou: record.ou };
    const weekLabel = isActiveSeason
      ? formatInGameWeekLabel(active.weekIndex)
      : formatInGameWeekLabel(hit.episode.weekIndex);
    const freshnessIso = hit.episode.deliveredAt ?? hit.episode.updatedAt;
    const propsActive = storedPropsActive(hit.episode.packetJson, hit.board);
    return {
      ...base,
      weekLabel,
      source: "episode",
      sourceBadge: "Synced with " + formatInGameWeekLabel(hit.episode.weekIndex) + " Episode",
      freshnessIso,
      freshnessLabelEt: formatEtTimestamp(freshnessIso),
      board,
      propsActive,
      edgePills,
    };
  }

  if (!isActiveSeason) {
    return {
      ...base,
      weekLabel: "",
      source: "archive_missing",
      sourceBadge: "Archived Season",
      freshnessIso: null,
      freshnessLabelEt: null,
      board: null,
      propsActive: false,
      edgePills: {},
      archiveMessage: "No betting board was saved for the " + seasonYear + " season.",
    };
  }

  try {
    if (!identityRaw) throw new Error("identity unavailable");
    const live = await deps.loadLiveInputs(seasonYear, identity, identityRaw.leagueId);
    if (live.coaches.length === 0) throw new Error("no coaches");
    const built = buildSportsbookBoard({
      seasonYear,
      weekIndex: active.weekIndex,
      weekLabel: formatInGameWeekLabel(active.weekIndex),
      coaches: live.coaches,
      games: live.games,
      roster: live.roster,
      playerStats: live.playerStats,
    });
    const lossesByTeam = new Map(live.coaches.map((c) => [c.teamId, c.losses]));
    const board = normalizeBoardForDisplay(built.board, identity, lossesByTeam).board;
    board.seasonRecord = { ats: record.ats, ou: record.ou };
    const freshnessIso = active.lastSyncedAt ?? identityRaw.pulledAt;
    return {
      ...base,
      weekLabel: formatInGameWeekLabel(weekIndexForLabel),
      source: "live",
      sourceBadge: "Live Pre-Show Board",
      freshnessIso,
      freshnessLabelEt: formatEtTimestamp(freshnessIso),
      board,
      propsActive: built.propsActive,
      edgePills: built.edgePills,
    };
  } catch {
    return unavailable(seasonYear, formatInGameWeekLabel(weekIndexForLabel), { ...base });
  }
}

export type { SportsbookPlayerProp };
export type { SportsbookIdentity };
export { buildTeamUnits, edgePillFromVerdicts, matchupSpeedVerdicts, teamUnitsFromStoredProfile };
