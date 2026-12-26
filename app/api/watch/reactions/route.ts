import { requireWatchActor } from "@/lib/watchParty/access";
import { jsonError, jsonOk, parseGameKey, readJson } from "@/lib/watchParty/http";
import { loadWatchLeague } from "@/lib/watchParty/league";
import { canVoteOrReact, isReactionKey, REACTIONS } from "@/lib/watchParty/rules";
import { getWatchPartyStore } from "@/lib/watchParty/store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  const auth = await requireWatchActor(request, { mutation: true });
  if (!auth.ok) return jsonError(auth.error, auth.status);
  const member = canVoteOrReact(auth.actor);
  if (!member.ok) return jsonError(member.error, member.status);

  const body = await readJson(request);
  if (!body) return jsonError("Invalid JSON body.", 400);
  const gameKey = parseGameKey(body.gameKey);
  if (!gameKey) return jsonError("Invalid game.", 400);
  if (!isReactionKey(body.reaction)) return jsonError("Unknown reaction.", 400);

  const league = await loadWatchLeague();
  if (!league.games.some((g) => g.gameKey === gameKey)) return jsonError("That PvP game was not found.", 404);

  const store = getWatchPartyStore();
  if (!store) return jsonError("Watch Party storage is not configured.", 503);
  try {
    const active = await store.toggleReaction(gameKey, auth.actor.discordUserId!, body.reaction);
    const rows = await store.listReactions(gameKey);
    const me = auth.actor.discordUserId;
    return jsonOk({
      ok: true,
      active,
      reactions: REACTIONS.map((key) => ({
        key,
        count: rows.filter((r) => r.reaction === key).length,
        mine: rows.some((r) => r.reaction === key && r.discordUserId === me),
      })),
    });
  } catch (error) {
    console.error("Failed to save watch party reaction", error);
    return jsonError("Could not save your reaction.", 500);
  }
}
