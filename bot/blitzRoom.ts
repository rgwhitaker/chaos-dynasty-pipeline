import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import type { Client } from "discord.js";
import { getLeagueConfig } from "@/bot/config";
import { getDynastyApiClient, getDynastyStatusSnapshot } from "@/bot/dynastyStatus";
import { getSeasonContextService, resolveActiveSeasonYear } from "@/bot/seasonContext";
import { isSeasonContextReadsEnabled } from "@/lib/season";
import { getEloRankings } from "@/bot/elo";
import { logBot, logError, logWarn } from "@/bot/logger";
import { getWeeklyRecruitingHighlights } from "@/bot/recruiting";
import { getBlitzMemoryStore, type BlitzMemoryStore } from "@/bot/store/blitzMemoryStore";
import { getBlitzRoomStore, type BlitzRoomStore } from "@/bot/store/blitzRoomStore";
import { parseAnnouncementPeriodKey } from "@/bot/weekAdvanceCardData";
import { normalizeScheduleWeekIndex } from "@/bot/weekAdvanceCardData";
import { postBlitzEpisodeToLobby } from "@/bot/blitzRoomDelivery";
import { sendCommissionerHoldNotice, sendV2SpoilerFreeHoldNotice } from "@/bot/blitzRoomReview";
import { stitchBlitzAudio, type StitchBlitzAudioResult } from "@/lib/blitzRoom/audio";
import { runScriptWithQualityGate, type CriticCallFn } from "@/lib/blitzRoom/continuityCritic";
import { buildFallbackBlitzScript } from "@/lib/blitzRoom/fallbackScript";
import { computeSeasonRecord, gradePvpPick } from "@/lib/blitzRoom/lines";
import { buildEpisodeKey, formatBlitzWeekLabel, isOffseasonWeek, selectBlitzMode, stageIndexForWeek } from "@/lib/blitzRoom/mode";
import { buildBlitzEpisodePacket, type PacketGameInput } from "@/lib/blitzRoom/packet";
import { formatTranscriptText } from "@/lib/blitzRoom/showNotes";
import { prepareTextForTts } from "@/lib/blitzRoom/speechTags";
import { getBlitzTtsProvider, type TtsProvider } from "@/lib/blitzRoom/tts";
import { withAiUsageScope } from "@/lib/ai/metering";
import type {
  BlitzEpisodePacket,
  BlitzEpisodeRow,
  BlitzGradedPickSummary,
  BlitzMemoryVinnyLedger,
  BlitzScript,
  QualityGateReport,
} from "@/lib/blitzRoom/types";
import { callGrokContinuityCritic } from "@/lib/grok/blitzCritic";
import { extractEpisodeMemoryWithGrok } from "@/lib/grok/blitzMemory";
import { generateBlitzEpisodeScript } from "@/lib/grok/blitzScript";

let loggedDisabledOnce = false;

export function isBlitzRoomEnabled(): boolean {
  return process.env.BLITZ_ROOM_ENABLED === "true";
}

export function isBlitzTextFallbackEnabled(): boolean {
  return process.env.BLITZ_TEXT_FALLBACK_ENABLED !== "false";
}

export function isBlitzOffseasonEnabled(): boolean {
  return process.env.BLITZ_OFFSEASON_ENABLED === "true";
}

export function isBlitzScriptApprovalRequired(): boolean {
  return process.env.BLITZ_SCRIPT_APPROVAL_REQUIRED?.trim().toLowerCase() !== "false";
}

export function logBlitzDisabledOnce(): void {
  if (!loggedDisabledOnce) {
    loggedDisabledOnce = true;
    logBot("Chaos Blitz Room disabled");
  }
}

export interface EnqueueAnnouncementInput {
  dynastyId: string;
  periodKey: string;
  previousWeek: number;
  currentWeek: number;
  triggerSource?: "week_advance" | "reconcile";
}

export async function enqueueBlitzEpisode(
  announcement: EnqueueAnnouncementInput,
  store: BlitzRoomStore = getBlitzRoomStore(),
): Promise<boolean> {
  if (!isBlitzRoomEnabled()) {
    logBlitzDisabledOnce();
    return false;
  }

  const parsed = parseAnnouncementPeriodKey(announcement.periodKey);
  const seasonYear = parsed?.season ?? (await resolveActiveSeasonYear(announcement.dynastyId));
  const leagueId = parsed?.leagueId ?? null;
  const stageIndex = stageIndexForWeek(announcement.currentWeek);
  const weekLabel = formatBlitzWeekLabel(announcement.currentWeek);

  const offseason = isOffseasonWeek(announcement.currentWeek);
  const mode = selectBlitzMode({
    weekIndex: announcement.currentWeek,
    completedPriorGames: announcement.currentWeek > 1 ? 1 : 0,
  });
  const episodeKey = buildEpisodeKey({
    seasonYear,
    stageIndex,
    weekIndex: announcement.currentWeek,
    mode,
  });

  const status = offseason && !isBlitzOffseasonEnabled() ? "skipped_offseason" : "queued";
  return store.enqueueEpisode({
    dynastyId: announcement.dynastyId,
    leagueId,
    episodeKey,
    periodKey: announcement.periodKey,
    seasonYear,
    stageIndex,
    weekIndex: announcement.currentWeek,
    episodeType: mode,
    previousWeekIndex: announcement.previousWeek,
    weekLabel,
    triggerSource: announcement.triggerSource ?? "week_advance",
    status,
  });
}

