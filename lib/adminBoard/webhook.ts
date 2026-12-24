import { createHmac } from "node:crypto";
import type { EngineeringTask } from "./types";

export const DEFAULT_WEBHOOK_TIMEOUT_MS = 5000;

export interface KickoffWebhookPayload {
  version: 1;
  event: "engineering_board.kickoff";
  delivery_id: string;
  attempt: number;
  retrigger: boolean;
  task: {
    id: string;
    task_key: string;
    title: string;
    priority: EngineeringTask["priority"];
    owner: EngineeringTask["owner"];
    owner_label: string | null;
    category: string | null;
    notes: string;
    status: "active_kickoff";
  };
  kicked_off_at: string;
  board_url_path: "/admin/board";
}

export function signBoardWebhookPayload(
  rawBody: string,
  secret: string,
  t: number = Math.floor(Date.now() / 1000),
): string {
  const v1 = createHmac("sha256", secret)
    .update(`${t}.${rawBody}`, "utf8")
    .digest("hex");
  return `t=${t},v1=${v1}`;
}

export function buildKickoffPayload(input: {
  task: EngineeringTask;
  deliveryId: string;
  attempt: number;
  retrigger: boolean;
  kickedOffAt: string;
}): KickoffWebhookPayload {
  return {
    version: 1,
    event: "engineering_board.kickoff",
    delivery_id: input.deliveryId,
    attempt: input.attempt,
    retrigger: input.retrigger,
    task: {
      id: input.task.id,
      task_key: input.task.taskKey,
      title: input.task.title,
      priority: input.task.priority,
      owner: input.task.owner,
      owner_label: input.task.ownerLabel,
      category: input.task.category,
      notes: input.task.notes,
      status: "active_kickoff",
    },
    kicked_off_at: input.kickedOffAt,
    board_url_path: "/admin/board",
  };
}

export interface DeliverWebhookResult {
  ok: boolean;
  statusCode?: number;
  errorCode?: string;
}

export async function deliverKickoffWebhook(input: {
  payload: KickoffWebhookPayload;
  url: string;
  secret: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  nowSeconds?: number;
}): Promise<DeliverWebhookResult> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const timeoutMs = input.timeoutMs ?? DEFAULT_WEBHOOK_TIMEOUT_MS;
  const rawBody = JSON.stringify(input.payload);
  const signature = signBoardWebhookPayload(rawBody, input.secret, input.nowSeconds);

  try {
    const response = await fetchImpl(input.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Chaos-Signature": signature,
        "X-Chaos-Delivery-Id": input.payload.delivery_id,
      },
      body: rawBody,
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (response.ok) {
      return { ok: true, statusCode: response.status };
    }
    return {
      ok: false,
      statusCode: response.status,
      errorCode: `http_${response.status}`,
    };
  } catch (err) {
    if (err instanceof Error) {
      if (err.name === "TimeoutError" || err.name === "AbortError") {
        return { ok: false, errorCode: "timeout" };
      }
      if (err.message.toLowerCase().includes("redirect")) {
        return { ok: false, errorCode: "redirect_blocked" };
      }
    }
    return { ok: false, errorCode: "network_error" };
  }
}
