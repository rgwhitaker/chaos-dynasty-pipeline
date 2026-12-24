import { DEFAULT_DYNASTY_ID } from "@/bot/config";
import { getDynastyApiClient } from "@/bot/dynastyStatus";
import { getSeasonContextService } from "@/bot/seasonContext";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import {
  runAiOptimizer,
  sanitizeCoachNote,
  type CallGrokFn,
} from "./aiOptimizer";
import { buildDeterministicDepthChart } from "./deterministic";
import {
  evaluateRateLimit,
  isDepthChartAiEnabled,
  readRateLimitConfig,
  type RateLimitConfig,
} from "./rateLimit";
import {
  buildDeterministicRationale,
  buildDeterministicSummary,
} from "./rationale";
import {
  SupabaseDepthChartRepository,
  type DepthChartRepository,
} from "./repository";
import {
  computeRosterHash,
  computeUnassignedPlayerKeys,
  normalizeRoster,
  reconcileSavedSlots,
  toApiRoster,
  type RawRosterPlayerRow,
} from "./roster";
import { validateManualSlots } from "./slots";
import {
  isDepthChartStrategy,
  type DepthChartOptimizeSource,
  type DepthChartPlayer,
  type DepthChartRationaleItem,
  type DepthChartRecord,
  type DepthChartResponsePayload,
  type DepthChartSlots,
  type DepthChartStrategy,
} from "./types";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface ActiveSeasonInfo {
  dynastyId: string;
  seasonNumber: number;
  seasonYear: number;
}

export interface DepthChartServiceDeps {
  repository?: DepthChartRepository;
  fetchTeamRoster?: (teamKey: number) => Promise<{
    rows: RawRosterPlayerRow[];
    teamName?: string;
    coachDisplayName?: string;
  }>;
  getActiveSeason?: () => Promise<ActiveSeasonInfo>;
  callGrok?: CallGrokFn;
  env?: NodeJS.ProcessEnv;
  now?: () => number;
}

const inFlightByUser = new Map<string, Promise<unknown>>();

function withSingleFlight<T>(userKey: string, task: () => Promise<T>): Promise<T> {
  const existing = inFlightByUser.get(userKey) as Promise<T> | undefined;
  if (existing) {
    return existing;
  }
  const promise = task().finally(() => {
    if (inFlightByUser.get(userKey) === promise) {
      inFlightByUser.delete(userKey);
    }
  });
  inFlightByUser.set(userKey, promise);
  return promise;
}

function getDefaultRepository(): DepthChartRepository {
  return new SupabaseDepthChartRepository(getSupabaseServiceClient());
}

async function defaultGetActiveSeason(env: NodeJS.ProcessEnv = process.env): Promise<ActiveSeasonInfo> {
  const dynastyId = env.LEAGUE_DYNASTY_ID?.trim() || DEFAULT_DYNASTY_ID;
  try {
    const ctx = await getSeasonContextService().getActiveSeasonContext(dynastyId);
    if (ctx) {
      return {
        dynastyId,
        seasonNumber: ctx.seasonNumber,
        seasonYear: ctx.seasonYear,
      };
    }
  } catch {
    /* Fall back to season 1 when season context is unavailable. */
  }
  return {
    dynastyId,
    seasonNumber: 1,
    seasonYear: 2026,
  };
}

async function defaultFetchTeamRoster(teamKey: number): Promise<{
  rows: RawRosterPlayerRow[];
  teamName?: string;
  coachDisplayName?: string;
}> {
  const api = getDynastyApiClient();
  const [rosterRes, membersRes] = await Promise.all([
    api.listRosters({ scope: "user", team: teamKey }),
    api.listMembers().catch(() => null),
  ]);
  const member = membersRes?.data.find((m) => m.team_key === teamKey);
  return {
    rows: rosterRes.data as RawRosterPlayerRow[],
    teamName: member?.team_name,
    coachDisplayName: member?.user_name,
  };
}

