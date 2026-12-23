import type { Message } from "discord.js";
import { logError } from "@/bot/logger";
import { approvedMemoryChannels } from "@/bot/memory";
import { getRecruitingViewData } from "@/bot/recruiting";
import { buildRecruitingComponents } from "@/bot/recruitingButtons";
import type { DynastyMemberLink } from "@/bot/store/dynastyMemberLinks";
import {
  renderRecruitingClassPoster,
  renderRecruitingCommitPoster,
  renderTeamRecruitingBoardPoster,
} from "@/bot/ui/recruitingPoster";
import { mentionTermsFor, messageMentionsName } from "@/lib/grok/roasts";
import {
  formatRecruitingBattles,
  formatRecruitingEvents,
  formatRecruitingSummary,
  formatTeamRecruitingBoard,
  type TeamClassStanding,
} from "@/lib/recruiting/news";

export type RecruitingChatMode =
  | "overview"
  | "team"
  | "commits"
  | "battles"
  | "transfers";

export interface RecruitingChatRequest {
  mode: RecruitingChatMode;
  transfersOnly: boolean;
}

const RECRUITING_INTENT =
  /\b(recruit\w*|commits?|committed|signees?|signing class|decommit\w*|flipp?e?d?|transfer portal|portal)\b/i;

/** Phrases that use "commit" or "flip" in a non-recruiting sense. */
const NON_RECRUITING_USAGE =
  /\b(commit(?:ted)?\s+to\s+(?:a\s+time|playing|the\s+schedule|a\s+game|winning)|git\s+commit|commit\s+message|coin\s+flip|flip\s+a\s+coin|flipped\s+the\s+script)\b/i;

const ASKS_BATTLES = /\b(battles?|head[- ]to[- ]head|competing|fighting\s+for)\b/i;
const ASKS_TRANSFERS = /\b(transfer\s+portal|portal|transfers?)\b/i;
const ASKS_NEW_COMMITS =
  /\b(any\s+new\s+commits?|new\s+commits?|latest\s+commits?|recent\s+commits?|who\s+committed|decommit\w*|flipp?e?d?|commit\s+news|recruiting\s+wire)\b/i;

export function parseRecruitingRequest(text: string): RecruitingChatRequest | undefined {
  if (!RECRUITING_INTENT.test(text)) return undefined;
  if (NON_RECRUITING_USAGE.test(text) && !/\b(recruit\w*|signees?|signing class|decommit\w*|transfer portal|portal)\b/i.test(text)) {
    return undefined;
  }

  const transfersOnly = ASKS_TRANSFERS.test(text);
  if (transfersOnly) {
    return { mode: "transfers", transfersOnly: true };
  }
  if (ASKS_BATTLES.test(text)) {
    return { mode: "battles", transfersOnly: false };
  }
  if (ASKS_NEW_COMMITS.test(text)) {
    return { mode: "commits", transfersOnly: false };
  }
  return { mode: "overview", transfersOnly: false };
}

function containsExactName(text: string, name: string | undefined): boolean {
  if (!name?.trim()) return false;
  const words = (value: string) =>
    ` ${value.toLowerCase().replace(/[^\p{L}\p{N}_-]+/gu, " ").trim()} `;
  return words(text).includes(words(name));
}

function findRequestedStandings(
  message: Message<true>,
  text: string,
  standings: readonly TeamClassStanding[],
  links: readonly DynastyMemberLink[],
): TeamClassStanding[] {
  const discordIds = new Set(message.mentions?.users?.keys?.() ?? []);
  if (/\b(?:my|mine)\b/i.test(text)) {
    discordIds.add(message.author.id);
  }
  const linkedTeams = new Set(
    links
      .filter((link) => discordIds.has(link.discordUserId))
      .map((link) => link.teamKey),
  );

  return standings.filter(
    (team) =>
      linkedTeams.has(team.teamKey) ||
      [team.teamName, ...(mentionTermsFor({ teamName: team.teamName })?.terms ?? [])].some(
        (name) => messageMentionsName(text, name),
      ) ||
      containsExactName(text, team.ownerName),
  );
}

