import { randomUUID } from "node:crypto";
import { AttachmentBuilder, type Client } from "discord.js";
import type {
  AllAmericanTeam,
  Award,
  Game,
  HistoryEntry,
  PlayerCareer,
  PlayerStat,
  RecruitingClass,
  TeamStat,
} from "cfb27-dynasty";
import { fetchSendableTextChannel } from "@/bot/channels";
import { getAnnounceChannelId, getDynastyApiKey, getStatusChannelId, isOrganicPacingEnabled } from "@/bot/config";
import type { ScheduledDropRow } from "@/bot/store/scheduledDropStore";
import { parsePeriodKey } from "@/lib/season/labels";
import { getDynastyApiClient, type DynastyStatusSnapshot } from "@/bot/dynastyStatus";
import { getApiPeriodDisplayName, getApiPeriodKey } from "@/bot/dynastyWeekSync";
import { logBot, logError, logWarn } from "@/bot/logger";
import { buildRecordAlertActionRow } from "@/bot/recordBookButtons";
import { isDynastyNotSyncedError } from "@/bot/rosterTalent";
import { getDynastyMemberLinkStore, type DynastyMemberLink } from "@/bot/store/dynastyMemberLinks";
import { getEloStore } from "@/bot/store/eloStore";
import { getBlitzRoomStore } from "@/bot/store/blitzRoomStore";
import { getRecordBookStore, type RecordBookStore } from "@/bot/store/recordBookStore";
import { getRemainingSharedXpostSlots } from "@/lib/blitzRoom/xposts";
import {
  buildRecordBreakFallbackText,
  renderRecordBreakCardPng,
  type RecordBreakCardInput,
} from "@/bot/ui/recordBreakCard";
import {
  buildCoachDisplayNameByTeamKey,
  buildCoachDisplayNameMap,
  resolveCoachDisplayName,
} from "@/lib/dynasty/coachName";
import { DEFAULT_ELO_K_FACTOR, replayEloGames } from "@/lib/elo";
import { generateRecordBreakCopy } from "@/lib/grok/recordBreak";
import { computeRecordCandidates } from "@/lib/records/compute";
import { isDynastySeasonYear, resolveDynastyStartYear } from "@/lib/records/dynastyScope";
import { evaluateRecordBatch } from "@/lib/records/evaluator";
import {
  getPersonaById,
  selectPersonaForRecord,
  type RecordCopyContext,
} from "@/lib/records/personas";
import {
  filterActiveRecords,
  getRecordDefinition,
  type DraftResultRecord,
  type LeagueRecordEventRow,
  type RecordCategory,
} from "@/lib/records/types";

const ALERT_SPACING_MS = 2_000;
const MAX_BOX_SCORE_GAMES_PER_SYNC = 12;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isNotSyncedOrMissing(error: unknown): boolean {
  if (isDynastyNotSyncedError(error)) return true;
  if (error && typeof error === "object") {
    const status = (error as { status?: number }).status;
    if (status === 404) return true;
    const code = (error as { code?: string }).code;
    if (code === "not_found" || code === "not_synced") return true;
  }
  return false;
}

async function fetchIsolated<T>(label: string, fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (!isNotSyncedOrMissing(error)) {
      logWarn("Record Book skipped " + label + ": " + (error instanceof Error ? error.message : String(error)));
    }
    return fallback;
  }
}

async function fetchOptionalDraftResults(season: number): Promise<DraftResultRecord[]> {
  const apiKey = getDynastyApiKey();
  if (!apiKey) return [];
  const baseUrl = (process.env.DYNASTY_API_BASE_URL?.trim() || "https://api.cfb27dynasty.com").replace(/\/+$/, "");
  try {
    const res = await fetch(baseUrl + "/v1/draft-results?season=" + encodeURIComponent(String(season)), {
      headers: { Authorization: "Bearer " + apiKey, Accept: "application/json" },
      signal: AbortSignal.timeout(8_000),
    });
    if (res.status === 404) return [];
    if (!res.ok) return [];
    const json = (await res.json()) as { data?: DraftResultRecord[] };
    return Array.isArray(json.data) ? json.data : [];
  } catch {
    return [];
  }
}

