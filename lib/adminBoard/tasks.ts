import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import {
  type BoardOwner,
  type BoardPriority,
  type BoardStatus,
  type EngineeringTask,
  type EngineeringTaskRow,
  type KickoffWebhookStatus,
  type ParsedTask,
  type TaskSource,
  TASK_KEY_REGEX,
  isBoardOwner,
  isBoardPriority,
  isBoardStatus,
  mapTaskRow,
} from "./types";
import { buildSlugTaskKey } from "./parser";

export const MAX_STANDARD_BODY_BYTES = 64 * 1024;
export const MAX_SYNC_BODY_BYTES = 512 * 1024;

export class BoardValidationError extends Error {
  readonly code: string;
  constructor(message: string, code = "validation_error") {
    super(message);
    this.name = "BoardValidationError";
    this.code = code;
  }
}

export class DuplicateTaskKeyError extends Error {
  readonly taskKey: string;
  constructor(taskKey: string) {
    super(`Task key "${taskKey}" already exists`);
    this.name = "DuplicateTaskKeyError";
    this.taskKey = taskKey;
  }
}

export interface CreateTaskInput {
  title: string;
  taskKey?: string;
  status?: BoardStatus;
  priority?: BoardPriority;
  owner?: BoardOwner;
  ownerLabel?: string | null;
  category?: string | null;
  notes?: string;
  isBlocked?: boolean;
  blockedReason?: string | null;
  source?: TaskSource;
}

export interface UpdateTaskInput {
  title?: string;
  taskKey?: string;
  status?: BoardStatus;
  priority?: BoardPriority;
  owner?: BoardOwner;
  ownerLabel?: string | null;
  category?: string | null;
  notes?: string;
  isBlocked?: boolean;
  blockedReason?: string | null;
  version: number;
  source?: TaskSource;
}

export interface ReorderTasksInput {
  status: BoardStatus;
  orderedIds: string[];
  movedId?: string | null;
}

export interface SyncTasksResult {
  inserted: number;
  updated: number;
  skipped: number;
  pruned: number;
}

export type UpdateTaskResult =
  | { ok: true; task: EngineeringTask; previousStatus: BoardStatus }
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "conflict"; current: EngineeringTask };

export interface AdminBoardRepository {
  listTasks(options?: { includeArchived?: boolean }): Promise<EngineeringTask[]>;
  getTaskById(id: string): Promise<EngineeringTask | null>;
  getTaskByKey(taskKey: string): Promise<EngineeringTask | null>;
  createTask(input: CreateTaskInput): Promise<EngineeringTask>;
  updateTask(id: string, input: UpdateTaskInput): Promise<UpdateTaskResult>;
  archiveTask(id: string): Promise<EngineeringTask | null>;
  reorderTasks(input: ReorderTasksInput): Promise<EngineeringTask[]>;
  claimKickoff(input: {
    id: string;
    deliveryId: string;
    retrigger: boolean;
  }): Promise<EngineeringTask | null>;
  recordKickoffOutcome(input: {
    id: string;
    status: KickoffWebhookStatus;
    error: string | null;
  }): Promise<EngineeringTask | null>;
  syncTasks(tasks: readonly ParsedTask[], options?: { prune?: boolean }): Promise<SyncTasksResult>;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_REGEX.test(value);
}

export function normalizeNullableText(
  value: unknown,
  field: string,
  maxLength: number,
): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "string") {
    throw new BoardValidationError(`${field} must be a string or null`);
  }
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > maxLength) {
    throw new BoardValidationError(`${field} must be at most ${maxLength} characters`);
  }
  return trimmed;
}

