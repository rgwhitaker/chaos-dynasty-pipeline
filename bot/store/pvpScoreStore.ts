import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseServiceClient, hasSupabaseServiceCredentials } from "@/lib/supabase/service";

export interface ScoreDetails {
  year?: number;
  week?: string;
  teamOneId?: string;
  teamOneName?: string;
  teamOneCoach?: string;
  teamOneScore?: number;
  teamTwoId?: string;
  teamTwoName?: string;
  teamTwoCoach?: string;
  teamTwoScore?: number;
  homeTeamId?: string;
  homeCoach?: string;
}

export interface ScoreDraft {
  id: string;
  guildId: string;
  channelId: string;
  reporterId: string;
  historyRevisionId?: string;
  details: ScoreDetails;
  updatedAt: string;
}

export interface PvpScore extends Required<Omit<ScoreDetails, "homeTeamId" | "homeCoach" | "teamOneCoach" | "teamTwoCoach">> {
  id: string;
  revisionId: string;
  guildId: string;
  channelId: string;
  reporterId: string;
  homeTeamId?: string;
  teamOneCoach?: string;
  teamTwoCoach?: string;
  confirmedAt: string;
}

export type ConfirmScoreResult = "saved" | "duplicate" | "conflict" | "missing" | "blocked" | "history_changed";

export interface PvpScoreStore {
  getDraft(guildId: string, channelId: string, reporterId: string): Promise<ScoreDraft | undefined>;
  getDraftById(id: string): Promise<ScoreDraft | undefined>;
  saveDraft(draft: ScoreDraft): Promise<void>;
  deleteDraft(id: string, reporterId: string): Promise<void>;
  confirmDraft(id: string, reporterId: string, replace: boolean, channelIds: string[], expectedRevisionId?: string): Promise<ConfirmScoreResult>;
  findScore(guildId: string, channelIds: string[], details: ScoreDetails): Promise<PvpScore | undefined>;
  listScores(guildId: string, channelIds: string[], limit: number, offset?: number): Promise<PvpScore[]>;
}

function isComplete(details: ScoreDetails): details is Required<Omit<ScoreDetails, "homeTeamId" | "homeCoach" | "teamOneCoach" | "teamTwoCoach">> & ScoreDetails {
  return details.year !== undefined && Boolean(details.week && details.teamOneId && details.teamOneName &&
    details.teamTwoId && details.teamTwoName) &&
    details.teamOneScore !== undefined && details.teamTwoScore !== undefined;
}

export class InMemoryPvpScoreStore implements PvpScoreStore {
  private drafts = new Map<string, ScoreDraft>();
  private scores = new Map<string, PvpScore>();

  async getDraft(guildId: string, channelId: string, reporterId: string): Promise<ScoreDraft | undefined> {
    return [...this.drafts.values()].find((draft) =>
      draft.guildId === guildId && draft.channelId === channelId && draft.reporterId === reporterId);
  }

  async getDraftById(id: string): Promise<ScoreDraft | undefined> {
    return this.drafts.get(id);
  }

  async saveDraft(draft: ScoreDraft): Promise<void> {
    const previous = await this.getDraft(draft.guildId, draft.channelId, draft.reporterId);
    if (previous) this.drafts.delete(previous.id);
    this.drafts.set(draft.id, draft);
  }

  async deleteDraft(id: string, reporterId: string): Promise<void> {
    if (this.drafts.get(id)?.reporterId === reporterId) this.drafts.delete(id);
  }