function resolveCoachLabel(
  memberUserId: number | undefined,
  teamKey: number | undefined,
  userName: string | undefined,
  byMember: ReadonlyMap<number, string>,
  byTeam: ReadonlyMap<number, string>,
): string {
  const displayName =
    (memberUserId !== undefined ? byMember.get(memberUserId) : undefined) ??
    (teamKey !== undefined ? byTeam.get(teamKey) : undefined);
  return resolveCoachDisplayName({ displayName, userName });
}

function formatEtTimestamp(date: Date): string {
  try {
    return (
      new Intl.DateTimeFormat("en-US", {
        timeZone: "America/New_York",
        hour: "numeric",
        minute: "2-digit",
        hour12: true,
      }).format(date) + " ET"
    );
  } catch {
    return "Just now";
  }
}

function alertContentLine(eventKind: LeagueRecordEventRow["eventKind"]): string {
  if (eventKind === "extended") {
    return "**RECORD BOOK** · a Chaos Dynasty record was just extended";
  }
  if (eventKind === "tied") {
    return "**RECORD BOOK** · a Chaos Dynasty record was just tied";
  }
  return "**RECORD BOOK** · a Chaos Dynasty record just went down";
}

export interface ProcessRecordBookResult {
  skipped: boolean;
  candidatesEvaluated: number;
  recordsUpserted: number;
  eventsRecorded: number;
  alertsPosted: number;
}

