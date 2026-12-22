import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
} from "discord.js";
import type { Guild, MessageMentionOptions } from "discord.js";
import type { MembersResponse } from "cfb27-dynasty";
import { logError, logWarn } from "@/bot/logger";
import type { DynastyStatusSnapshot } from "@/bot/dynastyStatus";
import {
  renderDynastyStatusPoster,
  type DynastyStatusPosterMember,
} from "@/bot/ui/dynastyStatusPoster";

export const DYNASTY_STATUS_PAGE_SIZE = 12;
const BUTTON_PREFIX = "dynasty-status";
const EXCLUDED_MEMBER_NAME = "pc-sync-01";
const POSTER_FILE_NAME = "dynasty-status.png";
const MAX_COMPANION_LENGTH = 1900;

export interface DynastyMembersMessage {
  content: string;
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<ButtonBuilder>[];
  files: AttachmentBuilder[];
  allowedMentions: MessageMentionOptions;
}

function display(value: string | number | boolean, limit = 160): string {
  const text = String(value).replace(/\s+/g, " ").trim();
  return text ? text.slice(0, limit) : "—";
}

function discordTime(value: string, style: "F" | "R"): string {
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp)
    ? `<t:${Math.floor(timestamp / 1000)}:${style}>`
    : display(value);
}

function isExcludedMember(member: MembersResponse["data"][number]): boolean {
  return member.user_name.trim().toLowerCase() === EXCLUDED_MEMBER_NAME;
}

async function resolveDiscordDisplayNames(
  guild: Guild | undefined,
  discordUserIds: string[],
): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  if (!guild) {
    return names;
  }

  const uniqueIds = [...new Set(discordUserIds)];
  const results = await Promise.allSettled(
    uniqueIds.map(async (id) => {
      const member = guild.members.cache.get(id) ?? await guild.members.fetch(id);
      return { id, displayName: member.displayName };
    }),
  );
  for (const [index, result] of results.entries()) {
    if (result.status === "fulfilled") {
      names.set(result.value.id, result.value.displayName);
    } else {
      const id = uniqueIds[index];
      logWarn(`Could not resolve Discord nickname for linked member ${id}; keeping the text mention only.`);
      logError("Discord nickname lookup for the status poster failed", result.reason);
    }
  }
  return names;
}

function toPosterMember(
  member: MembersResponse["data"][number],
  discordUserId: string | undefined,
  discordDisplayNames: Map<string, string>,
): DynastyStatusPosterMember {
  return {
    teamName: member.team_name,
    userName: member.user_name,
    role: member.role,
    online: member.online,
    ready: member.ready_to_advance,
    gameResult: member.game_result,
    opponent: member.opponent,
    recruitingHours: member.recruiting_hours,
    autoPilot: member.auto_pilot,
    discordName: discordUserId ? discordDisplayNames.get(discordUserId) : undefined,
    linked: discordUserId !== undefined,
  };
}

function buildTextCompanion(
  snapshot: DynastyStatusSnapshot,
  members: MembersResponse["data"],
  linkByMemberId: Map<number, string>,
): string {
  const header =
    `**${snapshot.periodDisplayName} · EA League ${snapshot.response.league_id}** · ` +
    `Pulled ${discordTime(snapshot.pulledAt, "F")} · API v${snapshot.response.data_version}`;
  const lines = [header];

  for (const member of members) {
    const discordUserId = linkByMemberId.get(member.user_id);
    const user = discordUserId ? `<@${discordUserId}>` : `${display(member.user_name, 32)} (not linked)`;
    const readiness = member.ready_to_advance ? "Ready" : "Not ready";
    const online = member.online ? "Online" : "Offline";
    const game = member.opponent.trim().toLowerCase() === "bye"
      ? "Bye"
      : `${display(member.game_result, 18)} vs ${display(member.opponent, 24)}`;
    const line = [
      member.ready_to_advance ? "🟢" : "🔴",
      `**${display(member.team_name, 32)}**`,
      user,
      `${readiness} · ${online}`,
      `${display(member.recruiting_hours, 5)} hrs`,
      `Autopilot ${display(member.auto_pilot, 12)}`,
      game,
    ].join(" · ");

    if (lines.join("\n").length + line.length + 1 > MAX_COMPANION_LENGTH) {
      lines.push("Additional roster details are shown in the poster.");
      break;
    }
    lines.push(line);
  }

  return lines.join("\n");
}

