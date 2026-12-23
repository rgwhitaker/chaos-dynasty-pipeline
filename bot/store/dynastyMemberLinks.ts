import type { SupabaseClient } from "@supabase/supabase-js";
import { toMemberUserId } from "@/bot/store/memberUserId";
import { normalizeDisplayName } from "@/lib/dynasty/coachName";
import {
  getSupabaseServiceClient,
  hasSupabaseServiceCredentials,
} from "@/lib/supabase/service";

export interface DynastyMemberLink {
  discordUserId: string;
  leagueId: number;
  memberUserId: number;
  teamKey: number;
  /** Preferred display name; null/undefined = fall back to gamertag. */
  displayName?: string | null;
}

interface DynastyMemberLinkStore {
  listForLeague(leagueId: number): Promise<DynastyMemberLink[]>;
  findByMember(leagueId: number, memberUserId: number): Promise<DynastyMemberLink | undefined>;
  link(link: DynastyMemberLink): Promise<void>;
  setDisplayName(
    leagueId: number,
    memberUserId: number,
    displayName: string | null,
  ): Promise<boolean>;
  unlinkDiscordUser(discordUserId: string): Promise<DynastyMemberLink | undefined>;
}

interface DynastyMemberLinkRow {
  discord_user_id: string;
  league_id: number;
  member_user_id: number | string;
  team_key: number;
  display_name?: string | null;
}

const TABLE = "dynasty_member_links";
const COLUMNS = "discord_user_id, league_id, member_user_id, team_key, display_name";

function mapLink(row: DynastyMemberLinkRow): DynastyMemberLink {
  return {
    discordUserId: row.discord_user_id,
    leagueId: row.league_id,
    memberUserId: toMemberUserId(row.member_user_id),
    teamKey: row.team_key,
    displayName: row.display_name ?? null,
  };
}

export class InMemoryDynastyMemberLinkStore implements DynastyMemberLinkStore {
  private readonly links = new Map<string, DynastyMemberLink>();

  async listForLeague(leagueId: number): Promise<DynastyMemberLink[]> {
    return [...this.links.values()]
      .filter((link) => link.leagueId === leagueId)
      .map((link) => ({ ...link }));
  }

  async findByMember(
    leagueId: number,
    memberUserId: number,
  ): Promise<DynastyMemberLink | undefined> {
    const link = [...this.links.values()].find(
      (candidate) =>
        candidate.leagueId === leagueId && candidate.memberUserId === memberUserId,
    );
    return link ? { ...link } : undefined;
  }

  async link(link: DynastyMemberLink): Promise<void> {
    const duplicate = await this.findByMember(link.leagueId, link.memberUserId);
    if (duplicate && duplicate.discordUserId !== link.discordUserId) {
      throw new Error("That Dynasty member is already linked to another Discord user.");
    }
    const existing = this.links.get(link.discordUserId);
    let displayName: string | null;
    if (link.displayName === undefined) {
      const sameMember =
        existing !== undefined &&
        existing.leagueId === link.leagueId &&
        existing.memberUserId === link.memberUserId;
      displayName = sameMember ? (existing.displayName ?? null) : null;
    } else if (link.displayName === null) {
      displayName = null;
    } else {
      displayName = normalizeDisplayName(link.displayName);
    }
    this.links.set(link.discordUserId, {
      discordUserId: link.discordUserId,
      leagueId: link.leagueId,
      memberUserId: link.memberUserId,
      teamKey: link.teamKey,
      displayName,
    });
  }

  async setDisplayName(
    leagueId: number,
    memberUserId: number,
    displayName: string | null,
  ): Promise<boolean> {
    for (const [discordUserId, existing] of this.links.entries()) {
      if (existing.leagueId === leagueId && existing.memberUserId === memberUserId) {
        this.links.set(discordUserId, {
          ...existing,
          displayName: displayName === null ? null : normalizeDisplayName(displayName),
        });
        return true;
      }
    }
    return false;
  }

  async unlinkDiscordUser(
    discordUserId: string,
  ): Promise<DynastyMemberLink | undefined> {
    const link = this.links.get(discordUserId);
    this.links.delete(discordUserId);
    return link ? { ...link } : undefined;
  }
}