function buildStoragePath(episode: BlitzEpisodeRow): string {
  if (episode.isDryRun) {
    return "pilot/dry-run/" + episode.seasonYear + "-pilot-" + episode.id + ".mp3";
  }
  const rev = episode.episodeRevision > 1 ? "-r" + episode.episodeRevision : "";
  return (
    episode.seasonYear +
    "/" +
    episode.episodeType +
    "/" +
    episode.seasonYear +
    "-w" +
    episode.weekIndex +
    "-" +
    episode.episodeType +
    rev +
    ".mp3"
  );
}

async function synthesizeAndStitchEpisode(
  script: BlitzScript,
  tts: TtsProvider,
  stitchOptions?: { minDurationSec?: number; maxDurationSec?: number },
): Promise<StitchBlitzAudioResult> {
  const turnBuffers: Buffer[] = [];
  for (const turn of script.turns) {
    const buf = await tts.synthesizeTurn({ speaker: turn.speaker, text: prepareTextForTts(turn.text, tts.id), usage: { feature: "blitz_tts" } });
    turnBuffers.push(buf);
  }

  return stitchBlitzAudio({
    turns: script.turns.map((turn, idx) => ({
      speaker: turn.speaker,
      segment: turn.segment,
      ...(turn.sectionKey ? { sectionKey: turn.sectionKey } : {}),
      pauseAfterMs: turn.pause_after_ms,
      mp3Buffer: turnBuffers[idx],
    })),
    minDurationSec: stitchOptions?.minDurationSec,
    maxDurationSec: stitchOptions?.maxDurationSec,
  });
}