function buildResponsePayload(input: {
  season: ActiveSeasonInfo;
  teamKey: number;
  teamName: string;
  coachDisplayName: string;
  players: DepthChartPlayer[];
  rosterHash: string;
  record: DepthChartRecord | null;
  readOnly: boolean;
  rateLimit: DepthChartResponsePayload["rateLimit"];
}): DepthChartResponsePayload {
  const strategy: DepthChartStrategy = input.record?.activeStrategy ?? "balanced";
  let slots: DepthChartSlots;
  let unassignedPlayerKeys: number[];

  if (input.record && Object.keys(input.record.slotsJson).length > 0) {
    const reconciled = reconcileSavedSlots(input.record.slotsJson, input.players);
    slots = reconciled.slots;
    unassignedPlayerKeys = reconciled.unassignedPlayerKeys;
  } else {
    slots = buildDeterministicDepthChart(input.players, strategy);
    unassignedPlayerKeys = computeUnassignedPlayerKeys(input.players, slots);
  }

  let aiSlots: DepthChartSlots | null = null;
  if (input.record?.aiSlotsJson && Object.keys(input.record.aiSlotsJson).length > 0) {
    aiSlots = reconcileSavedSlots(input.record.aiSlotsJson, input.players).slots;
  }

  const aiStale = Boolean(
    input.record?.aiRosterHash && input.record.aiRosterHash !== input.rosterHash,
  );

  return {
    seasonNumber: input.season.seasonNumber,
    seasonYear: input.season.seasonYear,
    team: {
      teamKey: input.teamKey,
      teamName: input.teamName,
      coachDisplayName: input.coachDisplayName,
    },
    roster: toApiRoster(input.players),
    unassignedPlayerKeys,
    slots,
    aiSlots,
    strategy,
    rationale: input.record?.aiRationaleJson ?? [],
    summary: input.record?.aiSummary ?? null,
    aiSource: input.record?.aiSource ?? null,
    isCustomEdited: input.record?.isCustomEdited ?? false,
    version: input.record?.version ?? 0,
    rosterHash: input.rosterHash,
    aiStale,
    rateLimit: input.rateLimit,
    readOnly: input.readOnly,
  };
}

export interface DepthChartViewerContext {
  discordUserId: string;
  teamKey: number;
  displayName: string;
  teamName: string;
  readOnly: boolean;
  isCommissionerPreview: boolean;
}

export type DepthChartServiceResult<T> =
  | { ok: true; status: 200; body: T; headers?: Record<string, string> }
  | { ok: false; status: 400 | 409 | 429 | 503; body: Record<string, unknown>; headers?: Record<string, string> };

export async function getDepthChartState(
  viewer: DepthChartViewerContext,
  deps: DepthChartServiceDeps = {},
): Promise<DepthChartServiceResult<DepthChartResponsePayload>> {
  const env = deps.env ?? process.env;
  const nowMs = (deps.now ?? Date.now)();
  const repo = deps.repository ?? getDefaultRepository();
  const season = await (deps.getActiveSeason ?? (() => defaultGetActiveSeason(env)))();

  let rosterData: { rows: RawRosterPlayerRow[]; teamName?: string; coachDisplayName?: string };
  try {
    rosterData = await (deps.fetchTeamRoster ?? defaultFetchTeamRoster)(viewer.teamKey);
  } catch {
    return {
      ok: false,
      status: 503,
      body: { error: "Could not load live roster from Dynasty API. Please try again." },
    };
  }

  const players = normalizeRoster(rosterData.rows, viewer.teamKey);
  const rosterHash = computeRosterHash(players);
  const sinceIso = new Date(nowMs - DAY_MS).toISOString();

  const [record, recentRuns] = await Promise.all([
    viewer.isCommissionerPreview
      ? repo.getLatestByTeam(season.dynastyId, season.seasonNumber, viewer.teamKey)
      : repo.getByOwner({
          dynastyId: season.dynastyId,
          seasonNumber: season.seasonNumber,
          teamKey: viewer.teamKey,
          discordUserId: viewer.discordUserId,
        }),
    repo.listRecentRuns(viewer.discordUserId, sinceIso),
  ]);

  const rateLimit = evaluateRateLimit(recentRuns, nowMs, readRateLimitConfig(env)).info;
  const teamName = rosterData.teamName || viewer.teamName;
  const coachDisplayName = viewer.isCommissionerPreview
    ? (rosterData.coachDisplayName ?? viewer.displayName)
    : viewer.displayName;

  return {
    ok: true,
    status: 200,
    body: buildResponsePayload({
      season,
      teamKey: viewer.teamKey,
      teamName,
      coachDisplayName,
      players,
      rosterHash,
      record,
      readOnly: viewer.readOnly,
      rateLimit,
    }),
  };
}

