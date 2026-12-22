import type { SupabaseClient } from "@supabase/supabase-js";
import { getLeagueConfig } from "@/bot/config";
import {
  getSupabaseServiceClient,
  hasSupabaseServiceCredentials,
} from "@/lib/supabase/service";
import type { LeagueConfig } from "@/lib/types";

/**
 * Reference to the single persistent status-dashboard message so it can be
 * edited across restarts instead of posting a new message every time.
 */
export interface StatusMessageRef {
  channelId: string;
  messageId: string;
}

/**
 * Storage contract for small pieces of bot runtime state that must survive
 * restarts: the persistent status message id and the OneDrive delta link.
 */
export interface BotStateStore {
  /** The persistent status-dashboard message reference, if one has been posted. */
  getStatusMessageRef(): Promise<StatusMessageRef | undefined>;
  /** Record the persistent status-dashboard message reference. */
  setStatusMessageRef(ref: StatusMessageRef): Promise<void>;
  /** Forget the persistent status-dashboard message (e.g. it was deleted). */
  clearStatusMessageRef(): Promise<void>;

  /**
   * The persisted Microsoft Graph delta link for the OneDrive monitor, if the
   * folder has been polled at least once. Resuming from this link means the
   * poller only fetches changes since the last run.
   */
  getOnedriveDeltaLink(): Promise<string | undefined>;
  /**
   * Record the latest Microsoft Graph delta link. Pass `null` to clear it (e.g.
   * to force a full re-scan on the next poll).
   */
  setOnedriveDeltaLink(deltaLink: string | null): Promise<void>;
}

const TABLE = "bot_state";

/** Row shape for the `bot_state` table (one row per dynasty). */
interface BotStateRow {
  dynasty_id: string;
  status_channel_id: string | null;
  status_message_id: string | null;
  onedrive_delta_link: string | null;
}

const BOT_STATE_COLUMNS =
  "dynasty_id, status_channel_id, status_message_id, onedrive_delta_link";

/**
 * In-memory bot-state store used when Supabase credentials are absent. State
 * lives for the lifetime of the process only, so the persistent status message
 * reference resets on restart (Supabase is required for true resilience).
 */
export class InMemoryBotStateStore implements BotStateStore {
  private statusMessageRef?: StatusMessageRef;
  private onedriveDeltaLink?: string;

  async getStatusMessageRef(): Promise<StatusMessageRef | undefined> {
    return this.statusMessageRef ? { ...this.statusMessageRef } : undefined;
  }

  async setStatusMessageRef(ref: StatusMessageRef): Promise<void> {
    this.statusMessageRef = { ...ref };
  }

  async clearStatusMessageRef(): Promise<void> {
    this.statusMessageRef = undefined;
  }

  async getOnedriveDeltaLink(): Promise<string | undefined> {
    return this.onedriveDeltaLink;
  }

  async setOnedriveDeltaLink(deltaLink: string | null): Promise<void> {
    this.onedriveDeltaLink = deltaLink ?? undefined;
  }
}

/** Supabase-backed bot-state store persisting to the `bot_state` table. */
export class SupabaseBotStateStore implements BotStateStore {
  private readonly config: LeagueConfig;
  private readonly client: SupabaseClient;

  constructor(config: LeagueConfig, client: SupabaseClient) {
    this.config = config;
    this.client = client;
  }

  private async fetchRow(): Promise<BotStateRow | undefined> {
    const { data, error } = await this.client
      .from(TABLE)
      .select(BOT_STATE_COLUMNS)
      .eq("dynasty_id", this.config.dynastyId)
      .maybeSingle<BotStateRow>();

    if (error) {
      throw new Error(`Failed to load bot state: ${error.message}`);
    }

    return data ?? undefined;
  }

  private async upsert(patch: Partial<Omit<BotStateRow, "dynasty_id">>): Promise<void> {
    const row = { dynasty_id: this.config.dynastyId, ...patch };
    const { error } = await this.client
      .from(TABLE)
      .upsert(row, { onConflict: "dynasty_id" });

    if (error) {
      throw new Error(`Failed to save bot state: ${error.message}`);
    }
  }

  async getStatusMessageRef(): Promise<StatusMessageRef | undefined> {
    const row = await this.fetchRow();
    if (!row?.status_channel_id || !row.status_message_id) {
      return undefined;
    }

    return {
      channelId: row.status_channel_id,
      messageId: row.status_message_id,
    };
  }

  async setStatusMessageRef(ref: StatusMessageRef): Promise<void> {
    await this.upsert({
      status_channel_id: ref.channelId,
      status_message_id: ref.messageId,
    });
  }

  async clearStatusMessageRef(): Promise<void> {
    await this.upsert({ status_channel_id: null, status_message_id: null });
  }

  async getOnedriveDeltaLink(): Promise<string | undefined> {
    const row = await this.fetchRow();
    return row?.onedrive_delta_link ?? undefined;
  }

  async setOnedriveDeltaLink(deltaLink: string | null): Promise<void> {
    await this.upsert({ onedrive_delta_link: deltaLink });
  }
}

const globalForStore = globalThis as typeof globalThis & {
  botStateStore?: BotStateStore;
};

/**
 * Singleton accessor for the bot-state store. Uses the Supabase-backed store
 * when service credentials are present; otherwise falls back to the in-memory
 * store so local development works without external dependencies.
 */
export function getBotStateStore(): BotStateStore {
  if (!globalForStore.botStateStore) {
    const config = getLeagueConfig();

    if (hasSupabaseServiceCredentials()) {
      globalForStore.botStateStore = new SupabaseBotStateStore(
        config,
        getSupabaseServiceClient(),
      );
    } else {
      console.warn(
        "[bot-state-store] Supabase credentials not found; using in-memory store. " +
          "The persistent status message reference will reset on restart.",
      );
      globalForStore.botStateStore = new InMemoryBotStateStore();
    }
  }

  return globalForStore.botStateStore;
}