export async function processLeagueRecordBook(
  client: Client,
  snapshot: DynastyStatusSnapshot,
  deps?: {
    store?: RecordBookStore;
    spacingMs?: number;
  },
): Promise<ProcessRecordBookResult> {
  const store = deps?.store ?? getRecordBookStore();
  const leagueId = snapshot.response.league_id;
  const period = snapshot.response.period;
  const apiPeriodKey = getApiPeriodKey(snapshot.response);
  const weekLabel = getApiPeriodDisplayName(period);
  const dataVersion = snapshot.response.data_version;

  const syncState = await store.getSyncState(leagueId);
  const existingPending = filterActiveRecords(await store.listPendingEvents(leagueId));

  /* Fast skip when unchanged and no pending/failed alerts remain */
  if (
    syncState &&
    syncState.lastDataVersion === dataVersion &&
    syncState.lastPeriodId === period.id &&
    existingPending.length === 0
  ) {
    return {
      skipped: true,
      candidatesEvaluated: 0,
      recordsUpserted: 0,
      eventsRecorded: 0,
      alertsPosted: 0,
    };
  }

  const api = getDynastyApiClient();
  const seasonList = await fetchIsolated("seasons", () => api.listSeasons().then((r) => r.data), [period.season]);
  const seasons: number[] = seasonList.length > 0 ? seasonList : [period.season];
  const isFirstSeason = seasons.length <= 1;
  const dynastyStartYear = await resolveDynastyStartYear(period.season);

  /* Fetch all played schedules across seasons */
  const scheduleBatches = await Promise.all(
    seasons.map((season: number) =>
      fetchIsolated("schedule-" + season, () => api.listSchedule({ season }).then((r) => r.data), [] as Game[]),
    ),
  );
  const allGames: Game[] = scheduleBatches.flat();

  /* Fetch box scores only for recent played games with has_box_score === true */
  const currentSeasonPlayedWithBox = allGames
    .filter((g: Game) => g.season === period.season && g.played && g.has_box_score)
    .slice(-MAX_BOX_SCORE_GAMES_PER_SYNC);
  const boxScoreGames = (
    await Promise.all(
      currentSeasonPlayedWithBox.map((g: Game) =>
        fetchIsolated("game-" + g.key, () => api.getGame(g.key).then((r) => r.data), undefined as Game | undefined),
      ),
    )
  ).filter((g): g is Game => Boolean(g));

  const [
    teamStats,
    playerStats,
    careers,
    history,
    awards,
    recruitingClasses,
    draftResults,
    allAmericansBatches,
    eloState,
  ] = await Promise.all([
    fetchIsolated("team-stats", () => api.listTeamStats().then((r) => r.data), [] as TeamStat[]),
    fetchIsolated("player-stats", () => api.listPlayerStats().then((r) => r.data), [] as PlayerStat[]),
    fetchIsolated("careers", () => api.listCareers().then((r) => r.data), [] as PlayerCareer[]),
    fetchIsolated("history", () => api.listLeagueHistory({ since: dynastyStartYear }).then((r) => r.data), [] as HistoryEntry[]),
    fetchIsolated("awards", () => api.listAwards({ season: period.season }).then((r) => r.data), [] as Award[]),
    fetchIsolated("recruiting-classes", () => api.listRecruitingClasses().then((r) => r.data), [] as RecruitingClass[]),
    fetchOptionalDraftResults(period.season),
    Promise.all(
      seasons.map((season: number) =>
        fetchIsolated(
          "all-americans-" + season,
          () => api.listAllAmericans({ season }).then((r) => ({ season, teams: r.data as AllAmericanTeam[] })),
          { season, teams: [] as AllAmericanTeam[] },
        ),
      ),
    ),
    getEloStore().load(leagueId).catch(() => undefined),
  ]);

  const eloHistory = eloState && eloState.games.length > 0
    ? replayEloGames(eloState.games, eloState.coaches, eloState.kFactor ?? DEFAULT_ELO_K_FACTOR).history
    : [];

  /* Week 0 gate: before any dynasty game is played, evaluate nothing and post nothing */
  const completedDynastyGames = allGames.filter(
    (g: Game) => g.played === true && isDynastySeasonYear(g.season, dynastyStartYear),
  ).length;
  if (completedDynastyGames === 0) {
    await store.upsertSyncState({
      leagueId,
      lastSeason: period.season,
      lastPeriodId: period.id,
      lastPeriodText: period.season_text,
      lastDataVersion: dataVersion,
      lastPersonaId: syncState?.lastPersonaId,
      lastRunAt: new Date().toISOString(),
    });
    logBot("Record Book skipped evaluation: no completed dynasty games yet (dynasty start " + dynastyStartYear + ").");
    return {
      skipped: true,
      candidatesEvaluated: 0,
      recordsUpserted: 0,
      eventsRecorded: 0,
      alertsPosted: 0,
    };
  }

  const candidates = computeRecordCandidates({
    leagueId,
    currentSeason: period.season,
    dynastyStartYear,
    currentWeekLabel: weekLabel,
    apiPeriodKey,
    members: snapshot.response.data,
    games: allGames,
    boxScoreGames,
    eloHistory,
    eloCoaches: eloState?.coaches,
    teamStats,
    playerStats,
    careers,
    history,
    awards,
    allAmericansBySeason: allAmericansBatches,
    recruitingClasses,
    draftResults,
  });

  const existingRows = await store.listRecords(leagueId);
  const existingMap = new Map(existingRows.map((r) => [r.recordKey, r]));

  const evaluated = evaluateRecordBatch({
    leagueId,
    season: period.season,
    periodId: period.id,
    weekLabel,
    apiPeriodKey,
    isFirstSeason,
    dynastyStartYear,
    existingRecords: existingMap,
    candidates,
  });

  for (const record of evaluated.upsertedRecords) {
    await store.upsertRecord(record);
  }

  let eventsRecorded = 0;
  for (const evt of evaluated.events) {
    const inserted = await store.insertEvent(evt);
    if (inserted) eventsRecorded += 1;
  }

  /* Post pending alerts immediately only when organic pacing is disabled; otherwise scheduled drops deliver them. */
  const pendingEvents = filterActiveRecords(await store.listPendingEvents(leagueId));
  const alertsPosted = isOrganicPacingEnabled()
    ? 0
    : await deliverPendingRecordAlerts(client, store, {
        leagueId,
        links: snapshot.links,
        pendingEvents,
        lastPersonaId: syncState?.lastPersonaId,
        spacingMs: deps?.spacingMs ?? ALERT_SPACING_MS,
      });

  const updatedSync = await store.getSyncState(leagueId);
  await store.upsertSyncState({
    leagueId,
    lastSeason: period.season,
    lastPeriodId: period.id,
    lastPeriodText: period.season_text,
    lastDataVersion: dataVersion,
    lastPersonaId: updatedSync?.lastPersonaId ?? syncState?.lastPersonaId,
    lastRunAt: new Date().toISOString(),
  });

  return {
    skipped: false,
    candidatesEvaluated: candidates.length,
    recordsUpserted: evaluated.upsertedRecords.length,
    eventsRecorded,
    alertsPosted,
  };
}

