export type BoardStatus =
  | "backlog"
  | "active_kickoff"
  | "in_progress"
  | "in_review"
  | "waiting_on_rob"
  | "done";

export type BoardPriority = "p0" | "p1" | "p2" | "p3";

export type BoardOwner = "architect" | "developer" | "manager" | "rob";

export type KickoffWebhookStatus =
  | "pending"
  | "delivered"
  | "failed"
  | "not_configured";

export type TaskSource = "seed" | "board" | "api" | "sync";

export interface BoardColumnMeta {
  status: BoardStatus;
  label: string;
  shortLabel: string;
  description: string;
}

export const BOARD_COLUMNS: readonly BoardColumnMeta[] = [
  {
    status: "backlog",
    label: "Backlog",
    shortLabel: "Backlog",
    description: "Queued, upcoming, blocked, or deferred items",
  },
  {
    status: "active_kickoff",
    label: "Active (Kick Off)",
    shortLabel: "Active",
    description: "Move a card here to wake the engineering team",
  },
  {
    status: "in_progress",
    label: "In Progress",
    shortLabel: "In Progress",
    description: "Currently being designed or built",
  },
  {
    status: "in_review",
    label: "In Review",
    shortLabel: "In Review",
    description: "Ready for Architect review or final verification",
  },
  {
    status: "waiting_on_rob",
    label: "Waiting on Rob",
    shortLabel: "Waiting",
    description: "Needs Rob's input, approval, or manual action",
  },
  {
    status: "done",
    label: "Done",
    shortLabel: "Done",
    description: "Shipped and live",
  },
] as const;

export const BOARD_STATUSES: readonly BoardStatus[] = BOARD_COLUMNS.map((c) => c.status);

export const BOARD_PRIORITIES: readonly BoardPriority[] = ["p0", "p1", "p2", "p3"] as const;

export const BOARD_OWNERS: readonly BoardOwner[] = [
  "architect",
  "developer",
  "manager",
  "rob",
] as const;

export const STATUS_LABELS: Record<BoardStatus, string> = {
  backlog: "Backlog",
  active_kickoff: "Active (Kick Off)",
  in_progress: "In Progress",
  in_review: "In Review",
  waiting_on_rob: "Waiting on Rob",
  done: "Done",
};

export const PRIORITY_LABELS: Record<BoardPriority, string> = {
  p0: "P0",
  p1: "P1",
  p2: "P2",
  p3: "P3",
};

export const OWNER_LABELS: Record<BoardOwner, string> = {
  architect: "Architect",
  developer: "Developer",
  manager: "Manager",
  rob: "Rob",
};

export const TASK_KEY_REGEX = /^[A-Z][A-Z0-9]{1,11}(-[A-Z0-9]{1,16}){0,3}$/;

export interface EngineeringTaskRow {
  id: string;
  task_key: string;
  title: string;
  status: BoardStatus;
  priority: BoardPriority;
  owner: BoardOwner;
  owner_label: string | null;
  category: string | null;
  notes: string;
  is_blocked: boolean;
  blocked_reason: string | null;
  sort_order: number;
  version: number;
  kicked_off_at: string | null;
  kickoff_delivery_id: string | null;
  kickoff_webhook_status: KickoffWebhookStatus | null;
  kickoff_webhook_error: string | null;
  kickoff_attempts: number;
  source: TaskSource;
  source_hash: string | null;
  external_ref: string | null;
  done_at: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface EngineeringTask {
  id: string;
  taskKey: string;
  title: string;
  status: BoardStatus;
  priority: BoardPriority;
  owner: BoardOwner;
  ownerLabel: string | null;
  category: string | null;
  notes: string;
  isBlocked: boolean;
  blockedReason: string | null;
  sortOrder: number;
  version: number;
  kickedOffAt: string | null;
  kickoffDeliveryId: string | null;
  kickoffWebhookStatus: KickoffWebhookStatus | null;
  kickoffWebhookError: string | null;
  kickoffAttempts: number;
  source: TaskSource;
  sourceHash: string | null;
  externalRef: string | null;
  doneAt: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ParsedTask {
  taskKey: string;
  title: string;
  status: BoardStatus;
  priority: BoardPriority;
  owner: BoardOwner;
  ownerLabel: string | null;
  category: string | null;
  notes: string;
  isBlocked: boolean;
  blockedReason: string | null;
  sortOrder: number;
  sourceHash: string;
}

export interface KickoffSummary {
  claimed: boolean;
  status: KickoffWebhookStatus | null;
  deliveryId: string | null;
  error?: string | null;
}

export function isBoardStatus(value: unknown): value is BoardStatus {
  return typeof value === "string" && (BOARD_STATUSES as readonly string[]).includes(value);
}

export function isBoardPriority(value: unknown): value is BoardPriority {
  return typeof value === "string" && (BOARD_PRIORITIES as readonly string[]).includes(value);
}

export function isBoardOwner(value: unknown): value is BoardOwner {
  return typeof value === "string" && (BOARD_OWNERS as readonly string[]).includes(value);
}

export function mapTaskRow(row: EngineeringTaskRow): EngineeringTask {
  return {
    id: row.id,
    taskKey: row.task_key,
    title: row.title,
    status: row.status,
    priority: row.priority,
    owner: row.owner,
    ownerLabel: row.owner_label,
    category: row.category,
    notes: row.notes,
    isBlocked: row.is_blocked,
    blockedReason: row.blocked_reason,
    sortOrder: row.sort_order,
    version: row.version,
    kickedOffAt: row.kicked_off_at,
    kickoffDeliveryId: row.kickoff_delivery_id,
    kickoffWebhookStatus: row.kickoff_webhook_status,
    kickoffWebhookError: row.kickoff_webhook_error,
    kickoffAttempts: row.kickoff_attempts,
    source: row.source,
    sourceHash: row.source_hash,
    externalRef: row.external_ref,
    doneAt: row.done_at,
    archivedAt: row.archived_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
