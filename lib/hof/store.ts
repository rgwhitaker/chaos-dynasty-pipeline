import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseServiceClient, hasSupabaseServiceCredentials } from "@/lib/supabase/service";
import type {
  HallOfFameInductee,
  HallOfFameProposalDraft,
  HallOfFameSchool,
  HallOfFameSource,
  HallOfFameStatus,
} from "./types";

interface HallOfFameRow {
  id: string;
  coach_id: string;
  status: HallOfFameStatus;
  source: HallOfFameSource;
  game_version: string;
  dynasty_id: string | null;
  season_year: number | null;
  years_label: string;
  schools_json: HallOfFameSchool[] | null;
  criterion_key: string;
  criterion_label: string;
  headline: string;
  achievements_json: string[] | null;
  citation: string | null;
  snapshot_avatar_url: string | null;
  snapshot_display_name: string;
  proposed_at: string;
  reviewed_at: string | null;
  reviewed_by_discord_id: string | null;
  review_note: string | null;
  idempotency_key: string | null;
}

function mapRow(row: HallOfFameRow): HallOfFameInductee {
  return {
    id: row.id,
    coachId: row.coach_id,
    status: row.status,
    source: row.source,
    gameVersion: row.game_version,
    dynastyId: row.dynasty_id,
    seasonYear: row.season_year,
    yearsLabel: row.years_label,
    schools: Array.isArray(row.schools_json) ? row.schools_json : [],
    criterionKey: row.criterion_key,
    criterionLabel: row.criterion_label,
    headline: row.headline,
    achievements: Array.isArray(row.achievements_json) ? row.achievements_json : [],
    citation: row.citation,
    snapshotAvatarUrl: row.snapshot_avatar_url,
    snapshotDisplayName: row.snapshot_display_name,
    proposedAt: row.proposed_at,
    reviewedAt: row.reviewed_at,
    reviewedByDiscordId: row.reviewed_by_discord_id,
    reviewNote: row.review_note,
    idempotencyKey: row.idempotency_key,
  };
}

export interface HallOfFameRepository {
  listInductees(filter?: { status?: HallOfFameStatus; gameVersion?: string }): Promise<HallOfFameInductee[]>;
  queueAutoProposals(proposals: readonly HallOfFameProposalDraft[]): Promise<{ inserted: number; skipped: number }>;
  reviewProposal(input: {
    id: string;
    decision: "approved" | "rejected";
    reviewerDiscordId: string;
    citation?: string | null;
    reviewNote?: string | null;
  }): Promise<HallOfFameInductee>;
  createManualInduction(input: {
    coachId: string;
    gameVersion: string;
    dynastyId?: string | null;
    seasonYear?: number | null;
    yearsLabel: string;
    schools: HallOfFameSchool[];
    headline: string;
    achievements: string[];
    citation: string;
    snapshotAvatarUrl: string | null;
    snapshotDisplayName: string;
    commissionerDiscordId: string;
  }): Promise<HallOfFameInductee>;
}

export class SupabaseHallOfFameStore implements HallOfFameRepository {
  constructor(private readonly client: SupabaseClient | null) {}

  async listInductees(filter?: {
    status?: HallOfFameStatus;
    gameVersion?: string;
  }): Promise<HallOfFameInductee[]> {
    if (!this.client) return [];
    let query = this.client
      .from("hall_of_fame_inductees")
      .select("*")
      .order("season_year", { ascending: false, nullsFirst: false })
      .order("proposed_at", { ascending: false });

    if (filter?.status) {
      query = query.eq("status", filter.status);
    }
    if (filter?.gameVersion) {
      query = query.eq("game_version", filter.gameVersion);
    }

    const { data, error } = await query;
    if (error || !data) return [];
    return (data as HallOfFameRow[]).map(mapRow);
  }