export async function deliverPendingRecordAlerts(
  client: Client,
  store: RecordBookStore,
  options: {
    leagueId: number;
    links: readonly DynastyMemberLink[];
    pendingEvents: readonly LeagueRecordEventRow[];
    lastPersonaId?: string;
    spacingMs?: number;
  },
): Promise<number> {
  const pendingToDeliver = filterActiveRecords(options.pendingEvents);
  if (pendingToDeliver.length === 0) return 0;

  const channelId = getAnnounceChannelId() ?? getStatusChannelId();
  if (!channelId) {
    logWarn("Record Book has pending alerts, but neither ANNOUNCE_CHANNEL_ID nor STATUS_CHANNEL_ID is configured.");
    return 0;
  }

  const channel = await fetchSendableTextChannel(client, channelId);
  if (!channel) {
    logWarn("Record Book target channel " + channelId + " is not a sendable text channel.");
    return 0;
  }

  const byMember = buildCoachDisplayNameMap(options.links);
  const byTeam = buildCoachDisplayNameByTeamKey(options.links);
  const usedPersonaIds = new Set<string>();
  const blitzStore = getBlitzRoomStore();
  let lastPersonaId = options.lastPersonaId;
  if (!lastPersonaId) {
    const recentShared = await blitzStore.getRecentCommentaryPersonalityIds(options.leagueId, 1).catch(() => []);
    if (recentShared[0]) lastPersonaId = recentShared[0];
  }
  let posted = 0;
  const sharedUsedByWeek = new Map<string, number>();

  for (const evt of pendingToDeliver) {
    /* Option A locked shared #lobby cap across Record Book + Blitz Room (2/wk normal, 3 Championship/Draft) */
    const weekKey = evt.season + ":" + evt.periodId;
    let remainingSlots: number;
    if (sharedUsedByWeek.has(weekKey)) {
      remainingSlots = sharedUsedByWeek.get(weekKey)!;
    } else {
      const [rbPosted, blitzPosted] = await Promise.all([
        blitzStore.countPostedRecordBookAlertsForWeek(options.leagueId, evt.season, evt.weekLabel).catch(() => 0),
        blitzStore.countPostedBlitzXpostsForWeek(options.leagueId, evt.season, evt.periodId).catch(() => 0),
      ]);
      remainingSlots = getRemainingSharedXpostSlots({
        weekIndex: evt.periodId,
        recordBookPostedCount: rbPosted,
        blitzPostedCount: blitzPosted,
      });
      sharedUsedByWeek.set(weekKey, remainingSlots);
    }

    if (remainingSlots <= 0) {
      await store.markEventRolledToDigest(evt.id, options.leagueId, evt.recordKey, evt.newValue);
      continue;
    }
    const claimToken = randomUUID();
    const claimed = await store.claimAlert(evt.id, claimToken);
    if (!claimed) continue;

    try {
      const def = getRecordDefinition(evt.recordKey);
      const recordLabel = def?.displayLabel ?? evt.recordKey;

      const persona = selectPersonaForRecord({
        category: evt.category,
        recordKey: evt.recordKey,
        seed: evt.id,
        lastPersonaId,
        usedPersonaIds,
      });

      const holderDisplayName = resolveCoachLabel(
        evt.holderMemberUserId,
        evt.holderTeamKey,
        evt.holderUserName,
        byMember,
        byTeam,
      );
      const previousHolderDisplayName =
        evt.previousMemberUserId !== undefined || evt.previousUserName
          ? resolveCoachLabel(
              evt.previousMemberUserId,
              undefined,
              evt.previousUserName,
              byMember,
              byTeam,
            )
          : undefined;
      const opponentDisplayName =
        evt.opponentMemberUserId !== undefined || evt.opponentUserName
          ? resolveCoachLabel(
              evt.opponentMemberUserId,
              undefined,
              evt.opponentUserName,
              byMember,
              byTeam,
            )
          : undefined;

      const copyCtx: RecordCopyContext = {
        eventKind: evt.eventKind,
        recordLabel,
        newValue: evt.newValue,
        newDisplayValue: evt.newDisplayValue,
        previousValue: evt.previousValue,
        previousDisplayValue: evt.previousDisplayValue,
        holderDisplayName,
        holderTeamName: evt.holderTeamName,
        holderPlayerName: evt.holderPlayerName,
        previousHolderDisplayName,
        previousTeamName: evt.previousTeamName,
        opponentDisplayName,
        opponentTeamName: evt.opponentTeamName,
        weekLabel: evt.weekLabel,
        season: evt.season,
      };

      const generated = await generateRecordBreakCopy(persona, copyCtx);

      const cardInput: RecordBreakCardInput = {
        eventId: evt.id,
        eventKind: evt.eventKind,
        priorityTier: evt.priorityTier,
        persona,
        timestampLabel: formatEtTimestamp(new Date()),
        broadcastCopy: generated.text,
        leadPhrase: generated.leadPhrase,
        newDisplayValue: evt.newDisplayValue,
        holderDisplayName,
        holderTeamName: evt.holderTeamName,
        holderPlayerName: evt.holderPlayerName,
        previousDisplayValue: evt.previousDisplayValue,
        previousHolderDisplayName,
        previousTeamName: evt.previousTeamName,
      };

      const actionRow = buildRecordAlertActionRow(evt.category);
      let sentMessageId: string;

      try {
        const png = await renderRecordBreakCardPng(cardInput);
        const fileName = "record-break-" + evt.recordKey + ".png";
        const attachment = new AttachmentBuilder(png, { name: fileName });
        const sent = await channel.send({
          content: alertContentLine(evt.eventKind),
          files: [attachment],
          components: [actionRow],
          allowedMentions: { parse: [] },
        });
        sentMessageId = sent.id;
      } catch (renderError) {
        logError("Record Book PNG render failed, falling back to text alert", renderError);
        const sent = await channel.send({
          content: alertContentLine(evt.eventKind) + "\n\n" + buildRecordBreakFallbackText(cardInput),
          components: [actionRow],
          allowedMentions: { parse: [] },
        });
        sentMessageId = sent.id;
      }

      await store.completeAlert({
        eventId: evt.id,
        claimToken,
        personaId: persona.id,
        broadcastCopy: generated.text,
        channelId,
        messageId: sentMessageId,
      });

      usedPersonaIds.add(persona.id);
      lastPersonaId = persona.id;
      posted += 1;
      sharedUsedByWeek.set(weekKey, Math.max(0, (sharedUsedByWeek.get(weekKey) ?? 1) - 1));
      logBot("Posted Record Book alert for " + evt.recordKey + " (" + persona.displayName + ").");

      if (posted < pendingToDeliver.length && (options.spacingMs ?? 0) > 0) {
        await sleep(options.spacingMs!);
      }
    } catch (error) {
      logError("Failed to post Record Book alert for " + evt.recordKey, error);
      await store.releaseAlert(
        evt.id,
        claimToken,
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  return posted;
}

export interface RecordBookWatchEntry {
  recordKey: string;
  recordLabel: string;
  category: RecordCategory;
  eventKind: LeagueRecordEventRow["eventKind"];
  alertStatus: "posted" | "rolled_to_digest";
  newDisplayValue: string;
  previousDisplayValue?: string;
  holderDisplayName: string;
  holderTeamName?: string;
  holderPlayerName?: string;
  previousHolderDisplayName?: string;
  personaName?: string;
  weekLabel: string;
  season: number;
}

export interface WeeklyRecordBookWatch {
  leagueId: number;
  season: number;
  periodId: number;
  headlines: RecordBookWatchEntry[];
  alsoFallen: RecordBookWatchEntry[];
}

export interface NewsletterRenderedSection {
  title: string;
  markdown: string;
}

/**
 * Read-only query for The Daily Drive Record Book Watch section.
 * Returns both posted headline cards and rolled_to_digest overflow marks.
 */
export async function getWeeklyRecordBookWatch(
  leagueId: number,
  season: number,
  periodId: number,
  deps?: {
    store?: RecordBookStore;
    links?: readonly DynastyMemberLink[];
  },
): Promise<WeeklyRecordBookWatch> {
  const store = deps?.store ?? getRecordBookStore();
  const [events, links] = await Promise.all([
    store.listEventsForPeriod(leagueId, season, periodId, ["posted", "rolled_to_digest"]),
    deps?.links
      ? Promise.resolve(deps.links)
      : getDynastyMemberLinkStore().listForLeague(leagueId).catch(() => [] as DynastyMemberLink[]),
  ]);

  const byMember = buildCoachDisplayNameMap(links);
  const byTeam = buildCoachDisplayNameByTeamKey(links);

  const mapEntry = (evt: LeagueRecordEventRow): RecordBookWatchEntry => {
    const def = getRecordDefinition(evt.recordKey);
    const persona = getPersonaById(evt.personaId);
    return {
      recordKey: evt.recordKey,
      recordLabel: def?.displayLabel ?? evt.recordKey,
      category: evt.category,
      eventKind: evt.eventKind,
      alertStatus: evt.alertStatus === "posted" ? "posted" : "rolled_to_digest",
      newDisplayValue: evt.newDisplayValue,
      previousDisplayValue: evt.previousDisplayValue,
      holderDisplayName: resolveCoachLabel(
        evt.holderMemberUserId,
        evt.holderTeamKey,
        evt.holderUserName,
        byMember,
        byTeam,
      ),
      holderTeamName: evt.holderTeamName,
      holderPlayerName: evt.holderPlayerName,
      previousHolderDisplayName:
        evt.previousMemberUserId !== undefined || evt.previousUserName
          ? resolveCoachLabel(
              evt.previousMemberUserId,
              undefined,
              evt.previousUserName,
              byMember,
              byTeam,
            )
          : undefined,
      personaName: persona?.displayName,
      weekLabel: evt.weekLabel,
      season: evt.season,
    };
  };

  const mapped = filterActiveRecords(events).map(mapEntry);
  return {
    leagueId,
    season,
    periodId,
    headlines: mapped.filter((e) => e.alertStatus === "posted"),
    alsoFallen: mapped.filter((e) => e.alertStatus === "rolled_to_digest"),
  };
}

function formatWatchLine(entry: RecordBookWatchEntry): string {
  const who = entry.holderPlayerName
    ? entry.holderPlayerName + " (" + entry.holderDisplayName + (entry.holderTeamName ? ", " + entry.holderTeamName : "") + ")"
    : entry.holderDisplayName + (entry.holderTeamName ? " (" + entry.holderTeamName + ")" : "");
  const prev = entry.previousDisplayValue
    ? " (prev: " +
      entry.previousDisplayValue +
      (entry.previousHolderDisplayName ? " by " + entry.previousHolderDisplayName : "") +
      ")"
    : "";
  return "• **" + entry.recordLabel + ":** **" + entry.newDisplayValue + "** by " + who + prev;
}

/**
 * Formats the Daily Drive Record Book Watch section.
 * Returns null cleanly when zero records fell in that period.
 */
export function formatRecordBookNewsletterSection(
  watch: WeeklyRecordBookWatch,
): NewsletterRenderedSection | null {
  if (watch.headlines.length === 0 && watch.alsoFallen.length === 0) {
    return null;
  }

  const lines: string[] = [];
  if (watch.headlines.length > 0) {
    lines.push("**Headline Records**");
    for (const entry of watch.headlines) {
      lines.push(formatWatchLine(entry));
    }
  }
  if (watch.alsoFallen.length > 0) {
    if (lines.length > 0) lines.push("");
    lines.push("**Also Fallen This Week**");
    for (const entry of watch.alsoFallen) {
      lines.push(formatWatchLine(entry));
    }
  }

  return {
    title: "Record Book Watch",
    markdown: lines.join("\n"),
  };
}

/**
 * Deliver a single pending Record Book alert when an organic scheduled drop fires.
 */
export async function deliverOneRecordBookAlertDrop(
  client: Client,
  drop: ScheduledDropRow,
  deps?: { store?: RecordBookStore },
): Promise<{ posted: boolean; channelId?: string; messageId?: string; reason?: string }> {
  const parsed = parsePeriodKey(drop.periodKey);
  if (!parsed) return { posted: false, reason: "invalid_period_key" };
  const leagueId = parsed.leagueId;
  const store = deps?.store ?? getRecordBookStore();
  const pending = filterActiveRecords(await store.listPendingEvents(leagueId));
  if (pending.length === 0) {
    return { posted: false, reason: "no_pending_alert" };
  }
  const links = await getDynastyMemberLinkStore().listForLeague(leagueId).catch(() => []);
  const syncState = await store.getSyncState(leagueId).catch(() => null);
  const posted = await deliverPendingRecordAlerts(client, store, {
    leagueId,
    links,
    pendingEvents: [pending[0]],
    lastPersonaId: syncState?.lastPersonaId,
    spacingMs: 0,
  });
  return posted > 0
    ? { posted: true, channelId: getAnnounceChannelId() ?? getStatusChannelId() }
    : { posted: false, reason: "cap" };
}
