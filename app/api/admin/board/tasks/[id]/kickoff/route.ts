import { adminJson, requireBoardAuth } from "@/lib/adminBoard/auth";
import { triggerKickoffForTask } from "@/lib/adminBoard/kickoff";
import {
  BoardValidationError,
  getAdminBoardRepository,
  isValidUuid,
  readBoundedJsonBody,
} from "@/lib/adminBoard/tasks";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(request: Request, context: RouteContext) {
  const auth = await requireBoardAuth(request, { allowBearer: false, mutating: true });
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!isValidUuid(id)) {
    return adminJson({ error: "Invalid task id" }, { status: 400 });
  }

  let body: unknown = {};
  try {
    body = await readBoundedJsonBody(request);
  } catch (err) {
    if (err instanceof BoardValidationError) {
      return adminJson({ error: err.message }, { status: 400 });
    }
    return adminJson({ error: "Invalid request" }, { status: 400 });
  }

  const mode =
    body && typeof body === "object" && "mode" in body && (body as { mode?: unknown }).mode === "retry"
      ? "retry"
      : "retrigger";

  try {
    const repo = getAdminBoardRepository();
    const task = await repo.getTaskById(id);
    if (!task || task.archivedAt) {
      return adminJson({ error: "Task not found" }, { status: 404 });
    }
    if (task.status !== "active_kickoff") {
      return adminJson({ error: "Task must be in Active (Kick Off)" }, { status: 400 });
    }

    const reuseDeliveryId =
      mode === "retry" &&
      (task.kickoffWebhookStatus === "failed" || task.kickoffWebhookStatus === "not_configured")
        ? task.kickoffDeliveryId
        : null;

    const kickoff = await triggerKickoffForTask({
      repo,
      taskId: task.id,
      retrigger: true,
      reuseDeliveryId,
      webhookConfig: {
        url: auth.config.webhookUrl,
        secret: auth.config.webhookSecret,
      },
    });

    const latest = (await repo.getTaskById(task.id)) ?? task;
    return adminJson({ task: latest, kickoff });
  } catch {
    return adminJson({ error: "Failed to trigger kickoff" }, { status: 500 });
  }
}
