import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseServiceClient, hasSupabaseServiceCredentials } from "@/lib/supabase/service";
import { buildFallbackCoaches, resolveActiveTenure } from "./seed";
import type {
  AvatarGenerationApproach,
  AvatarGenerationOption,
  AvatarGenerationStatus,
  CoachAvatarGeneration,
  CoachIdentity,
  CoachTenure,
  CoachWithTenures,
} from "./types";

interface CoachRow {
  id: string;
  discord_user_id: string;
  slug: string;
  display_name: string;
  gamertag: string | null;
  avatar_url: string | null;
  avatar_storage_path: string | null;
  avatar_updated_at: string | null;
  bio: string | null;
  created_at: string;
  updated_at: string;
}

interface CoachTenureRow {
  id: string;
  coach_id: string;
  game_version: string;
  dynasty_id: string;
  league_id: number | null;
  member_user_id: number | string | null;
  team_key: number | null;
  school_name: string;
  school_slug: string | null;
  start_season_year: number;
  end_season_year: number | null;
  is_active: boolean;
  notes: string | null;
}

interface AvatarGenerationRow {
  id: string;
  coach_id: string;
  requested_by_discord_id: string;
  source_storage_path: string | null;
  status: AvatarGenerationStatus;
  model: string;
  approach: AvatarGenerationApproach;
  options_json: AvatarGenerationOption[] | null;
  selected_index: number | null;
  image_count: number;
  estimated_cost_usd: number | string;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

function mapCoach(row: CoachRow): CoachIdentity {
  return {
    id: row.id,
    discordUserId: row.discord_user_id,
    slug: row.slug,
    displayName: row.display_name,
    gamertag: row.gamertag,
    avatarUrl: row.avatar_url,
    avatarStoragePath: row.avatar_storage_path,
    avatarUpdatedAt: row.avatar_updated_at,
    bio: row.bio,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapTenure(row: CoachTenureRow): CoachTenure {
  return {
    id: row.id,
    coachId: row.coach_id,
    gameVersion: row.game_version,
    dynastyId: row.dynasty_id,
    leagueId: row.league_id,
    memberUserId: row.member_user_id === null ? null : Number(row.member_user_id),
    teamKey: row.team_key,
    schoolName: row.school_name,
    schoolSlug: row.school_slug,
    startSeasonYear: row.start_season_year,
    endSeasonYear: row.end_season_year,
    isActive: row.is_active,
    notes: row.notes,
  };
}

function mapGeneration(row: AvatarGenerationRow): CoachAvatarGeneration {
  return {
    id: row.id,
    coachId: row.coach_id,
    requestedByDiscordId: row.requested_by_discord_id,
    sourceStoragePath: row.source_storage_path,
    status: row.status,
    model: row.model,
    approach: row.approach,
    options: Array.isArray(row.options_json) ? row.options_json : [],
    selectedIndex: row.selected_index,
    imageCount: row.image_count,
    estimatedCostUsd: Number(row.estimated_cost_usd ?? 0),
    errorMessage: row.error_message,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class CoachStore {
  constructor(private readonly client: SupabaseClient | null) {}

  async listCoachesWithTenures(): Promise<CoachWithTenures[]> {
    if (!this.client) return buildFallbackCoaches();

    const [{ data: coachRows, error: coachErr }, { data: tenureRows, error: tenureErr }] =
      await Promise.all([
        this.client.from("coaches").select("*").order("display_name", { ascending: true }),
        this.client
          .from("coach_tenures")
          .select("*")
          .order("is_active", { ascending: false })
          .order("start_season_year", { ascending: false }),
      ]);

    if (coachErr || tenureErr || !coachRows || coachRows.length === 0) {
      return buildFallbackCoaches();
    }

    const byCoach = new Map<string, CoachTenure[]>();
    for (const row of (tenureRows ?? []) as CoachTenureRow[]) {
      const list = byCoach.get(row.coach_id) ?? [];
      list.push(mapTenure(row));
      byCoach.set(row.coach_id, list);
    }

    return (coachRows as CoachRow[]).map((row) => {
      const coach = mapCoach(row);
      const tenures = byCoach.get(coach.id) ?? [];
      return {
        ...coach,
        tenures,
        activeTenure: resolveActiveTenure(tenures),
      };
    });
  }

  async findCoachBySlug(slug: string): Promise<CoachWithTenures | null> {
    const normalized = slug.trim().toLowerCase();
    if (!normalized) return null;
    const all = await this.listCoachesWithTenures();
    return all.find((c) => c.slug.toLowerCase() === normalized) ?? null;
  }

  async findCoachByDiscordId(discordUserId: string): Promise<CoachWithTenures | null> {
    const all = await this.listCoachesWithTenures();
    return all.find((c) => c.discordUserId === discordUserId) ?? null;
  }

  /** Raw coach and tenure rows for tenure sync. Throws on read errors instead of falling back to seed data. */
  async listCoachTenureRows(): Promise<{ coaches: CoachIdentity[]; tenures: CoachTenure[] }> {
    if (!this.client) throw new Error("Supabase service credentials are required.");
    const [{ data: coachRows, error: coachErr }, { data: tenureRows, error: tenureErr }] =
      await Promise.all([
        this.client.from("coaches").select("*"),
        this.client.from("coach_tenures").select("*"),
      ]);
    if (coachErr) throw new Error(`Failed to read coaches: ${coachErr.message}`);
    if (tenureErr) throw new Error(`Failed to read coach tenures: ${tenureErr.message}`);
    return {
      coaches: ((coachRows ?? []) as CoachRow[]).map(mapCoach),
      tenures: ((tenureRows ?? []) as CoachTenureRow[]).map(mapTenure),
    };
  }

  async insertCoach(input: {
    discordUserId: string;
    slug: string;
    displayName: string;
    gamertag: string | null;
  }): Promise<string> {
    if (!this.client) throw new Error("Supabase service credentials are required.");
    const { data, error } = await this.client
      .from("coaches")
      .upsert(
        {
          discord_user_id: input.discordUserId,
          slug: input.slug,
          display_name: input.displayName,
          gamertag: input.gamertag,
        },
        { onConflict: "discord_user_id", ignoreDuplicates: true },
      )
      .select("id")
      .maybeSingle();
    if (error) throw new Error(`Failed to add coach: ${error.message}`);
    if (data?.id) return String(data.id);
    const { data: existing, error: findErr } = await this.client
      .from("coaches")
      .select("id")
      .eq("discord_user_id", input.discordUserId)
      .single();
    if (findErr || !existing) throw new Error(`Failed to find coach: ${findErr?.message ?? "missing"}`);
    return String(existing.id);
  }

  async closeTenure(tenureId: string, endSeasonYear: number): Promise<void> {
    if (!this.client) throw new Error("Supabase service credentials are required.");
    const { error } = await this.client
      .from("coach_tenures")
      .update({ is_active: false, end_season_year: endSeasonYear, updated_at: new Date().toISOString() })
      .eq("id", tenureId);
    if (error) throw new Error(`Failed to close coach tenure: ${error.message}`);
  }

  async refreshTenure(
    tenureId: string,
    input: { memberUserId: number; teamKey: number; schoolSlug: string | null; leagueId: number },
  ): Promise<void> {
    if (!this.client) throw new Error("Supabase service credentials are required.");
    const { error } = await this.client
      .from("coach_tenures")
      .update({
        member_user_id: input.memberUserId,
        team_key: input.teamKey,
        school_slug: input.schoolSlug,
        league_id: input.leagueId,
        updated_at: new Date().toISOString(),
      })
      .eq("id", tenureId);
    if (error) throw new Error(`Failed to refresh coach tenure: ${error.message}`);
  }

  /** Opens a tenure. If the same coach, school and start season already exists (a return), reactivates it. */
  async openTenure(input: {
    coachId: string;
    gameVersion: string;
    dynastyId: string;
    leagueId: number;
    memberUserId: number;
    teamKey: number;
    schoolName: string;
    schoolSlug: string | null;
    startSeasonYear: number;
  }): Promise<void> {
    if (!this.client) throw new Error("Supabase service credentials are required.");
    const { error } = await this.client.from("coach_tenures").upsert(
      {
        coach_id: input.coachId,
        game_version: input.gameVersion,
        dynasty_id: input.dynastyId,
        league_id: input.leagueId,
        member_user_id: input.memberUserId,
        team_key: input.teamKey,
        school_name: input.schoolName,
        school_slug: input.schoolSlug,
        start_season_year: input.startSeasonYear,
        end_season_year: null,
        is_active: true,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "coach_id,game_version,dynasty_id,school_name,start_season_year" },
    );
    if (error) throw new Error(`Failed to open coach tenure: ${error.message}`);
  }

  async updateCoachAvatar(input: {
    coachId: string;
    avatarUrl: string | null;
    avatarStoragePath: string | null;
  }): Promise<void> {
    if (!this.client) throw new Error("Supabase service credentials are required.");
    const { error } = await this.client
      .from("coaches")
      .update({
        avatar_url: input.avatarUrl,
        avatar_storage_path: input.avatarStoragePath,
        avatar_updated_at: input.avatarUrl ? new Date().toISOString() : null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", input.coachId);
    if (error) throw new Error(`Failed to update coach avatar: ${error.message}`);
  }

  async listRecentAvatarGenerations(coachId: string, days = 30): Promise<CoachAvatarGeneration[]> {
    if (!this.client) return [];
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
    const { data, error } = await this.client
      .from("coach_avatar_generations")
      .select("*")
      .eq("coach_id", coachId)
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(25);
    if (error || !data) return [];
    return (data as AvatarGenerationRow[]).map(mapGeneration);
  }

  async findAvatarGeneration(generationId: string): Promise<CoachAvatarGeneration | null> {
    if (!this.client) return null;
    const { data, error } = await this.client
      .from("coach_avatar_generations")
      .select("*")
      .eq("id", generationId)
      .maybeSingle();
    if (error || !data) return null;
    return mapGeneration(data as AvatarGenerationRow);
  }

  async createAvatarGeneration(input: {
    id: string;
    coachId: string;
    requestedByDiscordId: string;
    sourceStoragePath: string | null;
    status: AvatarGenerationStatus;
    model: string;
    approach: AvatarGenerationApproach;
    options: AvatarGenerationOption[];
    imageCount: number;
    estimatedCostUsd: number;
    errorMessage?: string | null;
  }): Promise<CoachAvatarGeneration> {
    if (!this.client) throw new Error("Supabase service credentials are required.");
    const { data, error } = await this.client
      .from("coach_avatar_generations")
      .insert({
        id: input.id,
        coach_id: input.coachId,
        requested_by_discord_id: input.requestedByDiscordId,
        source_storage_path: input.sourceStoragePath,
        status: input.status,
        model: input.model,
        approach: input.approach,
        options_json: input.options,
        image_count: input.imageCount,
        estimated_cost_usd: input.estimatedCostUsd,
        error_message: input.errorMessage ?? null,
      })
      .select("*")
      .single();
    if (error || !data) {
      throw new Error(`Failed to record avatar generation: ${error?.message ?? "unknown"}`);
    }
    return mapGeneration(data as AvatarGenerationRow);
  }

  async markAvatarGenerationSelected(input: {
    generationId: string;
    selectedIndex: number;
  }): Promise<void> {
    if (!this.client) throw new Error("Supabase service credentials are required.");
    const { error } = await this.client
      .from("coach_avatar_generations")
      .update({
        status: "selected",
        selected_index: input.selectedIndex,
        source_storage_path: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", input.generationId);
    if (error) throw new Error(`Failed to update generation selection: ${error.message}`);
  }

  /** League wide avatar runs created since the given time, for the daily image budget. */
  async listLeagueAvatarGenerationsSince(sinceIso: string): Promise<CoachAvatarGeneration[]> {
    if (!this.client) return [];
    const { data, error } = await this.client
      .from("coach_avatar_generations")
      .select("*")
      .gte("created_at", sinceIso)
      .order("created_at", { ascending: true })
      .limit(1000);
    if (error || !data) return [];
    return (data as AvatarGenerationRow[]).map(mapGeneration);
  }

  async updateAvatarGeneration(
    generationId: string,
    patch: {
      status?: AvatarGenerationStatus;
      approach?: AvatarGenerationApproach;
      sourceStoragePath?: string | null;
      options?: AvatarGenerationOption[];
      imageCount?: number;
      estimatedCostUsd?: number;
      errorMessage?: string | null;
    },
  ): Promise<CoachAvatarGeneration | null> {
    if (!this.client) throw new Error("Supabase service credentials are required.");
    const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (patch.status !== undefined) update.status = patch.status;
    if (patch.approach !== undefined) update.approach = patch.approach;
    if (patch.sourceStoragePath !== undefined) update.source_storage_path = patch.sourceStoragePath;
    if (patch.options !== undefined) update.options_json = patch.options;
    if (patch.imageCount !== undefined) update.image_count = patch.imageCount;
    if (patch.estimatedCostUsd !== undefined) update.estimated_cost_usd = patch.estimatedCostUsd;
    if (patch.errorMessage !== undefined) update.error_message = patch.errorMessage;
    const { data, error } = await this.client
      .from("coach_avatar_generations")
      .update(update)
      .eq("id", generationId)
      .select("*")
      .maybeSingle();
    if (error) throw new Error("Failed to update avatar generation: " + error.message);
    return data ? mapGeneration(data as AvatarGenerationRow) : null;
  }

  async markAvatarGenerationDiscarded(generationId: string): Promise<void> {
    if (!this.client) return;
    await this.client
      .from("coach_avatar_generations")
      .update({
        status: "discarded",
        source_storage_path: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", generationId);
  }
}

export function getCoachStore(): CoachStore {
  return new CoachStore(hasSupabaseServiceCredentials() ? getSupabaseServiceClient() : null);
}