export async function saveManualDepthChart(
  viewer: DepthChartViewerContext,
  input: { slots: unknown; version: unknown },
  deps: DepthChartServiceDeps = {},
): Promise<DepthChartServiceResult<DepthChartResponsePayload>> {
  if (typeof input.version !== "number" || !Number.isInteger(input.version) || input.version < 0) {
    return { ok: false, status: 400, body: { error: "version must be a non-negative integer." } };
  }

  const env = deps.env ?? process.env;
  const nowMs = (deps.now ?? Date.now)();
  const repo = deps.repository ?? getDefaultRepository();
  const season = await (deps.getActiveSeason ?? (() => defaultGetActiveSeason(env)))();

  let rosterData: { rows: RawRosterPlayerRow[]; teamName?: string };
  try {
    rosterData = await (deps.fetchTeamRoster ?? defaultFetchTeamRoster)(viewer.teamKey);
  } catch {
    return {
      ok: false,
      status: 503,
      body: { error: "Could not load live roster from Dynasty API. Please try again." },
    };
  }

  const players = normalizeRoster(rosterData.rows, viewer.teamKey);
  const validation = validateManualSlots(input.slots, players);
  if (!validation.ok || !validation.normalized) {
    return {
      ok: false,
      status: 400,
      body: { error: validation.errors[0] ?? "Invalid depth chart slots.", details: validation.errors },
    };
  }

  const rosterHash = computeRosterHash(players);
  const ownerKey = {
    dynastyId: season.dynastyId,
    seasonNumber: season.seasonNumber,
    teamKey: viewer.teamKey,
    discordUserId: viewer.discordUserId,
  };
  const existing = await repo.getByOwner(ownerKey);
  const activeStrategy: DepthChartStrategy = existing?.activeStrategy ?? "balanced";

  const saveResult = await repo.saveManual({
    ...ownerKey,
    expectedVersion: input.version,
    activeStrategy,
    rosterHash,
    slotsJson: validation.normalized,
  });

  const sinceIso = new Date(nowMs - DAY_MS).toISOString();
  const recentRuns = await repo.listRecentRuns(viewer.discordUserId, sinceIso);
  const rateLimit = evaluateRateLimit(recentRuns, nowMs, readRateLimitConfig(env)).info;
  const teamName = rosterData.teamName || viewer.teamName;

  if (!saveResult.ok) {
    const currentState = buildResponsePayload({
      season,
      teamKey: viewer.teamKey,
      teamName,
      coachDisplayName: viewer.displayName,
      players,
      rosterHash,
      record: saveResult.current,
      readOnly: false,
      rateLimit,
    });
    return {
      ok: false,
      status: 409,
      body: {
        error: "Your depth chart changed in another tab. Reload to see the latest.",
        current: currentState,
      },
    };
  }

  return {
    ok: true,
    status: 200,
    body: buildResponsePayload({
      season,
      teamKey: viewer.teamKey,
      teamName,
      coachDisplayName: viewer.displayName,
      players,
      rosterHash,
      record: saveResult.record,
      readOnly: false,
      rateLimit,
    }),
  };
}

export interface OptimizeDepthChartInput {
  strategy: unknown;
  forceRegenerate?: unknown;
  coachNote?: unknown;
  previewOnly?: unknown;
  deterministicOnly?: unknown;
  version: unknown;
}

export interface OptimizeDepthChartResponse {
  source: DepthChartOptimizeSource;
  note: string | null;
  strategy: DepthChartStrategy;
  slots: DepthChartSlots;
  aiSlots: DepthChartSlots;
  rationale: DepthChartRationaleItem[];
  summary: string;
  version: number;
  isCustomEdited: boolean;
  rosterHash: string;
  aiStale: boolean;
  rateLimit: DepthChartResponsePayload["rateLimit"];
}

