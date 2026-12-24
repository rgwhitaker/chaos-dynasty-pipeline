import { adminJson, requireBoardAuth } from "@/lib/adminBoard/auth";
import { triggerKickoffForTask } from "@/lib/adminBoard/kickoff";
import {
  BoardValidationError,
  getAdminBoardRepository,
  readBoundedJsonBody,
  validateReorderPayload,
} from "@/lib/adminBoard/tasks";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const auth = await requireBoardAuth(request, { allowBearer: true, mutating: true });
  if (!auth.ok) return auth.response;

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
    input = validateReorderPayload(rawBody);
  } catch (err) {
    if (err instanceof BoardValidationError) {
      return adminJson({ error: err.message }, { status: 400 });
    }
    return adminJson({ error: "Validation failed" }, { status: 400 });
  }

  try {
    const repo = getAdminBoardRepository();
    let previousStatus = input.movedFromStatus;
    if (input.movedId && !previousStatus) {
      const existing = await repo.getTaskById(input.movedId);
      previousStatus = existing?.status;
    }

    const tasks = await repo.reorderTasks({
      status: input.status,
      orderedIds: input.orderedIds,
      movedId: input.movedId ?? null,
    });

    const enteredKickoff =
      Boolean(input.movedId) &&
      input.status === "active_kickoff" &&
      previousStatus !== "active_kickoff";

    if (enteredKickoff && input.movedId) {
      const kickoff = await triggerKickoffForTask({
        repo,
        taskId: input.movedId,
        retrigger: false,
        webhookConfig: {
          url: auth.config.webhookUrl,
          secret: auth.config.webhookSecret,
        },
      });
      const updatedMoved = await repo.getTaskById(input.movedId);
      const mergedTasks = updatedMoved
        ? tasks.map((item) => (item.id === updatedMoved.id ? updatedMoved : item))
        : tasks;
      return adminJson({ tasks: mergedTasks, kickoff });
    }

    return adminJson({ tasks });
  } catch {
    return adminJson({ error: "Failed to reorder tasks" }, { status: 500 });
  }
}
