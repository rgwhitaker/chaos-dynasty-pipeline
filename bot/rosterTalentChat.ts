import type { Message } from "discord.js";
import { logError } from "@/bot/logger";
import { approvedMemoryChannels } from "@/bot/memory";
import { getRosterTalentReport, isDynastyNotSyncedError } from "@/bot/rosterTalent";
import type { DynastyMemberLink } from "@/bot/store/dynastyMemberLinks";
import {
  buildTalentReportFile,
  formatLeagueTalent,
  formatPositionTalent,
  formatTeamTalent,
} from "@/bot/ui/rosterTalentMessage";
import { mentionTermsFor, messageMentionsName } from "@/lib/grok/roasts";
import { generateRosterTalentImage } from "@/lib/grok/rosterTalent";
import {
  POSITION_GROUPS,
  rankTeamsAtGroup,
  type PositionGroup,
  type RosterTalentReport,
  type TeamTalent,
} from "@/lib/roster/talent";

export interface RosterTalentRequest {
  groups: PositionGroup[];
  by: "strength" | "depth";
  wantsVisual: boolean;
}

export interface RosterTalentVisual {
  report: RosterTalentReport;
  /** Best first, in the order the text answer ranked them. */
  teams: TeamTalent[];
  subject?: string;
}

const GROUP_PATTERNS: Record<PositionGroup, RegExp> = {
  QB: /\b(?:qbs?|quarter ?backs?)\b/i,
  RB: /\b(?:[rh]bs?|(?:running|half|full) ?backs?|backfields?)\b/i,
  WR: /\b(?:wrs?|(?:wide )?receivers?|wide ?outs?)\b/i,
  TE: /\b(?:tes?|tight ends?)\b/i,
  OL: /\b(?:ol|o[- ]?lines?|offensive (?:lines?|line ?m[ae]n|tackles?|guards?))\b/i,
  DL: /\b(?:dl|d[- ]?lines?|defensive (?:lines?|line ?m[ae]n|tackles?|ends?)|edge(?:s| rushers?)?|pass rush(?:ers?)?)\b/i,
  LB: /\b(?:lbs?|line ?backers?)\b/i,
  DB: /\b(?:[dc]bs?|defensive backs?|corner(?:s|backs?)?|safet(?:y|ies)|secondar(?:y|ies))\b/i,
  ST: /\b(?:special teams|kickers?|punters?)\b/i,
};

const NAMES_ROSTER = /\b(?:rosters?|depth charts?)\b/i;
const NAMES_TALENT = /\b(?:talent(?:ed)?|dev(?:elopment)? traits?|position(?:al)?[ -](?:groups?|strengths?|depth|rankings?)|(?:elite|star|impact) players?)\b/i;
const ASKS_COMPARISON = /\b(?:compar(?:e|es|ed|ing|ison|isons)|break ?downs?|rank(?:s|ed|ing|ings)?|strengths?|strongest|weakest|best(?! way)|better|worst|deepest|depth|thinnest|most|more|analy[sz]e|analysis|stacks? up|how (?:good|strong|deep|talented))\b/i;
const ASKS_POSITION = /\b(?:compar(?:e|ing|ison)|rank(?:ing|ings)?|deepest|depth|thinnest|strongest|weakest|how (?:deep|strong|good)|(?:who|which team)(?:['’]s| is| has|['’]s got)? (?:got )?(?:the )?(?:best|worst))\b/i;
/** Leave score reports, predictions, recruiting, and coach talk to their existing handlers. */
const OTHER_TOPIC = /\b\d{1,3}\s*(?:to|[-\u2013:])\s*\d{1,3}\b|\b(?:predict\w*|odds|bet(?:s|ting)?|point spread|over\/under|who(?:['’]s going to| will|['’]ll)? wins?|(?:of )?all[- ]time|nfl)\b/i;
const NON_ROSTER_SUBJECT = /\b(?:recruit\w*|commits?|decommit\w*|signees?|signing class|transfer portal|portal|coach(?:es|ed|ing)?)\b/i;

/** Detect roster comparisons without a model call, so ordinary chat is unaffected. */
export function parseRosterTalentRequest(text: string): RosterTalentRequest | undefined {
  const namesRoster = NAMES_ROSTER.test(text);
  if (OTHER_TOPIC.test(text) || (!namesRoster && NON_ROSTER_SUBJECT.test(text))) return undefined;
  const groups = POSITION_GROUPS.filter((group) => GROUP_PATTERNS[group].test(text));
  const matches = ((namesRoster || NAMES_TALENT.test(text)) && ASKS_COMPARISON.test(text)) ||
    (groups.length > 0 && ASKS_POSITION.test(text));
  if (!matches) return undefined;
  return {
    groups,
    by: /\b(?:deep|deepest|depth|thinnest)\b/i.test(text) ? "depth" : "strength",
    wantsVisual: /\b(?:images?|visuals?|graphics?|infographics?|pictures?|posters?|illustrat\w+)\b/i.test(text),
  };
}