  /**
   * Auto-proposals ALWAYS enter with status = "pending" and never auto-publish.
   * Deduplicated via idempotency_key so rollover retries are safe.
   */
  async queueAutoProposals(
    proposals: readonly HallOfFameProposalDraft[],
  ): Promise<{ inserted: number; skipped: number }> {
    if (!this.client || proposals.length === 0) {
      return { inserted: 0, skipped: proposals.length };
    }

    let inserted = 0;
    let skipped = 0;
    for (const draft of proposals) {
      const { error } = await this.client.from("hall_of_fame_inductees").insert({
        coach_id: draft.coachId,
        status: "pending",
        source: "auto_proposal",
        game_version: draft.gameVersion,
        dynasty_id: draft.dynastyId,
        season_year: draft.seasonYear,
        years_label: draft.yearsLabel,
        schools_json: draft.schools,
        criterion_key: draft.criterionKey,
        criterion_label: draft.criterionLabel,
        headline: draft.headline,
        achievements_json: draft.achievements,
        citation: null,
        snapshot_avatar_url: draft.snapshotAvatarUrl,
        snapshot_display_name: draft.snapshotDisplayName,
        idempotency_key: draft.idempotencyKey,
      });

      if (error) {
        if (error.code === "23505") {
          skipped += 1;
          continue;
        }
        throw new Error(`Failed to queue Hall of Fame proposal: ${error.message}`);
      }
      inserted += 1;
    }

    return { inserted, skipped };
  }

  async reviewProposal(input: {
    id: string;
    decision: "approved" | "rejected";
    reviewerDiscordId: string;
    citation?: string | null;
    reviewNote?: string | null;
  }): Promise<HallOfFameInductee> {
    if (!this.client) throw new Error("Supabase service credentials are required.");
    if (!input.reviewerDiscordId.trim()) {
      throw new Error("Commissioner reviewer Discord ID is required.");
    }

    const patch: Record<string, unknown> = {
      status: input.decision,
      reviewed_at: new Date().toISOString(),
      reviewed_by_discord_id: input.reviewerDiscordId,
      review_note: input.reviewNote?.trim() || null,
    };
    if (input.citation !== undefined) {
      patch.citation = input.citation?.trim() || null;
    }

    const { data, error } = await this.client
      .from("hall_of_fame_inductees")
      .update(patch)
      .eq("id", input.id)
      .select("*")
      .single();

    if (error || !data) {
      throw new Error(`Failed to review Hall of Fame proposal: ${error?.message ?? "not found"}`);
    }
    return mapRow(data as HallOfFameRow);
  }

  async createManualInduction(input: {
    coachId: string;
    gameVersion: string;
    dynastyId?: string | null;
    seasonYear?: number | null;
    yearsLabel: string;
    schools: HallOfFameSchool[];
    headline: string;
    achievements: string[];
    citation: string;
    snapshotAvatarUrl: string | null;
    snapshotDisplayName: string;
    commissionerDiscordId: string;
  }): Promise<HallOfFameInductee> {
    if (!this.client) throw new Error("Supabase service credentials are required.");
    const citation = input.citation.trim();
    if (citation.length < 10) {
      throw new Error("A written citation of at least 10 characters is required for manual induction.");
    }
    const headline = input.headline.trim();
    if (!headline) {
      throw new Error("A plaque headline is required.");
    }

    const now = new Date().toISOString();
    const { data, error } = await this.client
      .from("hall_of_fame_inductees")
      .insert({
        coach_id: input.coachId,
        status: "approved",
        source: "commissioner_manual",
        game_version: input.gameVersion.trim() || "CFB 27",
        dynasty_id: input.dynastyId ?? null,
        season_year: input.seasonYear ?? null,
        years_label: input.yearsLabel.trim() || String(input.seasonYear ?? "All-Time"),
        schools_json: input.schools,
        criterion_key: "commissioner_citation",
        criterion_label: "Commissioner Citation",
        headline,
        achievements_json: input.achievements.filter((a) => a.trim().length > 0),
        citation,
        snapshot_avatar_url: input.snapshotAvatarUrl,
        snapshot_display_name: input.snapshotDisplayName,
        proposed_at: now,
        reviewed_at: now,
        reviewed_by_discord_id: input.commissionerDiscordId,
        review_note: "Manual induction by Commissioner",
        idempotency_key: null,
      })
      .select("*")
      .single();

    if (error || !data) {
      throw new Error(`Failed to create manual Hall of Fame induction: ${error?.message ?? "unknown"}`);
    }
    return mapRow(data as HallOfFameRow);
  }
}

/** In-memory Hall of Fame repository for unit tests (enforces the exact same approval gate). */
export class InMemoryHallOfFameStore implements HallOfFameRepository {
  private readonly rows: HallOfFameInductee[] = [];

