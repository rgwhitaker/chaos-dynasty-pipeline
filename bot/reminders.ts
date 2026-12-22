import type { Client } from "discord.js";
import { fetchSendableTextChannel } from "@/bot/channels";
import { getReminderChannelId } from "@/bot/config";
import { logBot, logError, logWarn } from "@/bot/logger";
import { approvedMemoryChannels, formatSharedMemories, loadSharedMemories, withMemoryLock } from "@/bot/memory";
import { summarizePvpScores } from "@/bot/pvpLedger";
import { loadAllPvpScores } from "@/bot/pvpScores";
import { loadCoachSeasons } from "@/bot/coachHistory";
import { getReadyStore } from "@/bot/store/readyStore";
import { getRoastStore } from "@/bot/store/roastStore";
import { buildReminderReadyButtonRow, formatDeadline } from "@/bot/ui/readyMessage";
import {
  generateRoasts,
  mentionTermsFor,
  messageMentionsName,
  type RoastChatMessage,
  type RoastTarget,
} from "@/lib/grok/roasts";
import { MS_PER_HOUR } from "@/bot/time";
import type { ReadySummaryEntry } from "@/lib/types";

/** Discord's hard limit on message content length. */
const DISCORD_MESSAGE_LIMIT = 2000;
/** Give up on Grok after this long so a slow API never stalls the reminder. */
const ROAST_TIMEOUT_MS = 30_000;
/** How far back to look for chat messages to feed into the roasts. */
const ROAST_CHAT_LOOKBACK_DAYS = 14;
const ROAST_CHAT_LIMIT = 25;
/** Recent messages scanned for name mentions (not just tags). */
const ROAST_CHAT_SCAN_LIMIT = 500;
const ROAST_WINDOW_MS = 12 * MS_PER_HOUR;

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Bump the roast-window reminder count for every not-ready team, then rank each
 * one against the whole league (`entries` = every team in the dynasty).
 */
async function buildRoastTargets(
  notReady: ReadySummaryEntry[],
  entries: ReadySummaryEntry[],
): Promise<RoastTarget[]> {
  const store = getRoastStore();
  await store.incrementReminderCounts(notReady.map((entry) => entry.team.id));
  const stats = await store.listReminderStats();

  const counts = new Map(stats.map((stat) => [stat.teamId, stat.reminderCount]));
  const leagueCounts = entries.map((entry) => counts.get(entry.team.id) ?? 0);
  const totalReminders = leagueCounts.reduce((sum, count) => sum + count, 0);
  const others = Math.max(entries.length - 1, 1);

  return notReady.map((entry) => {
    const reminderCount = counts.get(entry.team.id) ?? 0;
    const remindedLess = leagueCounts.filter((count) => count < reminderCount).length;
    return {
      userId: entry.team.userId!,
      teamName: entry.team.name,
      abbreviation: entry.team.abbreviation,
      reminderCount,
      relativeRank: (remindedLess / others) * 100,
      totalReminders,
    };
  });
}

/**
 * Recent chat for the targets: messages authored by or tagging them, plus
 * messages that name them without a tag (e.g. "kev"). Best-effort.
 */
async function loadRoastChat(targets: RoastTarget[], guildId: string, channelId: string): Promise<RoastChatMessage[]> {
  try {
    const channelIds = approvedMemoryChannels(channelId);
    if (!channelIds.length) return [];
    const since = new Date(
      Date.now() - ROAST_CHAT_LOOKBACK_DAYS * 24 * 60 * 60 * 1000,
    ).toISOString();
    const store = getRoastStore();
    const tagged = await store.listRecentMessages({
      userIds: targets.map((target) => target.userId),
      since,
      limit: ROAST_CHAT_LIMIT,
      guildId,
      channelIds,
    });

    const taggedIds = new Set(tagged.map((message) => message.id));
    const owners = targets
      .map((target) => mentionTermsFor(target))
      .filter((entry): entry is { owner: string; terms: string[] } => Boolean(entry));
    const named: RoastChatMessage[] = [];
    if (owners.length > 0) {
      const scanned = await store.listMessagesSince(since, ROAST_CHAT_SCAN_LIMIT, guildId, channelIds);
      for (const message of scanned) {
        if (taggedIds.has(message.id)) {
          continue;
        }
        const about = owners
          .filter((entry) => entry.terms.some((term) => messageMentionsName(message.content, term)))
          .map((entry) => entry.owner);
        if (about.length > 0) {
          named.push({ ...message, about });
        }
      }
    }

    return [...tagged, ...named]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, ROAST_CHAT_LIMIT)
      .reverse();
  } catch (error) {
    logWarn(`Could not load recent chat for reminder roasts: ${String(error)}`);
    return [];
  }
}

