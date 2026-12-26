import { randomUUID } from "node:crypto";
import { AttachmentBuilder, MessageFlags, type Client } from "discord.js";
import { fetchSendableTextChannel } from "@/bot/channels";
import { getAnnounceChannelId, isOrganicPacingEnabled } from "@/bot/config";
import type { ScheduledDropRow } from "@/bot/store/scheduledDropStore";
import { parsePeriodKey } from "@/lib/season/labels";
import { siteUrl } from "@/lib/website/siteLinks";
import type { Game, Standing } from "cfb27-dynasty";
import { getLeagueConfig } from "@/bot/config";
import {
  buildCoachDisplayNameByTeamKey,
  buildCoachDisplayNameMap,
  coachDisplayNameForMember,
  isDynastySyncAccount,
  listActiveHumanCoaches,
} from "@/bot/dynastyMembers";
import { getDynastyApiClient, type DynastyStatusSnapshot } from "@/bot/dynastyStatus";
import { getEloStore, type EloRankingData } from "@/bot/store/eloStore";
import { logBot, logError } from "@/bot/logger";
import { getBlitzRoomStore, type BlitzRoomStore } from "@/bot/store/blitzRoomStore";
import { getReadyStore } from "@/bot/store/readyStore";
import {
  buildCommentaryCardFallbackText,
  renderCommentaryCardPng,
  type CommentaryCardInput,
} from "@/bot/ui/commentaryCard";
import { formatBlitzWeekLabel, isOffseasonWeek, stageIndexForWeek } from "@/lib/blitzRoom/mode";
import {
  buildFallbackBlitzXpostCopy,
  detectBlitzEvents,
  computeStaggeredBlitzXpostTimes,
  getRemainingNonRumorXpostSlots,
  getBaseWeeklyNonRumorXpostCap,
  isStaggeredBlitzXpostDue,
  isWithinCooldownOrQuietWindow,
  routePersonalityForBlitzEvent,
  type DetectBlitzEventsInput,
  type DetectedBlitzEvent,
} from "@/lib/blitzRoom/xposts";
import type { BlitzPvpPickRow } from "@/lib/blitzRoom/types";
import { generateBlitzXpostCopy } from "@/lib/grok/blitzScript";

export function isBlitzXpostsEnabled(): boolean {
  return process.env.BLITZ_ROOM_ENABLED === "true" && process.env.BLITZ_XPOSTS_ENABLED !== "false";
}

export function buildBlitzXpostTeaser(personalityDisplayName: string): string {
  return "New post from " + personalityDisplayName + " in The Chaos Blitz Room: <" + siteUrl("/blitz-room") + ">";
}

function formatEtTimestamp(date: Date): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(date);
}

export interface ProcessBlitzXpostsOptions {
  leagueId: number;
  seasonYear: number;
  weekIndex: number;
  events: readonly DetectedBlitzEvent[];
  lastAdvanceOrEpisodeAtMs?: number | null;
  store?: BlitzRoomStore;
  nowMs?: number;
  /** Epoch ms when the current week started. Loaded from the calendar when omitted. */
  weekStartedAtMs?: number | null;
  /** Epoch ms of the current week's advance deadline, if set. Loaded from the calendar when omitted. */
  deadlineMs?: number | null;
  periodKey?: string;
}

async function loadWeekWindow(): Promise<{ weekStartedAtMs: number | null; deadlineMs: number | null }> {
  try {
    const week = await getReadyStore().getWeekState();
    const started = week.advancedAt ? Date.parse(week.advancedAt) : Number.NaN;
    const deadline = week.deadline ? Date.parse(week.deadline) : Number.NaN;
    return {
      weekStartedAtMs: Number.isFinite(started) ? started : null,
      deadlineMs: Number.isFinite(deadline) ? deadline : null,
    };
  } catch (error) {
    logError("Failed to load the week window for Chaos Blitz Room X-post staggering", error);
    return { weekStartedAtMs: null, deadlineMs: null };
  }
}