export async function buildLivePacketForEpisode(
  episode: {
    dynastyId: string;
    seasonYear: number;
    weekIndex: number;
    previousWeekIndex: number | null;
    isPilot?: boolean;
  },
  store: BlitzRoomStore = getBlitzRoomStore(),
  memoryStore: BlitzMemoryStore = getBlitzMemoryStore(),
): Promise<BlitzEpisodePacket> {
  const snapshot = await getDynastyStatusSnapshot();
  const api = getDynastyApiClient();

  const [standingsRes, scheduleRes, eloRes, recruitingRes, seasonPicks] = await Promise.all([
    api.listStandings({ period: "current" }).then((r) => r.data).catch(() => []),
    api.listSchedule({ season: episode.seasonYear }).then((r) => r.data).catch(() => []),
    getEloRankings(snapshot.response.league_id).catch(() => undefined),
    getWeeklyRecruitingHighlights().catch(() => null),
    store.listSeasonPvpPicks(episode.dynastyId, episode.seasonYear).catch(() => []),
  ]);

  const mapGame = (g: (typeof scheduleRes)[number]): PacketGameInput => ({
    key: String(g.key),
    season: g.season,
    weekIndex: normalizeScheduleWeekIndex(g.displayed_week, g.season) ?? g.week,
    bowl_name: g.bowl_name,
    played: g.played,
    home: {
      team: g.home.team,
      team_key: g.home.team_key,
      score: g.home.score,
      user_id: g.home.user_id,
      user_name: g.home.user_name,
      rank_at_game: g.home.rank_at_game,
    },
    away: {
      team: g.away.team,
      team_key: g.away.team_key,
      score: g.away.score,
      user_id: g.away.user_id,
      user_name: g.away.user_name,
      rank_at_game: g.away.rank_at_game,
    },
    box_score: (g.box_score as Record<string, unknown> | null) ?? null,
  });

  const mappedGames = scheduleRes.map(mapGame);
  const gameByKey = new Map(mappedGames.map((g) => [g.key, g]));

  /* Grade any ungraded prior picks idempotently */
  const gradedPicks: BlitzGradedPickSummary[] = [];
  for (const pick of seasonPicks) {
    if (pick.gradedAt) continue;
    const g = gameByKey.get(pick.gameId);
    if (!g || !g.played || g.home.score == null || g.away.score == null) continue;
    const graded = gradePvpPick(
      {
        spreadHome: pick.spreadHome,
        overUnder: pick.overUnder,
        pickedSide: pick.pickedSide,
        pickedOu: pick.pickedOu,
      },
      { played: g.played, homeScore: g.home.score, awayScore: g.away.score },
    );
    await store.updateGradedPick({
      id: pick.id,
      homeScore: g.home.score,
      awayScore: g.away.score,
      atsResult: graded.ats,
      ouResult: graded.ou,
      blownCoverBy: graded.blownCoverBy,
    });
    pick.atsResult = graded.ats;
    pick.ouResult = graded.ou;
    pick.homeScore = g.home.score;
    pick.awayScore = g.away.score;
    pick.blownCoverBy = graded.blownCoverBy;

    gradedPicks.push({
      matchup: pick.homeTeamName + " vs " + pick.awayTeamName,
      spreadHome: pick.spreadHome,
      overUnder: pick.overUnder,
      pickedSide: pick.pickedSide,
      pickedOu: pick.pickedOu,
      finalScore: pick.homeTeamName + " " + g.home.score + ", " + pick.awayTeamName + " " + g.away.score,
      atsResult: graded.ats,
      ouResult: graded.ou,
      blownCoverBy: graded.blownCoverBy,
      blownCoverOwner:
        graded.ats === "loss"
          ? "Vinny's own miss"
          : pick.pickedSide === "home"
            ? pick.awayCoachName
            : pick.homeCoachName,
    });
  }

  const seasonRecord = computeSeasonRecord(seasonPicks);
  const vinnyLedger: BlitzMemoryVinnyLedger = {
    seasonRecord,
    lockOfTheWeekHistory: seasonPicks
      .filter((p) => p.isBestBet && p.atsResult !== "pending" && p.atsResult !== "void")
      .map((p) => ({
        weekLabel: formatBlitzWeekLabel(p.weekIndex),
        pick: p.vinnyNote ?? p.homeTeamName + " vs " + p.awayTeamName,
        result: p.atsResult,
      })),
    recentBlownCovers: seasonPicks
      .filter((p) => p.blownCoverBy != null && p.blownCoverBy >= 7 && p.homeScore != null && p.awayScore != null)
      .slice(-3)
      .map((p) => ({
        weekLabel: formatBlitzWeekLabel(p.weekIndex),
        matchup: p.homeTeamName + " vs " + p.awayTeamName,
        line: String(p.spreadHome),
        finalScore: p.homeScore + " to " + p.awayScore,
        missedBy: p.blownCoverBy!,
        coach: p.pickedSide === "home" ? p.awayCoachName : p.homeCoachName,
      })),
  };

  const priorityCoaches = new Set(
    snapshot.links.map((l) => l.displayName).filter((n): n is string => Boolean(n)),
  );
  const memory = await memoryStore.loadBoundedMemory({
    dynastyId: episode.dynastyId,
    seasonYear: episode.seasonYear,
    priorityCoaches,
    vinnyLedger,
  });

  let prevWeekIdx = episode.previousWeekIndex ?? Math.max(0, episode.weekIndex - 1);
  let prevSeasonYear = episode.seasonYear;
  if (isSeasonContextReadsEnabled()) {
    try {
      const prevCursor = await getSeasonContextService().resolveWeekCursor(episode.dynastyId, "previous");
      prevWeekIdx = prevCursor.weekIndex;
      prevSeasonYear = prevCursor.seasonYear;
    } catch {
      /* Fall back to episode previousWeekIndex when season context is unavailable. */
    }
  }
  const completedLastWeek =
    prevSeasonYear === episode.seasonYear
      ? mappedGames.filter((g) => g.played && g.weekIndex === prevWeekIdx)
      : [];
  const upcomingGames = mappedGames.filter((g) => !g.played && g.weekIndex === episode.weekIndex);

  const recruitingFacts: string[] = [];
  if (recruitingRes?.leader) {
    recruitingFacts.push(
      (recruitingRes.leader.ownerName ?? recruitingRes.leader.teamName) + " (" + recruitingRes.leader.teamName + ") leads the recruiting rankings.",
    );
  }
  for (const commit of (recruitingRes?.topCommits ?? []).slice(0, 2)) {
    recruitingFacts.push(
      commit.name + " (" + commit.stars + "-star " + commit.position + ") committed to " + (commit.teamName ?? "a league program") + ".",
    );
  }

  const playerData = await loadBlitzPlayerData();

  const gameOfTheWeekKey = await import("@/lib/gameOfTheWeek/service")
    .then(({ getStoredGameOfTheWeekKey }) => getStoredGameOfTheWeekKey(episode.seasonYear, episode.weekIndex))
    .catch(() => null);

  return buildBlitzEpisodePacket({
    gameOfTheWeekKey,
    seasonYear: episode.seasonYear,
    weekIndex: episode.weekIndex,
    previousWeekIndex: episode.previousWeekIndex,
    isPilot: episode.isPilot,
    members: snapshot.response.data,
    links: snapshot.links.map((l) => ({
      memberUserId: l.memberUserId,
      teamKey: l.teamKey,
      displayName: l.displayName,
    })),
    standings: standingsRes,
    eloRankings: (eloRes?.rankings ?? []).map((r) => ({
      memberUserId: r.memberUserId,
      name: r.name,
      rating: r.rating,
      games: r.games,
      rank: r.rank,
      ratingChange: r.ratingChange,
    })),
    completedLastWeekGames: completedLastWeek,
    upcomingGames,
    allCompletedSeasonGames: mappedGames.filter((g) => g.played),
    allSeasonGames: mappedGames,
    gradedPicks,
    seasonPicksForRecord: seasonPicks,
    recruitingFacts,
    memory,
    playerRosters: playerData.rosters,
    playerStats: playerData.stats,
    rosterFetchFailed: playerData.rosterFetchFailed,
    rosterPeriodId: playerData.rosterPeriodId,
  });
}

