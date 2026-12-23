import type { Client } from "discord.js";
import { fetchSendableTextChannel } from "@/bot/channels";
import { getRosterAnalysisChannelId } from "@/bot/config";
import type { DynastyStatusSnapshot } from "@/bot/dynastyStatus";
import { getWeekIndexFromApiPeriod } from "@/bot/dynastyWeekSync";
import { logBot, logError } from "@/bot/logger";
import { getRosterTalentReport, isDynastyNotSyncedError } from "@/bot/rosterTalent";
import { getDynastyAdvanceStore } from "@/bot/store/dynastyAdvanceStore";
import { MS_PER_HOUR } from "@/bot/time";
import { buildRosterAnalysisMessage } from "@/bot/ui/rosterTalentMessage";
import { generateRosterTalentImage } from "@/lib/grok/rosterTalent";
import { findWeekIndexByName } from "@/lib/weekSchedule";

const NOTIFICATION_KEY = "roster-analysis";
/** How long to wait for every roster to be read in the new period before posting anyway. */
const ROSTER_WAIT_MS = 12 * MS_PER_HOUR;
const globalForRoster = globalThis as typeof globalThis & { rosterNotSyncedLogged?: boolean };

/**
 * Post one league-wide talent report per season once the API reaches Preseason
 * or Week 0. Runs on every API poll: delivery is recorded in the advance store,
 * so failures retry on the next poll and restarts don't repost.
 */
export async function processRosterAnalysis(client: Client, snapshot: DynastyStatusSnapshot): Promise<void> {
  const channelId = getRosterAnalysisChannelId();
  if (!channelId) return;
  const { response, periodDisplayName } = snapshot;
  const week = getWeekIndexFromApiPeriod(response.period);
  if (week === undefined ||
      (week !== findWeekIndexByName("Preseason") && week !== findWeekIndexByName("Week 0"))) return;

  const store = getDynastyAdvanceStore();
  const leagueId = response.league_id;
  const seasonKey = `${leagueId}:${response.period.season}`;
  if (await store.notificationSent(leagueId, seasonKey, NOTIFICATION_KEY)) return;

  let report;
  try {
    report = await getRosterTalentReport({ cacheMaxAgeMs: 0 });
  } catch (error) {
    if (!isDynastyNotSyncedError(error)) throw error;
    if (!globalForRoster.rosterNotSyncedLogged) {
      globalForRoster.rosterNotSyncedLogged = true;
      logBot("Dynasty API rosters aren't synced yet; the roster analysis will post after the first roster sync.");
    }
    return;
  }
  globalForRoster.rosterNotSyncedLogged = false;
  // The period can change before its rosters are read; don't present last season's as current.
  const outdated = report.teams.filter((team) => team.rosterPeriodId !== response.period.id);
  if ((outdated.length || report.teamsWithoutRoster.length || !report.teams.length) &&
      Date.now() - Date.parse(response.period.first_seen_at) < ROSTER_WAIT_MS) {
    logBot(`Waiting for ${periodDisplayName} rosters before posting the roster analysis.`);
    return;
  }
  if (!report.teams.length) throw new Error("The Dynasty API returned no user-team rosters to analyze.");

  const channel = await fetchSendableTextChannel(client, channelId);
  if (!channel) throw new Error(`ROSTER_ANALYSIS_CHANNEL_ID (${channelId}) is not a channel the bot can post to.`);
  if (!await store.claimNotification(leagueId, seasonKey, NOTIFICATION_KEY)) return;

  const notes = outdated.length
    ? [`Rosters not yet updated for ${periodDisplayName}: ${outdated.map((team) => team.teamName).join(", ")}.`]
    : [];
  let sent;
  try {
    sent = await channel.send(buildRosterAnalysisMessage(report, periodDisplayName, notes));
  } catch (error) {
    await store.releaseNotification(leagueId, seasonKey, NOTIFICATION_KEY);
    throw error;
  }
  await store.completeNotification(leagueId, seasonKey, NOTIFICATION_KEY);
  logBot(`Posted the ${report.season} roster analysis to channel ${channelId}.`);

  // Sent separately so an image failure can't block, or a retry regenerate, the report.
  try {
    const image = await generateRosterTalentImage(report);
    await sent.reply({
      files: [{ attachment: image, name: `roster-talent-${report.season}.jpg` }],
      allowedMentions: { parse: [], repliedUser: false },
    });
  } catch (error) {
    logError("Failed to add the roster analysis image", error);
  }
}
