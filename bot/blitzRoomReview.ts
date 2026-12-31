import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  type Client,
} from "discord.js";
import { getGuildId, getLeagueConfig } from "@/bot/config";
import { logError } from "@/bot/logger";
import type { BlitzEpisodeRow, QualityGateReport } from "@/lib/blitzRoom/types";

export function buildCommissionerReviewButtons(
  episodeId: string,
  holdReason?: QualityGateReport["holdReason"],
): ActionRowBuilder<ButtonBuilder> {
  const isApproval = holdReason === "script_approval";
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId("blitz:review:approve:" + episodeId)
      .setLabel(isApproval ? "Approve and Publish" : "Approve Anyway")
      .setEmoji("✅")
      .setStyle(isApproval ? ButtonStyle.Success : ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId("blitz:review:regen:" + episodeId)
      .setLabel("Regenerate")
      .setEmoji("🔁")
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId("blitz:review:reject:" + episodeId)
      .setLabel("Reject")
      .setEmoji("✖")
      .setStyle(ButtonStyle.Secondary),
  );
}

export function buildCommissionerReviewSummary(
  episode: BlitzEpisodeRow,
  report: QualityGateReport,
): string {
  if (report.holdReason === "data_readiness") {
    const missingLines = (episode.packetJson?.readiness?.missing ?? [])
      .slice(0, 6)
      .map((m) => "• [" + m.input + " / " + m.segmentId + "] " + m.detail);
    return [
      "⏸️ **Chaos Blitz Room Hold: Data Readiness**",
      "Episode: **" + episode.weekLabel + "** (" + episode.episodeType + ", season " + episode.seasonYear + ")",
      "Required scouting or league inputs were missing before script generation. No script LLM call was run and nothing was posted to #lobby.",
      "",
      "**Missing Inputs:**",
      ...(missingLines.length > 0 ? missingLines : ["• Unknown readiness failure."]),
      "",
      "Use Regenerate once the Dynasty API sync finishes, or Reject to cancel this slot.",
    ].join("\n");
  }

  if (report.holdReason === "script_approval") {
    const agendaLines = (episode.packetJson?.agenda?.segments ?? [])
      .slice(0, 7)
      .map((s) => "• " + s.id + " (" + s.topic + "): " + s.brief.slice(0, 110));
    const notesLines = (episode.scriptJson?.showNotes ?? [])
      .slice(0, 4)
      .map((n) => "• " + n);
    const preview = (episode.transcriptText ?? "").slice(0, 500);
    return [
      "📝 **Chaos Blitz Room Script Ready for Commissioner Approval**",
      "Episode: **" + (episode.title ?? episode.weekLabel) + "** (" + episode.weekLabel + ", season " + episode.seasonYear + ")",
      "Quality gate passed in " + report.attempts.length + " attempt(s). Held because BLITZ_SCRIPT_APPROVAL_REQUIRED is enabled. Nothing has been posted to #lobby.",
      ...(agendaLines.length > 0 ? ["", "**Agenda:**", ...agendaLines] : []),
      ...(notesLines.length > 0 ? ["", "**Show Notes:**", ...notesLines] : []),
      ...(preview ? ["", "**Transcript Preview:**", preview + (episode.transcriptText && episode.transcriptText.length > 500 ? "..." : "")] : []),
      "",
      "Choose **Approve and Publish**, **Regenerate**, or **Reject** below.",
    ]
      .join("\n")
      .slice(0, 1950);
  }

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
    "Use the buttons below to requeue a fresh generation, approve the latest draft, or reject this slot.",
  ].join("\n");
}

/**
 * Send a ping-free commissioner-only DM with Approve / Regenerate / Reject buttons.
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
    const components = [buildCommissionerReviewButtons(episode.id, report.holdReason)];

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

/**
 * Content free hold notice for v2 episodes: never includes title, summary, transcript, or quotes.
 */
export function buildV2SpoilerFreeHoldNotice(
  episode: Pick<BlitzEpisodeRow, "weekLabel">,
  report: QualityGateReport,
): string {
  if (report.holdReason === "data_readiness") {
    return (
      "Chaos Blitz Room " +
      episode.weekLabel +
      " did not publish: required inputs were missing before script generation. Script not shown to avoid spoilers. Set BLITZ_SCRIPT_ENGINE=v1 and re enqueue to publish the old format."
    );
  }
  if (report.engine === "v2" && !report.passed && !report.holdReason) {
    return (
      "Chaos Blitz Room " +
      episode.weekLabel +
      " did not publish: script generation failed. No retry was made. Script not shown to avoid spoilers."
    );
  }
  const v2Log = report.v2RunLog as { factCheck?: { hardIssuesCount?: number; unverifiedClaimsCount?: number } } | undefined;
  const count = Number(v2Log?.factCheck?.hardIssuesCount ?? v2Log?.factCheck?.unverifiedClaimsCount ?? 0);
  return (
    "Chaos Blitz Room " +
    episode.weekLabel +
    " did not publish: " +
    count +
    " unverified facts after retries. Script not shown to avoid spoilers. Set BLITZ_SCRIPT_ENGINE=v1 and re enqueue to publish the old format."
  );
}

export async function sendV2SpoilerFreeHoldNotice(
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

    const content = buildV2SpoilerFreeHoldNotice(episode, report);
    let sentAny = false;
    for (const member of commissioners.values()) {
      try {
        await member.send({
          content,
          allowedMentions: { parse: [] },
        });
        sentAny = true;
      } catch (error) {
        logError("Failed to DM commissioner " + member.id + " for Blitz Room v2 hold", error);
      }
    }
    return sentAny;
  } catch (error) {
    logError("Failed to send Chaos Blitz Room v2 hold notice", error);
    return false;
  }
}