  async confirmDraft(id: string, reporterId: string, replace: boolean, channelIds: string[], expectedRevisionId?: string): Promise<ConfirmScoreResult> {
    const draft = this.drafts.get(id);
    if (!draft || draft.reporterId !== reporterId) return "missing";
    if (!channelIds.includes(draft.channelId)) return "blocked";
    if (!isComplete(draft.details)) throw new Error("Cannot confirm an incomplete score.");
    const details = draft.details;
    const key = JSON.stringify([draft.guildId, details.year, details.week, details.teamOneId, details.teamTwoId]);
    const previous = this.scores.get(key);
    if (previous) {
      if (!channelIds.includes(previous.channelId)) return "blocked";
      if (previous.teamOneScore === details.teamOneScore && previous.teamTwoScore === details.teamTwoScore &&
          (!details.homeTeamId || previous.homeTeamId === details.homeTeamId) &&
          (!details.teamOneCoach || !previous.teamOneCoach || previous.teamOneCoach === details.teamOneCoach) &&
          (!details.teamTwoCoach || !previous.teamTwoCoach || previous.teamTwoCoach === details.teamTwoCoach)) {
        if ((!previous.teamOneCoach && details.teamOneCoach) || (!previous.teamTwoCoach && details.teamTwoCoach)) {
          this.scores.set(key, {
            ...previous, revisionId: id,
            teamOneCoach: previous.teamOneCoach ?? details.teamOneCoach,
            teamTwoCoach: previous.teamTwoCoach ?? details.teamTwoCoach,
          });
        }
        this.drafts.delete(id);
        return "duplicate";
      }
      if (!replace) return "conflict";
      if (previous.revisionId !== expectedRevisionId) return "conflict";
    } else if (replace) {
      return "missing";
    }
    this.scores.set(key, {
      ...details,
      id: previous?.id ?? id,
      revisionId: id,
      guildId: draft.guildId,
      channelId: draft.channelId,
      reporterId,
      confirmedAt: new Date().toISOString(),
    });
    this.drafts.delete(id);
    return "saved";
  }

  async listScores(guildId: string, channelIds: string[], limit: number, offset = 0): Promise<PvpScore[]> {
    return [...this.scores.values()]
      .filter((score) => score.guildId === guildId && channelIds.includes(score.channelId))
      .sort((a, b) => b.confirmedAt.localeCompare(a.confirmedAt) || a.id.localeCompare(b.id))
      .slice(offset, offset + limit);
  }

  async findScore(guildId: string, channelIds: string[], details: ScoreDetails): Promise<PvpScore | undefined> {
    if (!isComplete(details)) return undefined;
    const key = JSON.stringify([guildId, details.year, details.week, details.teamOneId, details.teamTwoId]);
    const score = this.scores.get(key);
    return score && channelIds.includes(score.channelId) ? score : undefined;
  }

  clearMemory(reporterId?: string): void {
    if (reporterId) {
      for (const [id, draft] of this.drafts) if (draft.reporterId === reporterId) this.drafts.delete(id);
    } else {
      this.drafts.clear();
      this.scores.clear();
    }
  }
}

interface DraftRow {
  id: string;
  guild_id: string;
  channel_id: string;
  reporter_id: string;
  history_revision_id: string | null;
  details: ScoreDetails;
  updated_at: string;
}

interface ScoreRow {
  id: string;
  revision_id: string;
  guild_id: string;
  channel_id: string;
  reporter_id: string;
  season_year: number;
  week: string;
  team_one_id: string;
  team_one_name: string;
  team_one_score: number;
  team_one_coach: string | null;
  team_two_id: string;
  team_two_name: string;
  team_two_score: number;
  team_two_coach: string | null;
  home_team_id: string | null;
  confirmed_at: string;
}

function draftFromRow(row: DraftRow): ScoreDraft {
  return {
    id: row.id, guildId: row.guild_id, channelId: row.channel_id,
    reporterId: row.reporter_id, details: row.details, updatedAt: row.updated_at,
    historyRevisionId: row.history_revision_id ?? undefined,
  };
}

function scoreFromRow(row: ScoreRow): PvpScore {
  return {
    id: row.id, revisionId: row.revision_id, guildId: row.guild_id, channelId: row.channel_id,
    reporterId: row.reporter_id, year: row.season_year, week: row.week,
    teamOneId: row.team_one_id, teamOneName: row.team_one_name, teamOneScore: row.team_one_score,
    teamOneCoach: row.team_one_coach ?? undefined,
    teamTwoId: row.team_two_id, teamTwoName: row.team_two_name, teamTwoScore: row.team_two_score,
    teamTwoCoach: row.team_two_coach ?? undefined,
    homeTeamId: row.home_team_id ?? undefined, confirmedAt: row.confirmed_at,
  };
}

export class SupabasePvpScoreStore implements PvpScoreStore {
  constructor(private readonly client: SupabaseClient) {}

  async getDraft(guildId: string, channelId: string, reporterId: string): Promise<ScoreDraft | undefined> {
    const { data, error } = await this.client.from("pvp_score_drafts").select("*")
      .eq("guild_id", guildId).eq("channel_id", channelId).eq("reporter_id", reporterId)
      .maybeSingle<DraftRow>();
    if (error) throw new Error(`Failed to load score draft: ${error.message}`);
    return data ? draftFromRow(data) : undefined;
  }

