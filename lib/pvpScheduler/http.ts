import { getSupabaseServiceClient } from "@/lib/supabase/service";
import type { ViewerCoach } from "@/lib/auth/webSession";

export function parsePvpGameKey(raw: unknown): number | null {
  if (typeof raw === "number") return Number.isSafeInteger(raw) && raw > 0 ? raw : null;
  if (typeof raw !== "string" || !/^[1-9]\d{0,14}$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) ? n : null;
}

/* Sync accounts can never act as a coach. */
export async function isSyncViewer(viewer: Pick<ViewerCoach, "discordUserId" | "displayName">): Promise<boolean> {
  if (viewer.displayName?.trim().toLowerCase() === "pc-sync-01") return true;
  if (!viewer.discordUserId) return false;
  const { data, error } = await getSupabaseServiceClient()
    .from("coaches")
    .select("display_name,gamertag,slug")
    .eq("discord_user_id", viewer.discordUserId)
    .maybeSingle();
  if (error) throw new Error("Could not verify coach identity.");
  if (!data) return false;
  return [data.display_name, data.gamertag, data.slug].some(
    (v) => typeof v === "string" && v.trim().toLowerCase() === "pc-sync-01",
  );
}
