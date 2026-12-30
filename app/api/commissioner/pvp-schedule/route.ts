import { logError } from "@/bot/logger";
import { requireCommissioner } from "@/lib/auth/commissioner";
import { getPvpContext } from "@/lib/pvpScheduler/context";
import { parsePvpGameKey } from "@/lib/pvpScheduler/http";
import { resetSchedule } from "@/lib/pvpScheduler/service";
import { isValidTimeZone } from "@/lib/pvpScheduler/time";
import { commissionerGame } from "@/lib/pvpScheduler/view";
import { jsonError, jsonOk, readJson } from "@/lib/watchParty/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const auth = await requireCommissioner(request);
  if (!auth.ok) return jsonError(auth.error, auth.status);
  try {
    const ctx = getPvpContext();
    const week = await ctx.getWeek();
    const period = week.apiPeriodKey ?? null;
    const [rows, zones] = await Promise.all([
      ctx.store.listForCommissioner(ctx.dynastyId(), period),
      ctx.store.getTimeZones([auth.discordUserId]),
    ]);
    const zone = zones.get(auth.discordUserId);
    return jsonOk({
      games: rows.map((row) => commissionerGame(row, period)),
      viewerTimeZone: isValidTimeZone(zone) ? zone : null,
    });
  } catch (error) {
    logError("PvP scheduler: Commissioner could not load games", error);
    return jsonError("Could not load PvP schedules.", 503);
  }
}

export async function POST(request: Request) {
  const auth = await requireCommissioner(request);
  if (!auth.ok) return jsonError(auth.error, auth.status);
  const body = await readJson(request);
  if (!body) return jsonError("Invalid JSON body.", 400);
  const gameKey = parsePvpGameKey(body.gameKey);
  if (body.action !== "reset" || !gameKey || (body.resend !== undefined && typeof body.resend !== "boolean")) {
    return jsonError("Provide action reset, a valid gameKey, and an optional resend flag.", 400);
  }
  try {
    const ctx = getPvpContext();
    const result = await resetSchedule(ctx, gameKey, body.resend === true);
    if (!result.ok) return jsonError(result.error, result.status);
    return jsonOk({ ok: true, gameKey, resend: body.resend === true });
  } catch (error) {
    logError("PvP scheduler: Commissioner reset failed", error);
    return jsonError("Could not reset this game.", 503);
  }
}
