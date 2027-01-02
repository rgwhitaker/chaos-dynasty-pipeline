import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { NewsletterPacket, NewsletterSectionId } from "@/lib/newsletter/packet";
import type { NewsletterEditorial } from "@/lib/newsletter/render";
import {
  getSupabaseServiceClient,
  hasSupabaseServiceCredentials,
} from "@/lib/supabase/service";

const LEASE_DURATION_MS = 10 * 60 * 1000;
const MAX_AUTO_ATTEMPTS = 5;

export interface NewsletterEditionKey {
  leagueId: number;
  season: number;
  periodId: number;
}

export interface NewsletterEdition extends NewsletterEditionKey {
  periodText: string;
  editionKind: "weekly" | "season_preview";
  recap?: { season: number; stage: number; week: number; label: string };
  status: "generating" | "published" | "failed";
  trigger: "auto" | "admin";
  packet?: NewsletterPacket;
  editorial?: NewsletterEditorial;
  sections?: Partial<Record<NewsletterSectionId, string>>;
  model?: string;
  headline?: string;
  channelId?: string;
  messageId?: string;
  attempts: number;
  lastError?: string;
  publishedAt?: string;
}

export interface NewsletterEditionPublishData {
  periodText: string;
  editionKind: "weekly" | "season_preview";
  recap?: { season: number; stage: number; week: number; label: string };
  packet: NewsletterPacket;
  editorial: NewsletterEditorial;
  sections: Partial<Record<NewsletterSectionId, string>>;
  model: string;
  headline: string;
  channelId: string;
  messageId: string;
}

export interface NewsletterLinkMetadata {
  status: string;
  periodText: string;
  editionLabel: string | null;
}

export interface NewsletterEditionStore {
  claim(
    key: NewsletterEditionKey,
    periodText: string,
    trigger: "auto" | "admin",
    force?: boolean,
  ): Promise<string | undefined>;
  release(key: NewsletterEditionKey, token: string, error?: string): Promise<void>;
  markPublished(
    key: NewsletterEditionKey,
    token: string,
    data: NewsletterEditionPublishData,
  ): Promise<void>;
  get(key: NewsletterEditionKey): Promise<NewsletterEdition | undefined>;
  getLinkMetadata(key: NewsletterEditionKey): Promise<NewsletterLinkMetadata | undefined>;
  getLatestPublished(leagueId: number): Promise<NewsletterEdition | undefined>;
  getPreviousPublished(
    leagueId: number,
    before: NewsletterEditionKey,
  ): Promise<NewsletterEdition | undefined>;
  listPublished(leagueId: number, limit?: number): Promise<NewsletterEdition[]>;
}

interface NewsletterEditionRow {
  league_id: number;
  season: number;
  period_id: number;
  period_text: string;
  edition_kind: "weekly" | "season_preview";
  recap_season: number | null;
  recap_stage: number | null;
  recap_week: number | null;
  recap_label: string | null;
  status: "generating" | "published" | "failed";
  trigger: "auto" | "admin";
  packet: NewsletterPacket | null;
  editorial: NewsletterEditorial | null;
  sections: Partial<Record<NewsletterSectionId, string>> | null;
  model: string | null;
  headline: string | null;
  channel_id: string | null;
  message_id: string | null;
  attempts: number;
  last_error: string | null;
  published_at: string | null;
}

function rowToEdition(row: NewsletterEditionRow): NewsletterEdition {
  const recap =
    row.recap_season !== null &&
    row.recap_stage !== null &&
    row.recap_week !== null &&
    row.recap_label !== null
      ? {
          season: row.recap_season,
          stage: row.recap_stage,
          week: row.recap_week,
          label: row.recap_label,
        }
      : undefined;

  return {
    leagueId: row.league_id,
    season: row.season,
    periodId: row.period_id,
    periodText: row.period_text,
    editionKind: row.edition_kind,
    ...(recap ? { recap } : {}),
    status: row.status,
    trigger: row.trigger,
    ...(row.packet ? { packet: row.packet } : {}),
    ...(row.editorial ? { editorial: row.editorial } : {}),
    ...(row.sections ? { sections: row.sections } : {}),
    ...(row.model ? { model: row.model } : {}),
    ...(row.headline ? { headline: row.headline } : {}),
    ...(row.channel_id ? { channelId: row.channel_id } : {}),
    ...(row.message_id ? { messageId: row.message_id } : {}),
    attempts: row.attempts,
    ...(row.last_error ? { lastError: row.last_error } : {}),
    ...(row.published_at ? { publishedAt: row.published_at } : {}),
  };
}

