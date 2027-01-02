import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseServiceClient, hasSupabaseServiceCredentials } from "@/lib/supabase/service";
import type {
  BlitzEpisodePacket,
  BlitzEpisodeRow,
  BlitzEpisodeStatus,
  BlitzMode,
  BlitzPvpLine,
  BlitzPvpPickRow,
  BlitzScript,
  BlitzTriggerSource,
  BlitzXpostEventType,
  BlitzXpostRow,
  BlitzXpostStatus,
  QualityGateReport,
} from "@/lib/blitzRoom/types";

export interface EnqueueBlitzEpisodeInput {
  dynastyId: string;
  leagueId?: number | null;
  episodeKey: string;
  periodKey?: string | null;
  seasonYear: number;
  stageIndex: number;
  weekIndex: number;
  episodeType: BlitzMode;
  episodeRevision?: number;
  isDryRun?: boolean;
  triggerSource?: BlitzTriggerSource;
  previousWeekIndex?: number | null;
  weekLabel: string;
  status?: BlitzEpisodeStatus;
}

export interface UpdateEpisodeFieldsInput {
  title?: string | null;
  summary?: string | null;
  showNotes?: string | null;
  status?: BlitzEpisodeStatus;
  qualityGateReport?: QualityGateReport | null;
  scriptAttempts?: number;
  packetJson?: BlitzEpisodePacket | null;
  scriptJson?: BlitzScript | null;
  transcriptText?: string | null;
  durationSec?: number | null;
  audioBytes?: number | null;
  ttsProvider?: string | null;
  storagePath?: string | null;
  audioUrl?: string | null;
  storageError?: string | null;
  discordChannelId?: string | null;
  discordMessageId?: string | null;
  errorMessage?: string | null;
  deliveredAt?: string | null;
  claimToken?: string | null;
  leaseUntil?: string | null;
}

export interface BlitzRoomStore {
  enqueueEpisode(input: EnqueueBlitzEpisodeInput): Promise<boolean>;
  claimNextEpisode(dynastyId: string, claimToken: string): Promise<BlitzEpisodeRow | null>;
  claimApprovedEpisode(id: string, claimToken: string, qualityGateReport?: QualityGateReport): Promise<boolean>;
  getEpisodeById(id: string): Promise<BlitzEpisodeRow | null>;
  getEpisodeByKey(dynastyId: string, episodeKey: string): Promise<BlitzEpisodeRow | null>;
  updateEpisodeFields(id: string, fields: UpdateEpisodeFieldsInput): Promise<void>;
  finishEpisode(input: {
    id: string;
    claimToken: string;
    status: BlitzEpisodeStatus;
    errorMessage?: string | null;
    nextAttemptAt?: string | null;
    attempts?: number;
  }): Promise<boolean>;
  requeueHeldEpisode(id: string): Promise<void>;
  rejectHeldEpisode(id: string): Promise<void>;
  cancelQueuedEpisodesForPriorPeriods(dynastyId: string, currentPeriodKey: string): Promise<number>;
  listDeliveredEpisodes(options?: {
    dynastyId?: string;
    seasonYear?: number;
    weekIndex?: number;
    limit?: number;
  }): Promise<BlitzEpisodeRow[]>;
  listDeliveredEpisodeSummaries(options?: {
    dynastyId?: string;
    seasonYear?: number;
    weekIndex?: number;
    limit?: number;
    includeTranscript?: boolean;
  }): Promise<BlitzEpisodeRow[]>;
  listRecentDeliveredPilots(dynastyId: string, seasonYear: number): Promise<BlitzEpisodeRow[]>;
  listSentAnnouncementsMissingEpisodes(dynastyId: string): Promise<
    Array<{ periodKey: string; previousWeek: number; currentWeek: number }>
  >;
  savePvpPicks(input: {
    episodeId: string;
    dynastyId: string;
    seasonYear: number;
    stageIndex: number;
    weekIndex: number;
    lines: readonly BlitzPvpLine[];
  }): Promise<void>;
  listSeasonPvpPicks(dynastyId: string, seasonYear: number): Promise<BlitzPvpPickRow[]>;
  listEpisodePvpPicks(episodeId: string): Promise<BlitzPvpPickRow[]>;
  updateGradedPick(input: {
    id: string;
    homeScore: number;
    awayScore: number;
    atsResult: BlitzPvpPickRow["atsResult"];
    ouResult: BlitzPvpPickRow["ouResult"];
    blownCoverBy: number | null;
  }): Promise<void>;
  uploadEpisodeAudio(storagePath: string, mp3Buffer: Buffer): Promise<{ publicUrl: string }>;

  /* X-posts & Option A shared weekly cap */
  upsertXpostCandidate(input: {
    leagueId: number;
    seasonYear: number;
    stageIndex: number;
    weekIndex: number;
    dedupeKey: string;
    eventType: BlitzXpostEventType;
    eventFacts: Record<string, unknown>;
  }): Promise<BlitzXpostRow | null>;
  listPendingXposts(leagueId: number, seasonYear: number, stageIndex: number, weekIndex: number): Promise<BlitzXpostRow[]>;
  countPostedBlitzXpostsForWeek(leagueId: number, seasonYear: number, weekIndex: number): Promise<number>;
  countPostedRecordBookAlertsForWeek(leagueId: number, seasonYear: number, weekLabel: string): Promise<number>;
  getLastBlitzXpostPostedAt(leagueId: number): Promise<string | null>;
  getRecentCommentaryPersonalityIds(leagueId: number, limit?: number): Promise<string[]>;
  claimXpost(xpostId: string, claimToken: string): Promise<boolean>;
  completeXpost(input: {
    xpostId: string;
    claimToken: string;
    personalityId: string;
    copyText: string;
    channelId: string;
    messageId: string;
  }): Promise<boolean>;
  releaseXpost(xpostId: string, claimToken: string, error?: string): Promise<boolean>;
  markXpostStatus(xpostId: string, status: BlitzXpostStatus): Promise<void>;
}

/* Held episodes, plus failed approvals and previews that a Commissioner may retry. */
const APPROVABLE_STATUSES: BlitzEpisodeStatus[] = ["needs_commissioner_review", "failed", "preview_ready"];
const APPROVAL_LEASE_MS = 10 * 60_000;