  async getDraftById(id: string): Promise<ScoreDraft | undefined> {
    const { data, error } = await this.client.from("pvp_score_drafts").select("*")
      .eq("id", id).maybeSingle<DraftRow>();
    if (error) throw new Error(`Failed to load score draft: ${error.message}`);
    return data ? draftFromRow(data) : undefined;
  }

  async saveDraft(draft: ScoreDraft): Promise<void> {
    const { error } = await this.client.from("pvp_score_drafts").upsert({
      id: draft.id, guild_id: draft.guildId, channel_id: draft.channelId,
      reporter_id: draft.reporterId, details: draft.details, updated_at: draft.updatedAt,
      history_revision_id: draft.historyRevisionId ?? null,
    }, { onConflict: "guild_id,channel_id,reporter_id" });
    if (error) throw new Error(`Failed to save score draft: ${error.message}`);
  }

  async deleteDraft(id: string, reporterId: string): Promise<void> {
    const { error } = await this.client.from("pvp_score_drafts").delete().eq("id", id).eq("reporter_id", reporterId);
    if (error) throw new Error(`Failed to delete score draft: ${error.message}`);
  }

  async confirmDraft(id: string, reporterId: string, replace: boolean, channelIds: string[], expectedRevisionId?: string): Promise<ConfirmScoreResult> {
    const { data, error } = await this.client.rpc("confirm_pvp_score", {
      p_draft_id: id, p_reporter_id: reporterId, p_replace: replace, p_channel_ids: channelIds,
      p_expected_revision_id: expectedRevisionId ?? null,
    });
    if (error) throw new Error(`Failed to confirm score: ${error.message}`);
    if (data !== "saved" && data !== "duplicate" && data !== "conflict" && data !== "missing" &&
        data !== "blocked" && data !== "history_changed") {
      throw new Error("Unexpected score confirmation result.");
    }
    return data;
  }

  async listScores(guildId: string, channelIds: string[], limit: number, offset = 0): Promise<PvpScore[]> {
    if (!channelIds.length) return [];
    const { data, error } = await this.client.from("pvp_scores").select("*")
      .eq("guild_id", guildId).in("channel_id", channelIds)
      .order("confirmed_at", { ascending: false }).order("id", { ascending: true })
      .range(offset, offset + limit - 1).returns<ScoreRow[]>();
    if (error) throw new Error(`Failed to load reported scores: ${error.message}`);
    if (!data) throw new Error("Failed to load reported scores: no data returned.");
    return data.map(scoreFromRow);
  }

  async findScore(guildId: string, channelIds: string[], details: ScoreDetails): Promise<PvpScore | undefined> {
    if (!isComplete(details) || !channelIds.length) return undefined;
    const { data, error } = await this.client.from("pvp_scores").select("*")
      .eq("guild_id", guildId).in("channel_id", channelIds)
      .eq("season_year", details.year).eq("week", details.week)
      .eq("team_one_id", details.teamOneId).eq("team_two_id", details.teamTwoId)
      .maybeSingle<ScoreRow>();
    if (error) throw new Error(`Failed to load matching score: ${error.message}`);
    return data ? scoreFromRow(data) : undefined;
  }
}

const globalForScores = globalThis as typeof globalThis & { pvpScoreStore?: PvpScoreStore };

export function getPvpScoreStore(): PvpScoreStore {
  if (!globalForScores.pvpScoreStore) {
    if (hasSupabaseServiceCredentials()) {
      globalForScores.pvpScoreStore = new SupabasePvpScoreStore(getSupabaseServiceClient());
    } else {
      console.warn("[pvp-score-store] Supabase credentials not found; scores will not persist across restarts.");
      globalForScores.pvpScoreStore = new InMemoryPvpScoreStore();
    }
  }
  return globalForScores.pvpScoreStore;
}

/** The Supabase deletion RPC already clears scores atomically; mirror it locally. */
export function clearInMemoryScoreState(reporterId?: string): void {
  if (globalForScores.pvpScoreStore instanceof InMemoryPvpScoreStore) {
    globalForScores.pvpScoreStore.clearMemory(reporterId);
  }
}
