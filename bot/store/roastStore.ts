import type { SupabaseClient } from "@supabase/supabase-js";
import {
  getSupabaseServiceClient,
  hasSupabaseServiceCredentials,
} from "@/lib/supabase/service";

/** A captured Discord message used as chat context. */
export interface LoggedDiscordMessage {
  id: string;
  guildId?: string;
  channelId: string;
  authorId: string;
  authorName?: string;
  content: string;
  mentionedUserIds: string[];
  createdAt: string;
}

export interface BotMemory {
  id: string;
  guildId: string;
  channelId: string;
  userId: string;
  kind: "conversation" | "roast";
  userText?: string;
  botText: string;
  createdAt: string;
}

/**
 * Storage for bot memory and a rolling log of recent Discord chat. Async
 * methods so the in-memory fallback and Supabase implementation are swappable.
 */
export interface RoastStore {
  /** Persist a captured message (idempotent on message id). */
  saveMessage(message: LoggedDiscordMessage): Promise<void>;
  /** Recent messages from any author, newest first, for name matching in content. */
  listMessagesSince(since: string, limit: number, guildId: string, channelIds: string[]): Promise<LoggedDiscordMessage[]>;
  /** Delete messages older than `before` (ISO timestamp). */
  pruneMessagesBefore(before: string): Promise<void>;
  saveMemory(memory: BotMemory): Promise<void>;
  listMemories(guildId: string, channelIds: string[], since: string, limit: number, userIds?: string[]): Promise<BotMemory[]>;
  pruneMemoriesBefore(before: string): Promise<void>;
  forgetMember(userId: string): Promise<void>;
  resetMemory(): Promise<void>;
}

const MESSAGES_TABLE = "discord_messages";
const MEMORY_TABLE = "bot_memories";

interface DiscordMessageRow {
  id: string;
  guild_id: string | null;
  channel_id: string;
  author_id: string;
  author_name: string | null;
  content: string;
  mentioned_user_ids: string[] | null;
  created_at: string;
}

interface BotMemoryRow {
  id: string;
  guild_id: string;
  channel_id: string;
  user_id: string;
  kind: "conversation" | "roast";
  user_text: string | null;
  bot_text: string;
  created_at: string;
}

function mapMessage(row: DiscordMessageRow): LoggedDiscordMessage {
  return {
    id: row.id,
    guildId: row.guild_id ?? undefined,
    channelId: row.channel_id,
    authorId: row.author_id,
    authorName: row.author_name ?? undefined,
    content: row.content,
    mentionedUserIds: row.mentioned_user_ids ?? [],
    createdAt: row.created_at,
  };
}

/** In-memory fallback used when Supabase credentials are absent. */
export class InMemoryRoastStore implements RoastStore {
  private messages: LoggedDiscordMessage[] = [];
  private memories: BotMemory[] = [];

  async saveMessage(message: LoggedDiscordMessage): Promise<void> {
    this.messages = this.messages.filter((existing) => existing.id !== message.id);
    this.messages.push({ ...message });
  }

  async listMessagesSince(since: string, limit: number, guildId: string, channelIds: string[]): Promise<LoggedDiscordMessage[]> {
    return this.messages
      .filter((message) => message.createdAt >= since && message.guildId === guildId && channelIds.includes(message.channelId))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit)
      .map((message) => ({ ...message }));
  }

  async pruneMessagesBefore(before: string): Promise<void> {
    this.messages = this.messages.filter((message) => message.createdAt >= before);
  }

  async saveMemory(memory: BotMemory): Promise<void> {
    this.memories = this.memories.filter((entry) => entry.id !== memory.id);
    this.memories.push({ ...memory });
  }

  async listMemories(guildId: string, channelIds: string[], since: string, limit: number, userIds?: string[]): Promise<BotMemory[]> {
    return this.memories
      .filter((memory) => memory.guildId === guildId && channelIds.includes(memory.channelId) && memory.createdAt >= since && (!userIds || userIds.includes(memory.userId)))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit)
      .map((memory) => ({ ...memory }));
  }

  async pruneMemoriesBefore(before: string): Promise<void> {
    this.memories = this.memories.filter((memory) => memory.createdAt >= before);
  }

  async forgetMember(userId: string): Promise<void> {
    this.memories = this.memories.filter((memory) => memory.userId !== userId);
    this.messages = this.messages.filter((message) => message.authorId !== userId);
  }

  async resetMemory(): Promise<void> {
    this.memories = [];
    this.messages = [];
  }
}

/** Supabase-backed store for bot memory and logged messages. */
export class SupabaseRoastStore implements RoastStore {
  private readonly client: SupabaseClient;

  constructor(client: SupabaseClient) {
    this.client = client;
  }