export class SupabaseDynastyMemberLinkStore implements DynastyMemberLinkStore {
  constructor(private readonly client: SupabaseClient) {}

  async listForLeague(leagueId: number): Promise<DynastyMemberLink[]> {
    const { data, error } = await this.client
      .from(TABLE)
      .select(COLUMNS)
      .eq("league_id", leagueId)
      .order("member_user_id", { ascending: true })
      .returns<DynastyMemberLinkRow[]>();
    if (error) {
      throw new Error(`Failed to load Dynasty member links: ${error.message}`);
    }
    return (data ?? []).map(mapLink);
  }

  async findByMember(
    leagueId: number,
    memberUserId: number,
  ): Promise<DynastyMemberLink | undefined> {
    const { data, error } = await this.client
      .from(TABLE)
      .select(COLUMNS)
      .eq("league_id", leagueId)
      .eq("member_user_id", memberUserId)
      .maybeSingle<DynastyMemberLinkRow>();
    if (error) {
      throw new Error(`Failed to find the Dynasty member link: ${error.message}`);
    }
    return data ? mapLink(data) : undefined;
  }

  async link(link: DynastyMemberLink): Promise<void> {
    const payload: Record<string, unknown> = {
      discord_user_id: link.discordUserId,
      league_id: link.leagueId,
      member_user_id: link.memberUserId,
      team_key: link.teamKey,
      updated_at: new Date().toISOString(),
    };

    if (link.displayName === undefined) {
      const { data: existing, error: existingError } = await this.client
        .from(TABLE)
        .select("league_id, member_user_id")
        .eq("discord_user_id", link.discordUserId)
        .maybeSingle<{ league_id: number; member_user_id: number | string }>();
      if (existingError) {
        throw new Error(`Failed to check the existing Dynasty member link: ${existingError.message}`);
      }
      if (
        existing &&
        (existing.league_id !== link.leagueId ||
          toMemberUserId(existing.member_user_id) !== link.memberUserId)
      ) {
        payload.display_name = null;
      }
    } else if (link.displayName === null) {
      payload.display_name = null;
    } else {
      payload.display_name = normalizeDisplayName(link.displayName);
    }

    const { error } = await this.client.from(TABLE).upsert(payload, {
      onConflict: "discord_user_id",
    });
    if (error) {
      if (error.code === "23505") {
        throw new Error("That Dynasty member is already linked to another Discord user.");
      }
      throw new Error(`Failed to link the Dynasty member: ${error.message}`);
    }
  }

  async setDisplayName(
    leagueId: number,
    memberUserId: number,
    displayName: string | null,
  ): Promise<boolean> {
    const normalized = displayName === null ? null : normalizeDisplayName(displayName);
    const { data, error } = await this.client
      .from(TABLE)
      .update({
        display_name: normalized,
        updated_at: new Date().toISOString(),
      })
      .eq("league_id", leagueId)
      .eq("member_user_id", memberUserId)
      .select("discord_user_id")
      .maybeSingle<{ discord_user_id: string }>();
    if (error) {
      throw new Error(`Failed to update coach display name: ${error.message}`);
    }
    return Boolean(data);
  }

  async unlinkDiscordUser(
    discordUserId: string,
  ): Promise<DynastyMemberLink | undefined> {
    const { data, error } = await this.client
      .from(TABLE)
      .delete()
      .eq("discord_user_id", discordUserId)
      .select(COLUMNS)
      .maybeSingle<DynastyMemberLinkRow>();
    if (error) {
      throw new Error(`Failed to unlink the Dynasty member: ${error.message}`);
    }
    return data ? mapLink(data) : undefined;
  }
}

type Store = DynastyMemberLinkStore;
const globalForStore = globalThis as typeof globalThis & {
  dynastyMemberLinkStore?: Store;
};

export function getDynastyMemberLinkStore(): Store {
  if (!globalForStore.dynastyMemberLinkStore) {
    globalForStore.dynastyMemberLinkStore = hasSupabaseServiceCredentials()
      ? new SupabaseDynastyMemberLinkStore(getSupabaseServiceClient())
      : new InMemoryDynastyMemberLinkStore();
  }
  return globalForStore.dynastyMemberLinkStore;
}
