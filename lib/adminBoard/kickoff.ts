import { randomUUID } from "node:crypto";
import type { KickoffSummary } from "./types";
import type { AdminBoardRepository } from "./tasks";
import { buildKickoffPayload, deliverKickoffWebhook } from "./webhook";

export interface WebhookConfig {
  url: string | null;
  secret: string | null;
}

export interface TriggerKickoffInput {
  repo: Pick<AdminBoardRepository, "claimKickoff" | "recordKickoffOutcome">;
  taskId: string;
  retrigger?: boolean;
  reuseDeliveryId?: string | null;
  webhookConfig?: WebhookConfig;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  nowSeconds?: number;
  generateId?: () => string;
}

export function getWebhookConfigFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): WebhookConfig {
  return {
    url: env.ENGINEERING_BOARD_WEBHOOK_URL?.trim() || null,
    secret: env.ENGINEERING_BOARD_WEBHOOK_SECRET?.trim() || null,
  };
}

export async function triggerKickoffForTask(
  input: TriggerKickoffInput,
): Promise<KickoffSummary> {
  const retrigger = input.retrigger ?? false;
  const generateId = input.generateId ?? (() => randomUUID());
  const deliveryId = input.reuseDeliveryId || generateId();

  const claimedTask = await input.repo.claimKickoff({
    id: input.taskId,
    deliveryId,
    retrigger,
  });

  if (!claimedTask) {
    return {
      claimed: false,
      status: null,
      deliveryId: null,
    };
  }

  const webhookConfig = input.webhookConfig ?? getWebhookConfigFromEnv();
  if (!webhookConfig.url || !webhookConfig.secret) {
    await input.repo.recordKickoffOutcome({
      id: claimedTask.id,
      status: "not_configured",
      error: null,
    });
    return {
      claimed: true,
      status: "not_configured",
      deliveryId,
    };
  }

  const payload = buildKickoffPayload({
    task: claimedTask,
    deliveryId,
    attempt: claimedTask.kickoffAttempts,
    retrigger,
    kickedOffAt: claimedTask.kickedOffAt ?? new Date().toISOString(),
  });

  const delivery = await deliverKickoffWebhook({
    payload,
    url: webhookConfig.url,
    secret: webhookConfig.secret,
    fetchImpl: input.fetchImpl,
    timeoutMs: input.timeoutMs,
    nowSeconds: input.nowSeconds,
  });

  if (delivery.ok) {
    await input.repo.recordKickoffOutcome({
      id: claimedTask.id,
      status: "delivered",
      error: null,
    });
    return {
      claimed: true,
      status: "delivered",
      deliveryId,
    };
  }

  const errorCode = delivery.errorCode ?? "delivery_failed";
  await input.repo.recordKickoffOutcome({
    id: claimedTask.id,
    status: "failed",
    error: errorCode,
  });

  return {
    claimed: true,
    status: "failed",
    deliveryId,
    error: errorCode,
  };
}
