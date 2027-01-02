import { blitzAudioDisplayUrl } from "@/lib/blitzRoom/audioUrl";
import { resolveActiveSeasonYear } from "@/bot/seasonContext";
import { randomUUID } from "node:crypto";
import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  type ButtonInteraction,
  type StringSelectMenuInteraction,
} from "discord.js";
import { getGuildId, getLeagueConfig } from "@/bot/config";
import type { LeagueConfig } from "@/lib/types";
import { hasCommissionerRole } from "@/bot/permissions";
import { getBlitzRoomStore } from "@/bot/store/blitzRoomStore";
import {
  isBlitzRoomEnabled,
  renderAndDeliverApprovedEpisode,
  runPilotDryRun,
} from "@/bot/blitzRoom";
import { getBlitzAppUrl } from "@/bot/blitzRoomDelivery";
import { formatRuntimeLabel, paginateTranscript } from "@/lib/blitzRoom/showNotes";
import { getBlitzTtsProvider } from "@/lib/blitzRoom/tts";
import { buildEpisodeKey, formatBlitzWeekLabel } from "@/lib/blitzRoom/mode";

/**
 * Commissioner check that also works in DMs. In a DM interaction.member is null, so look up
 * the clicker's guild member in the configured guild. Still strictly gated on the
 * Commissioner role, and fails closed if the guild or member cannot be fetched.
 */
export async function resolveCommissionerInGuildOrDm(
  interaction: Pick<ButtonInteraction, "member" | "client" | "user">,
  cfg: Pick<LeagueConfig, "commissionerRoleId">,
): Promise<boolean> {
  if (interaction.member) return hasCommissionerRole(interaction.member, cfg);
  const guildId = getGuildId();
  if (!guildId) return false;
  try {
    const guild =
      interaction.client.guilds.cache.get(guildId) ?? (await interaction.client.guilds.fetch(guildId));
    const member = await guild.members.fetch(interaction.user.id);
    return hasCommissionerRole(member, cfg);
  } catch {
    return false;
  }
}

export function buildPilotConfirmButtons(tokenId: string): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId("blitz:pilot:preview:" + tokenId)
      .setLabel("Dry Run Preview")
      .setEmoji("🎧")
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId("blitz:pilot:post:" + tokenId)
      .setLabel("Post Pilot to #lobby")
      .setEmoji("📣")
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId("blitz:pilot:cancel:" + tokenId)
      .setLabel("Cancel")
      .setEmoji("✖")
      .setStyle(ButtonStyle.Secondary),
  );
}

