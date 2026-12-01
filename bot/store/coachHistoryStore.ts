import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseServiceClient, hasSupabaseServiceCredentials } from "@/lib/supabase/service";

export interface CoachAssignment {
  coach: string;
  program: string;
}

export interface CoachSeason {
  guildId: string;
  channelId: string;
  year: number;
  revisionId: string;
  assignments: CoachAssignment[];
}

export interface CoachDraft {
  id: string;
  guildId: string;
  channelId: string;
  reporterId: string;
  year: number;
  assignments: CoachAssignment[];
  expectedRevisionId?: string;
  updatedAt: string;
}

export type CoachConfirmResult = "saved" | "conflict" | "blocked" | "missing";

export interface CoachHistoryStore {
  getDraft(guildId: string, channelId: string, reporterId: string): Promise<CoachDraft | undefined>;
  getDraftById(id: string): Promise<CoachDraft | undefined>;
  saveDraft(draft: CoachDraft): Promise<void>;
  deleteDraft(id: string, reporterId: string): Promise<void>;
  listSeasons(guildId: string, channelIds: string[]): Promise<CoachSeason[]>;
  confirmDraft(id: string, reporterId: string, channelIds: string[]): Promise<CoachConfirmResult>;
}

export class InMemoryCoachHistoryStore implements CoachHistoryStore {
  private drafts = new Map<string, CoachDraft>();
  private seasons = new Map<string, CoachSeason>();

  async getDraft(guildId: string, channelId: string, reporterId: string): Promise<CoachDraft | undefined> {
    return [...this.drafts.values()].find((draft) =>
      draft.guildId === guildId && draft.channelId === channelId && draft.reporterId === reporterId);
  }

  async getDraftById(id: string): Promise<CoachDraft | undefined> {
    return this.drafts.get(id);
  }

  async saveDraft(draft: CoachDraft): Promise<void> {
    const previous = await this.getDraft(draft.guildId, draft.channelId, draft.reporterId);
    if (previous) this.drafts.delete(previous.id);
    this.drafts.set(draft.id, draft);
  }

  async deleteDraft(id: string, reporterId: string): Promise<void> {
    if (this.drafts.get(id)?.reporterId === reporterId) this.drafts.delete(id);
  }

  async listSeasons(guildId: string, channelIds: string[]): Promise<CoachSeason[]> {
    return [...this.seasons.values()].filter((season) =>
      season.guildId === guildId && channelIds.includes(season.channelId));
  }

  async confirmDraft(id: string, reporterId: string, channelIds: string[]): Promise<CoachConfirmResult> {
    const draft = this.drafts.get(id);
    if (!draft || draft.reporterId !== reporterId) return "missing";
    if (!channelIds.includes(draft.channelId)) return "blocked";
    const key = JSON.stringify([draft.guildId, draft.year]);
    const existing = this.seasons.get(key);
    if (existing && !channelIds.includes(existing.channelId)) return "blocked";
    if (existing?.revisionId !== draft.expectedRevisionId) return "conflict";
    this.seasons.set(key, {
      guildId: draft.guildId, channelId: draft.channelId, year: draft.year,
      revisionId: draft.id, assignments: draft.assignments,
    });
    this.drafts.delete(id);
    return "saved";
  }

  clearMemory(reporterId?: string): void {
    if (reporterId) {
      for (const [id, draft] of this.drafts) if (draft.reporterId === reporterId) this.drafts.delete(id);
    } else {
      this.drafts.clear();
      this.seasons.clear();
    }
  }
}

interface SeasonRow {
  guild_id: string;
  channel_id: string;
  season_year: number;
  revision_id: string;
  assignments: CoachAssignment[];
}

interface DraftRow {
  id: string;
  guild_id: string;
  channel_id: string;
  reporter_id: string;
  season_year: number;
  assignments: CoachAssignment[];
  expected_revision_id: string | null;
  updated_at: string;
}

