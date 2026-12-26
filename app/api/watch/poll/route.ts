import { requireWatchActor } from "@/lib/watchParty/access";
import { jsonError, jsonOk, parseGameKey, readJson } from "@/lib/watchParty/http";
import { loadWatchLeague } from "@/lib/watchParty/league";
import { canVoteOrReact, isPollLocked, isPollPick } from "@/lib/watchParty/rules";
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
  if (!isPollPick(body.pick)) return jsonError("Pick home or away.", 400);

  const league = await loadWatchLeague();
  const game = league.games.find((g) => g.gameKey === gameKey);
  if (!game) return jsonError("That PvP game was not found.", 404);
  if (!league.apiAvailable) return jsonError("Game status is unavailable, try again shortly.", 503);
  if (isPollLocked({ played: game.played, gameWeekIndex: game.weekIndex, currentWeekIndex: league.currentWeekIndex })) {
    return jsonError("Picks are locked for this game.", 409);
  }

  const store = getWatchPartyStore();
  if (!store) return jsonError("Watch Party storage is not configured.", 503);
  try {
    await store.castVote(gameKey, auth.actor.discordUserId!, body.pick);
    const votes = await store.listVotes(gameKey);
    return jsonOk({
      ok: true,
      myPick: body.pick,
      homeVotes: votes.filter((v) => v.pick === "home").length,
      awayVotes: votes.filter((v) => v.pick === "away").length,
      total: votes.length,
    });
  } catch (error) {
    console.error("Failed to save watch party vote", error);
    return jsonError("Could not save your pick.", 500);
  }
}