export function validateCreateTaskPayload(raw: unknown): CreateTaskInput {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new BoardValidationError("Request body must be a JSON object");
  }
  const body = raw as Record<string, unknown>;

  if (typeof body.title !== "string" || body.title.trim().length === 0) {
    throw new BoardValidationError("title is required");
  }
  const title = body.title.trim();
  if (title.length > 200) {
    throw new BoardValidationError("title must be at most 200 characters");
  }

  let taskKey: string | undefined;
  if (body.taskKey !== undefined && body.taskKey !== null && body.taskKey !== "") {
    if (typeof body.taskKey !== "string") {
      throw new BoardValidationError("taskKey must be a string");
    }
    const normalized = body.taskKey.trim().toUpperCase();
    if (!TASK_KEY_REGEX.test(normalized)) {
      throw new BoardValidationError("taskKey format is invalid");
    }
    taskKey = normalized;
  }

  let status: BoardStatus = "backlog";
  if (body.status !== undefined) {
    if (!isBoardStatus(body.status)) {
      throw new BoardValidationError("Invalid status");
    }
    status = body.status;
  }

  let priority: BoardPriority = "p2";
  if (body.priority !== undefined) {
    if (!isBoardPriority(body.priority)) {
      throw new BoardValidationError("Invalid priority");
    }
    priority = body.priority;
  }

  let owner: BoardOwner = "manager";
  if (body.owner !== undefined) {
    if (!isBoardOwner(body.owner)) {
      throw new BoardValidationError("Invalid owner");
    }
    owner = body.owner;
  }

  const ownerLabel = normalizeNullableText(body.ownerLabel, "ownerLabel", 80) ?? null;
  const category = normalizeNullableText(body.category, "category", 40) ?? null;

  let notes = "";
  if (body.notes !== undefined && body.notes !== null) {
    if (typeof body.notes !== "string") {
      throw new BoardValidationError("notes must be a string");
    }
    if (body.notes.length > 4000) {
      throw new BoardValidationError("notes must be at most 4000 characters");
    }
    notes = body.notes;
  }

  let isBlocked = false;
  if (body.isBlocked !== undefined) {
    if (typeof body.isBlocked !== "boolean") {
      throw new BoardValidationError("isBlocked must be a boolean");
    }
    isBlocked = body.isBlocked;
  }

  const blockedReason = normalizeNullableText(body.blockedReason, "blockedReason", 400) ?? null;

  return {
    title,
    taskKey,
    status,
    priority,
    owner,
    ownerLabel,
    category,
    notes,
    isBlocked,
    blockedReason: isBlocked ? blockedReason : null,
  };
}

export function validateUpdateTaskPayload(raw: unknown): UpdateTaskInput {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new BoardValidationError("Request body must be a JSON object");
  }
  const body = raw as Record<string, unknown>;

  if (typeof body.version !== "number" || !Number.isInteger(body.version) || body.version < 1) {
    throw new BoardValidationError("version must be a positive integer");
  }

  const input: UpdateTaskInput = { version: body.version };

  if (body.title !== undefined) {
    if (typeof body.title !== "string" || body.title.trim().length === 0 || body.title.trim().length > 200) {
      throw new BoardValidationError("title must be between 1 and 200 characters");
    }
    input.title = body.title.trim();
  }

  if (body.taskKey !== undefined) {
    if (typeof body.taskKey !== "string") {
      throw new BoardValidationError("taskKey must be a string");
    }
    const normalized = body.taskKey.trim().toUpperCase();
    if (!TASK_KEY_REGEX.test(normalized)) {
      throw new BoardValidationError("taskKey format is invalid");
    }
    input.taskKey = normalized;
  }

  if (body.status !== undefined) {
    if (!isBoardStatus(body.status)) {
      throw new BoardValidationError("Invalid status");
    }
    input.status = body.status;
  }

  if (body.priority !== undefined) {
    if (!isBoardPriority(body.priority)) {
      throw new BoardValidationError("Invalid priority");
    }
    input.priority = body.priority;
  }

  if (body.owner !== undefined) {
    if (!isBoardOwner(body.owner)) {
      throw new BoardValidationError("Invalid owner");
    }
    input.owner = body.owner;
  }

  if (body.ownerLabel !== undefined) {
    input.ownerLabel = normalizeNullableText(body.ownerLabel, "ownerLabel", 80) ?? null;
  }

  if (body.category !== undefined) {
    input.category = normalizeNullableText(body.category, "category", 40) ?? null;
  }

  if (body.notes !== undefined) {
    if (typeof body.notes !== "string" || body.notes.length > 4000) {
      throw new BoardValidationError("notes must be a string up to 4000 characters");
    }
    input.notes = body.notes;
  }

  if (body.isBlocked !== undefined) {
    if (typeof body.isBlocked !== "boolean") {
      throw new BoardValidationError("isBlocked must be a boolean");
    }
    input.isBlocked = body.isBlocked;
  }

  if (body.blockedReason !== undefined) {
    input.blockedReason = normalizeNullableText(body.blockedReason, "blockedReason", 400) ?? null;
  }

  return input;
}

