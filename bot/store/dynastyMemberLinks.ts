import type { SupabaseClient } from "@supabase/supabase-js";
import { toMemberUserId } from "@/bot/store/memberUserId";
import {
  getSupabaseServiceClient,
  hasSupabaseServiceCredentials,
} from "@/lib/supabase/service";

export interface DynastyMemberLink {
  discordUserId: string;
  leagueId: number;
  memberUserId: number;
  teamKey: number;
}

interface DynastyMemberLinkStore {
  listForLeague(leagueId: number): Promise<DynastyMemberLink[]>;
  findByMember(leagueId: number, memberUserId: number): Promise<DynastyMemberLink | undefined>;
  link(link: DynastyMemberLink): Promise<void>;
  unlinkDiscordUser(discordUserId: string): Promise<DynastyMemberLink | undefined>;
}

interface DynastyMemberLinkRow {
  discord_user_id: string;
  league_id: number;
  member_user_id: number | string;
  team_key: number;
}

const TABLE = "dynasty_member_links";
const COLUMNS = "discord_user_id, league_id, member_user_id, team_key";

function mapLink(row: DynastyMemberLinkRow): DynastyMemberLink {
  return {
    discordUserId: row.discord_user_id,
    leagueId: row.league_id,
    memberUserId: toMemberUserId(row.member_user_id),
    teamKey: row.team_key,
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
    this.links.set(link.discordUserId, { ...link });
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
    const { error } = await this.client.from(TABLE).upsert(
      {
        discord_user_id: link.discordUserId,
        league_id: link.leagueId,
        member_user_id: link.memberUserId,
        team_key: link.teamKey,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "discord_user_id" },
    );
    if (error) {
      if (error.code === "23505") {
        throw new Error("That Dynasty member is already linked to another Discord user.");
      }
      throw new Error(`Failed to link the Dynasty member: ${error.message}`);
    }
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
