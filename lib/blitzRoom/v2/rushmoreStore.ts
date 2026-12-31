import { getSupabaseServiceClient, hasSupabaseServiceCredentials } from "@/lib/supabase/service";

export interface RushmoreInsert {
  episodeId: string;
  leagueId: string | null;
  topic: string;
  lotteryOrder: string[];
  winner: string | null;
}

/*
  Records a delivered Mount Rushmore result. Callers start this after delivery and
  never await it, so a slow or failed insert cannot block or delay publishing.
*/
export async function insertRushmoreResult(row: RushmoreInsert): Promise<void> {
  if (!hasSupabaseServiceCredentials()) return;
  const supabase = getSupabaseServiceClient();
  const { error } = await supabase.from("dynasty_blitz_rushmore").insert({
    episode_id: row.episodeId,
    league_id: row.leagueId,
    topic: row.topic,
    lottery_order: row.lotteryOrder,
    winner: row.winner,
  });
  if (error) throw new Error(error.message);
}

export function rushmoreFromReport(report: unknown): Omit<RushmoreInsert, "episodeId" | "leagueId"> | null {
  if (!report || typeof report !== "object") return null;
  const log = (report as { v2RunLog?: unknown }).v2RunLog;
  if (!log || typeof log !== "object") return null;
  const rushmore = (log as { rushmore?: unknown }).rushmore;
  if (!rushmore || typeof rushmore !== "object") return null;
  const value = rushmore as { topic?: unknown; lotteryOrder?: unknown; winner?: unknown };
  if (typeof value.topic !== "string" || !value.topic) return null;
  const lotteryOrder = Array.isArray(value.lotteryOrder)
    ? value.lotteryOrder.filter((item): item is string => typeof item === "string")
    : [];
  const winner = value.winner === "MOE" || value.winner === "ICE" || value.winner === "VINNY" ? value.winner : null;
  return { topic: value.topic, lotteryOrder, winner };
}