  async saveMessage(message: LoggedDiscordMessage): Promise<void> {
    const row: DiscordMessageRow = {
      id: message.id,
      guild_id: message.guildId ?? null,
      channel_id: message.channelId,
      author_id: message.authorId,
      author_name: message.authorName ?? null,
      content: message.content,
      mentioned_user_ids: message.mentionedUserIds,
      created_at: message.createdAt,
    };

    const { error } = await this.client
      .from(MESSAGES_TABLE)
      .upsert(row, { onConflict: "id" });

    if (error) {
      throw new Error(`Failed to save Discord message ${message.id}: ${error.message}`);
    }
  }

  async listMessagesSince(since: string, limit: number, guildId: string, channelIds: string[]): Promise<LoggedDiscordMessage[]> {
    if (channelIds.length === 0) return [];
    const { data, error } = await this.client
      .from(MESSAGES_TABLE)
      .select(
        "id, guild_id, channel_id, author_id, author_name, content, mentioned_user_ids, created_at",
      )
      .gte("created_at", since)
      .eq("guild_id", guildId)
      .in("channel_id", channelIds)
      .order("created_at", { ascending: false })
      .limit(limit)
      .returns<DiscordMessageRow[]>();

    if (error) {
      throw new Error(`Failed to load recent Discord messages: ${error.message}`);
    }

    return (data ?? []).map(mapMessage);
  }

  async pruneMessagesBefore(before: string): Promise<void> {
    const { error } = await this.client
      .from(MESSAGES_TABLE)
      .delete()
      .lt("created_at", before);

    if (error) {
      throw new Error(`Failed to prune Discord messages: ${error.message}`);
    }
  }

  async saveMemory(memory: BotMemory): Promise<void> {
  const row: BotMemoryRow = {
    id: memory.id,
    guild_id: memory.guildId,
    channel_id: memory.channelId,
    user_id: memory.userId,
    kind: memory.kind,
    user_text: memory.userText ?? null,
    bot_text: memory.botText,
    created_at: memory.createdAt,
  };
  const { error } = await this.client.from(MEMORY_TABLE).upsert(row, { onConflict: "id" });
  if (error) throw new Error(`Failed to save bot memory ${memory.id}: ${error.message}`);
  }

  async listMemories(guildId: string, channelIds: string[], since: string, limit: number, userIds?: string[]): Promise<BotMemory[]> {
  if (channelIds.length === 0) return [];
  if (userIds && userIds.length === 0) return [];
  let query = this.client
    .from(MEMORY_TABLE)
    .select("id, guild_id, channel_id, user_id, kind, user_text, bot_text, created_at")
    .eq("guild_id", guildId)
    .in("channel_id", channelIds)
    .gte("created_at", since);
  if (userIds) query = query.in("user_id", userIds);
  const { data, error } = await query
    .order("created_at", { ascending: false })
    .limit(limit)
    .returns<BotMemoryRow[]>();
  if (error) throw new Error(`Failed to load bot memory: ${error.message}`);
  return (data ?? []).map((row) => ({
    id: row.id,
    guildId: row.guild_id,
    channelId: row.channel_id,
    userId: row.user_id,
    kind: row.kind,
    userText: row.user_text ?? undefined,
    botText: row.bot_text,
    createdAt: row.created_at,
  }));
  }

  async pruneMemoriesBefore(before: string): Promise<void> {
  const { error } = await this.client.from(MEMORY_TABLE).delete().lt("created_at", before);
  if (error) throw new Error(`Failed to prune bot memory: ${error.message}`);
  }

  async forgetMember(userId: string): Promise<void> {
  const { error } = await this.client.rpc("forget_member_memory", { p_user_id: userId });
  if (error) throw new Error(`Failed to forget member memory: ${error.message}`);
  }

  async resetMemory(): Promise<void> {
  const { error } = await this.client.rpc("reset_bot_memory");
  if (error) throw new Error(`Failed to reset bot memory: ${error.message}`);
  }
}

const globalForStore = globalThis as typeof globalThis & {
  roastStore?: RoastStore;
};

/**
 * Singleton accessor for the roast store. Uses Supabase when service
 * credentials are present; otherwise an in-memory store (resets on restart).
 */
export function getRoastStore(): RoastStore {
  if (!globalForStore.roastStore) {
    if (hasSupabaseServiceCredentials()) {
      globalForStore.roastStore = new SupabaseRoastStore(getSupabaseServiceClient());
    } else {
      console.warn(
        "[roast-store] Supabase credentials not found; using in-memory store. " +
          "Reminder counts and logged messages will not persist across restarts.",
      );
      globalForStore.roastStore = new InMemoryRoastStore();
    }
  }

  return globalForStore.roastStore;
}
