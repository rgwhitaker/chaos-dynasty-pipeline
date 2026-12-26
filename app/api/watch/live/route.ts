import { requireWatchActor } from "@/lib/watchParty/access";
import { isStreamPlatform } from "@/lib/watchParty/channels";
import { jsonError, jsonOk, parseGameKey, readJson } from "@/lib/watchParty/http";
import { loadWatchLeague } from "@/lib/watchParty/league";
import { manualLiveExpiry } from "@/lib/watchParty/live";
import { canControlLive, pickGameForLiveCoach } from "@/lib/watchParty/rules";
import { getWatchPartyStore } from "@/lib/watchParty/store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  const auth = await requireWatchActor(request, { mutation: true });
  if (!auth.ok) return jsonError(auth.error, auth.status);
  const body = await readJson(request);
  if (!body) return jsonError("Invalid JSON body.", 400);

  const rawTarget = body.coachDiscordUserId;
  let target = auth.actor.discordUserId!;
  const league = await loadWatchLeague();
  if (typeof rawTarget === "string" && rawTarget) {
    if (!league.coaches.some((c) => c.discordUserId === rawTarget)) return jsonError("Unknown coach.", 400);
    target = rawTarget;
  }
  const rule = canControlLive(auth.actor, target);
  if (!rule.ok) return jsonError(rule.error, rule.status);
  if (!league.coaches.some((c) => c.discordUserId === target)) {
    return jsonError("Only league coaches can go live.", 403);
  }

  const store = getWatchPartyStore();
  if (!store) return jsonError("Stream storage is not configured.", 503);

  const channels = (await store.listChannels()).filter((c) => c.discordUserId === target);
  if (channels.length === 0) return jsonError("Link a stream channel before going live.", 400);
  const platform = isStreamPlatform(body.platform) ? body.platform : channels[0].platform;
  if (!channels.some((c) => c.platform === platform)) return jsonError("That platform is not linked.", 400);

  const goingLive = body.live !== false;
  const games = league.games.map((g) => ({
    gameKey: g.gameKey,
    weekIndex: g.weekIndex,
    played: g.played,
    coachDiscordIds: [g.home.coach.discordUserId, g.away.coach.discordUserId].filter((x): x is string => Boolean(x)),
  }));
  const explicit = parseGameKey(body.gameKey);
  const gameKey = goingLive ? pickGameForLiveCoach(target, games, league.currentWeekIndex, explicit) : null;
  if (goingLive && explicit && !gameKey) return jsonError("That game is not one of this coach's PvP games.", 400);

  const title = typeof body.title === "string" ? body.title.trim().slice(0, 120) || null : null;
  const now = Date.now();
  try {
    await store.setLive({
      discordUserId: target,
      platform,
      isLive: goingLive,
      source: "manual",
      title,
      gameKey,
      startedAt: goingLive ? new Date(now).toISOString() : null,
      expiresAt: goingLive ? manualLiveExpiry(now) : null,
    });
  } catch (error) {
    console.error("Failed to update live status", error);
    return jsonError("Could not update live status.", 500);
  }

  let announcement: string | null = null;
  if (goingLive && gameKey) {
    try {
      const { announceLiveGame } = await import("@/bot/watchParty");
      announcement = await announceLiveGame(gameKey);
    } catch (error) {
      console.error("Watch Party live announcement failed", error);
    }
  }

  return jsonOk({ ok: true, live: goingLive, gameKey, announcement });
}
