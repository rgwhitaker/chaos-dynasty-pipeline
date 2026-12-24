import { adminJson, requireBoardAuth } from "@/lib/adminBoard/auth";
import {
  BoardValidationError,
  MAX_SYNC_BODY_BYTES,
  getAdminBoardRepository,
  readBoundedJsonBody,
} from "@/lib/adminBoard/tasks";
import {
  type ParsedTask,
  TASK_KEY_REGEX,
  isBoardOwner,
  isBoardPriority,
  isBoardStatus,
} from "@/lib/adminBoard/types";

export const dynamic = "force-dynamic";

function validateSyncTasks(raw: unknown): { tasks: ParsedTask[]; prune: boolean } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new BoardValidationError("Request body must be a JSON object");
  }
  const body = raw as Record<string, unknown>;
  if (!Array.isArray(body.tasks)) {
    throw new BoardValidationError("tasks must be an array");
  }
  const prune = body.prune === true;
  const tasks: ParsedTask[] = [];

  for (const item of body.tasks) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new BoardValidationError("Each task must be an object");
    }
    const row = item as Record<string, unknown>;
    if (typeof row.taskKey !== "string" || !TASK_KEY_REGEX.test(row.taskKey)) {
      throw new BoardValidationError("Invalid taskKey in sync payload");
    }
    if (typeof row.title !== "string" || row.title.trim().length === 0 || row.title.length > 200) {
      throw new BoardValidationError("Invalid title in sync payload");
    }
    if (!isBoardStatus(row.status) || row.status === "active_kickoff") {
      throw new BoardValidationError("Invalid status in sync payload");
    }
    if (!isBoardPriority(row.priority)) {
      throw new BoardValidationError("Invalid priority in sync payload");
    }
    if (!isBoardOwner(row.owner)) {
      throw new BoardValidationError("Invalid owner in sync payload");
    }
    if (typeof row.notes !== "string" || row.notes.length > 4000) {
      throw new BoardValidationError("Invalid notes in sync payload");
    }
    if (typeof row.sortOrder !== "number" || !Number.isInteger(row.sortOrder)) {
      throw new BoardValidationError("Invalid sortOrder in sync payload");
    }
    if (typeof row.sourceHash !== "string" || !row.sourceHash) {
      throw new BoardValidationError("Invalid sourceHash in sync payload");
    }

    tasks.push({
      taskKey: row.taskKey,
      title: row.title.trim(),
      status: row.status,
      priority: row.priority,
      owner: row.owner,
      ownerLabel: typeof row.ownerLabel === "string" ? row.ownerLabel.slice(0, 80) : null,
      category: typeof row.category === "string" ? row.category.slice(0, 40) : null,
      notes: row.notes,
      isBlocked: row.isBlocked === true,
      blockedReason: typeof row.blockedReason === "string" ? row.blockedReason.slice(0, 400) : null,
      sortOrder: row.sortOrder,
      sourceHash: row.sourceHash,
    });
  }

  return { tasks, prune };
}

export async function POST(request: Request) {
  const auth = await requireBoardAuth(request, { allowBearer: true, mutating: true });
  if (!auth.ok) return auth.response;

  let rawBody: unknown;
  try {
    rawBody = await readBoundedJsonBody(request, MAX_SYNC_BODY_BYTES);
  } catch (err) {
    if (err instanceof BoardValidationError) {
      return adminJson(
        { error: err.message },
        { status: err.code === "payload_too_large" ? 413 : 400 },
      );
    }
    return adminJson({ error: "Invalid request" }, { status: 400 });
  }

  let parsed;
  try {
    parsed = validateSyncTasks(rawBody);
  } catch (err) {
    if (err instanceof BoardValidationError) {
      return adminJson({ error: err.message }, { status: 400 });
    }
    return adminJson({ error: "Validation failed" }, { status: 400 });
  }

  try {
    const repo = getAdminBoardRepository();
    const summary = await repo.syncTasks(parsed.tasks, { prune: parsed.prune });
    return adminJson({ ok: true, summary });
  } catch {
    return adminJson({ error: "Sync failed" }, { status: 500 });
  }
}
