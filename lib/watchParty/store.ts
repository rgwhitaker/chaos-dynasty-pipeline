import type { SupabaseClient } from "@supabase/supabase-js";
import { getLeagueConfig } from "@/bot/config";
import { getSupabaseServiceClient, hasSupabaseServiceCredentials } from "@/lib/supabase/service";
import type { StreamPlatform } from "./channels";
import { LIVE_POST_CLAIM_TTL_MS } from "./rules";
import type { LivePostClaimStore, ReactionKey } from "./rules";

export interface StreamChannelRow {
  discordUserId: string;
  platform: StreamPlatform;
  handle: string;
  url: string;
  youtubeChannelId: string | null;
  updatedAt: string;
}

export interface LiveStatusRow {
  discordUserId: string;
  platform: StreamPlatform;
  isLive: boolean;
  source: "manual" | "twitch" | "youtube" | "kick";
  title: string | null;
  gameKey: number | null;
  startedAt: string | null;
  expiresAt: string | null;
  updatedAt: string;
}

export interface VoteRow {
  gameKey: number;
  discordUserId: string;
  pick: "home" | "away";
}

export interface ReactionRow {
  gameKey: number;
  discordUserId: string;
  reaction: ReactionKey;
}

export interface VodRow {
  id: string;
  gameKey: number;
  discordUserId: string;
  platform: StreamPlatform;
  url: string;
  videoId: string | null;
  title: string | null;
  createdAt: string;
}

export interface WatchPartyStore extends LivePostClaimStore {
  listChannels(): Promise<StreamChannelRow[]>;
  upsertChannel(row: Omit<StreamChannelRow, "updatedAt"> & { updatedBy: string }): Promise<void>;
  deleteChannel(discordUserId: string, platform: StreamPlatform): Promise<void>;
  listLive(): Promise<LiveStatusRow[]>;
  setLive(row: Omit<LiveStatusRow, "updatedAt">): Promise<void>;
  listVotes(gameKey: number): Promise<VoteRow[]>;
  castVote(gameKey: number, discordUserId: string, pick: "home" | "away"): Promise<void>;
  listReactions(gameKey: number): Promise<ReactionRow[]>;
  /** Adds the reaction, or removes it if the member already picked it. Returns true when now active. */
  toggleReaction(gameKey: number, discordUserId: string, reaction: ReactionKey): Promise<boolean>;
  listVods(limit?: number): Promise<VodRow[]>;
  addVod(row: Omit<VodRow, "id" | "createdAt">): Promise<void>;
}