/**
 * Load roster ratings and season player stats from the Dynasty API.
 * The API returns 404 before a dynasty or period syncs, so any failure yields
 * empty lists and the packet simply omits player insights.
 */
export async function loadBlitzPlayerData(): Promise<{
  rosters: Array<{
    player_key: number;
    team_key: number;
    name: string;
    first_name?: string | null;
    last_name?: string | null;
    position: string;
    archetype?: string | null;
    overall: number;
    class_year?: string | null;
    dev_trait?: string | null;
    ratings?: Record<string, number> | null;
    injured?: boolean | null;
    period_id?: number | null;
  }>;
  stats: Array<{ player_key: number; team_key: number; name: string; position: string; overall: number; stats?: Record<string, number> | null }>;
  rosterFetchFailed: boolean;
  statsFetchFailed: boolean;
  rosterPeriodId: number | null;
}> {
  const api = getDynastyApiClient();
  let rosterFetchFailed = false;
  let statsFetchFailed = false;
  let rosterPeriodId: number | null = null;

  const [rosters, stats] = await Promise.all([
    (async () => {
      try {
        const res = await api.listRosters();
        rosterPeriodId = res?.data?.[0]?.period_id ?? null;
        return res?.data ?? [];
      } catch (error) {
        rosterFetchFailed = true;
        logWarn("Blitz Room roster fetch failed; Data-Readiness Gate will evaluate hold");
        void error;
        return [];
      }
    })(),
    (async () => {
      try {
        const res = await api.listPlayerStats();
        return res?.data ?? [];
      } catch (error) {
        statsFetchFailed = true;
        logWarn("Blitz Room player stats unavailable; continuing");
        void error;
        return [];
      }
    })(),
  ]);
  return { rosters, stats, rosterFetchFailed, statsFetchFailed, rosterPeriodId };
}

export interface ProcessEpisodeDeps {
  store?: BlitzRoomStore;
  memoryStore?: BlitzMemoryStore;
  tts?: TtsProvider;
  buildPacket?: (ep: BlitzEpisodeRow) => Promise<BlitzEpisodePacket>;
  generateScript?: (
    packet: BlitzEpisodePacket,
    priorFailures: readonly import("@/lib/blitzRoom/types").QualityGateFailure[],
    previousScript?: BlitzScript | null,
  ) => Promise<BlitzScript | null>;
  callCritic?: CriticCallFn | null;
  synthesizeAudio?: (script: BlitzScript, tts: TtsProvider) => Promise<StitchBlitzAudioResult>;
  postToLobby?: typeof postBlitzEpisodeToLobby;
  notifyHold?: typeof sendCommissionerHoldNotice;
  recoverApprovalDelivery?: boolean;
}

async function finishRenderedEpisode(
  store: BlitzRoomStore,
  episode: BlitzEpisodeRow,
  claimToken: string,
  recover: boolean,
  errorMessage?: string,
): Promise<void> {
  const status = episode.isDryRun ? "preview_ready" : "delivered";
  const finished = await store.finishEpisode({
    id: episode.id,
    claimToken,
    status,
    ...(errorMessage !== undefined ? { errorMessage } : {}),
  });
  if (finished || !recover) return;
  logError(
    "Chaos Blitz Room finishEpisode returned false after approval for " + episode.id + "; writing final status directly.",
    new Error("Episode claim did not match when finishing approved delivery."),
  );
  const current = await store.getEpisodeById(episode.id);
  await store.updateEpisodeFields(episode.id, {
    status,
    claimToken: null,
    leaseUntil: null,
    errorMessage: errorMessage ?? null,
    ...(status === "delivered" ? { deliveredAt: current?.deliveredAt ?? new Date().toISOString() } : {}),
  });
}