export async function handleBlitzRoomButton(interaction: ButtonInteraction): Promise<boolean> {
  const customId = interaction.customId;
  if (!customId.startsWith("blitz:")) return false;

  const store = getBlitzRoomStore();

  /* Ephemeral Read Transcript button (locked decision: APPROVED) */
  if (customId.startsWith("blitz:transcript:")) {
    const episodeId = customId.slice("blitz:transcript:".length);
    const episode = await store.getEpisodeById(episodeId);
    if (!episode || !episode.transcriptText) {
      await interaction.reply({
        content: "Transcript is not available for this episode yet.",
        ephemeral: true,
        allowedMentions: { parse: [] },
      });
      return true;
    }

    const pages = paginateTranscript(episode.transcriptText, 1900);
    await interaction.reply({
      content: pages[0],
      ephemeral: true,
      allowedMentions: { parse: [] },
    });
    for (let i = 1; i < pages.length; i += 1) {
      await interaction.followUp({
        content: pages[i],
        ephemeral: true,
        allowedMentions: { parse: [] },
      });
    }
    return true;
  }

  /* Ephemeral Past Episodes button */
  if (customId.startsWith("blitz:past:")) {
    const episodes = await store.listDeliveredEpisodeSummaries({ limit: 10 });
    const appUrl = getBlitzAppUrl();
    if (episodes.length === 0) {
      await interaction.reply({
        content: "No delivered Chaos Blitz Room episodes are archived yet.",
        ephemeral: true,
        allowedMentions: { parse: [] },
      });
      return true;
    }

    const lines = episodes.map((ep, idx) => {
      const runtime = formatRuntimeLabel(ep.durationSec);
      const audioLink = ep.audioUrl ? " · [MP3](" + blitzAudioDisplayUrl(ep, { absolute: true }) + ")" : "";
      return (idx + 1) + ". **" + (ep.title ?? ep.weekLabel) + "** (" + runtime + ")" + audioLink;
    });
    if (appUrl) {
      lines.push("", "Full archive: " + appUrl + "/blitz-room");
    }

    const select = new StringSelectMenuBuilder()
      .setCustomId("blitz:past-select")
      .setPlaceholder("Select an episode for full details")
      .addOptions(
        episodes.map((ep) => ({
          label: (ep.title ?? ep.weekLabel).slice(0, 100),
          description: (ep.weekLabel + " · " + formatRuntimeLabel(ep.durationSec)).slice(0, 100),
          value: ep.id,
        })),
      );

    await interaction.reply({
      content: lines.join("\n").slice(0, 1950),
      components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)],
      ephemeral: true,
      allowedMentions: { parse: [] },
    });
    return true;
  }

  /* Commissioner-only Pilot buttons */
  if (customId.startsWith("blitz:pilot:")) {
    if (!(await resolveCommissionerInGuildOrDm(interaction, getLeagueConfig()))) {
      await interaction.reply({
        content: "Only the commissioner can run the Blitz Room pilot.",
        ephemeral: true,
        allowedMentions: { parse: [] },
      });
      return true;
    }

    if (customId.startsWith("blitz:pilot:cancel:")) {
      await interaction.update({
        content: "Blitz Room pilot action cancelled.",
        components: [],
        allowedMentions: { parse: [] },
      });
      return true;
    }

    if (!isBlitzRoomEnabled()) {
      await interaction.reply({
        content: "Chaos Blitz Room is disabled (set BLITZ_ROOM_ENABLED=true first).",
        ephemeral: true,
        allowedMentions: { parse: [] },
      });
      return true;
    }

    const tts = getBlitzTtsProvider();
    if (!tts.isConfigured()) {
      await interaction.reply({
        content: "TTS provider (" + tts.id + ") is not configured. Check your API key env var.",
        ephemeral: true,
        allowedMentions: { parse: [] },
      });
      return true;
    }

    if (customId.startsWith("blitz:pilot:preview:")) {
      await interaction.deferReply({ ephemeral: true });
      const result = await runPilotDryRun({ store });
      if (!result.passedGate) {
        const failList = result.report.attempts[result.report.attempts.length - 1]?.failures
          .slice(0, 5)
          .map((f) => "• [" + f.code + "] " + f.detail)
          .join("\n");
        await interaction.editReply({
          content: "Pilot dry run failed the quality gate (no audio posted):\n" + (failList || "Unknown error"),
          allowedMentions: { parse: [] },
        });
        return true;
      }

      const files = result.audioBuffer
        ? [new AttachmentBuilder(result.audioBuffer, { name: "chaos-blitz-pilot-dry-run.mp3" })]
        : [];
      await interaction.editReply({
        content:
          "🎧 **Pilot Dry Run Ready** (" +
          formatRuntimeLabel(result.durationSec) +
          ", nothing posted to #lobby, excluded from archive/RSS)." +
          (result.audioUrl ? "\nPrivate preview URL: " + result.audioUrl : ""),
        files,
        allowedMentions: { parse: [] },
      });
      return true;
    }

    if (customId.startsWith("blitz:pilot:post:")) {
      await interaction.deferReply({ ephemeral: true });
      const dynastyId = getLeagueConfig().dynastyId;
      const seasonYear = await resolveActiveSeasonYear(dynastyId);
      const priorPilots = await store.listRecentDeliveredPilots(dynastyId, seasonYear);
      const revision = priorPilots.length + 1;
      const episodeKey = buildEpisodeKey({
        seasonYear,
        stageIndex: 0,
        weekIndex: 0,
        mode: "preseason_pilot",
        revision,
      });

      await store.enqueueEpisode({
        dynastyId,
        episodeKey,
        seasonYear,
        stageIndex: 0,
        weekIndex: 0,
        episodeType: "preseason_pilot",
        episodeRevision: revision,
        isDryRun: false,
        triggerSource: "commissioner_pilot",
        weekLabel: formatBlitzWeekLabel(0),
        status: "queued",
      });

      await interaction.editReply({
        content: "📣 Queued Preseason Pilot (revision " + revision + ") for #lobby delivery. The worker will render and post it shortly.",
        allowedMentions: { parse: [] },
      });
      return true;
    }
  }

  /* Commissioner-only Quality Gate Hold Review buttons */
  if (customId.startsWith("blitz:review:")) {
    if (!(await resolveCommissionerInGuildOrDm(interaction, getLeagueConfig()))) {
      await interaction.reply({
        content: "Only the commissioner can approve or regenerate held Blitz Room episodes.",
        ephemeral: true,
        allowedMentions: { parse: [] },
      });
      return true;
    }

    if (customId.startsWith("blitz:review:reject:")) {
      const episodeId = customId.slice("blitz:review:reject:".length);
      await store.rejectHeldEpisode(episodeId);
      await interaction.reply({
        content: "✖ Episode rejected by commissioner and will not be retried or posted.",
        ephemeral: true,
        allowedMentions: { parse: [] },
      });
      return true;
    }

    if (customId.startsWith("blitz:review:regen:")) {
      const episodeId = customId.slice("blitz:review:regen:".length);
      await store.requeueHeldEpisode(episodeId);
      await interaction.reply({
        content: "🔁 Episode requeued with a fresh 3-attempt quality gate budget.",
        ephemeral: true,
        allowedMentions: { parse: [] },
      });
      return true;
    }

    if (customId.startsWith("blitz:review:approve-confirm:")) {
      const episodeId = customId.slice("blitz:review:approve-confirm:".length);
      const episode = await store.getEpisodeById(episodeId);
      if (!episode || !episode.packetJson || !episode.scriptJson) {
        await interaction.reply({
          content: "Cannot approve episode: stored packet or script is missing.",
          ephemeral: true,
          allowedMentions: { parse: [] },
        });
        return true;
      }
      await interaction.deferReply({ ephemeral: true });
      const updatedReport = {
        ...(episode.qualityGateReport ?? { passed: false, attempts: [] }),
        approvedBy: interaction.user.id,
        approvedAt: new Date().toISOString(),
      };
      const claimToken = randomUUID();
      const claimed = await store.claimApprovedEpisode(episode.id, claimToken, updatedReport);
      if (!claimed) {
        await interaction.editReply({
          content: "This episode is already published, already being processed, or no longer waiting for approval.",
          allowedMentions: { parse: [] },
        });
        return true;
      }
      await renderAndDeliverApprovedEpisode(
        interaction.client,
        { ...episode, claimToken },
        claimToken,
        episode.packetJson,
        episode.scriptJson,
        { store, recoverApprovalDelivery: true },
      );
      await interaction.editReply({
        content: "✅ Approved and rendered held episode for " + episode.weekLabel + ".",
        allowedMentions: { parse: [] },
      });
      return true;
    }

    if (customId.startsWith("blitz:review:approve:")) {
      const episodeId = customId.slice("blitz:review:approve:".length);
      const confirmRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId("blitz:review:approve-confirm:" + episodeId)
          .setLabel("Confirm Approve and Publish")
          .setStyle(ButtonStyle.Danger),
      );
      await interaction.reply({
        content: "Confirm publishing this held episode to #lobby despite quality gate warnings?",
        components: [confirmRow],
        ephemeral: true,
        allowedMentions: { parse: [] },
      });
      return true;
    }
  }

  return false;
}

export async function handleBlitzRoomSelectMenu(
  interaction: StringSelectMenuInteraction,
): Promise<boolean> {
  if (interaction.customId !== "blitz:past-select") return false;
  const episodeId = interaction.values[0];
  const store = getBlitzRoomStore();
  const episode = episodeId ? await store.getEpisodeById(episodeId) : null;
  if (!episode) {
    await interaction.reply({
      content: "Episode not found.",
      ephemeral: true,
      allowedMentions: { parse: [] },
    });
    return true;
  }

  const appUrl = getBlitzAppUrl();
  const lines = [
    "🎙️ **" + (episode.title ?? episode.weekLabel) + "** (" + formatRuntimeLabel(episode.durationSec) + ")",
    episode.summary ?? "",
    episode.audioUrl ? "Permanent MP3: " + blitzAudioDisplayUrl(episode, { absolute: true }) : "",
    appUrl ? "Web Archive: " + appUrl + "/blitz-room" : "",
  ].filter(Boolean);

  await interaction.reply({
    content: lines.join("\n"),
    ephemeral: true,
    allowedMentions: { parse: [] },
  });
  return true;
}
