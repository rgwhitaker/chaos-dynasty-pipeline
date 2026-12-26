import type { Message } from "discord.js";
import { getDynastyStatusSnapshot } from "@/bot/dynastyStatus";
import { logError } from "@/bot/logger";
import { approvedMemoryChannels } from "@/bot/memory";
import { siteUrl } from "@/lib/website/siteLinks";
import { getNewsletterEditionStore } from "@/bot/store/newsletterEditionStore";

const NEWSLETTER_INTENT_REGEX =
  /\b(daily drive|newsletter|weekly (recap|paper|newsletter)|the paper|last week'?s paper|previous edition)\b/i;

const PREVIOUS_INTENT_REGEX =
  /\b(previous|last week'?s paper|earlier edition)\b/i;

const RECRUITING_KEYWORD_REGEX =
  /\b(recruit(?:ing|s)?|commit(?:s|ment|ments)?|transfer portal|portal|signee|class rank)\b/i;

const EXPLICIT_NEWSLETTER_REGEX = /\b(daily drive|newsletter)\b/i;

export function parseNewsletterRequest(text: string): { previous: boolean } | undefined {
  const clean = text.trim();
  if (!clean) return undefined;

  // Wave 2A owns recruiting requests unless the user explicitly asks for Daily Drive / newsletter.
  if (RECRUITING_KEYWORD_REGEX.test(clean) && !EXPLICIT_NEWSLETTER_REGEX.test(clean)) {
    return undefined;
  }

  if (!NEWSLETTER_INTENT_REGEX.test(clean)) {
    return undefined;
  }

  return { previous: PREVIOUS_INTENT_REGEX.test(clean) };
}

export async function handleNewsletterRequest(
  message: Message<true>,
  text: string,
  leagueIdHint?: number,
): Promise<boolean> {
  const request = parseNewsletterRequest(text);
  if (!request) return false;

  if (approvedMemoryChannels(message.channelId).length === 0) {
    await message.reply({
      content: "I can only share The Daily Drive in an approved memory channel.",
      allowedMentions: { parse: [], repliedUser: false },
    });
    return true;
  }

  try {
    let leagueId = leagueIdHint;
    if (leagueId === undefined) {
      const snapshot = await getDynastyStatusSnapshot({ cacheMaxAgeMs: 60_000 }).catch(() => undefined);
      leagueId = snapshot?.response.league_id;
    }

    const store = getNewsletterEditionStore();
    const latest = leagueId !== undefined ? await store.getLatestPublished(leagueId) : undefined;
    if (!latest) {
      await message.reply({
        content:
          "No Daily Drive edition has been published yet. The first one posts automatically after the first completed week.",
        allowedMentions: { parse: [], repliedUser: false },
      });
      return true;
    }

    const edition = request.previous
      ? await store.getPreviousPublished(latest.leagueId, {
          leagueId: latest.leagueId,
          season: latest.season,
          periodId: latest.periodId,
        })
      : latest;

    if (!edition) {
      await message.reply({
        content: "This is the first Daily Drive edition.",
        allowedMentions: { parse: [], repliedUser: false },
      });
      return true;
    }

    if (!edition.packet || !edition.editorial || !edition.sections) {
      await message.reply({
        content: "That edition isn't available anymore.",
        allowedMentions: { parse: [], repliedUser: false },
      });
      return true;
    }

    const headline = edition.headline?.trim() || edition.editorial?.headline?.trim() || edition.periodText;
    await message.reply({
      content: `📰 **The Daily Drive**: **${headline}**
🔗 [Read the full edition on the website](${siteUrl(`/newsletter/${edition.season}/${edition.periodId}`)})`,
      allowedMentions: { parse: [], repliedUser: false },
    });
    return true;
  } catch (error) {
    logError("Failed to handle Daily Drive mention request", error);
    await message.reply({
      content: "Couldn't load The Daily Drive right now. Please try again shortly.",
      allowedMentions: { parse: [], repliedUser: false },
    });
    return true;
  }
}
