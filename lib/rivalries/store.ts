import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseServiceClient, hasSupabaseServiceCredentials } from "@/lib/supabase/service";
import type { RivalryRename } from "./compute";

const TABLE = "rivalry_renames";

export async function listRivalryRenames(): Promise<RivalryRename[]> {
  if (!hasSupabaseServiceCredentials()) return [];
  try {
    const client: SupabaseClient = getSupabaseServiceClient();
    const { data, error } = await client.from(TABLE).select("rivalry_key, rivalry_name, trophy_name");
    if (error) return [];
    return (data ?? []).map((r) => ({
      rivalryKey: String(r.rivalry_key),
      rivalryName: r.rivalry_name ? String(r.rivalry_name) : null,
      trophyName: r.trophy_name ? String(r.trophy_name) : null,
    }));
  } catch {
    return [];
  }
}

/** Save Commissioner names. Blank names restore the generated defaults. */
export async function saveRivalryRename(input: {
  rivalryKey: string;
  rivalryName: string | null;
  trophyName: string | null;
  updatedBy: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!hasSupabaseServiceCredentials()) return { ok: false, error: "Storage is not configured." };
  const client: SupabaseClient = getSupabaseServiceClient();
  if (!input.rivalryName && !input.trophyName) {
    const { error } = await client.from(TABLE).delete().eq("rivalry_key", input.rivalryKey);
    return error ? { ok: false, error: error.message } : { ok: true };
  }
  const { error } = await client.from(TABLE).upsert(
    {
      rivalry_key: input.rivalryKey,
      rivalry_name: input.rivalryName,
      trophy_name: input.trophyName,
      updated_by: input.updatedBy,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "rivalry_key" },
  );
  return error ? { ok: false, error: error.message } : { ok: true };
}