export async function handleRecruitingRequest(
  message: Message<true>,
  text: string,
  links: readonly DynastyMemberLink[],
): Promise<{ content: string } | undefined> {
  const request = parseRecruitingRequest(text);
  if (!request) return undefined;

  const allowedMentions: { parse: []; repliedUser: boolean } = {
    parse: [],
    repliedUser: false,
  };

  if (!approvedMemoryChannels(message.channelId).length) {
    const content = "I can only share recruiting news in an approved memory channel.";
    await message.reply({ content, allowedMentions });
    return { content };
  }

  let view;
  try {
    view = await getRecruitingViewData();
  } catch (error) {
    logError("Failed to load recruiting data for chat request", error);
    const content =
      "I couldn't load recruiting data from the Dynasty API. Please try again; the error was logged.";
    await message.reply({ content, allowedMentions });
    return { content };
  }

  if (!view) {
    const content =
      "Recruiting data isn't available yet. It shows up after the Dynasty's next sync.";
    await message.reply({ content, allowedMentions });
    return { content };
  }

  const { highlights, recentEvents } = view;
  const requestedTeams = findRequestedStandings(
    message,
    text,
    highlights.leagueStandings,
    links,
  );

  if (request.mode === "battles") {
    const content = formatRecruitingBattles(highlights);
    const poster = await renderRecruitingClassPoster(highlights);
    await message.reply({
      content,
      files: [{ attachment: poster.attachment, name: poster.name }],
      components: buildRecruitingComponents(highlights, { activeView: "standings" }),
      allowedMentions,
    });
    return { content };
  }

  if (request.mode === "transfers") {
    if (requestedTeams.length > 0) {
      const team = requestedTeams[0];
      const content = formatTeamRecruitingBoard(highlights, team.teamKey, {
        transfersOnly: true,
      });
      const poster = await renderTeamRecruitingBoardPoster(highlights, team.teamKey);
      await message.reply({
        content,
        files: [{ attachment: poster.attachment, name: poster.name }],
        components: buildRecruitingComponents(highlights, {
          activeView: "team",
          selectedTeamKey: team.teamKey,
        }),
        allowedMentions,
      });
      return { content };
    }

    const portalEvents = recentEvents.filter((event) => event.transfer);
    const content = formatRecruitingEvents(portalEvents, {
      title: `Transfer Portal Activity · ${highlights.periodText}`,
    });
    const poster = await renderRecruitingCommitPoster(highlights, portalEvents);
    await message.reply({
      content,
      files: [{ attachment: poster.attachment, name: poster.name }],
      components: buildRecruitingComponents(highlights, { activeView: "commits" }),
      allowedMentions,
    });
    return { content };
  }

  if (request.mode === "commits" && requestedTeams.length === 0) {
    const content = formatRecruitingEvents(recentEvents, {
      title: `Recent League Commits · ${highlights.periodText}`,
    });
    const poster = await renderRecruitingCommitPoster(highlights, recentEvents);
    await message.reply({
      content,
      files: [{ attachment: poster.attachment, name: poster.name }],
      components: buildRecruitingComponents(highlights, { activeView: "commits" }),
      allowedMentions,
    });
    return { content };
  }

  if (requestedTeams.length > 0) {
    const team = requestedTeams[0];
    const content = formatTeamRecruitingBoard(highlights, team.teamKey);
    const poster = await renderTeamRecruitingBoardPoster(highlights, team.teamKey);
    await message.reply({
      content,
      files: [{ attachment: poster.attachment, name: poster.name }],
      components: buildRecruitingComponents(highlights, {
        activeView: "team",
        selectedTeamKey: team.teamKey,
      }),
      allowedMentions,
    });
    return { content };
  }

  const content = formatRecruitingSummary(highlights);
  const poster = await renderRecruitingClassPoster(highlights);
  await message.reply({
    content,
    files: [{ attachment: poster.attachment, name: poster.name }],
    components: buildRecruitingComponents(highlights, { activeView: "standings" }),
    allowedMentions,
  });
  return { content };
}
