import { requireWatchActor } from "@/lib/watchParty/access";
import { parseVodInput } from "@/lib/watchParty/channels";
import { jsonError, jsonOk, parseGameKey, readJson } from "@/lib/watchParty/http";
import { loadWatchLeague } from "@/lib/watchParty/league";
import { canSaveVod } from "@/lib/watchParty/rules";
import { getWatchPartyStore } from "@/lib/watchParty/store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  const auth = await requireWatchActor(request, { mutation: true });
  if (!auth.ok) return jsonError(auth.error, auth.status);
  const body = await readJson(request);
  if (!body) return jsonError("Invalid JSON body.", 400);
  const gameKey = parseGameKey(body.gameKey);
  if (!gameKey) return jsonError("Invalid game.", 400);

  const league = await loadWatchLeague();
  const game = league.games.find((g) => g.gameKey === gameKey);
  if (!game) return jsonError("That PvP game was not found.", 404);

  const rule = canSaveVod(auth.actor, [game.home.coach.discordUserId, game.away.coach.discordUserId]);
  if (!rule.ok) return jsonError(rule.error, rule.status);

  const parsed = parseVodInput(body.url);
  if ("error" in parsed) return jsonError(parsed.error, 400);

  const store = getWatchPartyStore();
  if (!store) return jsonError("Watch Party storage is not configured.", 503);
  const title = typeof body.title === "string" ? body.title.trim().slice(0, 120) || null : null;
  try {
    await store.addVod({
      gameKey,
      discordUserId: auth.actor.discordUserId!,
      platform: parsed.platform,
      url: parsed.url,
      videoId: parsed.videoId ?? null,
      title,
    });
  } catch (error) {
    console.error("Failed to save recording", error);
    return jsonError("Could not save the recording.", 500);
  }
  return jsonOk({ ok: true });
}