export function validateReorderPayload(raw: unknown): ReorderTasksInput & {
  movedFromStatus?: BoardStatus;
} {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new BoardValidationError("Request body must be a JSON object");
  }
  const body = raw as Record<string, unknown>;

  if (!isBoardStatus(body.status)) {
    throw new BoardValidationError("Invalid status");
  }

  if (!Array.isArray(body.orderedIds)) {
    throw new BoardValidationError("orderedIds must be an array of UUIDs");
  }

  const orderedIds: string[] = [];
  for (const item of body.orderedIds) {
    if (!isValidUuid(item)) {
      throw new BoardValidationError("orderedIds must contain valid UUIDs");
    }
    orderedIds.push(item);
  }

  let movedId: string | null = null;
  if (body.movedId !== undefined && body.movedId !== null && body.movedId !== "") {
    if (!isValidUuid(body.movedId)) {
      throw new BoardValidationError("movedId must be a valid UUID");
    }
    movedId = body.movedId;
  }

  let movedFromStatus: BoardStatus | undefined;
  if (body.movedFromStatus !== undefined && body.movedFromStatus !== null && body.movedFromStatus !== "") {
    if (!isBoardStatus(body.movedFromStatus)) {
      throw new BoardValidationError("Invalid movedFromStatus");
    }
    movedFromStatus = body.movedFromStatus;
  }

  return { status: body.status, orderedIds, movedId, movedFromStatus };
}

export function buildCollisionSafeKey(baseKey: string, suffix: number): string {
  const numStr = String(suffix);
  const parts = baseKey.split("-");
  if (parts.length < 4) {
    const candidate = `${baseKey}-${numStr}`;
    if (candidate.length <= 40 && TASK_KEY_REGEX.test(candidate)) {
      return candidate;
    }
  }
  const last = parts[parts.length - 1];
  const trimmedLast = last.slice(0, Math.max(1, 16 - numStr.length)) + numStr;
  const candidate = [...parts.slice(0, -1), trimmedLast].join("-");
  return TASK_KEY_REGEX.test(candidate) ? candidate : `BRD-TASK-${numStr}`;
}

export async function readBoundedJsonBody(
  request: Request,
  maxBytes: number = MAX_STANDARD_BODY_BYTES,
): Promise<unknown> {
  const contentLength = request.headers.get("content-length");
  if (contentLength) {
    const parsedLength = Number.parseInt(contentLength, 10);
    if (!Number.isNaN(parsedLength) && parsedLength > maxBytes) {
      throw new BoardValidationError("Request payload too large", "payload_too_large");
    }
  }

  const text = await request.text();
  const byteLength = Buffer.byteLength(text, "utf8");
  if (byteLength > maxBytes) {
    throw new BoardValidationError("Request payload too large", "payload_too_large");
  }
  if (!text.trim()) {
    return {};
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new BoardValidationError("Invalid JSON body", "invalid_json");
  }
}

