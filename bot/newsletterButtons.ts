import type { ButtonInteraction } from "discord.js";
import { logError } from "@/bot/logger";
import { buildNewsletterFrontPagePayload } from "@/bot/newsletter";
import {
  getNewsletterEditionStore,
  type NewsletterEditionKey,
} from "@/bot/store/newsletterEditionStore";
import type { NewsletterSectionId } from "@/lib/newsletter/packet";

const PREFIX = "newsletter:";
type NewsletterView = "recap" | "elo" | "recruiting" | "slate" | "prev";

function parseCustomId(
  customId: string,
): { view: NewsletterView; key: NewsletterEditionKey } | undefined {
  if (!customId.startsWith(PREFIX)) return undefined;
  const parts = customId.split(":");
  if (parts.length !== 5) return undefined;
  const view = parts[1] as NewsletterView;
  if (!["recap", "elo", "recruiting", "slate", "prev"].includes(view)) return undefined;
  const leagueId = Number.parseInt(parts[2], 10);
  const season = Number.parseInt(parts[3], 10);
  const periodId = Number.parseInt(parts[4], 10);
  if (!Number.isFinite(leagueId) || !Number.isFinite(season) || !Number.isFinite(periodId)) {
    return undefined;
  }
  return { view, key: { leagueId, season, periodId } };
}

function omittedReason(
  omitted: Array<{ section: NewsletterSectionId; reason: string }> | undefined,
  sections: NewsletterSectionId[],
): string {
  for (const s of sections) {
    const found = omitted?.find((entry) => entry.section === s);
    if (found) return found.reason;
  }
  return "unavailable";
}

export async function handleNewsletterButton(
  interaction: ButtonInteraction,
): Promise<boolean> {
  const parsed = parseCustomId(interaction.customId);
  if (!parsed) return false;

  await interaction.deferReply({ ephemeral: true });

  try {
    const store = getNewsletterEditionStore();
    const { view, key } = parsed;

    if (view === "prev") {
      const previous = await store.getPreviousPublished(key.leagueId, key);
      if (!previous || !previous.packet || !previous.editorial || !previous.sections) {
        await interaction.editReply({
          content: "This is the first Daily Drive edition.",
          allowedMentions: { parse: [] },
        });
        return true;
      }

      const payload = await buildNewsletterFrontPagePayload({
        packet: previous.packet,
        editorial: previous.editorial,
        sections: previous.sections,
      });
      await interaction.editReply({
        ...payload,
        allowedMentions: { parse: [] },
      });
      return true;
    }

    const edition = await store.get(key);
    if (!edition || !edition.sections) {
      await interaction.editReply({
        content: "That edition isn't available anymore.",
        allowedMentions: { parse: [] },
      });
      return true;
    }

    let content = "";
    if (view === "recap") {
      const parts = [edition.sections.results, edition.sections.standouts].filter(Boolean);
      content =
        parts.length > 0
          ? parts.join("\n\n").slice(0, 2000)
          : `That section isn't in this edition (${omittedReason(edition.packet?.omitted, ["results", "standouts"])}).`;
    } else if (view === "elo") {
      content =
        edition.sections.elo ??
        `That section isn't in this edition (${omittedReason(edition.packet?.omitted, ["elo"])}).`;
    } else if (view === "recruiting") {
      content =
        edition.sections.recruiting ??
        `That section isn't in this edition (${omittedReason(edition.packet?.omitted, ["recruiting"])}).`;
    } else if (view === "slate") {
      const parts = [edition.sections.slate, edition.sections.storylines].filter(Boolean);
      content =
        parts.length > 0
          ? parts.join("\n\n").slice(0, 2000)
          : `That section isn't in this edition (${omittedReason(edition.packet?.omitted, ["slate", "storylines"])}).`;
    }

    await interaction.editReply({
      content,
      allowedMentions: { parse: [] },
    });
    return true;
  } catch (error) {
    logError("Failed to handle Daily Drive button interaction", error);
    await interaction.editReply({
      content: "Couldn't load that Daily Drive section right now. Please try again shortly.",
      allowedMentions: { parse: [] },
    });
    return true;
  }
}
