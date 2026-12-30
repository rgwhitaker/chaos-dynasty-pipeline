import { logError } from "@/bot/logger";
import { getPvpContext } from "@/lib/pvpScheduler/context";
import { isSyncViewer } from "@/lib/pvpScheduler/http";
import { consumeRateLimit } from "@/lib/pvpScheduler/rateLimit";
import { isValidTimeZone } from "@/lib/pvpScheduler/time";
import { isSchedulerEnvDisabled } from "@/lib/pvpScheduler/window";
import { requireWatchActor } from "@/lib/watchParty/access";
import { jsonError, jsonOk, readJson } from "@/lib/watchParty/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const auth = await requireWatchActor(request, { mutation: true });
    if (!auth.ok) return jsonError(auth.error, auth.status);
    const userId = auth.viewer.discordUserId;
    if (!userId) return jsonError("Sign in with Discord is required.", 401);
    if (await isSyncViewer(auth.viewer)) return jsonError("This account cannot save a coach time zone.", 403);
    if (isSchedulerEnvDisabled()) return jsonError("PvP scheduling is not open yet.", 503);

    const body = await readJson(request);
    if (!body || !isValidTimeZone(body.timeZone)) return jsonError("Pick a valid time zone.", 400);
    if (!consumeRateLimit("timezone:" + userId, 20)) {
      return jsonError("Too many updates, try again in a few minutes.", 429);
    }
    const ctx = getPvpContext();
    await ctx.store.setTimeZone(userId, body.timeZone, new Date(ctx.now()).toISOString());
    return jsonOk({ ok: true, timeZone: body.timeZone });
  } catch (error) {
    logError("PvP scheduler: could not save time zone", error);
    return jsonError("Could not save time zone. Try again.", 503);
  }
}
