import type { Client } from "discord.js";
import { fetchSendableTextChannel } from "@/bot/channels";
import { getReminderChannelId } from "@/bot/config";
import { logBot, logError, logWarn } from "@/bot/logger";
import { withMemoryLock } from "@/bot/memory";
import { getReadyStore } from "@/bot/store/readyStore";
import { buildReminderReadyButtonRow, formatDeadline } from "@/bot/ui/readyMessage";
import { generateRoasts } from "@/lib/grok/roasts";
import { MS_PER_HOUR } from "@/bot/time";

/** Discord's hard limit on message content length. */
const DISCORD_MESSAGE_LIMIT = 2000;
/** Give up on Grok after this long so a slow API never stalls the reminder. */
const ROAST_TIMEOUT_MS = 30_000;
const ROAST_WINDOW_MS = 12 * MS_PER_HOUR;
const MAX_RECENT_ROASTS = 30;
const recentRoasts: string[] = [];

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Generate generic reminder lines. Returns an empty list on any failure
 * so the caller falls back to the plain reminder.
 */
async function generateReminderRoasts(
  count: number,
  deadline?: string,
): Promise<string[]> {
  try {
    const deadlineMs = deadline ? Date.parse(deadline) : Number.NaN;
    const timeUntilDeadline = deadlineMs - Date.now();
    if (!(timeUntilDeadline > 0 && timeUntilDeadline <= ROAST_WINDOW_MS)) {
      return [];
    }
    const roasts = await withTimeout(
      generateRoasts(count, [...recentRoasts]),
      ROAST_TIMEOUT_MS,
      "Roast generation",
    );

    if (roasts.length === 0) {
      logWarn("Grok returned no usable reminder roasts; posting the plain reminder.");
    } else {
      logBot(`Generated ${roasts.length}/${count} generic reminder roast(s).`);
    }
    return roasts;
  } catch (error) {
    logError("Failed to generate reminder roasts; posting the plain reminder", error);
    return [];
  }
}

/**
 * Append roast lines under the plain reminder, dropping any that would push the
 * message past Discord's length limit.
 */
function appendRoasts(
  content: string,
  roasts: string[],
): { content: string; postedRoasts: string[] } {
  let result = `${content}\n\n🔥 **Roast corner**`;
  const postedRoasts: string[] = [];
  for (const roast of roasts) {
    const line = `\n• ${roast}`;
    if (result.length + line.length > DISCORD_MESSAGE_LIMIT) {
      break;
    }
    result += line;
    postedRoasts.push(roast);
  }
  return { content: postedRoasts.length ? result : content, postedRoasts };
}

/**
 * Post a single reminder to the configured reminder channel mentioning every
 * team that is still **not ready** for the current week, along with the week
 * name and deadline. During the final 12 hours before the deadline, Grok can add
 * generic roasts without personal context or reminder counts; any roast failure
 * falls back to the plain reminder.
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
      (entry) => entry.status !== "READY" && entry.team.userId,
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

    const roasts = await generateReminderRoasts(notReady.length, summary.deadline);
    const roasted = appendRoasts(content, roasts);
    let postedRoasts = roasted.postedRoasts;

    try {
      await channel.send({ content: roasted.content, allowedMentions, components });
    } catch (error) {
      if (roasted.content === content) {
        throw error;
      }
      logError("Failed to send roasted reminder; retrying with the plain reminder", error);
      await channel.send({ content, allowedMentions, components });
      postedRoasts = [];
    }
    recentRoasts.push(...postedRoasts);
    if (recentRoasts.length > MAX_RECENT_ROASTS) recentRoasts.splice(0, recentRoasts.length - MAX_RECENT_ROASTS);

    logBot(`Sent recurring reminder to ${notReady.length} not-ready team(s).`);
    return notReady.length;
  } catch (error) {
    logError("Failed to send the recurring not-ready reminder", error);
    return 0;
  }
}
