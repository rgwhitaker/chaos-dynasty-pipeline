import { adminJson, requireBoardAuth } from "@/lib/adminBoard/auth";
import { triggerKickoffForTask } from "@/lib/adminBoard/kickoff";
import {
  BoardValidationError,
  DuplicateTaskKeyError,
  getAdminBoardRepository,
  readBoundedJsonBody,
  validateCreateTaskPayload,
} from "@/lib/adminBoard/tasks";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireBoardAuth(request, { allowBearer: true, mutating: false });
  if (!auth.ok) return auth.response;

  try {
    const url = new URL(request.url);
    const includeArchived = url.searchParams.get("includeArchived") === "1";
    const repo = getAdminBoardRepository();
    const tasks = await repo.listTasks({ includeArchived });
    return adminJson({ tasks });
  } catch {
    return adminJson({ error: "Failed to load tasks" }, { status: 500 });
  }
}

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
    input = validateCreateTaskPayload(rawBody);
  } catch (err) {
    if (err instanceof BoardValidationError) {
      return adminJson({ error: err.message }, { status: 400 });
    }
    return adminJson({ error: "Validation failed" }, { status: 400 });
  }

  try {
    const repo = getAdminBoardRepository();
    const created = await repo.createTask({
      ...input,
      source: auth.kind === "bearer" ? "api" : "board",
    });

    if (created.status === "active_kickoff") {
      const kickoff = await triggerKickoffForTask({
        repo,
        taskId: created.id,
        retrigger: false,
        webhookConfig: {
          url: auth.config.webhookUrl,
          secret: auth.config.webhookSecret,
        },
      });
      const latest = (await repo.getTaskById(created.id)) ?? created;
      return adminJson({ task: latest, kickoff }, { status: 201 });
    }

    return adminJson({ task: created }, { status: 201 });
  } catch (err) {
    if (err instanceof DuplicateTaskKeyError) {
      return adminJson({ error: "Task key already exists", code: "duplicate_key" }, { status: 409 });
    }
    return adminJson({ error: "Failed to create task" }, { status: 500 });
  }
}
