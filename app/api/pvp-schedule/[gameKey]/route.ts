import { logError } from "@/bot/logger";
import { getWebSession } from "@/lib/auth/webSession";
import { getPvpContext } from "@/lib/pvpScheduler/context";
import { isSyncViewer, parsePvpGameKey } from "@/lib/pvpScheduler/http";
import { consumeRateLimit } from "@/lib/pvpScheduler/rateLimit";
import { KICKOFF_LOCKED_MESSAGE, submitAvailability } from "@/lib/pvpScheduler/service";
import { sideOf } from "@/lib/pvpScheduler/store";
import { buildGridView } from "@/lib/pvpScheduler/view";
import { requireWatchActor } from "@/lib/watchParty/access";
import { jsonError, jsonOk, readJson } from "@/lib/watchParty/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type RouteContext = { params: Promise<{ gameKey: string }> };

export async function GET(_request: Request, context: RouteContext) {
  const { gameKey: raw } = await context.params;
  const gameKey = parsePvpGameKey(raw);
  if (!gameKey) return jsonError("Invalid game key.", 400);
  try {
    const ctx = getPvpContext();
    const [row, viewer] = await Promise.all([ctx.store.get(gameKey), getWebSession()]);
    if (!row || row.dynasty_id !== ctx.dynastyId()) return jsonError("Game not found.", 404);
    let viewerId = viewer.signedIn ? viewer.discordUserId : null;
    if (viewerId && (await isSyncViewer(viewer))) viewerId = null;
    return jsonOk({ ...(await buildGridView(ctx, row, viewerId)) });
  } catch (error) {
    logError("PvP scheduler: could not load game", error);
    return jsonError("Could not load PvP scheduling.", 503);
  }
}

export async function POST(request: Request, context: RouteContext) {
  const { gameKey: raw } = await context.params;
  const gameKey = parsePvpGameKey(raw);
  if (!gameKey) return jsonError("Invalid game key.", 400);

  try {
    const auth = await requireWatchActor(request, { mutation: true });
    if (!auth.ok) return jsonError(auth.error, auth.status);
    const userId = auth.viewer.discordUserId;
    if (!userId) return jsonError("Sign in with Discord is required.", 401);

    const ctx = getPvpContext();
    const row = await ctx.store.get(gameKey);
    if (!row || row.dynasty_id !== ctx.dynastyId()) return jsonError("Game not found.", 404);
    if (!sideOf(row, userId) || (await isSyncViewer(auth.viewer))) {
      return jsonError("Only the two coaches in this game can submit availability.", 403);
    }
    if (row.status === "scheduled" && (!row.scheduled_at || ctx.now() >= Date.parse(row.scheduled_at))) {
      return jsonError(KICKOFF_LOCKED_MESSAGE, 409);
    }
    if (row.status === "closed") return jsonError("Scheduling for this game is closed.", 409);

    const body = await readJson(request);
    if (!body) return jsonError("Invalid JSON body.", 400);
    if (!consumeRateLimit("availability:" + userId, 12)) {
      return jsonError("Too many updates, try again in a few minutes.", 429);
    }

    const result = await submitAvailability(ctx, {
      gameKey,
      discordUserId: userId,
      blocks: body.blocks,
      timeZone: body.timeZone,
    });
    if (!result.ok) return jsonError(result.error, result.status);
    return jsonOk({ ...(await buildGridView(ctx, result.row, userId)) });
  } catch (error) {
    logError("PvP scheduler: could not submit availability", error);
    return jsonError("Could not save availability. Try again.", 503);
  }
}