async function processSingleClaimedEpisodeInner(
  client: Client | null,
  episode: BlitzEpisodeRow,
  claimToken: string,
  deps: ProcessEpisodeDeps = {},
): Promise<{ status: BlitzEpisodeRow["status"]; report?: QualityGateReport }> {
  const store = deps.store ?? getBlitzRoomStore();
  const memoryStore = deps.memoryStore ?? getBlitzMemoryStore();
  const tts = deps.tts ?? getBlitzTtsProvider();

  if (!tts.isConfigured()) {
    logWarn("Chaos Blitz Room TTS provider (" + tts.id + ") is not configured; skipping episode " + episode.episodeKey);
    await store.finishEpisode({
      id: episode.id,
      claimToken,
      status: "skipped_no_tts",
      errorMessage: "TTS provider not configured",
    });
    return { status: "skipped_no_tts" };
  }

  await store.updateEpisodeFields(episode.id, { status: "generating" });

  let packet = deps.buildPacket
    ? await deps.buildPacket(episode)
    : await buildLivePacketForEpisode(
        {
          dynastyId: episode.dynastyId,
          seasonYear: episode.seasonYear,
          weekIndex: episode.weekIndex,
          previousWeekIndex: episode.previousWeekIndex,
          isPilot: episode.episodeType === "preseason_pilot",
        },
        store,
        memoryStore,
      );

  /* Daily Drive outline: wait (bounded) for this period's edition, then use it as the agenda outline. Falls back to the packet unchanged. */
  packet = await import("@/bot/blitzRoomDailyDrive")
    .then(({ applyDailyDriveOutlineForEpisode }) => applyDailyDriveOutlineForEpisode(episode, packet))
    .catch(() => packet);

  const useV2 = process.env.BLITZ_SCRIPT_ENGINE?.trim() === "v2";

  /* Pre-script Data-Readiness Gate (DBM-38 Section 5.5): hold BEFORE any LLM call when required inputs are missing. */
  if (!useV2 && packet.readiness?.status === "hold") {
    const readinessReport: QualityGateReport = {
      passed: false,
      attempts: [],
      holdReason: "data_readiness",
      ...(useV2 ? { engine: "v2" as const } : {}),
    };
    await store.updateEpisodeFields(episode.id, {
      packetJson: packet,
      qualityGateReport: readinessReport,
    });
    await store.finishEpisode({
      id: episode.id,
      claimToken,
      status: "needs_commissioner_review",
      errorMessage: "Held by Data-Readiness Gate: " + packet.readiness.missing.map((m) => m.input).join(", "),
    });
    if (client && !episode.isDryRun) {
      const notifyHold = deps.notifyHold ?? (useV2 ? sendV2SpoilerFreeHoldNotice : sendCommissionerHoldNotice);
      await notifyHold(client, useV2 ? { ...episode, title: null, summary: null, showNotes: null, scriptJson: null, transcriptText: null } : { ...episode, packetJson: packet }, readinessReport);
    }
    return { status: "needs_commissioner_review", report: readinessReport };
  }

  const hasXaiKey = Boolean(process.env.XAI_API_KEY?.trim());
  const gateResult = useV2
    ? await (async (): Promise<{ passed: boolean; script: BlitzScript | null; report: QualityGateReport }> => {
        try {
          const { runLiveV2Script } = await import("@/lib/blitzRoom/v2/live");
          return await runLiveV2Script(packet, episode);
        } catch (error) {
          logError("Chaos Blitz Room v2 script generation failed for " + episode.episodeKey, error);
          const message = error instanceof Error ? error.message : String(error);
          const attached =
            error && typeof error === "object" && "v2RunLog" in error
              ? (error as { v2RunLog?: unknown }).v2RunLog
              : undefined;
          const previousLog =
            attached && typeof attached === "object" ? (attached as Record<string, unknown>) : {};
          return {
            passed: false,
            script: null,
            report: {
              passed: false,
              attempts: [],
              engine: "v2",
              v2RunLog: {
                ...previousLog,
                engine: "v2",
                episodeKey: episode.episodeKey,
                finishedAt: new Date().toISOString(),
                held: false,
                holdReasonCodes: ["v2_exception"],
                error: message,
              },
            },
          };
        }
      })()
    : await runScriptWithQualityGate({
        packet,
        generateScript: async (_attempt, priorFailures, previousScript) => {
          if (deps.generateScript) return deps.generateScript(packet, priorFailures, previousScript);
          if (!hasXaiKey) return buildFallbackBlitzScript(packet);
          return generateBlitzEpisodeScript(packet, priorFailures, previousScript);
        },
        callCritic: deps.callCritic !== undefined ? deps.callCritic : hasXaiKey ? callGrokContinuityCritic : null,
      });

  const requireApproval = !useV2 && !episode.isDryRun && isBlitzScriptApprovalRequired();
  const finalReport: QualityGateReport = useV2
    ? gateResult.report
    : !gateResult.passed || !gateResult.script
    ? { ...gateResult.report, holdReason: "quality_gate" }
    : requireApproval
      ? { ...gateResult.report, holdReason: "script_approval" }
      : gateResult.report;

  const transcriptText = gateResult.script ? formatTranscriptText(gateResult.script) : null;
  await store.updateEpisodeFields(episode.id, {
    packetJson: packet,
    scriptJson: gateResult.script,
    qualityGateReport: finalReport,
    scriptAttempts: finalReport.attempts.length,
    title: gateResult.script?.title ?? null,
    summary: gateResult.script?.summary ?? null,
    showNotes: gateResult.script ? gateResult.script.showNotes.join("\n") : null,
    transcriptText,
  });

  if (useV2 && (!gateResult.passed || !gateResult.script)) {
    await store.finishEpisode({
      id: episode.id,
      claimToken,
      status: "failed",
      attempts: 3,
      errorMessage: finalReport.attempts[0]?.failures[0]?.detail ?? "Blitz Room v2 script generation failed.",
    });
    if (client && !episode.isDryRun) {
      const notifyHold = deps.notifyHold ?? sendV2SpoilerFreeHoldNotice;
      try {
        await notifyHold(
          client,
          { ...episode, title: null, summary: null, showNotes: null, scriptJson: null, transcriptText: null },
          finalReport,
        );
      } catch (error) {
        logError("Failed to send Chaos Blitz Room v2 failure notice", error);
      }
    }
    return { status: "failed", report: finalReport };
  }

  if (!gateResult.passed || !gateResult.script) {
    await store.finishEpisode({
      id: episode.id,
      claimToken,
      status: "needs_commissioner_review",
      errorMessage: "Failed pre-publish quality gate after " + finalReport.attempts.length + " attempts.",
    });
    if (client && !episode.isDryRun) {
      const notifyHold = deps.notifyHold ?? (useV2 ? sendV2SpoilerFreeHoldNotice : sendCommissionerHoldNotice);
      await notifyHold(
        client,
        useV2
          ? { ...episode, title: null, summary: null, showNotes: null, scriptJson: null, transcriptText: null }
          : { ...episode, packetJson: packet, scriptJson: gateResult.script, transcriptText },
        finalReport,
      );
    }
    return { status: "needs_commissioner_review", report: finalReport };
  }

  /* Commissioner Script Approval Gate (DBM-38 Section 9.1): default true */
  if (requireApproval) {
    await store.finishEpisode({
      id: episode.id,
      claimToken,
      status: "needs_commissioner_review",
      errorMessage: "Awaiting commissioner script approval.",
    });
    if (client) {
      const notifyHold = deps.notifyHold ?? sendCommissionerHoldNotice;
      await notifyHold(
        client,
        {
          ...episode,
          title: gateResult.script.title,
          summary: gateResult.script.summary,
          packetJson: packet,
          scriptJson: gateResult.script,
          transcriptText,
        },
        finalReport,
      );
    }
    return { status: "needs_commissioner_review", report: finalReport };
  }

  return renderAndDeliverApprovedEpisode(client, { ...episode, qualityGateReport: finalReport }, claimToken, packet, gateResult.script, deps);
}