export async function deliverBlitzXposts(
  client: Client,
  options: ProcessBlitzXpostsOptions,
): Promise<{ posted: number; suppressedCap: number; suppressedCooldown: number }> {
  const store = options.store ?? getBlitzRoomStore();
  if (isOffseasonWeek(options.weekIndex)) {
    return { posted: 0, suppressedCap: 0, suppressedCooldown: 0 };
  }

  const stageIndex = stageIndexForWeek(options.weekIndex);
  const weekLabel = formatBlitzWeekLabel(options.weekIndex);
  const nowMs = options.nowMs ?? Date.now();

  /* Record all detected events idempotently by dedupe_key */
  for (const evt of options.events) {
    await store.upsertXpostCandidate({
      leagueId: options.leagueId,
      seasonYear: options.seasonYear,
      stageIndex,
      weekIndex: options.weekIndex,
      dedupeKey: evt.dedupeKey,
      eventType: evt.eventType,
      eventFacts: evt.facts,
    });
  }

  const pending = await store.listPendingXposts(
    options.leagueId,
    options.seasonYear,
    stageIndex,
    options.weekIndex,
  );
  if (pending.length === 0) {
    return { posted: 0, suppressedCap: 0, suppressedCooldown: 0 };
  }

  const [blitzPosted, recordBookPosted, lastPostedAt] = await Promise.all([
    store.countPostedBlitzXpostsForWeek(options.leagueId, options.seasonYear, options.weekIndex),
    store.countPostedRecordBookAlertsForWeek(options.leagueId, options.seasonYear, weekLabel),
    store.getLastBlitzXpostPostedAt(options.leagueId),
  ]);

  let remainingSlots = getRemainingNonRumorXpostSlots({
    weekIndex: options.weekIndex,
    recordBookPostedCount: recordBookPosted,
    blitzPostedCount: blitzPosted,
  });

  if (remainingSlots <= 0) {
    for (const row of pending) {
      await store.markXpostStatus(row.id, "suppressed_cap");
    }
    return { posted: 0, suppressedCap: pending.length, suppressedCooldown: 0 };
  }

  const cooldownCheck = isWithinCooldownOrQuietWindow({
    nowMs,
    lastBlitzXpostAtMs: lastPostedAt ? Date.parse(lastPostedAt) : null,
    lastAdvanceOrEpisodeAtMs: options.lastAdvanceOrEpisodeAtMs,
  });
  if (cooldownCheck.blocked) {
    return { posted: 0, suppressedCap: 0, suppressedCooldown: pending.length };
  }

  /* Mid-week stagger: silent for the first 6 hours after the week starts, then at most one
     post per poll at seeded random times spread across the week, at least 12 hours apart. */
  let weekStartedAtMs = options.weekStartedAtMs;
  let deadlineMs = options.deadlineMs;
  if (weekStartedAtMs === undefined || deadlineMs === undefined) {
    const loaded = await loadWeekWindow();
    if (weekStartedAtMs === undefined) weekStartedAtMs = loaded.weekStartedAtMs;
    if (deadlineMs === undefined) deadlineMs = loaded.deadlineMs;
  }
  const scheduledTimesMs = weekStartedAtMs == null
    ? []
    : computeStaggeredBlitzXpostTimes({
        leagueId: options.leagueId,
        seasonYear: options.seasonYear,
        periodKey: options.periodKey ?? String(options.seasonYear) + ":" + String(options.weekIndex),
        slotCount: getBaseWeeklyNonRumorXpostCap(options.weekIndex),
        weekStartedAtMs,
        deadlineMs: deadlineMs ?? null,
      });
  const staggerCheck = isStaggeredBlitzXpostDue({
    nowMs,
    weekStartedAtMs,
    scheduledTimesMs,
    postedBlitzThisWeekCount: blitzPosted,
    lastBlitzXpostAtMs: lastPostedAt ? Date.parse(lastPostedAt) : null,
  });
  if (!staggerCheck.due) {
    return { posted: 0, suppressedCap: 0, suppressedCooldown: pending.length };
  }

  const channelId = getAnnounceChannelId();
  if (!channelId) return { posted: 0, suppressedCap: 0, suppressedCooldown: 0 };
  const channel = await fetchSendableTextChannel(client, channelId);
  if (!channel) return { posted: 0, suppressedCap: 0, suppressedCooldown: 0 };

  const recentIds = await store.getRecentCommentaryPersonalityIds(options.leagueId, 10);
  const usedIds = new Set<string>();
  const eventByDedupe = new Map(options.events.map((e) => [e.dedupeKey, e]));

  let posted = 0;
  let suppressedCap = 0;

  for (const row of pending) {
    if (remainingSlots <= 0) {
      await store.markXpostStatus(row.id, "suppressed_cap");
      suppressedCap += 1;
      continue;
    }

    const claimToken = randomUUID();
    const claimed = await store.claimXpost(row.id, claimToken);
    if (!claimed) continue;

    try {
      const evt = eventByDedupe.get(row.dedupeKey);
      const personality = routePersonalityForBlitzEvent({
        eventType: row.eventType,
        recentIds,
        usedIds,
        seed: row.dedupeKey,
      });

      let copyText: string | null = null;
      if (evt && process.env.XAI_API_KEY?.trim()) {
        try {
          copyText = await generateBlitzXpostCopy(personality, evt);
        } catch (error) {
          logError("Blitz X-post Grok copy failed; using deterministic template", error);
        }
      }
      if (!copyText) {
        copyText = evt
          ? buildFallbackBlitzXpostCopy(personality, evt)
          : personality.leadPhrases[0] + " Big developments in " + weekLabel + ".";
      }

      const cardInput: CommentaryCardInput = {
        personality,
        headerPill: "CHAOS BLITZ ROOM  ·  MIDWEEK TAKE",
        timestampLabel: formatEtTimestamp(new Date(nowMs)),
        copyText,
        comparisonLeft: evt?.comparisonLeft ?? weekLabel,
        comparisonRight: evt?.comparisonRight ?? "Chaos Dynasty",
        weekLabel,
      };

      const contentLine = buildBlitzXpostTeaser(personality.displayName);
      let messageId: string;
      try {
        const png = await renderCommentaryCardPng(cardInput);
        const attachment = new AttachmentBuilder(png, {
          name: "chaos-blitz-xpost-" + row.id.slice(0, 8) + ".png",
        });
        const sent = await channel.send({
          content: contentLine,
          files: [attachment],
          allowedMentions: { parse: [] },
          flags: MessageFlags.SuppressEmbeds,
        });
        messageId = sent.id;
      } catch (renderError) {
        logError("Blitz commentary card render failed; using text fallback", renderError);
        const sent = await channel.send({
          content: contentLine + "\n\n" + buildCommentaryCardFallbackText(cardInput),
          allowedMentions: { parse: [] },
          flags: MessageFlags.SuppressEmbeds,
        });
        messageId = sent.id;
      }

      await store.completeXpost({
        xpostId: row.id,
        claimToken,
        personalityId: personality.id,
        copyText,
        channelId,
        messageId,
      });

      usedIds.add(personality.id);
      recentIds.unshift(personality.id);
      remainingSlots -= 1;
      posted += 1;
      logBot("Posted Chaos Blitz Room midweek X-post (" + personality.displayName + ") for " + row.dedupeKey);
      break;
    } catch (error) {
      logError("Failed to deliver Blitz X-post " + row.dedupeKey, error);
      await store.releaseXpost(
        row.id,
        claimToken,
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  return { posted, suppressedCap, suppressedCooldown: 0 };
}

export interface BuildBlitzXpostDetectionParams {
  seasonYear: number;
  weekIndex: number;
  weekLabel: string;
  snapshot: Pick<DynastyStatusSnapshot, "response" | "links">;
  games: readonly Game[];
  standings?: readonly Standing[];
  eloData?: EloRankingData;
  seasonPicks?: readonly BlitzPvpPickRow[];
}

export function buildBlitzXpostDetectionInput(
  params: BuildBlitzXpostDetectionParams,
): DetectBlitzEventsInput {
  const stageIndex = stageIndexForWeek(params.weekIndex);
  const activeMembers = listActiveHumanCoaches(params.snapshot.response.data);
  const byMember = buildCoachDisplayNameMap(params.snapshot.links);
  const byTeam = buildCoachDisplayNameByTeamKey(params.snapshot.links);

  const memberById = new Map(activeMembers.map((m) => [m.user_id, m]));
  const memberByTeam = new Map(activeMembers.map((m) => [m.team_key, m]));
  const discordByMember = new Map<number, string>();
  for (const link of params.snapshot.links) {
    if (link.discordUserId) discordByMember.set(link.memberUserId, link.discordUserId);
  }

  const standingRankByTeam = new Map<number, number>();
  for (const s of params.standings ?? []) {
    if (s.rank >= 1 && s.rank <= 25) standingRankByTeam.set(s.team_key, s.rank);
  }

  const eloByDiscord = new Map<string, number>();
  for (const r of params.eloData?.ratings ?? []) {
    if (r.discordUserId) eloByDiscord.set(r.discordUserId, r.rating);
  }

  const resolveCoach = (side: { user_id: number; team_key: number; user_name?: string }) => {
    if (side.user_name && isDynastySyncAccount({ user_name: side.user_name })) return null;
    const member = memberById.get(side.user_id) ?? memberByTeam.get(side.team_key);
    if (!member) return null;
    return coachDisplayNameForMember(member, byMember, byTeam);
  };

  const resolveElo = (side: { user_id: number; team_key: number }) => {
    const member = memberById.get(side.user_id) ?? memberByTeam.get(side.team_key);
    if (!member) return null;
    const discordId = discordByMember.get(member.user_id);
    return discordId ? (eloByDiscord.get(discordId) ?? null) : null;
  };

  const completedGames: DetectBlitzEventsInput["games"] = params.games
    .filter((g) => g.played)
    .filter(
      (g) =>
        !(g.home.user_name && isDynastySyncAccount({ user_name: g.home.user_name })) &&
        !(g.away.user_name && isDynastySyncAccount({ user_name: g.away.user_name })),
    )
    .map((g) => {
      const homeCoach = resolveCoach(g.home);
      const awayCoach = resolveCoach(g.away);
      const homeRank =
        g.home.rank_at_game && g.home.rank_at_game <= 25
          ? g.home.rank_at_game
          : (standingRankByTeam.get(g.home.team_key) ?? null);
      const awayRank =
        g.away.rank_at_game && g.away.rank_at_game <= 25
          ? g.away.rank_at_game
          : (standingRankByTeam.get(g.away.team_key) ?? null);
      return {
        key: String(g.key),
        homeTeam: g.home.team,
        awayTeam: g.away.team,
        homeScore: g.home.score,
        awayScore: g.away.score,
        homeCoach,
        awayCoach,
        homeRank,
        awayRank,
        homePregameElo: resolveElo(g.home),
        awayPregameElo: resolveElo(g.away),
      };
    });

  const eloSurges: Array<{ coachName: string; teamName: string; ratingChange: number; rankChange: number; newRating: number }> = [];
  const latestDeltaByPlayer = new Map<string, { delta: number; ratingAfter: number }>();
  for (const h of params.eloData?.history ?? []) {
    if (h.season === params.seasonYear) {
      const prev = latestDeltaByPlayer.get(h.playerKey);
      latestDeltaByPlayer.set(h.playerKey, {
        delta: (prev?.delta ?? 0) + (h.ratingAfter - h.ratingBefore),
        ratingAfter: h.ratingAfter,
      });
    }
  }
  for (const member of activeMembers) {
    const discordId = discordByMember.get(member.user_id);
    if (!discordId) continue;
    const entry = latestDeltaByPlayer.get("discord:" + discordId);
    if (!entry) continue;
    eloSurges.push({
      coachName: coachDisplayNameForMember(member, byMember, byTeam),
      teamName: member.team_name,
      ratingChange: entry.delta,
      newRating: entry.ratingAfter,
      rankChange: 0,
    });
  }

  const gradedPicks: Array<{
    gameId: string;
    matchup: string;
    spreadHome: number;
    overUnder: number | null;
    finalScore: string;
    blownCoverBy: number | null;
    totalDiff: number | null;
    coachName?: string | null;
  }> = [];
  for (const p of params.seasonPicks ?? []) {
    if (p.homeScore == null || p.awayScore == null) continue;
    if (p.atsResult !== "loss" && p.ouResult !== "loss") continue;
    const actualMargin = p.homeScore - p.awayScore;
    const blownCoverBy = p.blownCoverBy ?? Math.abs(actualMargin + p.spreadHome);
    const totalDiff = p.overUnder !== null ? Math.abs(p.homeScore + p.awayScore - p.overUnder) : null;
    gradedPicks.push({
      gameId: p.gameId,
      matchup: p.homeTeamName + " vs " + p.awayTeamName,
      spreadHome: p.spreadHome,
      overUnder: p.overUnder,
      finalScore: p.homeScore + " to " + p.awayScore,
      blownCoverBy: p.atsResult === "loss" ? blownCoverBy : null,
      totalDiff: p.ouResult === "loss" ? totalDiff : null,
      coachName: p.homeCoachName ?? p.awayCoachName,
    });
  }

  return {
    seasonYear: params.seasonYear,
    stageIndex,
    weekIndex: params.weekIndex,
    weekLabel: params.weekLabel,
    games: completedGames,
    eloSurges,
    gradedPicks,
  };
}

export async function processBlitzXposts(
  client: Client,
  snapshot: DynastyStatusSnapshot,
): Promise<void> {
  if (!isBlitzXpostsEnabled()) return;
  const leagueId = snapshot.response.league_id;
  const period = snapshot.response.period;
  const weekIndex = Math.max(0, period.id);
  const weekLabel = formatBlitzWeekLabel(weekIndex);
  const dynastyId = getLeagueConfig().dynastyId;

  const [scheduleResp, standingsResp, eloData, seasonPicks] = await Promise.all([
    getDynastyApiClient()
      .listSchedule({ season: period.season }, { timeoutMs: 6_000 })
      .catch(() => undefined),
    getDynastyApiClient()
      .listStandings(undefined, { timeoutMs: 6_000 })
      .catch(() => undefined),
    getEloStore()
      .loadRankings(leagueId)
      .catch(() => undefined),
    getBlitzRoomStore()
      .listSeasonPvpPicks(dynastyId, period.season)
      .catch(() => []),
  ]);

  const detectionInput = buildBlitzXpostDetectionInput({
    seasonYear: period.season,
    weekIndex,
    weekLabel,
    snapshot,
    games: scheduleResp?.data ?? [],
    standings: standingsResp?.data ?? [],
    eloData,
    seasonPicks,
  });

  const events = detectBlitzEvents(detectionInput);

  if (isOrganicPacingEnabled()) {
    const store = getBlitzRoomStore();
    const stageIndex = stageIndexForWeek(weekIndex);
    for (const evt of events) {
      await store.upsertXpostCandidate({
        leagueId,
        seasonYear: period.season,
        stageIndex,
        weekIndex,
        dedupeKey: evt.dedupeKey,
        eventType: evt.eventType,
        eventFacts: evt.facts,
      });
    }
    return;
  }

  // Legacy mode when organic pacing is disabled: deliver immediately on staggered schedule.
  await deliverBlitzXposts(client, {
    leagueId,
    seasonYear: period.season,
    weekIndex,
    events,
  });
}

/**
 * Deliver a single pending Blitz X-post candidate when a scheduled organic drop fires.
 */
export async function deliverOneBlitzXpostDrop(
  client: Client,
  drop: ScheduledDropRow,
  deps?: { store?: BlitzRoomStore },
): Promise<{ posted: boolean; channelId?: string; messageId?: string; reason?: string }> {
  if (!isBlitzXpostsEnabled()) {
    return { posted: false, reason: "disabled" };
  }
  const parsed = parsePeriodKey(drop.periodKey);
  if (!parsed) {
    return { posted: false, reason: "invalid_period_key" };
  }
  const leagueId = parsed.leagueId;
  const store = deps?.store ?? getBlitzRoomStore();
  const stageIndex = stageIndexForWeek(drop.weekIndex);
  const weekLabel = formatBlitzWeekLabel(drop.weekIndex);

  const pending = await store.listPendingXposts(leagueId, drop.seasonYear, stageIndex, drop.weekIndex);
  if (pending.length === 0) {
    return { posted: false, reason: "no_pending_candidate" };
  }

  const [blitzPosted, recordBookPosted] = await Promise.all([
    store.countPostedBlitzXpostsForWeek(leagueId, drop.seasonYear, drop.weekIndex),
    store.countPostedRecordBookAlertsForWeek(leagueId, drop.seasonYear, weekLabel),
  ]);
  const remaining = getRemainingNonRumorXpostSlots({
    weekIndex: drop.weekIndex,
    recordBookPostedCount: recordBookPosted,
    blitzPostedCount: blitzPosted,
  });
  if (remaining <= 0) {
    for (const row of pending) {
      await store.markXpostStatus(row.id, "suppressed_cap");
    }
    return { posted: false, reason: "cap" };
  }

  const channelId = getAnnounceChannelId();
  if (!channelId) return { posted: false, reason: "no_channel" };
  const channel = await fetchSendableTextChannel(client, channelId);
  if (!channel) return { posted: false, reason: "no_channel" };

  const row = pending[0];
  const claimToken = randomUUID();
  const claimed = await store.claimXpost(row.id, claimToken);
  if (!claimed) return { posted: false, reason: "claim_failed" };

  try {
    const recentIds = await store.getRecentCommentaryPersonalityIds(leagueId, 10);
    const personality = routePersonalityForBlitzEvent({
      eventType: row.eventType,
      recentIds,
      usedIds: new Set<string>(),
      seed: row.dedupeKey,
    });
    const copyText = personality.leadPhrases[0] + " Big developments in " + weekLabel + ".";
    const cardInput: CommentaryCardInput = {
      personality,
      headerPill: "CHAOS BLITZ ROOM  ·  MIDWEEK TAKE",
      timestampLabel: formatEtTimestamp(new Date()),
      copyText,
      comparisonLeft: weekLabel,
      comparisonRight: "Chaos Dynasty",
      weekLabel,
    };
    const contentLine = buildBlitzXpostTeaser(personality.displayName);
    let messageId: string;
    try {
      const png = await renderCommentaryCardPng(cardInput);
      const attachment = new AttachmentBuilder(png, {
        name: "chaos-blitz-xpost-" + row.id.slice(0, 8) + ".png",
      });
      const sent = await channel.send({
        content: contentLine,
        files: [attachment],
        allowedMentions: { parse: [] },
        flags: MessageFlags.SuppressEmbeds,
      });
      messageId = sent.id;
    } catch {
      const sent = await channel.send({
        content: contentLine + "\n\n" + buildCommentaryCardFallbackText(cardInput),
        allowedMentions: { parse: [] },
        flags: MessageFlags.SuppressEmbeds,
      });
      messageId = sent.id;
    }

    await store.completeXpost({
      xpostId: row.id,
      claimToken,
      personalityId: personality.id,
      copyText,
      channelId,
      messageId,
    });
    return { posted: true, channelId, messageId };
  } catch (error) {
    await store.releaseXpost(
      row.id,
      claimToken,
      error instanceof Error ? error.message : String(error),
    );
    throw error;
  }
}
