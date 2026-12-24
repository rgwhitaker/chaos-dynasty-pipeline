import { adminJson, requireBoardAuth } from "@/lib/adminBoard/auth";
import { triggerKickoffForTask } from "@/lib/adminBoard/kickoff";
import {
  BoardValidationError,
  DuplicateTaskKeyError,
  getAdminBoardRepository,
  isValidUuid,
  readBoundedJsonBody,
  validateUpdateTaskPayload,
} from "@/lib/adminBoard/tasks";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function PATCH(request: Request, context: RouteContext) {
  const auth = await requireBoardAuth(request, { allowBearer: true, mutating: true });
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!isValidUuid(id)) {
    return adminJson({ error: "Invalid task id" }, { status: 400 });
  }

  let rawBody: unknown;
  try {
    rawBody = await readBoundedJsonBody(request);
  } catch (err) {
    if (err instanceof BoardValidationError) {
      return adminJson(
        { error: err.message },
        { status: err.code === "payload_too_large" ? 413 : 400 },
      );
    }
    return adminJson({ error: "Invalid request" }, { status: 400 });
  }

  let input;
  try {
    input = validateUpdateTaskPayload(rawBody);
  } catch (err) {
    if (err instanceof BoardValidationError) {
      return adminJson({ error: err.message }, { status: 400 });
    }
    return adminJson({ error: "Validation failed" }, { status: 400 });
  }

  try {
    const repo = getAdminBoardRepository();
    const updated = await repo.updateTask(id, {
      ...input,
      source: auth.kind === "bearer" ? "api" : "board",
    });

    if (!updated.ok) {
      if (updated.reason === "not_found") {
        return adminJson({ error: "Task not found" }, { status: 404 });
      }
      return adminJson(
        { error: "Version conflict", code: "version_conflict", task: updated.current },
        { status: 409 },
      );
    }

    const enteredKickoff =
      updated.previousStatus !== "active_kickoff" && updated.task.status === "active_kickoff";

    if (enteredKickoff) {
      const kickoff = await triggerKickoffForTask({
        repo,
        taskId: updated.task.id,
        retrigger: false,
        webhookConfig: {
          url: auth.config.webhookUrl,
          secret: auth.config.webhookSecret,
        },
      });
      const latest = (await repo.getTaskById(updated.task.id)) ?? updated.task;
      return adminJson({ task: latest, kickoff });
    }

    return adminJson({ task: updated.task });
  } catch (err) {
    if (err instanceof DuplicateTaskKeyError) {
      return adminJson({ error: "Task key already exists", code: "duplicate_key" }, { status: 409 });
    }
    return adminJson({ error: "Failed to update task" }, { status: 500 });
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  const auth = await requireBoardAuth(request, { allowBearer: false, mutating: true });
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!isValidUuid(id)) {
    return adminJson({ error: "Invalid task id" }, { status: 400 });
  }

  try {
    const repo = getAdminBoardRepository();
    const archived = await repo.archiveTask(id);
    if (!archived) {
      return adminJson({ error: "Task not found" }, { status: 404 });
    }
    return adminJson({ task: archived });
  } catch {
    return adminJson({ error: "Failed to archive task" }, { status: 500 });
  }
}