function recordRushmoreAfterDelivery(episode: BlitzEpisodeRow): void {
  if (episode.isDryRun) return;
  void import("@/lib/blitzRoom/v2/rushmoreStore")
    .then(async ({ insertRushmoreResult, rushmoreFromReport }) => {
      const rushmore = rushmoreFromReport(episode.qualityGateReport);
      if (!rushmore) return;
      await insertRushmoreResult({
        episodeId: episode.id,
        leagueId: episode.leagueId === null || episode.leagueId === undefined ? null : String(episode.leagueId),
        ...rushmore,
      });
    })
    .catch((error) => {
      logError("Chaos Blitz Room Rushmore result insert failed (non-fatal)", error);
    });
}

async function renderAndDeliverApprovedEpisodeInner(
  client: Client | null,
  episode: BlitzEpisodeRow,
  claimToken: string,
  packet: BlitzEpisodePacket,
  script: BlitzScript,
  deps: ProcessEpisodeDeps = {},
): Promise<{ status: BlitzEpisodeRow["status"] }> {
  const store = deps.store ?? getBlitzRoomStore();
  const memoryStore = deps.memoryStore ?? getBlitzMemoryStore();
  const tts = deps.tts ?? getBlitzTtsProvider();
  const postToLobby = deps.postToLobby ?? postBlitzEpisodeToLobby;

  let audioResult: StitchBlitzAudioResult | null = null;
  let ttsError: string | null = null;
  try {
    const v2StitchBounds = episode.qualityGateReport?.engine === "v2" ? { minDurationSec: 60, maxDurationSec: 600 } : undefined;
    audioResult = deps.synthesizeAudio
      ? await deps.synthesizeAudio(script, tts)
      : await synthesizeAndStitchEpisode(script, tts, v2StitchBounds);
  } catch (error) {
    ttsError = error instanceof Error ? error.message : String(error);
    logError("Chaos Blitz Room TTS/audio synthesis failed for " + episode.episodeKey, error);
  }

  if (!audioResult) {
    const isFinalAttempt = episode.attempts >= 3;
    if (isFinalAttempt && isBlitzTextFallbackEnabled() && client && !episode.discordMessageId) {
      const posted = await postToLobby(client, {
        episodeId: episode.id,
        script,
        packet,
        mp3Buffer: null,
        isTextFallback: true,
      });
      await store.updateEpisodeFields(episode.id, {
        discordChannelId: posted.channelId,
        discordMessageId: posted.messageId,
        errorMessage: "Posted text-only Show Notes fallback after TTS outage: " + ttsError,
      });
      await finishRenderedEpisode(
        store,
        episode,
        claimToken,
        Boolean(deps.recoverApprovalDelivery),
        "TTS outage fallback: " + ttsError,
      );
      recordRushmoreAfterDelivery(episode);
      return { status: "delivered" };
    }

    await store.finishEpisode({
      id: episode.id,
      claimToken,
      status: "failed",
      errorMessage: ttsError,
      nextAttemptAt: new Date(Date.now() + 60_000).toISOString(),
    });
    return { status: "failed" };
  }

  const storagePath = buildStoragePath(episode);
  let audioUrl: string | null = null;
  let storageError: string | null = null;
  try {
    const uploaded = await store.uploadEpisodeAudio(storagePath, audioResult.mp3Buffer);
    audioUrl = uploaded.publicUrl;
  } catch (error) {
    storageError = error instanceof Error ? error.message : String(error);
    logError("Chaos Blitz Room storage upload failed (will still post to Discord)", error);
  }

  await store.updateEpisodeFields(episode.id, {
    durationSec: audioResult.durationSec,
    audioBytes: audioResult.bytes,
    ttsProvider: tts.id,
    storagePath,
    audioUrl,
    storageError,
  });

  if (client && !episode.isDryRun && !episode.discordMessageId) {
    const posted = await postToLobby(client, {
      episodeId: episode.id,
      script,
      packet,
      mp3Buffer: audioResult.mp3Buffer,
      durationSec: audioResult.durationSec,
    });
    await store.updateEpisodeFields(episode.id, {
      discordChannelId: posted.channelId,
      discordMessageId: posted.messageId,
    });
  }

  const linesToSave = packet.vinny.upcomingPvp.length > 0
    ? packet.vinny.upcomingPvp
    : packet.vinny.cpuSpotlight
      ? [packet.vinny.cpuSpotlight.line]
      : [];
  if (linesToSave.length > 0 && !episode.isDryRun) {
    await store.savePvpPicks({
      episodeId: episode.id,
      dynastyId: episode.dynastyId,
      seasonYear: episode.seasonYear,
      stageIndex: episode.stageIndex,
      weekIndex: episode.weekIndex,
      lines: linesToSave,
    });
  }

  await finishRenderedEpisode(store, episode, claimToken, Boolean(deps.recoverApprovalDelivery));

  /* Post-episode memory extraction (never for dry runs or held episodes) */
  if (!episode.isDryRun && process.env.XAI_API_KEY?.trim()) {
    try {
      const extraction = await extractEpisodeMemoryWithGrok(script, packet);
      if (extraction) {
        await memoryStore.persistExtraction({
          episodeId: episode.id,
          dynastyId: episode.dynastyId,
          seasonYear: episode.seasonYear,
          stageIndex: episode.stageIndex,
          weekIndex: episode.weekIndex,
          extraction,
        });
      }
    } catch (error) {
      logError("Chaos Blitz Room memory extraction failed (non-fatal)", error);
    }
  }

  recordRushmoreAfterDelivery(episode);

  return { status: episode.isDryRun ? "preview_ready" : "delivered" };
}