export async function optimizeDepthChart(
  viewer: DepthChartViewerContext,
  input: OptimizeDepthChartInput,
  deps: DepthChartServiceDeps = {},
): Promise<DepthChartServiceResult<OptimizeDepthChartResponse>> {
  if (!isDepthChartStrategy(input.strategy)) {
    return { ok: false, status: 400, body: { error: "Invalid strategy." } };
  }
  const strategy = input.strategy;

  const previewOnly = input.previewOnly === true;
  const forceRegenerate = input.forceRegenerate === true;
  const deterministicOnly = input.deterministicOnly === true;

  const expectedVersion =
    typeof input.version === "number" && Number.isInteger(input.version) && input.version >= 0
      ? input.version
      : previewOnly
        ? 0
        : -1;
  if (expectedVersion < 0) {
    return { ok: false, status: 400, body: { error: "version must be a non-negative integer." } };
  }

  const noteResult = sanitizeCoachNote(input.coachNote);
  if (!noteResult.ok) {
    return { ok: false, status: 400, body: { error: noteResult.error } };
  }
  const coachNote = noteResult.value;

  const flightKey = `${viewer.discordUserId}:${viewer.teamKey}`;
  return withSingleFlight(flightKey, async () => {
    const env = deps.env ?? process.env;
    const nowMs = (deps.now ?? Date.now)();
    const repo = deps.repository ?? getDefaultRepository();
    const season = await (deps.getActiveSeason ?? (() => defaultGetActiveSeason(env)))();
    const limits: RateLimitConfig = readRateLimitConfig(env);

    let rosterData: { rows: RawRosterPlayerRow[]; teamName?: string };
    try {
      rosterData = await (deps.fetchTeamRoster ?? defaultFetchTeamRoster)(viewer.teamKey);
    } catch {
      return {
        ok: false,
        status: 503,
        body: { error: "Could not load live roster from Dynasty API. Please try again." },
      };
    }

    const players = normalizeRoster(rosterData.rows, viewer.teamKey);
    const rosterHash = computeRosterHash(players);
    const teamName = rosterData.teamName || viewer.teamName;
    const deterministicSlots = buildDeterministicDepthChart(players, strategy);
    const ownerKey = {
      dynastyId: season.dynastyId,
      seasonNumber: season.seasonNumber,
      teamKey: viewer.teamKey,
      discordUserId: viewer.discordUserId,
    };

    const sinceIso = new Date(nowMs - DAY_MS).toISOString();
    const [existing, recentRuns] = await Promise.all([
      repo.getByOwner(ownerKey),
      repo.listRecentRuns(viewer.discordUserId, sinceIso),
    ]);

    const aiEnabled = isDepthChartAiEnabled(env);
    const useDeterministicOnly = deterministicOnly || !aiEnabled;

    /* Cache check: same strategy, same aiRosterHash, no forceRegenerate, no custom coach note, not deterministicOnly */
    if (
      !useDeterministicOnly &&
      !forceRegenerate &&
      coachNote.length === 0 &&
      existing &&
      existing.activeStrategy === strategy &&
      existing.aiRosterHash === rosterHash &&
      existing.aiSlotsJson &&
      Object.keys(existing.aiSlotsJson).length > 0
    ) {
      const cachedSlots = reconcileSavedSlots(existing.aiSlotsJson, players).slots;
      const cachedRationale = existing.aiRationaleJson ?? [];
      const cachedSummary =
        existing.aiSummary ?? buildDeterministicSummary(strategy, teamName);

      await repo.insertAiRun({
        dynastyId: season.dynastyId,
        seasonNumber: season.seasonNumber,
        discordUserId: viewer.discordUserId,
        teamKey: viewer.teamKey,
        strategy,
        rosterHash,
        cacheHit: true,
        forceRegenerate: false,
        status: "ok",
        model: null,
        promptTokens: null,
        completionTokens: null,
        latencyMs: 0,
        validationErrors: [],
        createdAt: new Date(nowMs).toISOString(),
      });

      let version = existing.version;
      let isCustomEdited = existing.isCustomEdited;

      if (!previewOnly && existing.isCustomEdited) {
        const saved = await repo.resetToSlots({
          ...ownerKey,
          expectedVersion,
          activeStrategy: strategy,
          rosterHash,
          slotsJson: cachedSlots,
        });
        if (!saved.ok) {
          return {
            ok: false,
            status: 409,
            body: {
              error: "Your depth chart changed in another tab. Reload to see the latest.",
            },
          };
        }
        version = saved.record.version;
        isCustomEdited = saved.record.isCustomEdited;
      }

      const rateLimit = evaluateRateLimit(recentRuns, nowMs, limits).info;
      return {
        ok: true,
        status: 200,
        body: {
          source: "cache",
          note: null,
          strategy,
          slots: cachedSlots,
          aiSlots: cachedSlots,
          rationale: cachedRationale,
          summary: cachedSummary,
          version,
          isCustomEdited,
          rosterHash,
          aiStale: false,
          rateLimit,
        },
      };
    }

    if (useDeterministicOnly) {
      const rationale = buildDeterministicRationale(players, deterministicSlots, strategy);
      const summary = buildDeterministicSummary(strategy, teamName);
      const nowIso = new Date(nowMs).toISOString();

      await repo.insertAiRun({
        dynastyId: season.dynastyId,
        seasonNumber: season.seasonNumber,
        discordUserId: viewer.discordUserId,
        teamKey: viewer.teamKey,
        strategy,
        rosterHash,
        cacheHit: false,
        forceRegenerate,
        status: "deterministic_only",
        model: null,
        promptTokens: null,
        completionTokens: null,
        latencyMs: 0,
        validationErrors: [],
        createdAt: nowIso,
      });

      let version = existing?.version ?? 0;
      let isCustomEdited = existing?.isCustomEdited ?? false;

      if (!previewOnly) {
        const saved = await repo.saveAi({
          ...ownerKey,
          expectedVersion,
          activeStrategy: strategy,
          rosterHash,
          slotsJson: deterministicSlots,
          aiSlotsJson: deterministicSlots,
          aiRationaleJson: rationale,
          aiSummary: summary,
          aiSource: "deterministic",
          aiRosterHash: rosterHash,
          aiGeneratedAt: nowIso,
        });
        if (!saved.ok) {
          return {
            ok: false,
            status: 409,
            body: {
              error: "Your depth chart changed in another tab. Reload to see the latest.",
            },
          };
        }
        version = saved.record.version;
        isCustomEdited = saved.record.isCustomEdited;
      }

      const rateLimit = evaluateRateLimit(recentRuns, nowMs, limits).info;
      return {
        ok: true,
        status: 200,
        body: {
          source: "deterministic",
          note: aiEnabled ? null : "AI optimization is disabled, showing the rules based order.",
          strategy,
          slots: deterministicSlots,
          aiSlots: deterministicSlots,
          rationale,
          summary,
          version,
          isCustomEdited,
          rosterHash,
          aiStale: false,
          rateLimit,
        },
      };
    }

    /* Rate limit check before calling Grok */
    const rateCheck = evaluateRateLimit(recentRuns, nowMs, limits);
    if (!rateCheck.allowed) {
      const nowIso = new Date(nowMs).toISOString();
      await repo.insertAiRun({
        dynastyId: season.dynastyId,
        seasonNumber: season.seasonNumber,
        discordUserId: viewer.discordUserId,
        teamKey: viewer.teamKey,
        strategy,
        rosterHash,
        cacheHit: false,
        forceRegenerate,
        status: "rate_limited",
        model: null,
        promptTokens: null,
        completionTokens: null,
        latencyMs: 0,
        validationErrors: [],
        createdAt: nowIso,
      });

      return {
        ok: false,
        status: 429,
        headers: {
          "Retry-After": String(rateCheck.info.retryAfterSeconds),
        },
        body: {
          error: "AI optimization rate limit reached. Try again later or apply the rules based order.",
          retryAfterSeconds: rateCheck.info.retryAfterSeconds,
          rateLimit: rateCheck.info,
          deterministic: {
            strategy,
            slots: deterministicSlots,
            rationale: buildDeterministicRationale(players, deterministicSlots, strategy),
            summary: buildDeterministicSummary(strategy, teamName),
          },
        },
      };
    }

    /* Stage 2: Grok optimizer */
    const aiResult = await runAiOptimizer({
      players,
      teamName,
      strategy,
      coachNote,
      deterministicSlots,
      callGrok: deps.callGrok,
    });

    const runCreatedAt = new Date(nowMs).toISOString();
    await repo.insertAiRun({
      dynastyId: season.dynastyId,
      seasonNumber: season.seasonNumber,
      discordUserId: viewer.discordUserId,
      teamKey: viewer.teamKey,
      strategy,
      rosterHash,
      cacheHit: false,
      forceRegenerate,
      status: aiResult.status,
      model: aiResult.model,
      promptTokens: aiResult.promptTokens,
      completionTokens: aiResult.completionTokens,
      latencyMs: aiResult.latencyMs,
      validationErrors: aiResult.validationErrors,
      createdAt: runCreatedAt,
    });

    const updatedRuns = [
      { status: aiResult.status, cacheHit: false, createdAt: runCreatedAt },
      ...recentRuns,
    ];
    const updatedRateLimit = evaluateRateLimit(updatedRuns, nowMs, limits).info;

    let version = existing?.version ?? 0;
    let isCustomEdited = existing?.isCustomEdited ?? false;

    if (!previewOnly) {
      const saved = await repo.saveAi({
        ...ownerKey,
        expectedVersion,
        activeStrategy: strategy,
        rosterHash,
        slotsJson: aiResult.slots,
        aiSlotsJson: aiResult.slots,
        aiRationaleJson: aiResult.rationale,
        aiSummary: aiResult.summary,
        aiSource: aiResult.source,
        aiRosterHash: rosterHash,
        aiGeneratedAt: runCreatedAt,
      });
      if (!saved.ok) {
        return {
          ok: false,
          status: 409,
          body: {
            error: "Your depth chart changed in another tab. Reload to see the latest.",
          },
        };
      }
      version = saved.record.version;
      isCustomEdited = saved.record.isCustomEdited;
    }

    return {
      ok: true,
      status: 200,
      body: {
        source: aiResult.source,
        note: aiResult.note,
        strategy,
        slots: aiResult.slots,
        aiSlots: aiResult.slots,
        rationale: aiResult.rationale,
        summary: aiResult.summary,
        version,
        isCustomEdited,
        rosterHash,
        aiStale: false,
        rateLimit: updatedRateLimit,
      },
    };
  });
}