  async listInductees(filter?: {
    status?: HallOfFameStatus;
    gameVersion?: string;
  }): Promise<HallOfFameInductee[]> {
    return this.rows.filter((r) => {
      if (filter?.status && r.status !== filter.status) return false;
      if (filter?.gameVersion && r.gameVersion !== filter.gameVersion) return false;
      return true;
    });
  }

  async queueAutoProposals(
    proposals: readonly HallOfFameProposalDraft[],
  ): Promise<{ inserted: number; skipped: number }> {
    let inserted = 0;
    let skipped = 0;
    for (const draft of proposals) {
      if (this.rows.some((r) => r.idempotencyKey === draft.idempotencyKey)) {
        skipped += 1;
        continue;
      }
      this.rows.push({
        id: `hof-${this.rows.length + 1}`,
        coachId: draft.coachId,
        status: "pending",
        source: "auto_proposal",
        gameVersion: draft.gameVersion,
        dynastyId: draft.dynastyId,
        seasonYear: draft.seasonYear,
        yearsLabel: draft.yearsLabel,
        schools: draft.schools,
        criterionKey: draft.criterionKey,
        criterionLabel: draft.criterionLabel,
        headline: draft.headline,
        achievements: draft.achievements,
        citation: null,
        snapshotAvatarUrl: draft.snapshotAvatarUrl,
        snapshotDisplayName: draft.snapshotDisplayName,
        proposedAt: new Date().toISOString(),
        reviewedAt: null,
        reviewedByDiscordId: null,
        reviewNote: null,
        idempotencyKey: draft.idempotencyKey,
      });
      inserted += 1;
    }
    return { inserted, skipped };
  }

  async reviewProposal(input: {
    id: string;
    decision: "approved" | "rejected";
    reviewerDiscordId: string;
    citation?: string | null;
    reviewNote?: string | null;
  }): Promise<HallOfFameInductee> {
    if (!input.reviewerDiscordId.trim()) {
      throw new Error("Commissioner reviewer Discord ID is required.");
    }
    const row = this.rows.find((r) => r.id === input.id);
    if (!row) throw new Error("Hall of Fame proposal not found.");
    row.status = input.decision;
    row.reviewedAt = new Date().toISOString();
    row.reviewedByDiscordId = input.reviewerDiscordId;
    row.reviewNote = input.reviewNote?.trim() || null;
    if (input.citation !== undefined) {
      row.citation = input.citation?.trim() || null;
    }
    return { ...row };
  }

  async createManualInduction(input: {
    coachId: string;
    gameVersion: string;
    dynastyId?: string | null;
    seasonYear?: number | null;
    yearsLabel: string;
    schools: HallOfFameSchool[];
    headline: string;
    achievements: string[];
    citation: string;
    snapshotAvatarUrl: string | null;
    snapshotDisplayName: string;
    commissionerDiscordId: string;
  }): Promise<HallOfFameInductee> {
    const citation = input.citation.trim();
    if (citation.length < 10) {
      throw new Error("A written citation of at least 10 characters is required for manual induction.");
    }
    const now = new Date().toISOString();
    const record: HallOfFameInductee = {
      id: `hof-${this.rows.length + 1}`,
      coachId: input.coachId,
      status: "approved",
      source: "commissioner_manual",
      gameVersion: input.gameVersion.trim() || "CFB 27",
      dynastyId: input.dynastyId ?? null,
      seasonYear: input.seasonYear ?? null,
      yearsLabel: input.yearsLabel.trim() || String(input.seasonYear ?? "All-Time"),
      schools: input.schools,
      criterionKey: "commissioner_citation",
      criterionLabel: "Commissioner Citation",
      headline: input.headline.trim(),
      achievements: input.achievements.filter((a) => a.trim().length > 0),
      citation,
      snapshotAvatarUrl: input.snapshotAvatarUrl,
      snapshotDisplayName: input.snapshotDisplayName,
      proposedAt: now,
      reviewedAt: now,
      reviewedByDiscordId: input.commissionerDiscordId,
      reviewNote: "Manual induction by Commissioner",
      idempotencyKey: null,
    };
    this.rows.push(record);
    return { ...record };
  }
}

export function getHallOfFameStore(): SupabaseHallOfFameStore {
  return new SupabaseHallOfFameStore(
    hasSupabaseServiceCredentials() ? getSupabaseServiceClient() : null,
  );
}
