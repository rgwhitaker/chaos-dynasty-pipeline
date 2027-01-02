import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  type Client,
  type Message,
} from "discord.js";
import { fetchSendableTextChannel } from "@/bot/channels";
import { getDiscordClient } from "@/bot/client";
import { logBot, logError } from "@/bot/logger";
import { siteUrl } from "@/lib/website/siteLinks";
import { PLATFORM_LABELS } from "@/lib/watchParty/channels";
import { loadWatchLeague, type WatchLeague } from "@/lib/watchParty/league";
import { activeLiveRows, refreshDetectedLive } from "@/lib/watchParty/live";
import { isWhoIsLivePrompt, postLiveAnnouncementOnce } from "@/lib/watchParty/rules";
import { getWatchPartyStore } from "@/lib/watchParty/store";

export const WATCH_LOBBY_CHANNEL_FALLBACK = "1262440959493537906";

function lobbyChannelId(): string {
  return process.env.ANNOUNCE_CHANNEL_ID?.trim() || WATCH_LOBBY_CHANNEL_FALLBACK;
}

export function buildLiveAnnouncementText(awayCoach: string, homeCoach: string, weekLabel: string): string {
  return (
    "📺 **" + awayCoach + " vs " + homeCoach + " is live.** " +
    "The Watch Party room is open with the stream, the pregame card and the prediction poll. " +
    weekLabel + ". Chat stays here in Discord."
  );
}

export function buildWatchPartyButtonRow(gameKey: number): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setLabel("Watch Party")
      .setEmoji("📺")
      .setStyle(ButtonStyle.Link)
      .setURL(siteUrl("/watch/" + gameKey)),
    new ButtonBuilder()
      .setLabel("All Streams")
      .setStyle(ButtonStyle.Link)
      .setURL(siteUrl("/watch")),
  );
}

function leagueGamesForLive(league: WatchLeague) {
  return league.games.map((g) => ({
    gameKey: g.gameKey,
    weekIndex: g.weekIndex,
    played: g.played,
    coachDiscordIds: [g.home.coach.discordUserId, g.away.coach.discordUserId].filter((x): x is string => Boolean(x)),
  }));
}

/** Post one silent lobby message for a PvP game that is live. Deduped to one post per game. */
export async function announceLiveGame(gameKey: number, clientArg?: Client): Promise<"posted" | "duplicate" | "failed" | "skipped"> {
  const store = getWatchPartyStore();
  if (!store) return "skipped";
  const league = await loadWatchLeague({ includeDetails: false });
  const game = league.games.find((g) => g.gameKey === gameKey);
  if (!game || game.played) return "skipped";

  const client = clientArg ?? (await getDiscordClient().catch(() => undefined));
  if (!client) return "skipped";

  return postLiveAnnouncementOnce(
    store,
    {
      send: async () => {
        const channel = await fetchSendableTextChannel(client, lobbyChannelId());
        if (!channel) return null;
        const message = await channel.send({
          content: buildLiveAnnouncementText(game.away.coach.coachName, game.home.coach.coachName, game.weekLabel),
          components: [buildWatchPartyButtonRow(gameKey)],
          flags: 4096,
          allowedMentions: { parse: [] },
        });
        logBot("Posted Watch Party live announcement for game " + gameKey + ".");
        return { channelId: channel.id, messageId: message.id };
      },
    },
    gameKey,
  );
}

/** Scheduler tick: refresh detected live status and announce newly live PvP games. */
export async function processWatchPartyLive(client: Client): Promise<void> {
  const store = getWatchPartyStore();
  if (!store) return;
  const channels = await store.listChannels().catch(() => []);
  if (channels.length === 0) return;

  const league = await loadWatchLeague({ includeDetails: false });
  await refreshDetectedLive(store, {
    games: leagueGamesForLive(league),
    currentWeekIndex: league.currentWeekIndex,
  }).catch((error) => logError("Watch Party live detection failed", error));

  const live = activeLiveRows(await store.listLive().catch(() => []));
  const gameKeys = new Set<number>();
  for (const row of live) {
    const coachGames = league.games.filter(
      (g) =>
        !g.played &&
        (g.home.coach.discordUserId === row.discordUserId || g.away.coach.discordUserId === row.discordUserId),
    );
    const chosen =
      (row.gameKey && coachGames.find((g) => g.gameKey === row.gameKey)?.gameKey) ??
      coachGames.find((g) => league.currentWeekIndex === null || g.weekIndex >= league.currentWeekIndex)?.gameKey ??
      coachGames[0]?.gameKey;
    if (chosen) gameKeys.add(chosen);
  }
  for (const gameKey of gameKeys) {
    try {
      await announceLiveGame(gameKey, client);
    } catch (error) {
      logError("Watch Party live announcement failed", error);
    }
  }
}

export async function buildWhoIsLiveReply(): Promise<string> {
  const store = getWatchPartyStore();
  const watchUrl = siteUrl("/watch");
  if (!store) return "Streams are not available right now. Check " + watchUrl;
  const league = await loadWatchLeague();
  const live = activeLiveRows(await store.listLive().catch(() => []));
  if (live.length === 0) {
    return "No coaches are live right now. Streams and this week's PvP slate: " + watchUrl;
  }
  const lines = live.map((row) => {
    const coach = league.coaches.find((c) => c.discordUserId === row.discordUserId);
    const name = coach ? coach.coachName + " (" + coach.teamName + ")" : "A coach";
    const game = league.games.find((g) => g.gameKey === row.gameKey);
    const gameText = game ? ", " + game.away.coach.coachName + " vs " + game.home.coach.coachName : "";
    const link = game ? siteUrl("/watch/" + game.gameKey) : watchUrl;
    return "🔴 " + name + " on " + PLATFORM_LABELS[row.platform] + gameText + ": " + link;
  });
  return ["Live now:", ...lines, "All streams: " + watchUrl].join("\n");
}

/** Reply to "@bot who's live" with the list of coaches streaming. Returns true when handled. */
export async function handleWhoIsLiveMessage(message: Message, prompt: string): Promise<boolean> {
  if (!isWhoIsLivePrompt(prompt)) return false;
  try {
    const reply = await buildWhoIsLiveReply();
    await message.reply({ content: reply, allowedMentions: { parse: [], repliedUser: false } });
  } catch (error) {
    logError("Failed to answer who's live", error);
  }
  return true;
}