const BLITZ_SUMMARY_COLUMNS =
  "id, dynasty_id, league_id, episode_key, period_key, season_year, stage_index, week_index, episode_type, episode_revision, is_dry_run, week_label, title, summary, show_notes, status, duration_sec, audio_bytes, storage_path, audio_url, delivered_at, created_at, updated_at";

function mapEpisodeRow(row: Record<string, unknown>): BlitzEpisodeRow {
  return {
    id: String(row.id),
    dynastyId: String(row.dynasty_id),
    leagueId: row.league_id != null ? Number(row.league_id) : null,
    episodeKey: String(row.episode_key),
    periodKey: row.period_key ? String(row.period_key) : null,
    seasonYear: Number(row.season_year),
    stageIndex: Number(row.stage_index ?? 0),
    weekIndex: Number(row.week_index),
    episodeType: row.episode_type as BlitzMode,
    episodeRevision: Number(row.episode_revision ?? 1),
    isDryRun: Boolean(row.is_dry_run),
    triggerSource: row.trigger_source as BlitzTriggerSource,
    previousWeekIndex: row.previous_week_index != null ? Number(row.previous_week_index) : null,
    weekLabel: String(row.week_label),
    title: row.title ? String(row.title) : null,
    summary: row.summary ? String(row.summary) : null,
    showNotes: row.show_notes ? String(row.show_notes) : null,
    status: row.status as BlitzEpisodeStatus,
    qualityGateReport: (row.quality_gate_report as QualityGateReport | null) ?? null,
    scriptAttempts: Number(row.script_attempts ?? 0),
    memoryExtractedAt: row.memory_extracted_at ? String(row.memory_extracted_at) : null,
    packetJson: (row.packet_json as BlitzEpisodePacket | null) ?? null,
    scriptJson: (row.script_json as BlitzScript | null) ?? null,
    transcriptText: row.transcript_text ? String(row.transcript_text) : null,
    durationSec: row.duration_sec != null ? Number(row.duration_sec) : null,
    audioBytes: row.audio_bytes != null ? Number(row.audio_bytes) : null,
    ttsProvider: row.tts_provider ? String(row.tts_provider) : null,
    storagePath: row.storage_path ? String(row.storage_path) : null,
    audioUrl: row.audio_url ? String(row.audio_url) : null,
    storageError: row.storage_error ? String(row.storage_error) : null,
    discordChannelId: row.discord_channel_id ? String(row.discord_channel_id) : null,
    discordMessageId: row.discord_message_id ? String(row.discord_message_id) : null,
    attempts: Number(row.attempts ?? 0),
    errorMessage: row.error_message ? String(row.error_message) : null,
    claimToken: row.claim_token ? String(row.claim_token) : null,
    leaseUntil: row.lease_until ? String(row.lease_until) : null,
    nextAttemptAt: String(row.next_attempt_at),
    deliveredAt: row.delivered_at ? String(row.delivered_at) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapPickRow(row: Record<string, unknown>): BlitzPvpPickRow {
  return {
    id: String(row.id),
    episodeId: String(row.episode_id),
    dynastyId: String(row.dynasty_id),
    seasonYear: Number(row.season_year),
    stageIndex: Number(row.stage_index),
    weekIndex: Number(row.week_index),
    gameId: String(row.game_id),
    isLookahead: Boolean(row.is_lookahead),
    isCpuSpotlight: Boolean(row.is_cpu_spotlight),
    homeTeamId: Number(row.home_team_id),
    awayTeamId: Number(row.away_team_id),
    homeTeamName: String(row.home_team_name),
    awayTeamName: String(row.away_team_name),
    homeCoachName: row.home_coach_name ? String(row.home_coach_name) : null,
    awayCoachName: row.away_coach_name ? String(row.away_coach_name) : null,
    spreadHome: Number(row.spread_home),
    overUnder: row.over_under === null || row.over_under === undefined ? null : Number(row.over_under),
    pickedSide: row.picked_side as "home" | "away",
    pickedOu: (row.picked_ou as "over" | "under" | null) ?? null,
    isBestBet: Boolean(row.is_best_bet),
    vinnyNote: row.vinny_note ? String(row.vinny_note) : null,
    homeScore: row.home_score != null ? Number(row.home_score) : null,
    awayScore: row.away_score != null ? Number(row.away_score) : null,
    atsResult: row.ats_result as BlitzPvpPickRow["atsResult"],
    ouResult: row.ou_result as BlitzPvpPickRow["ouResult"],
    blownCoverBy: row.blown_cover_by != null ? Number(row.blown_cover_by) : null,
    gradedAt: row.graded_at ? String(row.graded_at) : null,
    createdAt: String(row.created_at),
  };
}

function mapXpostRow(row: Record<string, unknown>): BlitzXpostRow {
  return {
    id: String(row.id),
    leagueId: Number(row.league_id),
    seasonYear: Number(row.season_year),
    stageIndex: Number(row.stage_index),
    weekIndex: Number(row.week_index),
    dedupeKey: String(row.dedupe_key),
    eventType: row.event_type as BlitzXpostEventType,
    eventFacts: (row.event_facts as Record<string, unknown>) ?? {},
    personalityId: row.personality_id ? String(row.personality_id) : null,
    copyText: row.copy_text ? String(row.copy_text) : null,
    status: row.status as BlitzXpostStatus,
    attempts: Number(row.attempts ?? 0),
    claimToken: row.claim_token ? String(row.claim_token) : null,
    leaseUntil: row.lease_until ? String(row.lease_until) : null,
    discordChannelId: row.discord_channel_id ? String(row.discord_channel_id) : null,
    discordMessageId: row.discord_message_id ? String(row.discord_message_id) : null,
    lastError: row.last_error ? String(row.last_error) : null,
    postedAt: row.posted_at ? String(row.posted_at) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export class InMemoryBlitzRoomStore implements BlitzRoomStore {
  public episodes = new Map<string, BlitzEpisodeRow>();
  public picks = new Map<string, BlitzPvpPickRow>();
  public xposts = new Map<string, BlitzXpostRow>();
  public recordBookPostedByWeek = new Map<string, number>();
  public recentPersonalities: string[] = [];
  public sentAnnouncements: Array<{ periodKey: string; previousWeek: number; currentWeek: number }> = [];
  public uploadedFiles = new Map<string, Buffer>();
  /** Optional clock for tests that drive delivery with a simulated nowMs. Defaults to wall clock. */
  public clockMs: (() => number) | null = null;

  async enqueueEpisode(input: EnqueueBlitzEpisodeInput): Promise<boolean> {
    for (const ep of this.episodes.values()) {
      if (ep.dynastyId === input.dynastyId && ep.episodeKey === input.episodeKey) {
        return false;
      }
    }
    const now = new Date().toISOString();
    const id = randomUUID();
    this.episodes.set(id, {
      id,
      dynastyId: input.dynastyId,
      leagueId: input.leagueId ?? null,
      episodeKey: input.episodeKey,
      periodKey: input.periodKey ?? null,
      seasonYear: input.seasonYear,
      stageIndex: input.stageIndex,
      weekIndex: input.weekIndex,
      episodeType: input.episodeType,
      episodeRevision: input.episodeRevision ?? 1,
      isDryRun: Boolean(input.isDryRun),
      triggerSource: input.triggerSource ?? "week_advance",
      previousWeekIndex: input.previousWeekIndex ?? null,
      weekLabel: input.weekLabel,
      title: null,
      summary: null,
      showNotes: null,
      status: input.status ?? "queued",
      qualityGateReport: null,
      scriptAttempts: 0,
      memoryExtractedAt: null,
      packetJson: null,
      scriptJson: null,
      transcriptText: null,
      durationSec: null,
      audioBytes: null,
      ttsProvider: null,
      storagePath: null,
      audioUrl: null,
      storageError: null,
      discordChannelId: null,
      discordMessageId: null,
      attempts: 0,
      errorMessage: null,
      claimToken: null,
      leaseUntil: null,
      nextAttemptAt: now,
      deliveredAt: null,
      createdAt: now,
      updatedAt: now,
    });
    return true;
  }

  async claimNextEpisode(dynastyId: string, claimToken: string): Promise<BlitzEpisodeRow | null> {
    const now = Date.now();
    const candidates = Array.from(this.episodes.values())
      .filter(
        (ep) =>
          ep.dynastyId === dynastyId &&
          (ep.status === "queued" || ep.status === "failed") &&
          ep.attempts < 3 &&
          Date.parse(ep.nextAttemptAt) <= now &&
          (!ep.leaseUntil || Date.parse(ep.leaseUntil) < now),
      )
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

    const target = candidates[0];
    if (!target) return null;
    target.status = "claiming";
    target.claimToken = claimToken;
    target.leaseUntil = new Date(now + 10 * 60_000).toISOString();
    target.attempts += 1;
    target.updatedAt = new Date(now).toISOString();
    return { ...target };
  }

  async claimApprovedEpisode(id: string, claimToken: string, qualityGateReport?: QualityGateReport): Promise<boolean> {
    const ep = this.episodes.get(id);
    if (!ep || !APPROVABLE_STATUSES.includes(ep.status)) return false;
    const now = Date.now();
    ep.status = "generating";
    ep.claimToken = claimToken;
    ep.leaseUntil = new Date(now + APPROVAL_LEASE_MS).toISOString();
    if (qualityGateReport !== undefined) ep.qualityGateReport = qualityGateReport;
    ep.updatedAt = new Date(now).toISOString();
    return true;
  }

  async getEpisodeById(id: string): Promise<BlitzEpisodeRow | null> {
    const row = this.episodes.get(id);
    return row ? { ...row } : null;
  }

  async getEpisodeByKey(dynastyId: string, episodeKey: string): Promise<BlitzEpisodeRow | null> {
    for (const ep of this.episodes.values()) {
      if (ep.dynastyId === dynastyId && ep.episodeKey === episodeKey) return { ...ep };
    }
    return null;
  }

  async updateEpisodeFields(id: string, fields: UpdateEpisodeFieldsInput): Promise<void> {
    const ep = this.episodes.get(id);
    if (!ep) return;
    Object.assign(ep, fields, { updatedAt: new Date().toISOString() });
  }

  async finishEpisode(input: {
    id: string;
    claimToken: string;
    status: BlitzEpisodeStatus;
    errorMessage?: string | null;
    nextAttemptAt?: string | null;
    attempts?: number;
  }): Promise<boolean> {
    const ep = this.episodes.get(input.id);
    if (!ep || ep.claimToken !== input.claimToken) return false;
    ep.status = input.status;
    ep.errorMessage = input.errorMessage ?? null;
    if (input.nextAttemptAt) ep.nextAttemptAt = input.nextAttemptAt;
    if (input.attempts !== undefined) ep.attempts = input.attempts;
    ep.claimToken = null;
    ep.leaseUntil = null;
    if (input.status === "delivered" && !ep.deliveredAt) {
      ep.deliveredAt = new Date().toISOString();
    }
    ep.updatedAt = new Date().toISOString();
    return true;
  }

  async requeueHeldEpisode(id: string): Promise<void> {
    const ep = this.episodes.get(id);
    if (!ep) return;
    ep.status = "queued";
    ep.attempts = 0;
    ep.scriptAttempts = 0;
    ep.claimToken = null;
    ep.leaseUntil = null;
    ep.nextAttemptAt = new Date().toISOString();
    ep.updatedAt = new Date().toISOString();
  }

  async cancelQueuedEpisodesForPriorPeriods(dynastyId: string, currentPeriodKey: string): Promise<number> {
    let canceled = 0;
    for (const ep of this.episodes.values()) {
      if (ep.dynastyId === dynastyId && ep.status === "queued" && ep.periodKey !== currentPeriodKey) {
        ep.status = "skipped_offseason";
        ep.errorMessage = "Canceled due to early week advance.";
        ep.claimToken = null;
        ep.leaseUntil = null;
        ep.updatedAt = new Date().toISOString();
        canceled += 1;
      }
    }
    return canceled;
  }

  async rejectHeldEpisode(id: string): Promise<void> {
    const ep = this.episodes.get(id);
    if (!ep) return;
    ep.status = "failed";
    ep.errorMessage = "Rejected by commissioner";
    ep.attempts = 3;
    ep.claimToken = null;
    ep.leaseUntil = null;
    ep.updatedAt = new Date().toISOString();
  }

  async listDeliveredEpisodes(options?: {
    dynastyId?: string;
    seasonYear?: number;
    weekIndex?: number;
    limit?: number;
  }): Promise<BlitzEpisodeRow[]> {
    return Array.from(this.episodes.values())
      .filter((ep) => {
        if (ep.status !== "delivered" || ep.isDryRun) return false;
        if (options?.dynastyId && ep.dynastyId !== options.dynastyId) return false;
        if (options?.seasonYear !== undefined && ep.seasonYear !== options.seasonYear) return false;
        if (options?.weekIndex !== undefined && ep.weekIndex !== options.weekIndex) return false;
        return true;
      })
      .sort((a, b) => (b.deliveredAt ?? b.createdAt).localeCompare(a.deliveredAt ?? a.createdAt))
      .slice(0, options?.limit ?? 50);
  }

  async listDeliveredEpisodeSummaries(options?: {
    dynastyId?: string;
    seasonYear?: number;
    weekIndex?: number;
    limit?: number;
    includeTranscript?: boolean;
  }): Promise<BlitzEpisodeRow[]> {
    const rows = await this.listDeliveredEpisodes(options);
    return rows.map((ep) => ({
      ...ep,
      packetJson: null,
      scriptJson: null,
      qualityGateReport: null,
      transcriptText: options?.includeTranscript ? ep.transcriptText : null,
    }));
  }

  async listRecentDeliveredPilots(dynastyId: string, seasonYear: number): Promise<BlitzEpisodeRow[]> {
    return Array.from(this.episodes.values()).filter(
      (ep) =>
        ep.dynastyId === dynastyId &&
        ep.seasonYear === seasonYear &&
        ep.episodeType === "preseason_pilot" &&
        ep.status === "delivered" &&
        !ep.isDryRun,
    );
  }

  async listSentAnnouncementsMissingEpisodes(dynastyId: string) {
    const existingPeriods = new Set(
      Array.from(this.episodes.values())
        .filter((e) => e.dynastyId === dynastyId && e.periodKey)
        .map((e) => e.periodKey!),
    );
    return this.sentAnnouncements.filter((a) => !existingPeriods.has(a.periodKey));
  }

  async savePvpPicks(input: {
    episodeId: string;
    dynastyId: string;
    seasonYear: number;
    stageIndex: number;
    weekIndex: number;
    lines: readonly BlitzPvpLine[];
  }): Promise<void> {
    const now = new Date().toISOString();
    for (const line of input.lines) {
      const id = randomUUID();
      this.picks.set(id, {
        id,
        episodeId: input.episodeId,
        dynastyId: input.dynastyId,
        seasonYear: input.seasonYear,
        stageIndex: input.stageIndex,
        weekIndex: input.weekIndex,
        gameId: line.gameId,
        isLookahead: line.isLookahead,
        isCpuSpotlight: line.isCpuSpotlight,
        homeTeamId: line.homeTeamId,
        awayTeamId: line.awayTeamId,
        homeTeamName: line.homeTeamName,
        awayTeamName: line.awayTeamName,
        homeCoachName: line.homeCoachName,
        awayCoachName: line.awayCoachName,
        spreadHome: line.spreadHome,
        overUnder: line.overUnder,
        pickedSide: line.pickedSide,
        pickedOu: line.pickedOu,
        isBestBet: line.isBestBet,
        vinnyNote: line.vinnyNote,
        homeScore: null,
        awayScore: null,
        atsResult: "pending",
        ouResult: "pending",
        blownCoverBy: null,
        gradedAt: null,
        createdAt: now,
      });
    }
  }

  async listSeasonPvpPicks(dynastyId: string, seasonYear: number): Promise<BlitzPvpPickRow[]> {
    return Array.from(this.picks.values()).filter(
      (p) => p.dynastyId === dynastyId && p.seasonYear === seasonYear,
    );
  }

  async listEpisodePvpPicks(episodeId: string): Promise<BlitzPvpPickRow[]> {
    return Array.from(this.picks.values()).filter((p) => p.episodeId === episodeId);
  }

  async updateGradedPick(input: {
    id: string;
    homeScore: number;
    awayScore: number;
    atsResult: BlitzPvpPickRow["atsResult"];
    ouResult: BlitzPvpPickRow["ouResult"];
    blownCoverBy: number | null;
  }): Promise<void> {
    const pick = this.picks.get(input.id);
    if (!pick) return;
    pick.homeScore = input.homeScore;
    pick.awayScore = input.awayScore;
    pick.atsResult = input.atsResult;
    pick.ouResult = input.ouResult;
    pick.blownCoverBy = input.blownCoverBy;
    pick.gradedAt = new Date().toISOString();
  }

  async uploadEpisodeAudio(storagePath: string, mp3Buffer: Buffer): Promise<{ publicUrl: string }> {
    this.uploadedFiles.set(storagePath, mp3Buffer);
    return {
      publicUrl: "https://storage.local/storage/v1/object/public/chaos-blitz-room-episodes/" + storagePath,
    };
  }

  async upsertXpostCandidate(input: {
    leagueId: number;
    seasonYear: number;
    stageIndex: number;
    weekIndex: number;
    dedupeKey: string;
    eventType: BlitzXpostEventType;
    eventFacts: Record<string, unknown>;
  }): Promise<BlitzXpostRow | null> {
    for (const row of this.xposts.values()) {
      if (row.dedupeKey === input.dedupeKey) return null;
    }
    const now = new Date().toISOString();
    const id = randomUUID();
    const row: BlitzXpostRow = {
      id,
      leagueId: input.leagueId,
      seasonYear: input.seasonYear,
      stageIndex: input.stageIndex,
      weekIndex: input.weekIndex,
      dedupeKey: input.dedupeKey,
      eventType: input.eventType,
      eventFacts: input.eventFacts,
      personalityId: null,
      copyText: null,
      status: "pending",
      attempts: 0,
      claimToken: null,
      leaseUntil: null,
      discordChannelId: null,
      discordMessageId: null,
      lastError: null,
      postedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.xposts.set(id, row);
    return { ...row };
  }

  async listPendingXposts(leagueId: number, seasonYear: number, stageIndex: number, weekIndex: number): Promise<BlitzXpostRow[]> {
    return Array.from(this.xposts.values()).filter(
      (x) =>
        x.leagueId === leagueId &&
        x.seasonYear === seasonYear &&
        x.stageIndex === stageIndex &&
        x.weekIndex === weekIndex &&
        (x.status === "pending" || x.status === "failed"),
    );
  }

  async countPostedBlitzXpostsForWeek(leagueId: number, seasonYear: number, weekIndex: number): Promise<number> {
    return Array.from(this.xposts.values()).filter(
      (x) =>
        x.leagueId === leagueId &&
        x.seasonYear === seasonYear &&
        x.weekIndex === weekIndex &&
        x.status === "posted",
    ).length;
  }

  async countPostedRecordBookAlertsForWeek(leagueId: number, seasonYear: number, weekLabel: string): Promise<number> {
    return this.recordBookPostedByWeek.get([leagueId, seasonYear, weekLabel].join(":")) ?? 0;
  }

  async getLastBlitzXpostPostedAt(leagueId: number): Promise<string | null> {
    const posted = Array.from(this.xposts.values())
      .filter((x) => x.leagueId === leagueId && x.status === "posted" && x.postedAt)
      .sort((a, b) => (b.postedAt ?? "").localeCompare(a.postedAt ?? ""));
    return posted[0]?.postedAt ?? null;
  }

  async getRecentCommentaryPersonalityIds(): Promise<string[]> {
    return [...this.recentPersonalities];
  }

  async claimXpost(xpostId: string, claimToken: string): Promise<boolean> {
    const row = this.xposts.get(xpostId);
    if (!row || (row.status !== "pending" && row.status !== "failed")) return false;
    row.status = "claimed";
    row.claimToken = claimToken;
    row.leaseUntil = new Date(Date.now() + 5 * 60_000).toISOString();
    row.attempts += 1;
    return true;
  }

  async completeXpost(input: {
    xpostId: string;
    claimToken: string;
    personalityId: string;
    copyText: string;
    channelId: string;
    messageId: string;
  }): Promise<boolean> {
    const row = this.xposts.get(input.xpostId);
    if (!row || row.claimToken !== input.claimToken) return false;
    row.status = "posted";
    row.personalityId = input.personalityId;
    row.copyText = input.copyText;
    row.discordChannelId = input.channelId;
    row.discordMessageId = input.messageId;
    row.claimToken = null;
    row.leaseUntil = null;
    row.postedAt = new Date(this.clockMs ? this.clockMs() : Date.now()).toISOString();
    this.recentPersonalities.unshift(input.personalityId);
    return true;
  }

  async releaseXpost(xpostId: string, claimToken: string, error?: string): Promise<boolean> {
    const row = this.xposts.get(xpostId);
    if (!row || row.claimToken !== claimToken) return false;
    row.status = "failed";
    row.claimToken = null;
    row.leaseUntil = null;
    row.lastError = error ?? null;
    return true;
  }

  async markXpostStatus(xpostId: string, status: BlitzXpostStatus): Promise<void> {
    const row = this.xposts.get(xpostId);
    if (row) row.status = status;
  }
}

class SupabaseBlitzRoomStore implements BlitzRoomStore {
  constructor(private readonly client: SupabaseClient) {}

  async enqueueEpisode(input: EnqueueBlitzEpisodeInput): Promise<boolean> {
    const { data, error } = await this.client.rpc("enqueue_blitz_episode", {
      p_dynasty_id: input.dynastyId,
      p_league_id: input.leagueId ?? null,
      p_episode_key: input.episodeKey,
      p_period_key: input.periodKey ?? null,
      p_season_year: input.seasonYear,
      p_stage_index: input.stageIndex,
      p_week_index: input.weekIndex,
      p_episode_type: input.episodeType,
      p_episode_revision: input.episodeRevision ?? 1,
      p_is_dry_run: Boolean(input.isDryRun),
      p_trigger_source: input.triggerSource ?? "week_advance",
      p_previous_week_index: input.previousWeekIndex ?? null,
      p_week_label: input.weekLabel,
      p_status: input.status ?? "queued",
    });
    if (error) throw new Error("enqueue_blitz_episode failed: " + error.message);
    return Boolean(data);
  }

  async claimNextEpisode(dynastyId: string, claimToken: string): Promise<BlitzEpisodeRow | null> {
    const { data, error } = await this.client.rpc("claim_blitz_episode", {
      p_dynasty_id: dynastyId,
      p_claim_token: claimToken,
    });
    if (error) throw new Error("claim_blitz_episode failed: " + error.message);
    const rows = Array.isArray(data) ? data : [];
    return rows.length > 0 ? mapEpisodeRow(rows[0] as Record<string, unknown>) : null;
  }

  async claimApprovedEpisode(id: string, claimToken: string, qualityGateReport?: QualityGateReport): Promise<boolean> {
    const now = Date.now();
    const payload: Record<string, unknown> = {
      status: "generating",
      claim_token: claimToken,
      lease_until: new Date(now + APPROVAL_LEASE_MS).toISOString(),
      updated_at: new Date(now).toISOString(),
    };
    if (qualityGateReport !== undefined) payload.quality_gate_report = qualityGateReport;
    const { data, error } = await this.client
      .from("dynasty_blitz_episodes")
      .update(payload)
      .eq("id", id)
      .in("status", APPROVABLE_STATUSES)
      .select("id");
    if (error) throw new Error("claimApprovedEpisode failed: " + error.message);
    return Array.isArray(data) && data.length > 0;
  }

  async getEpisodeById(id: string): Promise<BlitzEpisodeRow | null> {
    const { data, error } = await this.client
      .from("dynasty_blitz_episodes")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    if (error || !data) return null;
    return mapEpisodeRow(data as Record<string, unknown>);
  }

  async getEpisodeByKey(dynastyId: string, episodeKey: string): Promise<BlitzEpisodeRow | null> {
    const { data, error } = await this.client
      .from("dynasty_blitz_episodes")
      .select("*")
      .eq("dynasty_id", dynastyId)
      .eq("episode_key", episodeKey)
      .maybeSingle();
    if (error || !data) return null;
    return mapEpisodeRow(data as Record<string, unknown>);
  }

  async updateEpisodeFields(id: string, fields: UpdateEpisodeFieldsInput): Promise<void> {
    const payload: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (fields.title !== undefined) payload.title = fields.title;
    if (fields.summary !== undefined) payload.summary = fields.summary;
    if (fields.showNotes !== undefined) payload.show_notes = fields.showNotes;
    if (fields.status !== undefined) payload.status = fields.status;
    if (fields.qualityGateReport !== undefined) payload.quality_gate_report = fields.qualityGateReport;
    if (fields.scriptAttempts !== undefined) payload.script_attempts = fields.scriptAttempts;
    if (fields.packetJson !== undefined) payload.packet_json = fields.packetJson;
    if (fields.scriptJson !== undefined) payload.script_json = fields.scriptJson;
    if (fields.transcriptText !== undefined) payload.transcript_text = fields.transcriptText;
    if (fields.durationSec !== undefined) payload.duration_sec = fields.durationSec;
    if (fields.audioBytes !== undefined) payload.audio_bytes = fields.audioBytes;
    if (fields.ttsProvider !== undefined) payload.tts_provider = fields.ttsProvider;
    if (fields.storagePath !== undefined) payload.storage_path = fields.storagePath;
    if (fields.audioUrl !== undefined) payload.audio_url = fields.audioUrl;
    if (fields.storageError !== undefined) payload.storage_error = fields.storageError;
    if (fields.discordChannelId !== undefined) payload.discord_channel_id = fields.discordChannelId;
    if (fields.discordMessageId !== undefined) payload.discord_message_id = fields.discordMessageId;
    if (fields.errorMessage !== undefined) payload.error_message = fields.errorMessage;
    if (fields.deliveredAt !== undefined) payload.delivered_at = fields.deliveredAt;
    if (fields.claimToken !== undefined) payload.claim_token = fields.claimToken;
    if (fields.leaseUntil !== undefined) payload.lease_until = fields.leaseUntil;

    const { error } = await this.client.from("dynasty_blitz_episodes").update(payload).eq("id", id);
    if (error) throw new Error("updateEpisodeFields failed: " + error.message);
  }

  async finishEpisode(input: {
    id: string;
    claimToken: string;
    status: BlitzEpisodeStatus;
    errorMessage?: string | null;
    nextAttemptAt?: string | null;
    attempts?: number;
  }): Promise<boolean> {
    if (input.attempts !== undefined) {
      const { data, error } = await this.client
        .from("dynasty_blitz_episodes")
        .update({
          status: input.status,
          error_message: input.errorMessage ?? null,
          attempts: input.attempts,
          ...(input.nextAttemptAt ? { next_attempt_at: input.nextAttemptAt } : {}),
          claim_token: null,
          lease_until: null,
          ...(input.status === "delivered" ? { delivered_at: new Date().toISOString() } : {}),
          updated_at: new Date().toISOString(),
        })
        .eq("id", input.id)
        .eq("claim_token", input.claimToken)
        .select("id");
      if (error) throw new Error("finishEpisode failed: " + error.message);
      return Array.isArray(data) && data.length > 0;
    }
    const { data, error } = await this.client.rpc("finish_blitz_episode", {
      p_id: input.id,
      p_claim_token: input.claimToken,
      p_status: input.status,
      p_error_message: input.errorMessage ?? null,
      p_next_attempt_at: input.nextAttemptAt ?? null,
    });
    if (error) throw new Error("finish_blitz_episode failed: " + error.message);
    return Boolean(data);
  }

  async requeueHeldEpisode(id: string): Promise<void> {
    await this.client
      .from("dynasty_blitz_episodes")
      .update({
        status: "queued",
        attempts: 0,
        script_attempts: 0,
        claim_token: null,
        lease_until: null,
        next_attempt_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", id);
  }

  async cancelQueuedEpisodesForPriorPeriods(dynastyId: string, currentPeriodKey: string): Promise<number> {
    const { data, error } = await this.client
      .from("dynasty_blitz_episodes")
      .update({
        status: "skipped_offseason",
        error_message: "Canceled due to early week advance.",
        claim_token: null,
        lease_until: null,
        updated_at: new Date().toISOString(),
      })
      .eq("dynasty_id", dynastyId)
      .eq("status", "queued")
      .neq("period_key", currentPeriodKey)
      .select("id");
    if (error) throw new Error("Failed to cancel prior-period Blitz episodes: " + error.message);
    return (data ?? []).length;
  }

  async rejectHeldEpisode(id: string): Promise<void> {
    await this.client
      .from("dynasty_blitz_episodes")
      .update({
        status: "failed",
        error_message: "Rejected by commissioner",
        attempts: 3,
        claim_token: null,
        lease_until: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", id);
  }

  async listDeliveredEpisodes(options?: {
    dynastyId?: string;
    seasonYear?: number;
    weekIndex?: number;
    limit?: number;
  }): Promise<BlitzEpisodeRow[]> {
    let query = this.client
      .from("dynasty_blitz_episodes")
      .select("*")
      .eq("status", "delivered")
      .eq("is_dry_run", false)
      .order("delivered_at", { ascending: false })
      .limit(options?.limit ?? 50);

    if (options?.dynastyId) query = query.eq("dynasty_id", options.dynastyId);
    if (options?.seasonYear !== undefined) query = query.eq("season_year", options.seasonYear);
    if (options?.weekIndex !== undefined) query = query.eq("week_index", options.weekIndex);

    const { data, error } = await query;
    if (error) throw new Error("listDeliveredEpisodes failed: " + error.message);
    return (data ?? []).map((r) => mapEpisodeRow(r as Record<string, unknown>));
  }

  async listDeliveredEpisodeSummaries(options?: {
    dynastyId?: string;
    seasonYear?: number;
    weekIndex?: number;
    limit?: number;
    includeTranscript?: boolean;
  }): Promise<BlitzEpisodeRow[]> {
    const columns = options?.includeTranscript ? BLITZ_SUMMARY_COLUMNS + ", transcript_text" : BLITZ_SUMMARY_COLUMNS;
    let query = this.client
      .from("dynasty_blitz_episodes")
      .select(columns)
      .eq("status", "delivered")
      .eq("is_dry_run", false)
      .order("delivered_at", { ascending: false })
      .limit(options?.limit ?? 50);

    if (options?.dynastyId) query = query.eq("dynasty_id", options.dynastyId);
    if (options?.seasonYear !== undefined) query = query.eq("season_year", options.seasonYear);
    if (options?.weekIndex !== undefined) query = query.eq("week_index", options.weekIndex);

    const { data, error } = await query;
    if (error) throw new Error("listDeliveredEpisodeSummaries failed: " + error.message);
    return (data ?? []).map((r) => mapEpisodeRow(r as unknown as Record<string, unknown>));
  }

  async listRecentDeliveredPilots(dynastyId: string, seasonYear: number): Promise<BlitzEpisodeRow[]> {
    const { data, error } = await this.client
      .from("dynasty_blitz_episodes")
      .select("*")
      .eq("dynasty_id", dynastyId)
      .eq("season_year", seasonYear)
      .eq("episode_type", "preseason_pilot")
      .eq("status", "delivered")
      .eq("is_dry_run", false);
    if (error) return [];
    return (data ?? []).map((r) => mapEpisodeRow(r as Record<string, unknown>));
  }

  async listSentAnnouncementsMissingEpisodes(dynastyId: string) {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const { data: anns } = await this.client
      .from("dynasty_week_announcements")
      .select("period_key, previous_week, current_week")
      .eq("dynasty_id", dynastyId)
      .eq("status", "sent")
      .gte("updated_at", since);

    if (!anns || anns.length === 0) return [];
    const periodKeys = anns.map((a) => String(a.period_key));
    const { data: eps } = await this.client
      .from("dynasty_blitz_episodes")
      .select("period_key")
      .eq("dynasty_id", dynastyId)
      .in("period_key", periodKeys);

    const existing = new Set((eps ?? []).map((e) => String(e.period_key)));
    return anns
      .filter((a) => !existing.has(String(a.period_key)))
      .map((a) => ({
        periodKey: String(a.period_key),
        previousWeek: Number(a.previous_week),
        currentWeek: Number(a.current_week),
      }));
  }

  async savePvpPicks(input: {
    episodeId: string;
    dynastyId: string;
    seasonYear: number;
    stageIndex: number;
    weekIndex: number;
    lines: readonly BlitzPvpLine[];
  }): Promise<void> {
    if (input.lines.length === 0) return;
    const rows = input.lines.map((line) => ({
      episode_id: input.episodeId,
      dynasty_id: input.dynastyId,
      season_year: input.seasonYear,
      stage_index: input.stageIndex,
      week_index: input.weekIndex,
      game_id: line.gameId,
      is_lookahead: line.isLookahead,
      is_cpu_spotlight: line.isCpuSpotlight,
      home_team_id: line.homeTeamId,
      away_team_id: line.awayTeamId,
      home_team_name: line.homeTeamName,
      away_team_name: line.awayTeamName,
      home_coach_name: line.homeCoachName,
      away_coach_name: line.awayCoachName,
      spread_home: line.spreadHome,
      over_under: line.overUnder,
      picked_side: line.pickedSide,
      picked_ou: line.pickedOu,
      is_best_bet: line.isBestBet,
      vinny_note: line.vinnyNote,
    }));
    await this.client
      .from("dynasty_blitz_pvp_picks")
      .upsert(rows, { onConflict: "dynasty_id,season_year,stage_index,week_index,game_id,episode_id" });
  }

  async listSeasonPvpPicks(dynastyId: string, seasonYear: number): Promise<BlitzPvpPickRow[]> {
    const { data } = await this.client
      .from("dynasty_blitz_pvp_picks")
      .select("*")
      .eq("dynasty_id", dynastyId)
      .eq("season_year", seasonYear)
      .order("created_at", { ascending: true });
    return (data ?? []).map((r) => mapPickRow(r as Record<string, unknown>));
  }

  async listEpisodePvpPicks(episodeId: string): Promise<BlitzPvpPickRow[]> {
    const { data } = await this.client
      .from("dynasty_blitz_pvp_picks")
      .select("*")
      .eq("episode_id", episodeId);
    return (data ?? []).map((r) => mapPickRow(r as Record<string, unknown>));
  }

  async updateGradedPick(input: {
    id: string;
    homeScore: number;
    awayScore: number;
    atsResult: BlitzPvpPickRow["atsResult"];
    ouResult: BlitzPvpPickRow["ouResult"];
    blownCoverBy: number | null;
  }): Promise<void> {
    await this.client
      .from("dynasty_blitz_pvp_picks")
      .update({
        home_score: input.homeScore,
        away_score: input.awayScore,
        ats_result: input.atsResult,
        ou_result: input.ouResult,
        blown_cover_by: input.blownCoverBy,
        graded_at: new Date().toISOString(),
      })
      .eq("id", input.id);
  }

  async uploadEpisodeAudio(storagePath: string, mp3Buffer: Buffer): Promise<{ publicUrl: string }> {
    const bucket = process.env.BLITZ_STORAGE_BUCKET?.trim() || "chaos-blitz-room-episodes";
    const { error } = await this.client.storage.from(bucket).upload(storagePath, mp3Buffer, {
      contentType: "audio/mpeg",
      upsert: true,
    });
    if (error) throw new Error("Supabase storage upload failed: " + error.message);
    const { data } = this.client.storage.from(bucket).getPublicUrl(storagePath);
    return { publicUrl: data.publicUrl };
  }

  async upsertXpostCandidate(input: {
    leagueId: number;
    seasonYear: number;
    stageIndex: number;
    weekIndex: number;
    dedupeKey: string;
    eventType: BlitzXpostEventType;
    eventFacts: Record<string, unknown>;
  }): Promise<BlitzXpostRow | null> {
    const { data, error } = await this.client
      .from("dynasty_blitz_xposts")
      .insert({
        league_id: input.leagueId,
        season_year: input.seasonYear,
        stage_index: input.stageIndex,
        week_index: input.weekIndex,
        dedupe_key: input.dedupeKey,
        event_type: input.eventType,
        event_facts: input.eventFacts,
      })
      .select("*")
      .maybeSingle();
    if (error) {
      if (error.code === "23505") return null;
      throw new Error("upsertXpostCandidate failed: " + error.message);
    }
    return data ? mapXpostRow(data as Record<string, unknown>) : null;
  }

  async listPendingXposts(leagueId: number, seasonYear: number, stageIndex: number, weekIndex: number): Promise<BlitzXpostRow[]> {
    const { data } = await this.client
      .from("dynasty_blitz_xposts")
      .select("*")
      .eq("league_id", leagueId)
      .eq("season_year", seasonYear)
      .eq("stage_index", stageIndex)
      .eq("week_index", weekIndex)
      .in("status", ["pending", "failed"]);
    return (data ?? []).map((r) => mapXpostRow(r as Record<string, unknown>));
  }

  async countPostedBlitzXpostsForWeek(leagueId: number, seasonYear: number, weekIndex: number): Promise<number> {
    const { count } = await this.client
      .from("dynasty_blitz_xposts")
      .select("id", { count: "exact", head: true })
      .eq("league_id", leagueId)
      .eq("season_year", seasonYear)
      .eq("week_index", weekIndex)
      .eq("status", "posted");
    return count ?? 0;
  }

  async countPostedRecordBookAlertsForWeek(leagueId: number, seasonYear: number, weekLabel: string): Promise<number> {
    const { count } = await this.client
      .from("league_record_events")
      .select("id", { count: "exact", head: true })
      .eq("league_id", leagueId)
      .eq("season", seasonYear)
      .eq("week_label", weekLabel)
      .eq("alert_status", "posted");
    return count ?? 0;
  }

  async getLastBlitzXpostPostedAt(leagueId: number): Promise<string | null> {
    const { data } = await this.client
      .from("dynasty_blitz_xposts")
      .select("posted_at")
      .eq("league_id", leagueId)
      .eq("status", "posted")
      .order("posted_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    return data?.posted_at ? String(data.posted_at) : null;
  }

  async getRecentCommentaryPersonalityIds(leagueId: number, limit = 10): Promise<string[]> {
    const { data } = await this.client
      .from("dynasty_commentary_posts")
      .select("personality_id")
      .eq("league_id", leagueId)
      .order("posted_at", { ascending: false })
      .limit(limit);
    return (data ?? [])
      .map((r) => (r.personality_id ? String(r.personality_id) : ""))
      .filter(Boolean);
  }

  async claimXpost(xpostId: string, claimToken: string): Promise<boolean> {
    const { data } = await this.client.rpc("claim_blitz_xpost", {
      p_xpost_id: xpostId,
      p_claim_token: claimToken,
    });
    return Boolean(data);
  }

  async completeXpost(input: {
    xpostId: string;
    claimToken: string;
    personalityId: string;
    copyText: string;
    channelId: string;
    messageId: string;
  }): Promise<boolean> {
    const { data } = await this.client.rpc("complete_blitz_xpost", {
      p_xpost_id: input.xpostId,
      p_claim_token: input.claimToken,
      p_personality_id: input.personalityId,
      p_copy_text: input.copyText,
      p_channel_id: input.channelId,
      p_message_id: input.messageId,
    });
    return Boolean(data);
  }

  async releaseXpost(xpostId: string, claimToken: string, error?: string): Promise<boolean> {
    const { data } = await this.client.rpc("release_blitz_xpost", {
      p_xpost_id: xpostId,
      p_claim_token: claimToken,
      p_error: error ?? null,
    });
    return Boolean(data);
  }

  async markXpostStatus(xpostId: string, status: BlitzXpostStatus): Promise<void> {
    await this.client
      .from("dynasty_blitz_xposts")
      .update({ status, updated_at: new Date().toISOString() })
      .eq("id", xpostId);
  }
}

let cachedBlitzStore: BlitzRoomStore | undefined;

export function getBlitzRoomStore(): BlitzRoomStore {
  if (!cachedBlitzStore) {
    cachedBlitzStore = hasSupabaseServiceCredentials()
      ? new SupabaseBlitzRoomStore(getSupabaseServiceClient())
      : new InMemoryBlitzRoomStore();
  }
  return cachedBlitzStore;
}

/* Clear shared display caches after writes. Uses globalThis directly so older bot test loaders keep working. */
for (const storeClass of [InMemoryBlitzRoomStore, SupabaseBlitzRoomStore]) {
  const proto = storeClass.prototype as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
  for (const method of ["enqueueEpisode", "claimNextEpisode", "claimApprovedEpisode", "updateEpisodeFields", "finishEpisode", "requeueHeldEpisode", "rejectHeldEpisode", "cancelQueuedEpisodesForPriorPeriods"]) {
    const original = proto[method];
    proto[method] = async function (this: unknown, ...args: unknown[]) {
      let result: unknown;
      try {
        result = await original.apply(this, args);
      } catch (error) {
        invalidateDisplayAfterWrite();
        throw error;
      }
      if (
        (method === "claimNextEpisode" || method === "claimApprovedEpisode" || method === "finishEpisode" ||
          method === "cancelQueuedEpisodesForPriorPeriods" || method === "enqueueEpisode") &&
        !result
      ) {
        return result;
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
  cache.blitzGeneration += 1;
  cache.entries.clear();
  cache.inflight.clear();
}

for (const storeClass of [InMemoryBlitzRoomStore, SupabaseBlitzRoomStore]) {
  const originalUpload = storeClass.prototype.uploadEpisodeAudio;
  storeClass.prototype.uploadEpisodeAudio = async function (
    this: BlitzRoomStore,
    storagePath: string,
    mp3Buffer: Buffer,
  ): Promise<{ publicUrl: string }> {
    const clear = () => {
      const audio = (globalThis as typeof globalThis & {
        chaosBlitzAudioCache?: {
          entries: Map<string, { path: string; buffer: Buffer }>;
          inflight: Map<string, unknown>;
          bytes: number;
        };
      }).chaosBlitzAudioCache;
      if (!audio) return;
      for (const [key, entry] of audio.entries) {
        if (entry.path === storagePath) {
          audio.bytes -= entry.buffer.length;
          audio.entries.delete(key);
        }
      }
      for (const key of audio.inflight.keys()) {
        const parsed = JSON.parse(key) as unknown[];
        if (parsed[1] === storagePath) audio.inflight.delete(key);
      }
    };
    clear();
    try {
      return await originalUpload.call(this, storagePath, mp3Buffer);
    } finally {
      clear();
    }
  };
}