interface InMemoryEntry {
  edition: NewsletterEdition;
  claimToken?: string;
  leaseUntilMs?: number;
  publishedSeq?: number;
}

function keyString(key: NewsletterEditionKey): string {
  return `${key.leagueId}:${key.season}:${key.periodId}`;
}

export class InMemoryNewsletterEditionStore implements NewsletterEditionStore {
  private readonly rows = new Map<string, InMemoryEntry>();
  private publishSeq = 0;

  constructor(private readonly now: () => number = () => Date.now()) {}

  async claim(
    key: NewsletterEditionKey,
    periodText: string,
    trigger: "auto" | "admin",
    force = false,
  ): Promise<string | undefined> {
    const id = keyString(key);
    const nowMs = this.now();
    const existing = this.rows.get(id);

    if (existing) {
      const leaseActive =
        existing.leaseUntilMs !== undefined && existing.leaseUntilMs >= nowMs;
      if (leaseActive) return undefined;
      if (!force && existing.edition.status === "published") return undefined;
      if (!force && existing.edition.attempts >= MAX_AUTO_ATTEMPTS) return undefined;

      const token = randomUUID();
      existing.claimToken = token;
      existing.leaseUntilMs = nowMs + LEASE_DURATION_MS;
      existing.edition = {
        ...existing.edition,
        periodText,
        status: "generating",
        trigger,
        attempts: existing.edition.attempts + 1,
      };
      return token;
    }

    const token = randomUUID();
    this.rows.set(id, {
      edition: {
        leagueId: key.leagueId,
        season: key.season,
        periodId: key.periodId,
        periodText,
        editionKind: "weekly",
        status: "generating",
        trigger,
        attempts: 1,
      },
      claimToken: token,
      leaseUntilMs: nowMs + LEASE_DURATION_MS,
    });
    return token;
  }

  async release(key: NewsletterEditionKey, token: string, error?: string): Promise<void> {
    const entry = this.rows.get(keyString(key));
    if (!entry || entry.claimToken !== token) return;
    entry.claimToken = undefined;
    entry.leaseUntilMs = undefined;
    entry.edition = {
      ...entry.edition,
      status: entry.edition.publishedAt ? "published" : "failed",
      ...(error !== undefined ? { lastError: error } : {}),
    };
  }

  async markPublished(
    key: NewsletterEditionKey,
    token: string,
    data: NewsletterEditionPublishData,
  ): Promise<void> {
    const entry = this.rows.get(keyString(key));
    if (!entry || entry.claimToken !== token) return;
    const nowIso = new Date(this.now()).toISOString();
    entry.claimToken = undefined;
    entry.leaseUntilMs = undefined;
    if (!entry.publishedSeq) {
      this.publishSeq += 1;
      entry.publishedSeq = this.publishSeq;
    }
    entry.edition = {
      ...entry.edition,
      periodText: data.periodText,
      editionKind: data.editionKind,
      ...(data.recap ? { recap: data.recap } : { recap: undefined }),
      status: "published",
      packet: structuredClone(data.packet),
      editorial: structuredClone(data.editorial),
      sections: structuredClone(data.sections),
      model: data.model,
      headline: data.headline,
      channelId: data.channelId,
      messageId: data.messageId,
      lastError: undefined,
      publishedAt: entry.edition.publishedAt ?? nowIso,
    };
  }

  async getLinkMetadata(key: NewsletterEditionKey): Promise<NewsletterLinkMetadata | undefined> {
    const edition = await this.get(key);
    if (!edition) return undefined;
    return {
      status: edition.status,
      periodText: edition.periodText,
      editionLabel: edition.packet?.editionLabel ?? null,
    };
  }

  async get(key: NewsletterEditionKey): Promise<NewsletterEdition | undefined> {
    const entry = this.rows.get(keyString(key));
    return entry ? structuredClone(entry.edition) : undefined;
  }