/**
 * Generate roasts for the not-ready owners. Returns an empty map on any failure
 * so the caller falls back to the plain reminder.
 */
async function generateReminderRoasts(
  notReady: ReadySummaryEntry[],
  entries: ReadySummaryEntry[],
  channelId: string,
  guildId?: string,
  deadline?: string,
): Promise<Map<string, string>> {
  try {
    const deadlineMs = deadline ? Date.parse(deadline) : Number.NaN;
    const timeUntilDeadline = deadlineMs - Date.now();
    if (!(timeUntilDeadline > 0 && timeUntilDeadline <= ROAST_WINDOW_MS)) {
      return new Map();
    }

    const targets = await buildRoastTargets(notReady, entries);
    const recentMessages = guildId ? await loadRoastChat(targets, guildId, channelId) : [];
    const memories = guildId
      ? await loadSharedMemories(
          guildId,
          channelId,
          targets.map((target) => target.teamName).join(" "),
          targets.map((target) => target.userId),
        )
      : [];
    const scores = guildId ? await loadAllPvpScores(guildId, channelId) : [];
    const coachSeasons = guildId ? await loadCoachSeasons(guildId, channelId) : [];
    const roasts = await withTimeout(
      generateRoasts(targets, {
        leagueSize: entries.length,
        recentMessages,
        sharedMemory: formatSharedMemories(memories),
        recentRoasts: memories.filter((memory) => memory.kind === "roast").map((memory) => memory.botText),
        reportedScores: scores.length ? JSON.stringify({ results: scores, totals: summarizePvpScores(scores) }) : "",
        coachHistory: coachSeasons.sort((a, b) => b.year - a.year)
          .map(({ year, assignments }) => JSON.stringify({ year, assignments })).join("\n"),
      }),
      ROAST_TIMEOUT_MS,
      "Roast generation",
    );

    if (roasts.size === 0) {
      logWarn("Grok returned no usable reminder roasts; posting the plain reminder.");
    } else {
      logBot(`Generated ${roasts.size}/${targets.length} reminder roast(s).`);
    }
    return roasts;
  } catch (error) {
    logError("Failed to generate reminder roasts; posting the plain reminder", error);
    return new Map();
  }
}

/**
 * Append roast lines under the plain reminder, dropping any that would push the
 * message past Discord's length limit.
 */
function appendRoasts(
  content: string,
  notReady: ReadySummaryEntry[],
  roasts: Map<string, string>,
): { content: string; roastedUserIds: string[] } {
  let result = `${content}\n\n🔥 **Roast corner**`;
  const roastedUserIds: string[] = [];

  for (const entry of notReady) {
    const roast = roasts.get(entry.team.userId!);
    if (!roast) {
      continue;
    }
    const line = `\n• <@${entry.team.userId}> — ${roast}`;
    if (result.length + line.length > DISCORD_MESSAGE_LIMIT) {
      break;
    }
    result += line;
    roastedUserIds.push(entry.team.userId!);
  }

  return { content: roastedUserIds.length ? result : content, roastedUserIds };
}