function num(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export class SupabaseWatchPartyStore implements WatchPartyStore {
  constructor(
    private readonly client: SupabaseClient = getSupabaseServiceClient(),
    private readonly dynastyId: string = getLeagueConfig().dynastyId,
  ) {}

  async listChannels(): Promise<StreamChannelRow[]> {
    const { data, error } = await this.client
      .from("coach_stream_channels")
      .select("discord_user_id, platform, channel_handle, channel_url, youtube_channel_id, updated_at")
      .eq("dynasty_id", this.dynastyId);
    if (error) throw new Error("Failed to list stream channels: " + error.message);
    return (data ?? []).map((r) => ({
      discordUserId: String(r.discord_user_id),
      platform: r.platform as StreamPlatform,
      handle: String(r.channel_handle),
      url: String(r.channel_url),
      youtubeChannelId: (r.youtube_channel_id as string | null) ?? null,
      updatedAt: String(r.updated_at),
    }));
  }

  async upsertChannel(row: Omit<StreamChannelRow, "updatedAt"> & { updatedBy: string }): Promise<void> {
    const { error } = await this.client.from("coach_stream_channels").upsert(
      {
        dynasty_id: this.dynastyId,
        discord_user_id: row.discordUserId,
        platform: row.platform,
        channel_handle: row.handle,
        channel_url: row.url,
        youtube_channel_id: row.youtubeChannelId,
        updated_by: row.updatedBy,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "dynasty_id,discord_user_id,platform" },
    );
    if (error) throw new Error("Failed to save stream channel: " + error.message);
  }

  async deleteChannel(discordUserId: string, platform: StreamPlatform): Promise<void> {
    const { error } = await this.client
      .from("coach_stream_channels")
      .delete()
      .eq("dynasty_id", this.dynastyId)
      .eq("discord_user_id", discordUserId)
      .eq("platform", platform);
    if (error) throw new Error("Failed to remove stream channel: " + error.message);
    await this.client
      .from("coach_stream_live")
      .delete()
      .eq("dynasty_id", this.dynastyId)
      .eq("discord_user_id", discordUserId)
      .eq("platform", platform);
  }

  async listLive(): Promise<LiveStatusRow[]> {
    const { data, error } = await this.client
      .from("coach_stream_live")
      .select("discord_user_id, platform, is_live, source, title, game_key, started_at, expires_at, updated_at")
      .eq("dynasty_id", this.dynastyId);
    if (error) throw new Error("Failed to list live status: " + error.message);
    return (data ?? []).map((r) => ({
      discordUserId: String(r.discord_user_id),
      platform: r.platform as StreamPlatform,
      isLive: Boolean(r.is_live),
      source: (r.source as LiveStatusRow["source"]) ?? "manual",
      title: (r.title as string | null) ?? null,
      gameKey: num(r.game_key),
      startedAt: (r.started_at as string | null) ?? null,
      expiresAt: (r.expires_at as string | null) ?? null,
      updatedAt: String(r.updated_at),
    }));
  }

  async setLive(row: Omit<LiveStatusRow, "updatedAt">): Promise<void> {
    const { error } = await this.client.from("coach_stream_live").upsert(
      {
        dynasty_id: this.dynastyId,
        discord_user_id: row.discordUserId,
        platform: row.platform,
        is_live: row.isLive,
        source: row.source,
        title: row.title,
        game_key: row.gameKey,
        started_at: row.startedAt,
        expires_at: row.expiresAt,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "dynasty_id,discord_user_id,platform" },
    );
    if (error) throw new Error("Failed to update live status: " + error.message);
  }

  async listVotes(gameKey: number): Promise<VoteRow[]> {
    const { data, error } = await this.client
      .from("watch_party_votes")
      .select("game_key, discord_user_id, pick")
      .eq("dynasty_id", this.dynastyId)
      .eq("game_key", gameKey);
    if (error) throw new Error("Failed to list votes: " + error.message);
    return (data ?? []).map((r) => ({
      gameKey: Number(r.game_key),
      discordUserId: String(r.discord_user_id),
      pick: r.pick as "home" | "away",
    }));
  }

  async castVote(gameKey: number, discordUserId: string, pick: "home" | "away"): Promise<void> {
    const { error } = await this.client.from("watch_party_votes").upsert(
      {
        dynasty_id: this.dynastyId,
        game_key: gameKey,
        discord_user_id: discordUserId,
        pick,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "dynasty_id,game_key,discord_user_id" },
    );
    if (error) throw new Error("Failed to save vote: " + error.message);
  }

  async listReactions(gameKey: number): Promise<ReactionRow[]> {
    const { data, error } = await this.client
      .from("watch_party_reactions")
      .select("game_key, discord_user_id, reaction")
      .eq("dynasty_id", this.dynastyId)
      .eq("game_key", gameKey);
    if (error) throw new Error("Failed to list reactions: " + error.message);
    return (data ?? []).map((r) => ({
      gameKey: Number(r.game_key),
      discordUserId: String(r.discord_user_id),
      reaction: r.reaction as ReactionKey,
    }));
  }

  async toggleReaction(gameKey: number, discordUserId: string, reaction: ReactionKey): Promise<boolean> {
    const { data, error } = await this.client
      .from("watch_party_reactions")
      .select("reaction")
      .eq("dynasty_id", this.dynastyId)
      .eq("game_key", gameKey)
      .eq("discord_user_id", discordUserId)
      .eq("reaction", reaction)
      .maybeSingle();
    if (error) throw new Error("Failed to read reaction: " + error.message);
    if (data) {
      const del = await this.client
        .from("watch_party_reactions")
        .delete()
        .eq("dynasty_id", this.dynastyId)
        .eq("game_key", gameKey)
        .eq("discord_user_id", discordUserId)
        .eq("reaction", reaction);
      if (del.error) throw new Error("Failed to remove reaction: " + del.error.message);
      return false;
    }
    const ins = await this.client.from("watch_party_reactions").upsert(
      {
        dynasty_id: this.dynastyId,
        game_key: gameKey,
        discord_user_id: discordUserId,
        reaction,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "dynasty_id,game_key,discord_user_id,reaction" },
    );
    if (ins.error) throw new Error("Failed to save reaction: " + ins.error.message);
    return true;
  }

  async listVods(limit = 24): Promise<VodRow[]> {
    const { data, error } = await this.client
      .from("watch_party_vods")
      .select("id, game_key, discord_user_id, platform, vod_url, video_id, title, created_at")
      .eq("dynasty_id", this.dynastyId)
      .order("created_at", { ascending: false })
      .limit(limit);
    if (error) throw new Error("Failed to list recordings: " + error.message);
    return (data ?? []).map((r) => ({
      id: String(r.id),
      gameKey: Number(r.game_key),
      discordUserId: String(r.discord_user_id),
      platform: r.platform as StreamPlatform,
      url: String(r.vod_url),
      videoId: (r.video_id as string | null) ?? null,
      title: (r.title as string | null) ?? null,
      createdAt: String(r.created_at),
    }));
  }

  async addVod(row: Omit<VodRow, "id" | "createdAt">): Promise<void> {
    const { error } = await this.client.from("watch_party_vods").upsert(
      {
        dynasty_id: this.dynastyId,
        game_key: row.gameKey,
        discord_user_id: row.discordUserId,
        platform: row.platform,
        vod_url: row.url,
        video_id: row.videoId,
        title: row.title,
      },
      { onConflict: "dynasty_id,game_key,vod_url", ignoreDuplicates: true },
    );
    if (error) throw new Error("Failed to save recording: " + error.message);
  }

  async claimLivePost(gameKey: number, nowMs = Date.now()): Promise<boolean> {
    const staleBeforeIso = new Date(nowMs - LIVE_POST_CLAIM_TTL_MS).toISOString();
    const { error: expireError } = await this.client
      .from("watch_party_live_posts")
      .delete()
      .eq("dynasty_id", this.dynastyId)
      .eq("game_key", gameKey)
      .is("posted_at", null)
      .lt("claimed_at", staleBeforeIso);
    if (expireError) throw new Error("Failed to expire stale live post claim: " + expireError.message);

    const { data, error } = await this.client
      .from("watch_party_live_posts")
      .upsert(
        {
          dynasty_id: this.dynastyId,
          game_key: gameKey,
          claimed_at: new Date(nowMs).toISOString(),
        },
        { onConflict: "dynasty_id,game_key", ignoreDuplicates: true },
      )
      .select("game_key");
    if (error) throw new Error("Failed to claim live post: " + error.message);
    return Array.isArray(data) && data.length > 0;
  }

  async completeLivePost(gameKey: number, channelId: string, messageId: string): Promise<void> {
    const { error } = await this.client
      .from("watch_party_live_posts")
      .update({ discord_channel_id: channelId, discord_message_id: messageId, posted_at: new Date().toISOString() })
      .eq("dynasty_id", this.dynastyId)
      .eq("game_key", gameKey);
    if (error) throw new Error("Failed to record live post: " + error.message);
  }

  async releaseLivePost(gameKey: number): Promise<void> {
    const { error } = await this.client
      .from("watch_party_live_posts")
      .delete()
      .eq("dynasty_id", this.dynastyId)
      .eq("game_key", gameKey)
      .is("posted_at", null);
    if (error) throw new Error("Failed to release live post claim: " + error.message);
  }
}

const globalForWatch = globalThis as typeof globalThis & { watchPartyStore?: WatchPartyStore };

export function getWatchPartyStore(): WatchPartyStore | null {
  if (!hasSupabaseServiceCredentials()) return null;
  if (!globalForWatch.watchPartyStore) {
    globalForWatch.watchPartyStore = new SupabaseWatchPartyStore();
  }
  return globalForWatch.watchPartyStore;
}