export async function buildDynastyMembersMessage(
  snapshot: DynastyStatusSnapshot,
  requestedPage = 0,
  guild?: Guild,
): Promise<DynastyMembersMessage> {
  const { response, links } = snapshot;
  const visibleMembers = response.data.filter((member) => !isExcludedMember(member));
  const sortedMembers = [...visibleMembers].sort(
    (left, right) => Number(right.ready_to_advance) - Number(left.ready_to_advance),
  );
  const pages = Math.max(1, Math.ceil(sortedMembers.length / DYNASTY_STATUS_PAGE_SIZE));
  const page = Math.max(0, Math.min(requestedPage, pages - 1));
  const start = page * DYNASTY_STATUS_PAGE_SIZE;
  const members = sortedMembers.slice(start, start + DYNASTY_STATUS_PAGE_SIZE);
  const linkByMemberId = new Map(
    links.map((link) => [link.memberUserId, link.discordUserId]),
  );
  const pageDiscordIds = members.flatMap((member) => {
    const discordUserId = linkByMemberId.get(member.user_id);
    return discordUserId ? [discordUserId] : [];
  });
  const discordDisplayNames = await resolveDiscordDisplayNames(guild, pageDiscordIds);
  const poster = await renderDynastyStatusPoster({
    leagueId: response.league_id,
    periodDisplayName: snapshot.periodDisplayName,
    season: response.period.season,
    dataVersion: response.data_version,
    pulledAt: snapshot.pulledAt,
    firstSeenAt: response.period.first_seen_at,
    lastSeenAt: response.period.last_seen_at,
    members: members.map((member) =>
      toPosterMember(
        member,
        linkByMemberId.get(member.user_id),
        discordDisplayNames,
      ),
    ),
  });
  const altText =
    `Dynasty member status, ${snapshot.periodDisplayName}, ${members.length} members. ` +
    `API snapshot fetched ${snapshot.pulledAt}.`;
  const attachment = new AttachmentBuilder(poster, {
    name: POSTER_FILE_NAME,
    description: altText.slice(0, 1024),
  });
  const embed = new EmbedBuilder()
    .setAuthor({ name: "DYNASTY · MEMBER STATUS" })
    .setImage(`attachment://${POSTER_FILE_NAME}`)
    .setColor(0x171e26)
    .setFooter({ text: `PAGE ${page + 1} / ${pages} · LIVE DYNASTY API DATA` });

  const controls: ButtonBuilder[] = [];
  if (pages > 1) {
    controls.push(
      new ButtonBuilder()
        .setCustomId(`${BUTTON_PREFIX}:page:${page - 1}`)
        .setLabel("Previous")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(page === 0),
      new ButtonBuilder()
        .setCustomId(`${BUTTON_PREFIX}:page:${page + 1}`)
        .setLabel("Next")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(page === pages - 1),
    );
  }
  controls.push(
    new ButtonBuilder()
      .setCustomId(`${BUTTON_PREFIX}:refresh:${page}`)
      .setLabel("Refresh")
      .setStyle(ButtonStyle.Primary),
  );

  return {
    content: buildTextCompanion(snapshot, members, linkByMemberId),
    embeds: [embed],
    components: [new ActionRowBuilder<ButtonBuilder>().addComponents(...controls)],
    files: [attachment],
    allowedMentions: { parse: [] },
  };
}

export function getDynastyStatusPageFromCustomId(customId: string): number | undefined {
  const match = customId.match(/^dynasty-status:(?:page|refresh):(\d+)$/);
  if (!match) {
    return undefined;
  }
  const page = Number(match[1]);
  return Number.isSafeInteger(page) ? page : undefined;
}