/** In-game user names are arbitrary, so a prefix like "team" must not match one. */
function containsExactName(text: string, name: string): boolean {
  const words = (value: string) => ` ${value.toLowerCase().replace(/[^\p{L}\p{N}_-]+/gu, " ").trim()} `;
  return name.trim().length > 0 && words(text).includes(words(name));
}

function findRequestedTeams(
  message: Message<true>,
  text: string,
  report: RosterTalentReport,
  links: readonly DynastyMemberLink[],
): TeamTalent[] {
  const discordIds = new Set(message.mentions.users.keys());
  // "Show me" and "can I get" ask for a report, not for the author's own team.
  if (/\b(?:my|mine)\b|\b(?:do|does|am|would) i (?:rank|stack|compare)\b/i.test(text)) discordIds.add(message.author.id);
  const linkedTeams = new Set(links.filter((link) => discordIds.has(link.discordUserId)).map((link) => link.teamKey));
  return report.teams.filter((team) =>
    linkedTeams.has(team.teamKey) ||
    [team.teamName, ...(mentionTermsFor({ teamName: team.teamName })?.terms ?? [])]
      .some((name) => messageMentionsName(text, name)) ||
    containsExactName(text, team.ownerName));
}

/** Answer a roster comparison in the channel where the bot was mentioned. */
export async function handleRosterTalentRequest(
  message: Message<true>,
  text: string,
  links: readonly DynastyMemberLink[],
): Promise<{ content: string; visual?: RosterTalentVisual } | undefined> {
  const request = parseRosterTalentRequest(text);
  if (!request) return undefined;
  const allowedMentions: { parse: []; repliedUser: boolean } = { parse: [], repliedUser: false };
  if (!approvedMemoryChannels(message.channelId).length) {
    const content = "I can only compare rosters in an approved memory channel.";
    await message.reply({ content, allowedMentions });
    return { content };
  }

  let report: RosterTalentReport;
  try {
    report = await getRosterTalentReport();
  } catch (error) {
    if (isDynastyNotSyncedError(error)) {
      const content = "Roster data isn't available yet. The Dynasty hasn't finished its first sync. Try again after the next sync.";
      await message.reply({ content, allowedMentions });
      return { content };
    }
    logError("Failed to load rosters for a talent comparison", error);
    const content = "I couldn't load roster data from the Dynasty API. Please try again; the error was logged.";
    await message.reply({ content, allowedMentions });
    return { content };
  }
  if (!report.teams.length) {
    const content = "The Dynasty API has no user-team rosters to compare yet.";
    await message.reply({ content, allowedMentions });
    return { content };
  }

  const requested = findRequestedTeams(message, text, report, links);
  const teams = requested.length ? requested : report.teams;
  let content = request.groups.length
    ? formatPositionTalent(report, request.groups, request.by, teams)
    : requested.length ? formatTeamTalent(report, requested) : formatLeagueTalent(report);
  const years = text.match(/\b(?:19|20|21)\d{2}\b/g) ?? [];
  if (years.some((year) => Number(year) !== report.season)) {
    content = `I can only compare the latest rosters (${report.season}).\n${content}`;
  }
  await message.reply({
    content,
    files: [buildTalentReportFile(report)],
    allowedMentions,
  });
  if (!request.wantsVisual) return { content };
  const [group] = request.groups;
  return {
    content,
    visual: request.groups.length === 1
      ? { report, teams: rankTeamsAtGroup(teams, group, request.by), subject: `${group} ${request.by}` }
      : { report, teams },
  };
}

/** Best-effort illustration, sent after the text answer because it can take a minute. */
export async function sendRosterTalentVisual(message: Message, visual: RosterTalentVisual): Promise<void> {
  const allowedMentions: { parse: []; repliedUser: boolean } = { parse: [], repliedUser: false };
  try {
    const image = await generateRosterTalentImage(visual.report, visual.teams, visual.subject);
    await message.reply({ files: [{ attachment: image, name: "roster-talent.jpg" }], allowedMentions });
  } catch (error) {
    logError("Failed to create the requested roster talent image", error);
    await message.reply({
      content: "I couldn't create the image, but the comparison above is complete.",
      allowedMentions,
    });
  }
}
