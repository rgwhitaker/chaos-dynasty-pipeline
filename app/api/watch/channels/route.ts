import { requireWatchActor } from "@/lib/watchParty/access";
import { parseChannelInput, isStreamPlatform } from "@/lib/watchParty/channels";
import { resolveYoutubeChannelId } from "@/lib/watchParty/detection";
import { jsonError, jsonOk, readJson } from "@/lib/watchParty/http";
import { loadWatchLeague } from "@/lib/watchParty/league";
import { canManageStreams } from "@/lib/watchParty/rules";
import { getWatchPartyStore } from "@/lib/watchParty/store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

async function resolveTarget(body: Record<string, unknown>, actorId: string): Promise<string | null> {
  const raw = body.coachDiscordUserId;
  if (raw === undefined || raw === null || raw === "") return actorId;
  if (typeof raw !== "string" || !/^\d{5,25}$/.test(raw)) return null;
  const league = await loadWatchLeague();
  return league.coaches.some((c) => c.discordUserId === raw) ? raw : null;
}

export async function POST(request: Request) {
  const auth = await requireWatchActor(request, { mutation: true });
  if (!auth.ok) return jsonError(auth.error, auth.status);
  const body = await readJson(request);
  if (!body) return jsonError("Invalid JSON body.", 400);

  const target = await resolveTarget(body, auth.actor.discordUserId!);
  if (!target) return jsonError("Unknown coach.", 400);
  const rule = canManageStreams(auth.actor, target);
  if (!rule.ok) return jsonError(rule.error, rule.status);

  const store = getWatchPartyStore();
  if (!store) return jsonError("Stream storage is not configured.", 503);

  const parsed = parseChannelInput(body.channel, body.platform);
  if ("error" in parsed) return jsonError(parsed.error, 400);

  let youtubeChannelId = parsed.youtubeChannelId ?? null;
  if (parsed.platform === "youtube" && !youtubeChannelId) {
    youtubeChannelId = await resolveYoutubeChannelId(parsed.url);
  }

  try {
    await store.upsertChannel({
      discordUserId: target,
      platform: parsed.platform,
      handle: parsed.handle,
      url: parsed.url,
      youtubeChannelId,
      updatedBy: auth.actor.discordUserId!,
    });
  } catch (error) {
    console.error("Failed to save stream channel", error);
    return jsonError("Could not save the channel.", 500);
  }
  return jsonOk({ ok: true, platform: parsed.platform, handle: parsed.handle, youtubeChannelId });
}

export async function DELETE(request: Request) {
  const auth = await requireWatchActor(request, { mutation: true });
  if (!auth.ok) return jsonError(auth.error, auth.status);
  const body = await readJson(request);
  if (!body) return jsonError("Invalid JSON body.", 400);
  if (!isStreamPlatform(body.platform)) return jsonError("Pick a platform.", 400);

  const target = await resolveTarget(body, auth.actor.discordUserId!);
  if (!target) return jsonError("Unknown coach.", 400);
  const rule = canManageStreams(auth.actor, target);
  if (!rule.ok) return jsonError(rule.error, rule.status);

  const store = getWatchPartyStore();
  if (!store) return jsonError("Stream storage is not configured.", 503);
  try {
    await store.deleteChannel(target, body.platform);
  } catch (error) {
    console.error("Failed to remove stream channel", error);
    return jsonError("Could not remove the channel.", 500);
  }
  return jsonOk({ ok: true });
}