  private sortedPublishedEntries(leagueId: number): InMemoryEntry[] {
    return Array.from(this.rows.values())
      .filter(
        (entry) =>
          entry.edition.leagueId === leagueId &&
          entry.edition.publishedAt !== undefined,
      )
      .sort((a, b) => {
        const timeDiff =
          Date.parse(b.edition.publishedAt!) - Date.parse(a.edition.publishedAt!);
        if (timeDiff !== 0) return timeDiff;
        return (b.publishedSeq ?? 0) - (a.publishedSeq ?? 0);
      });
  }

  async getLatestPublished(leagueId: number): Promise<NewsletterEdition | undefined> {
    const list = this.sortedPublishedEntries(leagueId);
    return list[0] ? structuredClone(list[0].edition) : undefined;
  }

  async getPreviousPublished(
    leagueId: number,
    before: NewsletterEditionKey,
  ): Promise<NewsletterEdition | undefined> {
    const list = this.sortedPublishedEntries(leagueId);
    const idx = list.findIndex(
      (entry) =>
        entry.edition.season === before.season &&
        entry.edition.periodId === before.periodId,
    );
    if (idx < 0 || idx + 1 >= list.length) return undefined;
    return structuredClone(list[idx + 1].edition);
  }

  async listPublished(leagueId: number, limit = 20): Promise<NewsletterEdition[]> {
    return this.sortedPublishedEntries(leagueId)
      .slice(0, limit)
      .map((entry) => structuredClone(entry.edition));
  }
}

export class SupabaseNewsletterEditionStore implements NewsletterEditionStore {
  constructor(private readonly client: SupabaseClient) {}

  async claim(
    key: NewsletterEditionKey,
    periodText: string,
    trigger: "auto" | "admin",
    force = false,
  ): Promise<string | undefined> {
    const token = randomUUID();
    const { data, error } = await this.client.rpc("claim_newsletter_edition", {
      p_league_id: key.leagueId,
      p_season: key.season,
      p_period_id: key.periodId,
      p_period_text: periodText,
      p_claim_token: token,
      p_trigger: trigger,
      p_force: force,
    });
    if (error) {
      throw new Error(`Failed to claim newsletter edition: ${error.message}`);
    }
    return data === true ? token : undefined;
  }

  async release(key: NewsletterEditionKey, token: string, errorMessage?: string): Promise<void> {
    const { error } = await this.client.rpc("release_newsletter_edition_claim", {
      p_league_id: key.leagueId,
      p_season: key.season,
      p_period_id: key.periodId,
      p_claim_token: token,
      p_error: errorMessage ?? null,
    });
    if (error) {
      throw new Error(`Failed to release newsletter edition claim: ${error.message}`);
    }
  }

  async markPublished(
    key: NewsletterEditionKey,
    token: string,
    data: NewsletterEditionPublishData,
  ): Promise<void> {
    const nowIso = new Date().toISOString();
    const existing = await this.get(key);
    const { error } = await this.client
      .from("newsletter_editions")
      .update({
        period_text: data.periodText,
        edition_kind: data.editionKind,
        recap_season: data.recap?.season ?? null,
        recap_stage: data.recap?.stage ?? null,
        recap_week: data.recap?.week ?? null,
        recap_label: data.recap?.label ?? null,
        status: "published",
        packet: data.packet,
        editorial: data.editorial,
        sections: data.sections,
        model: data.model,
        headline: data.headline,
        channel_id: data.channelId,
        message_id: data.messageId,
        last_error: null,
        claim_token: null,
        lease_until: null,
        published_at: existing?.publishedAt ?? nowIso,
        updated_at: nowIso,
      })
      .eq("league_id", key.leagueId)
      .eq("season", key.season)
      .eq("period_id", key.periodId)
      .eq("claim_token", token);

    if (error) {
      throw new Error(`Failed to mark newsletter edition published: ${error.message}`);
    }
  }

  async getLinkMetadata(key: NewsletterEditionKey): Promise<NewsletterLinkMetadata | undefined> {
    const { data, error } = await this.client
      .from("newsletter_editions")
      .select("status, period_text, edition_label:packet->editionLabel")
      .eq("league_id", key.leagueId)
      .eq("season", key.season)
      .eq("period_id", key.periodId)
      .maybeSingle();
    if (error) {
      throw new Error("Failed to load newsletter link metadata: " + error.message);
    }
    if (!data) return undefined;
    const row = data as unknown as Record<string, unknown>;
    return {
      status: String(row.status ?? ""),
      periodText: String(row.period_text ?? ""),
      editionLabel: typeof row.edition_label === "string" ? row.edition_label : null,
    };
  }