export function createAdminBoardRepository(client: SupabaseClient): AdminBoardRepository {
  return {
    async listTasks(options?: { includeArchived?: boolean }): Promise<EngineeringTask[]> {
      let query = client
        .from("dynasty_engineering_tasks")
        .select("*")
        .order("status", { ascending: true })
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: true });

      if (!options?.includeArchived) {
        query = query.is("archived_at", null);
      }

      const { data, error } = await query;
      if (error) {
        throw new Error(`list_tasks_failed: ${error.message}`);
      }
      return ((data ?? []) as EngineeringTaskRow[]).map(mapTaskRow);
    },

    async getTaskById(id: string): Promise<EngineeringTask | null> {
      const { data, error } = await client
        .from("dynasty_engineering_tasks")
        .select("*")
        .eq("id", id)
        .maybeSingle();

      if (error) {
        throw new Error(`get_task_failed: ${error.message}`);
      }
      return data ? mapTaskRow(data as EngineeringTaskRow) : null;
    },

    async getTaskByKey(taskKey: string): Promise<EngineeringTask | null> {
      const { data, error } = await client
        .from("dynasty_engineering_tasks")
        .select("*")
        .eq("task_key", taskKey)
        .maybeSingle();

      if (error) {
        throw new Error(`get_task_by_key_failed: ${error.message}`);
      }
      return data ? mapTaskRow(data as EngineeringTaskRow) : null;
    },

    async createTask(input: CreateTaskInput): Promise<EngineeringTask> {
      const status = input.status ?? "backlog";
      const { data: maxRows, error: maxErr } = await client
        .from("dynasty_engineering_tasks")
        .select("sort_order")
        .eq("status", status)
        .is("archived_at", null)
        .order("sort_order", { ascending: false })
        .limit(1);

      if (maxErr) {
        throw new Error(`sort_order_lookup_failed: ${maxErr.message}`);
      }
      const nextSortOrder =
        Array.isArray(maxRows) && maxRows.length > 0 && typeof maxRows[0].sort_order === "number"
          ? maxRows[0].sort_order + 1000
          : 1000;

      const explicitKey = input.taskKey?.trim().toUpperCase();
      const baseKey = explicitKey || buildSlugTaskKey(input.title);

      let candidateKey = baseKey;
      for (let attempt = 0; attempt < 20; attempt += 1) {
        if (attempt > 0) {
          candidateKey = buildCollisionSafeKey(baseKey, attempt + 1);
        }

        const { data, error } = await client
          .from("dynasty_engineering_tasks")
          .insert({
            task_key: candidateKey,
            title: input.title,
            status,
            priority: input.priority ?? "p2",
            owner: input.owner ?? "manager",
            owner_label: input.ownerLabel ?? null,
            category: input.category ?? null,
            notes: input.notes ?? "",
            is_blocked: input.isBlocked ?? false,
            blocked_reason: input.isBlocked ? (input.blockedReason ?? null) : null,
            sort_order: nextSortOrder,
            source: input.source ?? "board",
            done_at: status === "done" ? new Date().toISOString() : null,
          })
          .select("*")
          .single();

        if (!error && data) {
          return mapTaskRow(data as EngineeringTaskRow);
        }

        if (error?.code === "23505") {
          if (explicitKey) {
            throw new DuplicateTaskKeyError(explicitKey);
          }
          continue;
        }

        throw new Error(`create_task_failed: ${error?.message ?? "unknown"}`);
      }

      throw new DuplicateTaskKeyError(baseKey);
    },

    async updateTask(id: string, input: UpdateTaskInput): Promise<UpdateTaskResult> {
      const existing = await this.getTaskById(id);
      if (!existing || existing.archivedAt) {
        return { ok: false, reason: "not_found" };
      }
      if (existing.version !== input.version) {
        return { ok: false, reason: "conflict", current: existing };
      }

      const patch: Record<string, unknown> = {
        source: input.source ?? "board",
      };
      if (input.title !== undefined) patch.title = input.title;
      if (input.taskKey !== undefined) patch.task_key = input.taskKey;
      if (input.status !== undefined) patch.status = input.status;
      if (input.priority !== undefined) patch.priority = input.priority;
      if (input.owner !== undefined) patch.owner = input.owner;
      if (input.ownerLabel !== undefined) patch.owner_label = input.ownerLabel;
      if (input.category !== undefined) patch.category = input.category;
      if (input.notes !== undefined) patch.notes = input.notes;
      if (input.isBlocked !== undefined) patch.is_blocked = input.isBlocked;
      if (input.blockedReason !== undefined) patch.blocked_reason = input.blockedReason;
      if (input.isBlocked === false) patch.blocked_reason = null;

      const { data, error } = await client
        .from("dynasty_engineering_tasks")
        .update(patch)
        .eq("id", id)
        .eq("version", input.version)
        .is("archived_at", null)
        .select("*")
        .maybeSingle();

      if (error) {
        if (error.code === "23505" && input.taskKey) {
          throw new DuplicateTaskKeyError(input.taskKey);
        }
        throw new Error(`update_task_failed: ${error.message}`);
      }

      if (!data) {
        const refreshed = await this.getTaskById(id);
        if (!refreshed || refreshed.archivedAt) {
          return { ok: false, reason: "not_found" };
        }
        return { ok: false, reason: "conflict", current: refreshed };
      }

      return {
        ok: true,
        task: mapTaskRow(data as EngineeringTaskRow),
        previousStatus: existing.status,
      };
    },

    async archiveTask(id: string): Promise<EngineeringTask | null> {
      const { data, error } = await client
        .from("dynasty_engineering_tasks")
        .update({
          archived_at: new Date().toISOString(),
          source: "board",
        })
        .eq("id", id)
        .is("archived_at", null)
        .select("*")
        .maybeSingle();

      if (error) {
        throw new Error(`archive_task_failed: ${error.message}`);
      }
      return data ? mapTaskRow(data as EngineeringTaskRow) : null;
    },

    async reorderTasks(input: ReorderTasksInput): Promise<EngineeringTask[]> {
      const { data, error } = await client.rpc("reorder_engineering_tasks", {
        p_status: input.status,
        p_ordered_ids: input.orderedIds,
        p_moved_id: input.movedId ?? null,
      });

      if (error) {
        throw new Error(`reorder_tasks_failed: ${error.message}`);
      }
      return ((data ?? []) as EngineeringTaskRow[]).map(mapTaskRow);
    },

    async claimKickoff(input: {
      id: string;
      deliveryId: string;
      retrigger: boolean;
    }): Promise<EngineeringTask | null> {
      const { data, error } = await client.rpc("claim_engineering_kickoff", {
        p_id: input.id,
        p_delivery_id: input.deliveryId,
        p_retrigger: input.retrigger,
      });

      if (error) {
        throw new Error(`claim_kickoff_failed: ${error.message}`);
      }
      const rows = (data ?? []) as EngineeringTaskRow[];
      return rows.length > 0 ? mapTaskRow(rows[0]) : null;
    },

    async recordKickoffOutcome(input: {
      id: string;
      status: KickoffWebhookStatus;
      error: string | null;
    }): Promise<EngineeringTask | null> {
      const { data, error } = await client
        .from("dynasty_engineering_tasks")
        .update({
          kickoff_webhook_status: input.status,
          kickoff_webhook_error: input.error ? input.error.slice(0, 300) : null,
        })
        .eq("id", input.id)
        .select("*")
        .maybeSingle();

      if (error) {
        throw new Error(`record_kickoff_outcome_failed: ${error.message}`);
      }
      return data ? mapTaskRow(data as EngineeringTaskRow) : null;
    },

    async syncTasks(
      tasks: readonly ParsedTask[],
      options?: { prune?: boolean },
    ): Promise<SyncTasksResult> {
      const existingAll = await this.listTasks({ includeArchived: true });
      const byKey = new Map<string, EngineeringTask>();
      for (const row of existingAll) {
        byKey.set(row.taskKey, row);
      }

      let inserted = 0;
      let updated = 0;
      let skipped = 0;
      let pruned = 0;

      const incomingKeys = new Set<string>();

      for (const parsed of tasks) {
        if (parsed.status === "active_kickoff") {
          continue;
        }
        incomingKeys.add(parsed.taskKey);
        const current = byKey.get(parsed.taskKey);

        if (!current) {
          const { error } = await client.from("dynasty_engineering_tasks").insert({
            task_key: parsed.taskKey,
            title: parsed.title,
            status: parsed.status,
            priority: parsed.priority,
            owner: parsed.owner,
            owner_label: parsed.ownerLabel,
            category: parsed.category,
            notes: parsed.notes,
            is_blocked: parsed.isBlocked,
            blocked_reason: parsed.blockedReason,
            sort_order: parsed.sortOrder,
            source: "sync",
            source_hash: parsed.sourceHash,
            done_at: parsed.status === "done" ? new Date().toISOString() : null,
          });
          if (error) {
            throw new Error(`sync_insert_failed (${parsed.taskKey}): ${error.message}`);
          }
          inserted += 1;
          continue;
        }

        if (current.archivedAt) {
          skipped += 1;
          continue;
        }

        if (current.sourceHash === parsed.sourceHash) {
          skipped += 1;
          continue;
        }

        const isBoardOwned = current.source === "board";
        const patch: Record<string, unknown> = {
          title: parsed.title,
          priority: parsed.priority,
          owner: parsed.owner,
          owner_label: parsed.ownerLabel,
          category: parsed.category,
          notes: parsed.notes,
          is_blocked: parsed.isBlocked,
          blocked_reason: parsed.blockedReason,
          source_hash: parsed.sourceHash,
        };

        if (!isBoardOwned) {
          patch.status = parsed.status;
          patch.sort_order = parsed.sortOrder;
          patch.source = "sync";
        }

        const { error } = await client
          .from("dynasty_engineering_tasks")
          .update(patch)
          .eq("id", current.id);
        if (error) {
          throw new Error(`sync_update_failed (${parsed.taskKey}): ${error.message}`);
        }
        updated += 1;
      }

      if (options?.prune) {
        for (const row of existingAll) {
          if (row.archivedAt) continue;
          if (row.source !== "seed" && row.source !== "sync") continue;
          if (incomingKeys.has(row.taskKey)) continue;

          const { error } = await client
            .from("dynasty_engineering_tasks")
            .update({ archived_at: new Date().toISOString() })
            .eq("id", row.id);
          if (error) {
            throw new Error(`sync_prune_failed (${row.taskKey}): ${error.message}`);
          }
          pruned += 1;
        }
      }

      return { inserted, updated, skipped, pruned };
    },
  };
}

export function getAdminBoardRepository(): AdminBoardRepository {
  return createAdminBoardRepository(getSupabaseServiceClient());
}