export async function resetDepthChart(
  viewer: DepthChartViewerContext,
  input: { version: unknown },
  deps: DepthChartServiceDeps = {},
): Promise<DepthChartServiceResult<DepthChartResponsePayload>> {
  if (typeof input.version !== "number" || !Number.isInteger(input.version) || input.version < 0) {
    return { ok: false, status: 400, body: { error: "version must be a non-negative integer." } };
  }

  const env = deps.env ?? process.env;
  const nowMs = (deps.now ?? Date.now)();
  const repo = deps.repository ?? getDefaultRepository();
  const season = await (deps.getActiveSeason ?? (() => defaultGetActiveSeason(env)))();

  let rosterData: { rows: RawRosterPlayerRow[]; teamName?: string };
  try {
    rosterData = await (deps.fetchTeamRoster ?? defaultFetchTeamRoster)(viewer.teamKey);
  } catch {
    return {
      ok: false,
      status: 503,
      body: { error: "Could not load live roster from Dynasty API. Please try again." },
    };
  }

  const players = normalizeRoster(rosterData.rows, viewer.teamKey);
  const rosterHash = computeRosterHash(players);
  const ownerKey = {
    dynastyId: season.dynastyId,
    seasonNumber: season.seasonNumber,
    teamKey: viewer.teamKey,
    discordUserId: viewer.discordUserId,
  };
  const existing = await repo.getByOwner(ownerKey);
  const strategy: DepthChartStrategy = existing?.activeStrategy ?? "balanced";

  const targetSlots =
    existing?.aiSlotsJson && Object.keys(existing.aiSlotsJson).length > 0
      ? reconcileSavedSlots(existing.aiSlotsJson, players).slots
      : buildDeterministicDepthChart(players, strategy);

  const saved = await repo.resetToSlots({
    ...ownerKey,
    expectedVersion: input.version,
    activeStrategy: strategy,
    rosterHash,
    slotsJson: targetSlots,
  });

  const sinceIso = new Date(nowMs - DAY_MS).toISOString();
  const recentRuns = await repo.listRecentRuns(viewer.discordUserId, sinceIso);
  const rateLimit = evaluateRateLimit(recentRuns, nowMs, readRateLimitConfig(env)).info;
  const teamName = rosterData.teamName || viewer.teamName;

  if (!saved.ok) {
    const currentState = buildResponsePayload({
      season,
      teamKey: viewer.teamKey,
      teamName,
      coachDisplayName: viewer.displayName,
      players,
      rosterHash,
      record: saved.current,
      readOnly: false,
      rateLimit,
    });
    return {
      ok: false,
      status: 409,
      body: {
        error: "Your depth chart changed in another tab. Reload to see the latest.",
        current: currentState,
      },
    };
  }

  return {
    ok: true,
    status: 200,
    body: buildResponsePayload({
      season,
      teamKey: viewer.teamKey,
      teamName,
      coachDisplayName: viewer.displayName,
      players,
      rosterHash,
      record: saved.record,
      readOnly: false,
      rateLimit,
    }),
  };
}