  async get(key: NewsletterEditionKey): Promise<NewsletterEdition | undefined> {
    const { data, error } = await this.client
      .from("newsletter_editions")
      .select("*")
      .eq("league_id", key.leagueId)
      .eq("season", key.season)
      .eq("period_id", key.periodId)
      .maybeSingle();

    if (error) {
      throw new Error(`Failed to load newsletter edition: ${error.message}`);
    }
    return data ? rowToEdition(data as NewsletterEditionRow) : undefined;
  }

  async getLatestPublished(leagueId: number): Promise<NewsletterEdition | undefined> {
    const { data, error } = await this.client
      .from("newsletter_editions")
      .select("*")
      .eq("league_id", leagueId)
      .not("published_at", "is", null)
      .order("published_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      throw new Error(`Failed to load latest newsletter edition: ${error.message}`);
    }
    return data ? rowToEdition(data as NewsletterEditionRow) : undefined;
  }

  async getPreviousPublished(
    leagueId: number,
    before: NewsletterEditionKey,
  ): Promise<NewsletterEdition | undefined> {
    const current = await this.get(before);
    if (!current?.publishedAt) return undefined;

    const { data, error } = await this.client
      .from("newsletter_editions")
      .select("*")
      .eq("league_id", leagueId)
      .not("published_at", "is", null)
      .lt("published_at", current.publishedAt)
      .order("published_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      throw new Error(`Failed to load previous newsletter edition: ${error.message}`);
    }
    return data ? rowToEdition(data as NewsletterEditionRow) : undefined;
  }

  async listPublished(leagueId: number, limit = 20): Promise<NewsletterEdition[]> {
    const { data, error } = await this.client
      .from("newsletter_editions")
      .select("*")
      .eq("league_id", leagueId)
      .not("published_at", "is", null)
      .order("published_at", { ascending: false })
      .limit(limit);

    if (error) {
      throw new Error(`Failed to list published newsletter editions: ${error.message}`);
    }
    return ((data ?? []) as NewsletterEditionRow[]).map(rowToEdition);
  }
}

const globalForNewsletterStore = globalThis as typeof globalThis & {
  newsletterEditionStore?: NewsletterEditionStore;
  newsletterEditionStoreWarned?: boolean;
};

export function getNewsletterEditionStore(): NewsletterEditionStore {
  if (!globalForNewsletterStore.newsletterEditionStore) {
    if (hasSupabaseServiceCredentials()) {
      globalForNewsletterStore.newsletterEditionStore = new SupabaseNewsletterEditionStore(
        getSupabaseServiceClient(),
      );
    } else {
      if (!globalForNewsletterStore.newsletterEditionStoreWarned) {
        globalForNewsletterStore.newsletterEditionStoreWarned = true;
        console.warn(
          "[newsletter] Supabase service credentials not configured; using in-memory newsletter edition store.",
        );
      }
      globalForNewsletterStore.newsletterEditionStore = new InMemoryNewsletterEditionStore();
    }
  }
  return globalForNewsletterStore.newsletterEditionStore;
}

/* Clear shared display caches after writes. Uses globalThis directly so older bot test loaders keep working. */
for (const storeClass of [InMemoryNewsletterEditionStore, SupabaseNewsletterEditionStore]) {
  const proto = storeClass.prototype as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
  for (const method of ["markPublished"]) {
    const original = proto[method];
    proto[method] = async function (this: unknown, ...args: unknown[]) {
      let result: unknown;
      try {
        result = await original.apply(this, args);
      } catch (error) {
        invalidateDisplayAfterWrite();
        throw error;
      }
      invalidateDisplayAfterWrite();
      return result;
    };
  }
}

function invalidateDisplayAfterWrite(): void {
  const g = globalThis as typeof globalThis & {
    chaosDisplayCache?: {
      generation: number;
      blitzGeneration: number;
      entries: Map<string, unknown>;
      inflight: Map<string, unknown>;
    };
  };
  const cache = g.chaosDisplayCache;
  if (!cache) return;
  cache.generation += 1;
  cache.entries.clear();
  cache.inflight.clear();
}
