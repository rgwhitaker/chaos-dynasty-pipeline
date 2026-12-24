import {
  BOARD_COLUMNS,
  type BoardOwner,
  type BoardPriority,
  type BoardStatus,
  type EngineeringTask,
} from "./types";

export interface BoardFilterState {
  owner: BoardOwner | "all";
  priority: BoardPriority | "all";
  query: string;
}

export interface BoardColumnGroup {
  status: BoardStatus;
  label: string;
  shortLabel: string;
  description: string;
  tasks: EngineeringTask[];
}

const etFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

export function formatEtTimestamp(iso: string | null | undefined): string {
  if (!iso) return "Unknown";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Unknown";
  return `${etFormatter.format(date)} ET`;
}

export function compareTasksInColumn(a: EngineeringTask, b: EngineeringTask): number {
  if (a.sortOrder !== b.sortOrder) {
    return a.sortOrder - b.sortOrder;
  }
  const timeA = Date.parse(a.createdAt) || 0;
  const timeB = Date.parse(b.createdAt) || 0;
  if (timeA !== timeB) {
    return timeA - timeB;
  }
  return a.taskKey.localeCompare(b.taskKey);
}

export function groupTasksByColumn(tasks: readonly EngineeringTask[]): BoardColumnGroup[] {
  const byStatus = new Map<BoardStatus, EngineeringTask[]>();
  for (const col of BOARD_COLUMNS) {
    byStatus.set(col.status, []);
  }
  for (const task of tasks) {
    if (task.archivedAt) continue;
    const list = byStatus.get(task.status);
    if (list) {
      list.push(task);
    }
  }
  for (const list of byStatus.values()) {
    list.sort(compareTasksInColumn);
  }
  return BOARD_COLUMNS.map((col) => ({
    ...col,
    tasks: byStatus.get(col.status) ?? [],
  }));
}

export function filterTasks(
  tasks: readonly EngineeringTask[],
  filter: BoardFilterState,
): EngineeringTask[] {
  const query = filter.query.trim().toLowerCase();
  return tasks.filter((task) => {
    if (task.archivedAt) return false;
    if (filter.owner !== "all" && task.owner !== filter.owner) return false;
    if (filter.priority !== "all" && task.priority !== filter.priority) return false;
    if (query) {
      const keyMatch = task.taskKey.toLowerCase().includes(query);
      const titleMatch = task.title.toLowerCase().includes(query);
      if (!keyMatch && !titleMatch) return false;
    }
    return true;
  });
}

export function getLatestUpdatedIso(tasks: readonly EngineeringTask[]): string | null {
  let latestMs = -1;
  let latestIso: string | null = null;
  for (const task of tasks) {
    const ms = Date.parse(task.updatedAt);
    if (!Number.isNaN(ms) && ms > latestMs) {
      latestMs = ms;
      latestIso = task.updatedAt;
    }
  }
  return latestIso;
}