export async function processBlitzEpisodes(
  client: Client,
  dynastyId = "default",
  deps: ProcessEpisodeDeps = {},
): Promise<{ processed: number }> {
  if (!isBlitzRoomEnabled()) {
    logBlitzDisabledOnce();
    return { processed: 0 };
  }

  const store = deps.store ?? getBlitzRoomStore();

  /* Reconcile any sent announcements in the last 24h missing an episode row */
  try {
    const missing = await store.listSentAnnouncementsMissingEpisodes(dynastyId);
    for (const ann of missing) {
      await enqueueBlitzEpisode(
        {
          dynastyId,
          periodKey: ann.periodKey,
          previousWeek: ann.previousWeek,
          currentWeek: ann.currentWeek,
          triggerSource: "reconcile",
        },
        store,
      );
    }
  } catch (error) {
    logError("Chaos Blitz Room reconcile failed", error);
  }

  const claimToken = randomUUID();
  const claimed = await store.claimNextEpisode(dynastyId, claimToken);
  if (!claimed) return { processed: 0 };

  await processSingleClaimedEpisode(client, claimed, claimToken, deps);
  return { processed: 1 };
}

export interface RunPilotDryRunOptions {
  dynastyId?: string;
  seasonYear?: number;
  weekIndex?: number;
  outputAudioPath?: string;
  store?: BlitzRoomStore;
  memoryStore?: BlitzMemoryStore;
  tts?: TtsProvider;
  buildPacket?: () => Promise<BlitzEpisodePacket>;
  generateScript?: ProcessEpisodeDeps["generateScript"];
  callCritic?: CriticCallFn | null;
  synthesizeAudio?: ProcessEpisodeDeps["synthesizeAudio"];
}

export interface RunPilotDryRunResult {
  episodeId: string;
  passedGate: boolean;
  report: QualityGateReport;
  script: BlitzScript | null;
  packet: BlitzEpisodePacket;
  audioBuffer: Buffer | null;
  durationSec: number | null;
  audioUrl: string | null;
  savedPath: string | null;
}

/**
 * Commissioner-only private Preseason Pilot Episode dry run.
 * Generates the episode, runs the full two-stage quality gate, synthesizes audio,
 * uploads under pilot/dry-run/ (or saves to outputAudioPath), and NEVER posts to #lobby.
 * Row is marked is_dry_run = true so it is excluded from /blitz-room and RSS.
 */
