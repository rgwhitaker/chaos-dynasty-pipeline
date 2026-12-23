import { SlashCommandBuilder } from "discord.js";
import type { AutocompleteInteraction, ChatInputCommandInteraction } from "discord.js";
import type { BotCommand } from "@/bot/commands/types";
import { parseCoachName } from "@/bot/coachRegistration";
import { getDynastyMembersResponse } from "@/bot/dynastyStatus";
import { registerEloCoach } from "@/bot/elo";
import { getLeagueConfig } from "@/bot/config";
import { isCommissioner } from "@/bot/permissions";
import { logError } from "@/bot/logger";
import { updateStatusDashboard } from "@/bot/statusDashboard";
import { getDynastyMemberLinkStore } from "@/bot/store/dynastyMemberLinks";
import {
  MAX_DISPLAY_NAME_LENGTH,
  normalizeDisplayName,
} from "@/lib/dynasty/coachName";

const MAX_AUTOCOMPLETE_RESULTS = 25;
/** The Dynasty sync account is not a human member, so it can't be registered. */
const SYNC_ACCOUNT = "pc-sync-01";

function isSyncAccount(member: { user_name: string }): boolean {
  return member.user_name.trim().toLowerCase() === SYNC_ACCOUNT;
}

export const registerCommand: BotCommand = {
  data: new SlashCommandBuilder()
    .setName("register")
    .setDescription("Link a Discord user to a Dynasty member (commissioners only).")
    .addUserOption((option) =>
      option
        .setName("user")
        .setDescription("The Discord user to link.")
        .setRequired(true),
    )
    .addStringOption((option) =>
      option
        .setName("member")
        .setDescription("The Dynasty member to link. Start typing to search.")
        .setRequired(true)
        .setAutocomplete(true),
    )
    .addStringOption((option) =>
      option
        .setName("coach_name")
        .setDescription("Their in-game coach name. Leave blank to have them confirm it later.")
        .setRequired(false),
    )
    .addBooleanOption((option) =>
      option
        .setName("transfer_history")
        .setDescription("Move this member's past Elo results to this user, to fix an earlier wrong link.")
        .setRequired(false),
    )
    .addStringOption((option) =>
      option
        .setName("display_name")
        .setDescription("Preferred name shown on cards, newsletters, and recaps (e.g., Rob). Use '-' to clear.")
        .setMaxLength(MAX_DISPLAY_NAME_LENGTH)
        .setRequired(false),
    ),

  async execute(interaction: ChatInputCommandInteraction) {
    if (!isCommissioner(interaction, getLeagueConfig())) {
      await interaction.reply({
        content: "Only commissioners can register Dynasty members.",
        ephemeral: true,
      });
      return;
    }

    const targetUser = interaction.options.getUser("user", true);
    const memberUserId = Number(interaction.options.getString("member", true));
    if (!Number.isSafeInteger(memberUserId) || memberUserId <= 0) {
      await interaction.reply({
        content: "Choose a Dynasty member from the autocomplete list.",
        ephemeral: true,
      });
      return;
    }

    const coachNameInput = interaction.options.getString("coach_name");
    const coachName = coachNameInput ? parseCoachName(coachNameInput) : undefined;
    if (coachNameInput && !coachName) {
      await interaction.reply({
        content: "That coach name isn't valid. Use up to 40 letters, numbers, and basic punctuation.",
        ephemeral: true,
      });
      return;
    }

    const rawDisplayName = interaction.options.getString("display_name");
    let displayName: string | null | undefined;
    if (rawDisplayName !== null) {
      if (rawDisplayName.trim() === "-") {
        displayName = null;
      } else {
        const cleaned = normalizeDisplayName(rawDisplayName);
        if (!cleaned) {
          await interaction.reply({
            content: "That display name isn't valid. Use 1–32 characters without @, < or >.",
            ephemeral: true,
          });
          return;
        }
        displayName = cleaned;
      }
    }

    await interaction.deferReply({ ephemeral: true });

    try {
      const response = await getDynastyMembersResponse();
      const member = response.data.find((candidate) => candidate.user_id === memberUserId);
      if (member && isSyncAccount(member)) {
        await interaction.editReply({
          content: `**${member.user_name}** is the Dynasty sync account, not a league member, so it can't be registered.`,
        });
        return;
      }

      if (!member) {
        await interaction.editReply({
          content: "That member is no longer in the latest Dynasty data. Run `/register` again and choose a current member.",
        });
        return;
      }

      const store = getDynastyMemberLinkStore();
      const previous = await store.findByMember(response.league_id, member.user_id);
      await store.link({
        discordUserId: targetUser.id,
        leagueId: response.league_id,
        memberUserId: member.user_id,
        teamKey: member.team_key,
        ...(displayName !== undefined ? { displayName } : {}),
      });
      await updateStatusDashboard(interaction.client);

      let coachNote: string;
      try {
        const { result, coach } = await registerEloCoach({
          leagueId: response.league_id,
          discordUserId: targetUser.id,
          coachName,
          confirm: coachName !== undefined,
          members: response.data,
          ...(interaction.options.getBoolean("transfer_history")
            ? { transferFromMemberId: member.user_id } : {}),
        });
        coachNote = result === "taken"
          ? "That coach name belongs to another registered member, so it was not saved."
          : coach?.confirmed
            ? `In-game coach name: **${coach.coachName}**.`
            : `Coach name assumed to be **${coach?.coachName ?? member.user_name}**. ` +
              "They can mention me with `my coach name is …` or `confirm my coach name`.";
      } catch (error) {
        logError("Failed to update the Elo coach mapping", error);
        coachNote = "The link was saved, but the coach name could not be updated. Run `/register` again shortly.";
      }

      let displayNote = "";
      if (typeof displayName === "string") {
        displayNote = `\nShown as **${displayName}** on cards, newsletters, and recaps.`;
      } else if (displayName === null) {
        displayNote = `\nPreferred display name cleared; shown as **${member.user_name}** (in-game name).`;
      } else {
        const saved = await store.findByMember(response.league_id, member.user_id);
        if (saved?.displayName) {
          displayNote = `\nShown as **${saved.displayName}**.`;
        }
      }

      const moved = previous && previous.discordUserId !== targetUser.id
        ? ` (previously linked to <@${previous.discordUserId}>)`
        : "";
      await interaction.editReply({
        content:
          `Linked ${targetUser} to **${member.team_name} — ${member.user_name}** ` +
          `(member ID ${member.user_id}).${moved}\n${coachNote}${displayNote}`,
        allowedMentions: { parse: [] },
      });
    } catch (error) {
      logError("Failed to register Discord user to Dynasty member", error);
      await interaction.editReply({
        content: "Sorry, I couldn't complete the registration right now. Please try again shortly.",
      });
    }
  },

  async autocomplete(interaction: AutocompleteInteraction) {
    const focused = interaction.options.getFocused(true);
    if (focused.name !== "member") {
      await interaction.respond([]);
      return;
    }

    try {
      const response = await getDynastyMembersResponse({
        cacheMaxAgeMs: 30_000,
        timeoutMs: 1_500,
      });
      const query = String(focused.value).trim().toLowerCase();
      const choices = response.data
        .filter((member) => !isSyncAccount(member))
        .filter((member) =>
          !query ||
          member.user_name.toLowerCase().includes(query) ||
          member.team_name.toLowerCase().includes(query) ||
          String(member.user_id).includes(query),
        )
        .slice(0, MAX_AUTOCOMPLETE_RESULTS)
        .map((member) => ({
          name: `${member.team_name} — ${member.user_name} (${member.user_id})`.slice(0, 100),
          value: String(member.user_id),
        }));

      await interaction.respond(choices);
    } catch (error) {
      logError("Dynasty member autocomplete failed", error);
      await interaction.respond([]);
    }
  },
};
