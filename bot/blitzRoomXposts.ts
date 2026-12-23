import { randomUUID } from "node:crypto";
import { AttachmentBuilder, type Client } from "discord.js";
import { fetchSendableTextChannel } from "@/bot/channels";
import { getAnnounceChannelId } from "@/bot/config";
import type { DynastyStatusSnapshot } from "@/bot/dynastyStatus";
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
  getRemainingSharedXpostSlots,
  getSharedWeeklyXpostCap,
  isStaggeredBlitzXpostDue,
  isWithinCooldownOrQuietWindow,
  routePersonalityForBlitzEvent,
  type DetectedBlitzEvent,
} from "@/lib/blitzRoom/xposts";
import { generateBlitzXpostCopy } from "@/lib/grok/blitzScript";

export function isBlitzXpostsEnabled(): boolean {
  return process.env.BLITZ_ROOM_ENABLED === "true" && process.env.BLITZ_XPOSTS_ENABLED !== "false";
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

  let remainingSlots = getRemainingSharedXpostSlots({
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
        slotCount: getSharedWeeklyXpostCap(options.weekIndex),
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

      const contentLine = "**CHAOS BLITZ ROOM** · midweek take";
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
        });
        messageId = sent.id;
      } catch (renderError) {
        logError("Blitz commentary card render failed; using text fallback", renderError);
        const sent = await channel.send({
          content: contentLine + "\n\n" + buildCommentaryCardFallbackText(cardInput),
          allowedMentions: { parse: [] },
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

export async function processBlitzXposts(
  client: Client,
  snapshot: DynastyStatusSnapshot,
): Promise<void> {
  if (!isBlitzXpostsEnabled()) return;
  const leagueId = snapshot.response.league_id;
  const period = snapshot.response.period;
  const weekIndex = Math.max(0, period.id);
  const weekLabel = formatBlitzWeekLabel(weekIndex);

  const events = detectBlitzEvents({
    seasonYear: period.season,
    stageIndex: stageIndexForWeek(weekIndex),
    weekIndex,
    weekLabel,
    games: [],
  });

  // Pending candidates from earlier polls still get their staggered delivery check.
  await deliverBlitzXposts(client, {
    leagueId,
    seasonYear: period.season,
    weekIndex,
    events,
  });
}