function draftFromRow(row: DraftRow): CoachDraft {
  return {
    id: row.id, guildId: row.guild_id, channelId: row.channel_id, reporterId: row.reporter_id,
    year: row.season_year, assignments: row.assignments,
    expectedRevisionId: row.expected_revision_id ?? undefined, updatedAt: row.updated_at,
  };
}

export class SupabaseCoachHistoryStore implements CoachHistoryStore {
  constructor(private readonly client: SupabaseClient) {}

  async getDraft(guildId: string, channelId: string, reporterId: string): Promise<CoachDraft | undefined> {
    const { data, error } = await this.client.from("coach_history_drafts").select("*")
      .eq("guild_id", guildId).eq("channel_id", channelId).eq("reporter_id", reporterId).maybeSingle<DraftRow>();
    if (error) throw new Error(`Failed to load coach history draft: ${error.message}`);
    return data ? draftFromRow(data) : undefined;
  }

  async getDraftById(id: string): Promise<CoachDraft | undefined> {
    const { data, error } = await this.client.from("coach_history_drafts").select("*").eq("id", id).maybeSingle<DraftRow>();
    if (error) throw new Error(`Failed to load coach history draft: ${error.message}`);
    return data ? draftFromRow(data) : undefined;
  }

  async saveDraft(draft: CoachDraft): Promise<void> {
    const { error } = await this.client.from("coach_history_drafts").upsert({
      id: draft.id, guild_id: draft.guildId, channel_id: draft.channelId, reporter_id: draft.reporterId,
      season_year: draft.year, assignments: draft.assignments,
      expected_revision_id: draft.expectedRevisionId ?? null, updated_at: draft.updatedAt,
    }, { onConflict: "guild_id,channel_id,reporter_id" });
    if (error) throw new Error(`Failed to save coach history draft: ${error.message}`);
  }

  async deleteDraft(id: string, reporterId: string): Promise<void> {
    const { error } = await this.client.from("coach_history_drafts").delete().eq("id", id).eq("reporter_id", reporterId);
    if (error) throw new Error(`Failed to delete coach history draft: ${error.message}`);
  }

  async listSeasons(guildId: string, channelIds: string[]): Promise<CoachSeason[]> {
    if (!channelIds.length) return [];
    const { data, error } = await this.client.from("coach_history").select("*")
      .eq("guild_id", guildId).in("channel_id", channelIds).returns<SeasonRow[]>();
    if (error) throw new Error(`Failed to load coach history: ${error.message}`);
    return (data ?? []).map((row) => ({
      guildId: row.guild_id, channelId: row.channel_id, year: row.season_year,
      revisionId: row.revision_id, assignments: row.assignments,
    }));
  }

  async confirmDraft(id: string, reporterId: string, channelIds: string[]): Promise<CoachConfirmResult> {
    const { data, error } = await this.client.rpc("confirm_coach_history", {
      p_draft_id: id, p_reporter_id: reporterId, p_channel_ids: channelIds,
    });
    if (error) throw new Error(`Failed to confirm coach history: ${error.message}`);
    if (data !== "saved" && data !== "conflict" && data !== "blocked" && data !== "missing") {
      throw new Error("Unexpected coach history confirmation result.");
    }
    return data;
  }
}

const globalForHistory = globalThis as typeof globalThis & { coachHistoryStore?: CoachHistoryStore };

export function getCoachHistoryStore(): CoachHistoryStore {
  if (!globalForHistory.coachHistoryStore) {
    if (hasSupabaseServiceCredentials()) {
      globalForHistory.coachHistoryStore = new SupabaseCoachHistoryStore(getSupabaseServiceClient());
    } else {
      console.warn("[coach-history-store] Supabase credentials not found; coach history will not persist across restarts.");
      globalForHistory.coachHistoryStore = new InMemoryCoachHistoryStore();
    }
  }
  return globalForHistory.coachHistoryStore;
}

export function clearInMemoryCoachHistory(reporterId?: string): void {
  if (globalForHistory.coachHistoryStore instanceof InMemoryCoachHistoryStore) {
    globalForHistory.coachHistoryStore.clearMemory(reporterId);
  }
}
