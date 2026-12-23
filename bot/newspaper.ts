import type { Client } from "discord.js";
import { getNewsletterChannelId } from "@/bot/config";
import { publishNewsletterEdition } from "@/bot/newsletter";

export interface NewspaperRunResult {
  posted: boolean;
  channelId?: string;
  outcome: "published" | "updated" | "skipped" | "failed" | "not_eligible";
}

/**
 * Legacy entry point retained for compatibility. Delegates to the Wave 3
 * "The Daily Drive" newsletter pipeline (grounded in Dynasty API data).
 */
export async function generateAndPostNewspaper(
  client: Client,
  weekNumber?: number,
): Promise<NewspaperRunResult> {
  void weekNumber;
  const result = await publishNewsletterEdition(client, {
    trigger: "admin",
    force: true,
  });
  const channelId = result.edition?.channelId ?? getNewsletterChannelId();
  return {
    posted: result.outcome === "published" || result.outcome === "updated",
    channelId,
    outcome: result.outcome,
  };
}