export async function runPilotDryRun(
  options: RunPilotDryRunOptions = {},
): Promise<RunPilotDryRunResult> {
  const store = options.store ?? getBlitzRoomStore();
  const memoryStore = options.memoryStore ?? getBlitzMemoryStore();
  const tts = options.tts ?? getBlitzTtsProvider();
  const dynastyId = options.dynastyId ?? getLeagueConfig().dynastyId;
  const seasonYear = options.seasonYear ?? (await resolveActiveSeasonYear(dynastyId));
  const weekIndex = options.weekIndex ?? 0;

  const dryRunId = randomUUID().slice(0, 8);
  const episodeKey = buildEpisodeKey({
    seasonYear,
    stageIndex: 0,
    weekIndex,
    mode: "preseason_pilot",
    isDryRun: true,
    dryRunId,
  });

  await store.enqueueEpisode({
    dynastyId,
    episodeKey,
    seasonYear,
    stageIndex: 0,
    weekIndex,
    episodeType: "preseason_pilot",
    isDryRun: true,
    triggerSource: "commissioner_pilot",
    weekLabel: formatBlitzWeekLabel(weekIndex),
    status: "generating",
  });

  const row = await store.getEpisodeByKey(dynastyId, episodeKey);
  if (!row) throw new Error("Failed to create pilot dry-run episode row.");

  const packet = options.buildPacket
    ? await options.buildPacket()
    : await buildLivePacketForEpisode(
        { dynastyId, seasonYear, weekIndex, previousWeekIndex: null, isPilot: true },
        store,
        memoryStore,
      );

  const hasXaiKey = Boolean(process.env.XAI_API_KEY?.trim());
  const gateResult = await runScriptWithQualityGate({
    packet,
    generateScript: async (_attempt, priorFailures, previousScript) => {
      if (options.generateScript) return options.generateScript(packet, priorFailures, previousScript);
      if (!hasXaiKey) return buildFallbackBlitzScript(packet);
      return generateBlitzEpisodeScript(packet, priorFailures, previousScript);
    },
    callCritic: options.callCritic !== undefined ? options.callCritic : hasXaiKey ? callGrokContinuityCritic : null,
  });

  await store.updateEpisodeFields(row.id, {
    packetJson: packet,
    scriptJson: gateResult.script,
    qualityGateReport: gateResult.report,
    scriptAttempts: gateResult.report.attempts.length,
    title: gateResult.script?.title ?? null,
    summary: gateResult.script?.summary ?? null,
    showNotes: gateResult.script ? gateResult.script.showNotes.join("\n") : null,
    transcriptText: gateResult.script ? formatTranscriptText(gateResult.script) : null,
    status: gateResult.passed ? "preview_ready" : "needs_commissioner_review",
  });

  if (!gateResult.passed || !gateResult.script) {
    return {
      episodeId: row.id,
      passedGate: false,
      report: gateResult.report,
      script: gateResult.script,
      packet,
      audioBuffer: null,
      durationSec: null,
      audioUrl: null,
      savedPath: null,
    };
  }

  let audioBuffer: Buffer | null = null;
  let durationSec: number | null = null;
  let audioUrl: string | null = null;
  let savedPath: string | null = null;

  if (tts.isConfigured()) {
    const stitched = options.synthesizeAudio
      ? await options.synthesizeAudio(gateResult.script, tts)
      : await synthesizeAndStitchEpisode(gateResult.script, tts);
    audioBuffer = stitched.mp3Buffer;
    durationSec = stitched.durationSec;

    const storagePath = buildStoragePath(row);
    try {
      const uploaded = await store.uploadEpisodeAudio(storagePath, audioBuffer);
      audioUrl = uploaded.publicUrl;
    } catch (error) {
      logError("Pilot dry-run storage upload failed", error);
    }

    if (options.outputAudioPath) {
      await writeFile(options.outputAudioPath, audioBuffer);
      savedPath = options.outputAudioPath;
    }

    await store.updateEpisodeFields(row.id, {
      durationSec,
      audioBytes: stitched.bytes,
      ttsProvider: tts.id,
      storagePath,
      audioUrl,
      status: "preview_ready",
    });
  }

  return {
    episodeId: row.id,
    passedGate: true,
    report: gateResult.report,
    script: gateResult.script,
    packet,
    audioBuffer,
    durationSec,
    audioUrl,
    savedPath,
  };
}


export async function processSingleClaimedEpisode(
  client: Client | null,
  episode: BlitzEpisodeRow,
  claimToken: string,
  deps: ProcessEpisodeDeps = {},
): Promise<{ status: BlitzEpisodeRow["status"]; report?: QualityGateReport }> {
  return withAiUsageScope(
    { periodKey: episode.periodKey, dynastyId: episode.dynastyId },
    () => processSingleClaimedEpisodeInner(client, episode, claimToken, deps),
  );
}

export async function renderAndDeliverApprovedEpisode(
  client: Client | null,
  episode: BlitzEpisodeRow,
  claimToken: string,
  packet: BlitzEpisodePacket,
  script: BlitzScript,
  deps: ProcessEpisodeDeps = {},
): Promise<{ status: BlitzEpisodeRow["status"] }> {
  return withAiUsageScope(
    { periodKey: episode.periodKey, dynastyId: episode.dynastyId },
    () => renderAndDeliverApprovedEpisodeInner(client, episode, claimToken, packet, script, deps),
  );
}