/**
 * Post a single reminder to the configured reminder channel mentioning every
 * team that is still **not ready** for the current week, along with the week
 * name and deadline. During the final 12 hours before the deadline, Grok can add
 * a unique NSFW roast for each not-ready owner (seeded with how often they've
 * been reminded relative to the league); any roast failure falls back to the
 * plain reminder.
 *
 * Only not-ready teams that are linked to a Discord user are mentioned, and the
 * reminder is skipped entirely when everyone is ready — so it never spams a
 * channel with an empty or all-clear ping. Best-effort: it never throws and
 * returns the number of teams that were reminded (0 when skipped).
 */
export async function sendNotReadyReminder(client: Client): Promise<number> {
  return withMemoryLock(() => sendNotReadyReminderLocked(client));
}

async function sendNotReadyReminderLocked(client: Client): Promise<number> {
  const channelId = getReminderChannelId();
  if (!channelId) {
    logWarn(
      "REMINDER_CHANNEL_ID, ANNOUNCE_CHANNEL_ID, and STATUS_CHANNEL_ID are all unset; skipping the recurring not-ready reminder.",
    );
    return 0;
  }

  try {
    const store = getReadyStore();
    const summary = await store.getReadySummary();

    // Only remind teams that are both not ready and linked to a user we can ping.
    const notReady = summary.entries.filter(
      (entry) => entry.status !== "READY" && entry.team.userId &&
        (!summary.isGameWeek || entry.gameAssignment !== "BYE"),
    );

    if (notReady.length === 0) {
      // Everyone (who can be pinged) is ready — do not spam the channel.
      logBot("Recurring reminder skipped: no not-ready teams to remind.");
      return 0;
    }

    const channel = await fetchSendableTextChannel(client, channelId);
    if (!channel) {
      logWarn(
        `Reminder channel (${channelId}) is not a text channel the bot can post to.`,
      );
      return 0;
    }

    const mentions = notReady.map((entry) => `<@${entry.team.userId}>`).join(" ");
    const deadline = formatDeadline(summary.deadline);
    const deadlineLine = deadline
      ? `🗓️ Deadline: ${deadline}`
      : "🗓️ No deadline is currently set.";

    const content =
      `⏰ **Reminder — ${summary.weekName}** is waiting on ${notReady.length} team(s).\n` +
      `${mentions}\n` +
      `${deadlineLine}\n` +
      "Press **Mark Ready** below when you're done.";

    // Only ping the not-ready owners we explicitly listed.
    const allowedMentions = { users: notReady.map((entry) => entry.team.userId!) };
    const components = [await buildReminderReadyButtonRow(summary)];

    const guildId = "guildId" in channel ? channel.guildId ?? undefined : undefined;
    const roasts = await generateReminderRoasts(
      notReady,
      summary.entries,
      channelId,
      guildId,
      summary.deadline,
    );
    const roasted = appendRoasts(content, notReady, roasts);
    let sent;
    let postedRoasts = roasted.roastedUserIds;

    try {
      sent = await channel.send({ content: roasted.content, allowedMentions, components });
    } catch (error) {
      if (roasted.content === content) {
        throw error;
      }
      logError("Failed to send roasted reminder; retrying with the plain reminder", error);
      sent = await channel.send({ content, allowedMentions, components });
      postedRoasts = [];
    }

    if (guildId && approvedMemoryChannels(channelId).length) {
      for (const userId of postedRoasts) {
        try {
          await getRoastStore().saveMemory({
            id: `roast:${sent.id}:${userId}`,
            guildId,
            channelId,
            userId,
            kind: "roast",
            botText: roasts.get(userId)!,
            createdAt: sent.createdAt.toISOString(),
          });
        } catch (error) {
          logError(`Failed to save posted roast memory for ${userId}`, error);
        }
      }
    }

    logBot(`Sent recurring reminder to ${notReady.length} not-ready team(s).`);
    return notReady.length;
  } catch (error) {
    logError("Failed to send the recurring not-ready reminder", error);
    return 0;
  }
}
