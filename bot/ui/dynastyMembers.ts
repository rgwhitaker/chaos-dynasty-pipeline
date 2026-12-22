import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
} from "discord.js";
import type { GuildEmoji } from "discord.js";
import type { MessageMentionOptions } from "discord.js";
import type { MembersResponse } from "cfb27-dynasty";
import type { DynastyStatusSnapshot } from "@/bot/dynastyStatus";

export const DYNASTY_STATUS_PAGE_SIZE = 12;
const BUTTON_PREFIX = "dynasty-status";
const EXCLUDED_MEMBER_NAME = "pc-sync-01";
const EMPTY_INLINE_FIELD = "\u200b";

export interface DynastyMembersMessage {
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<ButtonBuilder>[];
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

function normalizeEmojiAlias(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function createTeamEmojiResolver(
  members: MembersResponse["data"],
  guildEmojis: Iterable<Pick<GuildEmoji, "name" | "toString">>,
): (teamName: string) => string | undefined {
  const emojis = [...guildEmojis].map((emoji) => ({
    alias: normalizeEmojiAlias(emoji.name),
    mention: emoji.toString(),
  }));
  const uniqueTeamsByToken = new Map<string, Set<string>>();

  for (const member of members) {
    const teamName = normalizeEmojiAlias(member.team_name);
    for (const token of member.team_name
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((part) => part.length >= 3)) {
      const teams = uniqueTeamsByToken.get(token) ?? new Set<string>();
      teams.add(teamName);
      uniqueTeamsByToken.set(token, teams);
    }
  }

  return (teamName) => {
    const normalizedName = normalizeEmojiAlias(teamName);
    const exactMatch = emojis.find((emoji) => emoji.alias === normalizedName);
    if (exactMatch) {
      return exactMatch.mention;
    }

    const tokens = teamName.toLowerCase().split(/[^a-z0-9]+/).filter((part) => part.length >= 3);
    const matches = emojis.filter(
      (emoji) =>
        tokens.includes(emoji.alias) &&
        uniqueTeamsByToken.get(emoji.alias)?.size === 1,
    );
    return matches.length === 1 ? matches[0].mention : undefined;
  };
}

function formatMember(
  member: MembersResponse["data"][number],
  discordUserId?: string,
  teamEmoji?: string,
): { name: string; value: string } {
  const emoji = teamEmoji ? `${teamEmoji} ` : "";
  const name = `${emoji}${display(member.team_name, 100)} · ${display(member.user_name, 100)}`;
  const online = member.online ? "🟢 Online" : "⚫ Offline";
  const ready = member.ready_to_advance ? "🟢 Ready" : "🔴 Not ready";
  const discord = discordUserId ? `<@${discordUserId}>` : "Not linked";
  const value = [
    `**${display(member.role)}**`,
    `${online}  ·  ${ready} to advance`,
    `🎮 **Game:** ${display(member.game_result)}  ·  **Opponent:** ${display(member.opponent)}`,
    `📊 **Recruiting:** ${member.recruiting_hours} hrs  ·  **Autopilot:** ${display(member.auto_pilot)}`,
    `🔗 **Discord:** ${discord}`,
  ].join("\n");
  return { name: name.slice(0, 256), value: value.slice(0, 1024) };
}

function isExcludedMember(member: MembersResponse["data"][number]): boolean {
  return member.user_name.trim().toLowerCase() === EXCLUDED_MEMBER_NAME;
}

export function buildDynastyMembersMessage(
  snapshot: DynastyStatusSnapshot,
  requestedPage = 0,
  guildEmojis: Iterable<Pick<GuildEmoji, "name" | "toString">> = [],
): DynastyMembersMessage {
  const { response, links } = snapshot;
  const visibleMembers = response.data.filter((member) => !isExcludedMember(member));
  const sortedMembers = [...visibleMembers].sort(
    (left, right) => Number(right.ready_to_advance) - Number(left.ready_to_advance),
  );
  const resolveTeamEmoji = createTeamEmojiResolver(sortedMembers, guildEmojis);
  const pages = Math.max(1, Math.ceil(sortedMembers.length / DYNASTY_STATUS_PAGE_SIZE));
  const page = Math.max(0, Math.min(requestedPage, pages - 1));
  const start = page * DYNASTY_STATUS_PAGE_SIZE;
  const members = sortedMembers.slice(start, start + DYNASTY_STATUS_PAGE_SIZE);
  const periodDisplayName = snapshot.periodDisplayName;
  const linkByMemberId = new Map(
    links.map((link) => [link.memberUserId, link.discordUserId]),
  );
  const description = [
    `🏟 **EA League \`${response.league_id}\`** · **Season ${response.period.season}** · ` +
      `**Period #${response.period.id}** · **${sortedMembers.length} members**`,
    `📡 **Snapshot pulled** ${discordTime(snapshot.pulledAt, "F")} ` +
      `(${discordTime(snapshot.pulledAt, "R")}) · **API v${response.data_version}**`,
    `🗓 **${display(periodDisplayName)}** · Period observed ` +
      `${discordTime(response.period.first_seen_at, "F")} → ${discordTime(response.period.last_seen_at, "F")}`,
  ].join("\n");

  const embed = new EmbedBuilder()
    .setAuthor({ name: "DYNASTY · MEMBER STATUS" })
    .setTitle(display(periodDisplayName, 180))
    .setDescription(description)
    .setColor(0x2563eb)
    .setFooter({ text: `PAGE ${page + 1} / ${pages} · LIVE DYNASTY API DATA` });

  if (members.length === 0) {
    embed.addFields({ name: "Members", value: "_No members were returned for this period._" });
  } else {
    const fields = members.flatMap((member, index) => {
      const field = {
        ...formatMember(
          member,
          linkByMemberId.get(member.user_id),
          resolveTeamEmoji(member.team_name),
        ),
        inline: true,
      };
      if (index % 2 === 1 && index < members.length - 1) {
        return [field, { name: EMPTY_INLINE_FIELD, value: EMPTY_INLINE_FIELD, inline: true }];
      }
      return [field];
    });
    embed.addFields(...fields);
  }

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
    embeds: [embed],
    components: [new ActionRowBuilder<ButtonBuilder>().addComponents(...controls)],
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
