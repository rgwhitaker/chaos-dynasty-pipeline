import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  type Client,
} from "discord.js";
import { getGuildId, getLeagueConfig } from "@/bot/config";
import { logError } from "@/bot/logger";
import type { BlitzEpisodeRow, QualityGateReport } from "@/lib/blitzRoom/types";

export function buildCommissionerReviewButtons(episodeId: string): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId("blitz:review:regen:" + episodeId)
      .setLabel("Regenerate")
      .setEmoji("🔁")
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId("blitz:review:approve:" + episodeId)
      .setLabel("Approve Anyway")
      .setEmoji("✅")
      .setStyle(ButtonStyle.Danger),
  );
}

export function buildCommissionerReviewSummary(
  episode: BlitzEpisodeRow,
  report: QualityGateReport,
): string {
  const lastAttempt = report.attempts[report.attempts.length - 1];
  const failureLines = (lastAttempt?.failures ?? [])
    .slice(0, 6)
    .map((f) => "• [" + f.code + "] " + f.detail);

  return [
    "🛑 **Chaos Blitz Room Hold: Commissioner Review Needed**",
    "Episode: **" + episode.weekLabel + "** (" + episode.episodeType + ", season " + episode.seasonYear + ")",
    "All " + report.attempts.length + " script attempts failed the pre-publish quality gate. No audio was synthesized and nothing was posted to #lobby.",
    "",
    "**Latest Gate Failures:**",
    ...(failureLines.length > 0 ? failureLines : ["• Unknown quality gate failure."]),
    "",
    "Use the buttons below to requeue a fresh generation or approve the latest draft.",
  ].join("\n");
}

/**
 * Send a ping-free commissioner-only DM with Regenerate / Approve Anyway buttons.
 */
export async function sendCommissionerHoldNotice(
  client: Client,
  episode: BlitzEpisodeRow,
  report: QualityGateReport,
): Promise<boolean> {
  const guildId = getGuildId();
  const roleId = getLeagueConfig().commissionerRoleId;
  if (!guildId || !roleId) return false;

  try {
    const guild = await client.guilds.fetch(guildId);
    await guild.members.fetch();
    const role = await guild.roles.fetch(roleId);
    if (!role) return false;

    const commissioners = role.members.filter((m) => !m.user.bot);
    if (!commissioners.size) return false;

    const content = buildCommissionerReviewSummary(episode, report);
    const components = [buildCommissionerReviewButtons(episode.id)];

    let sentAny = false;
    for (const member of commissioners.values()) {
      try {
        await member.send({
          content,
          components,
          allowedMentions: { parse: [] },
        });
        sentAny = true;
      } catch (error) {
        logError("Failed to DM commissioner " + member.id + " for Blitz Room hold", error);
      }
    }
    return sentAny;
  } catch (error) {
    logError("Failed to send Chaos Blitz Room commissioner hold notice", error);
    return false;
  }
}
