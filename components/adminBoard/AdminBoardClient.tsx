"use client";

import { useCallback, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ThemeToggle } from "@/components/ThemeToggle";
import {
  BOARD_OWNERS,
  BOARD_PRIORITIES,
  OWNER_LABELS,
  PRIORITY_LABELS,
  STATUS_LABELS,
  type BoardOwner,
  type BoardPriority,
  type BoardStatus,
  type EngineeringTask,
  type KickoffSummary,
} from "@/lib/adminBoard/types";
import {
  filterTasks,
  formatEtTimestamp,
  getLatestUpdatedIso,
  groupTasksByColumn,
} from "@/lib/adminBoard/format";
import { BoardCard } from "./BoardCard";
import { CardDrawer, type CardFormValues } from "./CardDrawer";

export interface AdminBoardClientProps {
  initialTasks: EngineeringTask[];
}

interface ToastState {
  tone: "info" | "success" | "error";
  message: string;
}

function CrestIcon() {
  return (
    <svg
      width="34"
      height="34"
      viewBox="0 0 48 48"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="shrink-0"
    >
      <path
        d="M24 3L41 10V23C41 34.5 33.6 42.3 24 45C14.4 42.3 7 34.5 7 23V10L24 3Z"
        fill="var(--crest-outer)"
        stroke="var(--crest-outer-stroke)"
        strokeWidth="1.2"
      />
      <path
        d="M24 4.6L39.4 11V23C39.4 33.6 32.7 40.8 24 43.4C15.3 40.8 8.6 33.6 8.6 23V11L24 4.6Z"
        fill="var(--crest-fill)"
        stroke="var(--crest-stroke)"
        strokeWidth="1.8"
      />
      <text
        x="24"
        y="29"
        textAnchor="middle"
        fill="var(--crest-text)"
        fontSize="14"
        fontWeight="800"
        fontFamily="var(--font-display), sans-serif"
      >
        CD
      </text>
    </svg>
  );
}

function kickoffToastMessage(taskKey: string, kickoff: KickoffSummary | undefined): ToastState | null {
  if (!kickoff || !kickoff.claimed) return null;
  if (kickoff.status === "delivered") {
    return { tone: "success", message: `Kickoff webhook delivered for ${taskKey}.` };
  }
  if (kickoff.status === "not_configured") {
    return { tone: "info", message: `${taskKey} moved to Active (Kick Off). Webhook not configured.` };
  }
  if (kickoff.status === "failed") {
    return {
      tone: "error",
      message: `${taskKey} moved, but kickoff webhook failed (${kickoff.error ?? "error"}). Use Retry on the card.`,
    };
  }
  return null;
}

export function AdminBoardClient({ initialTasks }: AdminBoardClientProps) {
  const router = useRouter();
  const [tasks, setTasks] = useState<EngineeringTask[]>(initialTasks);
  const [ownerFilter, setOwnerFilter] = useState<BoardOwner | "all">("all");
  const [priorityFilter, setPriorityFilter] = useState<BoardPriority | "all">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [doneCollapsed, setDoneCollapsed] = useState(false);

  const [refreshing, setRefreshing] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState("");

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerMode, setDrawerMode] = useState<"create" | "edit">("create");
  const [editingTask, setEditingTask] = useState<EngineeringTask | null>(null);
  const [drawerSaving, setDrawerSaving] = useState(false);
  const [drawerError, setDrawerError] = useState<string | null>(null);

  const [draggedTaskId, setDraggedTaskId] = useState<string | null>(null);
  const [dragOverColumn, setDragOverColumn] = useState<BoardStatus | null>(null);
  const [dragOverCardId, setDragOverCardId] = useState<string | null>(null);
  const [dragOverPosition, setDragOverPosition] = useState<"before" | "after" | null>(null);

  const showToast = useCallback((next: ToastState) => {
    setToast(next);
  }, []);

  const fetchBoard = useCallback(async () => {
    setRefreshing(true);
    try {
      const response = await fetch("/api/admin/board/tasks", { cache: "no-store" });
      if (response.status === 401) {
        router.refresh();
        return;
      }
      if (!response.ok) {
        throw new Error("Refresh failed");
      }
      const data = (await response.json()) as { tasks: EngineeringTask[] };
      setTasks(data.tasks);
    } catch {
      showToast({ tone: "error", message: "Could not refresh tasks." });
    } finally {
      setRefreshing(false);
    }
  }, [router, showToast]);

  const allColumns = useMemo(() => groupTasksByColumn(tasks), [tasks]);
  const filteredTasks = useMemo(
    () =>
      filterTasks(tasks, {
        owner: ownerFilter,
        priority: priorityFilter,
        query: searchQuery,
      }),
    [tasks, ownerFilter, priorityFilter, searchQuery],
  );
  const visibleColumns = useMemo(() => groupTasksByColumn(filteredTasks), [filteredTasks]);
  const lastUpdatedIso = useMemo(() => getLatestUpdatedIso(tasks), [tasks]);

  const clearDragState = useCallback(() => {
    setDraggedTaskId(null);
    setDragOverColumn(null);
    setDragOverCardId(null);
    setDragOverPosition(null);
  }, []);

  const persistReorder = useCallback(
    async (input: {
      movedTask: EngineeringTask;
      targetStatus: BoardStatus;
      orderedIds: string[];
      announcement: string;
    }) => {
      const previousTasks = tasks;
      const orderIndexMap = new Map<string, number>();
      input.orderedIds.forEach((id, idx) => {
        orderIndexMap.set(id, (idx + 1) * 1000);
      });

      const optimistic = tasks.map((item) => {
        if (orderIndexMap.has(item.id)) {
          return {
            ...item,
            status: input.targetStatus,
            sortOrder: orderIndexMap.get(item.id)!,
            updatedAt: new Date().toISOString(),
          };
        }
        return item;
      });

      setTasks(optimistic);
      setLiveAnnouncement(input.announcement);

      try {
        const response = await fetch("/api/admin/board/tasks/reorder", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            status: input.targetStatus,
            orderedIds: input.orderedIds,
            movedId: input.movedTask.id,
            movedFromStatus: input.movedTask.status,
          }),
        });

        if (response.status === 401) {
          router.refresh();
          return;
        }
        if (response.status === 409) {
          showToast({ tone: "info", message: "Board updated elsewhere. Reloaded latest state." });
          await fetchBoard();
          return;
        }
        if (!response.ok) {
          throw new Error("Reorder failed");
        }

        const data = (await response.json()) as {
          tasks: EngineeringTask[];
          kickoff?: KickoffSummary;
        };

        const returnedById = new Map<string, EngineeringTask>();
        for (const row of data.tasks) {
          returnedById.set(row.id, row);
        }

        setTasks((current) =>
          current.map((item) => returnedById.get(item.id) ?? item),
        );

        const kickoffNotice = kickoffToastMessage(input.movedTask.taskKey, data.kickoff);
        if (kickoffNotice) {
          showToast(kickoffNotice);
        }
      } catch {
        setTasks(previousTasks);
        showToast({ tone: "error", message: "Move failed and was rolled back." });
      }
    },
    [tasks, router, showToast, fetchBoard],
  );

  const handleDropOnColumn = useCallback(
    async (targetStatus: BoardStatus) => {
      if (!draggedTaskId) return;
      const movedTask = tasks.find((t) => t.id === draggedTaskId);
      clearDragState();
      if (!movedTask) return;

      const targetColumn = allColumns.find((c) => c.status === targetStatus);
      const existingIds = (targetColumn?.tasks ?? [])
        .map((t) => t.id)
        .filter((id) => id !== movedTask.id);
      const orderedIds = [...existingIds, movedTask.id];

      await persistReorder({
        movedTask,
        targetStatus,
        orderedIds,
        announcement: `Moved ${movedTask.taskKey} to ${STATUS_LABELS[targetStatus]}.`,
      });
    },
    [draggedTaskId, tasks, clearDragState, allColumns, persistReorder],
  );

  const handleDropOnCard = useCallback(
    async (targetCard: EngineeringTask, position: "before" | "after") => {
      if (!draggedTaskId || draggedTaskId === targetCard.id) {
        clearDragState();
        return;
      }
      const movedTask = tasks.find((t) => t.id === draggedTaskId);
      clearDragState();
      if (!movedTask) return;

      const targetColumn = allColumns.find((c) => c.status === targetCard.status);
      const withoutMoved = (targetColumn?.tasks ?? [])
        .map((t) => t.id)
        .filter((id) => id !== movedTask.id);
      const targetIndex = withoutMoved.indexOf(targetCard.id);
      const insertAt =
        targetIndex === -1
          ? withoutMoved.length
          : position === "before"
            ? targetIndex
            : targetIndex + 1;

      const orderedIds = [
        ...withoutMoved.slice(0, insertAt),
        movedTask.id,
        ...withoutMoved.slice(insertAt),
      ];

      await persistReorder({
        movedTask,
        targetStatus: targetCard.status,
        orderedIds,
        announcement: `Moved ${movedTask.taskKey} into ${STATUS_LABELS[targetCard.status]}.`,
      });
    },
    [draggedTaskId, tasks, clearDragState, allColumns, persistReorder],
  );

  const handleMoveToColumn = useCallback(
    async (task: EngineeringTask, targetStatus: BoardStatus) => {
      const targetColumn = allColumns.find((c) => c.status === targetStatus);
      const existingIds = (targetColumn?.tasks ?? [])
        .map((t) => t.id)
        .filter((id) => id !== task.id);
      const orderedIds = [...existingIds, task.id];

      await persistReorder({
        movedTask: task,
        targetStatus,
        orderedIds,
        announcement: `Moved ${task.taskKey} to ${STATUS_LABELS[targetStatus]}.`,
      });
    },
    [allColumns, persistReorder],
  );

  const handleMoveInColumn = useCallback(
    async (task: EngineeringTask, direction: "up" | "down" | "top") => {
      const column = allColumns.find((c) => c.status === task.status);
      const ids = (column?.tasks ?? []).map((t) => t.id);
      const idx = ids.indexOf(task.id);
      if (idx === -1) return;

      const nextIds = [...ids];
      nextIds.splice(idx, 1);

      let targetIdx = idx;
      if (direction === "top") targetIdx = 0;
      if (direction === "up") targetIdx = Math.max(0, idx - 1);
      if (direction === "down") targetIdx = Math.min(nextIds.length, idx + 1);
      nextIds.splice(targetIdx, 0, task.id);

      await persistReorder({
        movedTask: task,
        targetStatus: task.status,
        orderedIds: nextIds,
        announcement: `Reordered ${task.taskKey} inside ${STATUS_LABELS[task.status]}.`,
      });
    },
    [allColumns, persistReorder],
  );

  const handleRetryKickoff = useCallback(
    async (task: EngineeringTask, mode: "retry" | "retrigger") => {
      try {
        const response = await fetch(`/api/admin/board/tasks/${task.id}/kickoff`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mode }),
        });

        if (response.status === 401) {
          router.refresh();
          return;
        }
        if (!response.ok) {
          throw new Error("Kickoff request failed");
        }

        const data = (await response.json()) as {
          task: EngineeringTask;
          kickoff?: KickoffSummary;
        };
        setTasks((current) =>
          current.map((item) => (item.id === data.task.id ? data.task : item)),
        );
        const notice = kickoffToastMessage(task.taskKey, data.kickoff);
        if (notice) {
          showToast(notice);
        }
      } catch {
        showToast({ tone: "error", message: `Kickoff request failed for ${task.taskKey}.` });
      }
    },
    [router, showToast],
  );

  const handleArchive = useCallback(
    async (task: EngineeringTask) => {
      const previous = tasks;
      setTasks((current) => current.filter((item) => item.id !== task.id));
      setDrawerOpen(false);
      setLiveAnnouncement(`Archived ${task.taskKey}.`);

      try {
        const response = await fetch(`/api/admin/board/tasks/${task.id}`, {
          method: "DELETE",
        });
        if (response.status === 401) {
          router.refresh();
          return;
        }
        if (!response.ok) {
          throw new Error("Archive failed");
        }
        showToast({ tone: "info", message: `Archived ${task.taskKey}.` });
      } catch {
        setTasks(previous);
        showToast({ tone: "error", message: `Could not archive ${task.taskKey}.` });
      }
    },
    [tasks, router, showToast],
  );

  const handleDrawerSave = useCallback(
    async (values: CardFormValues) => {
      setDrawerSaving(true);
      setDrawerError(null);

      try {
        if (drawerMode === "create") {
          const response = await fetch("/api/admin/board/tasks", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              title: values.title,
              taskKey: values.taskKey.trim() || undefined,
              status: values.status,
              priority: values.priority,
              owner: values.owner,
              ownerLabel: values.ownerLabel.trim() || null,
              category: values.category.trim() || null,
              notes: values.notes,
              isBlocked: values.isBlocked,
              blockedReason: values.isBlocked ? values.blockedReason.trim() || null : null,
            }),
          });

          if (response.status === 401) {
            router.refresh();
            return;
          }
          const data = (await response.json().catch(() => null)) as
            | { task?: EngineeringTask; kickoff?: KickoffSummary; error?: string }
            | null;

          if (!response.ok || !data?.task) {
            setDrawerError(data?.error ?? "Could not create card");
            return;
          }

          setTasks((current) => [...current, data.task!]);
          setDrawerOpen(false);
          setLiveAnnouncement(`Created ${data.task.taskKey}.`);
          const kickoffNotice = kickoffToastMessage(data.task.taskKey, data.kickoff);
          if (kickoffNotice) {
            showToast(kickoffNotice);
          } else {
            showToast({ tone: "success", message: `Created ${data.task.taskKey}.` });
          }
          return;
        }

        if (!editingTask) return;

        const response = await fetch(`/api/admin/board/tasks/${editingTask.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            version: editingTask.version,
            title: values.title,
            taskKey: values.taskKey.trim() || undefined,
            status: values.status,
            priority: values.priority,
            owner: values.owner,
            ownerLabel: values.ownerLabel.trim() || null,
            category: values.category.trim() || null,
            notes: values.notes,
            isBlocked: values.isBlocked,
            blockedReason: values.isBlocked ? values.blockedReason.trim() || null : null,
          }),
        });

        if (response.status === 401) {
          router.refresh();
          return;
        }
        const data = (await response.json().catch(() => null)) as
          | { task?: EngineeringTask; kickoff?: KickoffSummary; error?: string; code?: string }
          | null;

        if (response.status === 409 && data?.code === "version_conflict" && data.task) {
          setTasks((current) =>
            current.map((item) => (item.id === data.task!.id ? data.task! : item)),
          );
          setEditingTask(data.task);
          setDrawerError("This card changed on another session. Latest version loaded; review and save again.");
          return;
        }

        if (!response.ok || !data?.task) {
          setDrawerError(data?.error ?? "Could not save changes");
          return;
        }

        setTasks((current) =>
          current.map((item) => (item.id === data.task!.id ? data.task! : item)),
        );
        setDrawerOpen(false);
        setLiveAnnouncement(`Updated ${data.task.taskKey}.`);

        const kickoffNotice = kickoffToastMessage(data.task.taskKey, data.kickoff);
        if (kickoffNotice) {
          showToast(kickoffNotice);
        } else {
          showToast({ tone: "success", message: `Saved ${data.task.taskKey}.` });
        }
      } catch {
        setDrawerError("Network error while saving");
      } finally {
        setDrawerSaving(false);
      }
    },
    [drawerMode, editingTask, router, showToast],
  );

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await fetch("/api/auth/discord/logout", {
        method: "POST",
        credentials: "same-origin",
      });
    } finally {
      router.refresh();
    }
  }

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>

      <header className="sticky top-0 z-40 border-b border-[var(--border-main)] bg-[var(--bg-nav)]/95 backdrop-blur">
        <div className="mx-auto flex w-full max-w-[1800px] flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
          <div className="flex items-center gap-3">
            <CrestIcon />
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--text-muted)]">
                Chaos Dynasty Admin
              </p>
              <h1 className="brand-wordmark text-xl font-bold leading-none text-[var(--text-primary)]">
                Engineering Board
              </h1>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <ThemeToggle />
            <button
              type="button"
              onClick={fetchBoard}
              disabled={refreshing}
              className="cursor-pointer rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent-primary)] disabled:opacity-50"
            >
              {refreshing ? "Refreshing..." : "Refresh"}
            </button>
            <button
              type="button"
              onClick={() => {
                setDrawerMode("create");
                setEditingTask(null);
                setDrawerError(null);
                setDrawerOpen(true);
              }}
              className="cursor-pointer rounded-lg bg-[var(--accent-primary)] px-3.5 py-1.5 text-xs font-bold text-[var(--accent-ink)] hover:opacity-90"
            >
              Add Card
            </button>
            <button
              type="button"
              onClick={handleLogout}
              disabled={loggingOut}
              className="cursor-pointer rounded-lg border border-[var(--border-main)] px-3 py-1.5 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              {loggingOut ? "Signing out..." : "Log Out"}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1800px] px-4 py-4 sm:px-6">
        <section className="cd-card mb-4 flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            {allColumns.map((col) => (
              <div
                key={col.status}
                className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs"
              >
                <span className="text-[var(--text-secondary)]">{col.shortLabel}</span>
                <span className="font-mono-tabular font-bold text-[var(--text-primary)]">
                  {col.tasks.length}
                </span>
              </div>
            ))}
          </div>
          <p className="text-xs text-[var(--text-muted)]">
            Last updated: {lastUpdatedIso ? formatEtTimestamp(lastUpdatedIso) : "No cards yet"}
          </p>
        </section>

        <section className="mb-4 flex flex-wrap items-center gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Owner
            </span>
            <button
              type="button"
              onClick={() => setOwnerFilter("all")}
              className={`cursor-pointer rounded-full border px-2.5 py-1 text-xs font-semibold transition ${
                ownerFilter === "all"
                  ? "border-[var(--accent-stroke)] bg-[var(--accent-tint)] text-[var(--accent-primary)]"
                  : "border-[var(--border-main)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
              }`}
            >
              All
            </button>
            {BOARD_OWNERS.map((owner) => (
              <button
                key={owner}
                type="button"
                onClick={() => setOwnerFilter(owner)}
                className={`cursor-pointer rounded-full border px-2.5 py-1 text-xs font-semibold transition ${
                  ownerFilter === owner
                    ? "border-[var(--accent-stroke)] bg-[var(--accent-tint)] text-[var(--accent-primary)]"
                    : "border-[var(--border-main)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                }`}
              >
                {OWNER_LABELS[owner]}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Priority
            </span>
            <button
              type="button"
              onClick={() => setPriorityFilter("all")}
              className={`cursor-pointer rounded-full border px-2.5 py-1 text-xs font-semibold transition ${
                priorityFilter === "all"
                  ? "border-[var(--accent-stroke)] bg-[var(--accent-tint)] text-[var(--accent-primary)]"
                  : "border-[var(--border-main)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
              }`}
            >
              All
            </button>
            {BOARD_PRIORITIES.map((priority) => (
              <button
                key={priority}
                type="button"
                onClick={() => setPriorityFilter(priority)}
                className={`cursor-pointer rounded-full border px-2.5 py-1 text-xs font-semibold transition ${
                  priorityFilter === priority
                    ? "border-[var(--accent-stroke)] bg-[var(--accent-tint)] text-[var(--accent-primary)]"
                    : "border-[var(--border-main)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                }`}
              >
                {PRIORITY_LABELS[priority]}
              </button>
            ))}
          </div>

          <div className="ml-auto w-full sm:w-64">
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search key or title..."
              aria-label="Search tasks by key or title"
              className="w-full rounded-lg border border-[var(--border-main)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-primary)] focus:outline-none"
            />
          </div>
        </section>

        {toast ? (
          <div
            role="status"
            className={`mb-4 flex items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-xs font-medium ${
              toast.tone === "error"
                ? "border-[var(--status-not)]/40 bg-[var(--status-not-bg)] text-[var(--status-not)]"
                : toast.tone === "success"
                  ? "border-[var(--status-ready)]/40 bg-[var(--status-ready-bg)] text-[var(--status-ready)]"
                  : "border-[var(--accent-stroke)] bg-[var(--accent-tint)] text-[var(--accent-primary)]"
            }`}
          >
            <span>{toast.message}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="cursor-pointer text-[11px] font-bold underline"
            >
              Dismiss
            </button>
          </div>
        ) : null}

        <section className="flex flex-col gap-3 md:flex-row md:items-start md:overflow-x-auto md:pb-6">
          {visibleColumns.map((col) => {
            const isDone = col.status === "done";
            const isCollapsed = isDone && doneCollapsed;
            const isActiveKickoff = col.status === "active_kickoff";
            const isDragTarget = dragOverColumn === col.status;

            return (
              <div
                key={col.status}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOverColumn(col.status);
                }}
                onDragLeave={() => {
                  if (dragOverColumn === col.status) {
                    setDragOverColumn(null);
                  }
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  void handleDropOnColumn(col.status);
                }}
                className={`flex flex-col rounded-2xl border transition ${
                  isCollapsed
                    ? "md:w-20 md:shrink-0"
                    : "w-full md:w-[295px] md:shrink-0 xl:min-w-[260px] xl:flex-1"
                } ${
                  isDragTarget
                    ? "border-[var(--accent-primary)] bg-[var(--accent-tint)]/30"
                    : isActiveKickoff
                      ? "border-[var(--accent-stroke)] bg-[var(--bg-row-alt)]"
                      : "border-[var(--border-main)] bg-[var(--bg-row-alt)]"
                }`}
              >
                <div className="sticky top-[57px] z-20 flex items-center justify-between gap-2 rounded-t-2xl border-b border-[var(--border-main)] bg-[var(--bg-elevated)] px-3.5 py-3 md:static">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h2 className="font-display truncate text-base font-bold uppercase tracking-wide text-[var(--text-primary)]">
                        {isCollapsed ? "Done" : col.label}
                      </h2>
                      <span className="font-mono-tabular rounded-full border border-[var(--border-main)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] font-bold text-[var(--text-secondary)]">
                        {col.tasks.length}
                      </span>
                    </div>
                    {!isCollapsed ? (
                      <p className="mt-0.5 truncate text-[11px] text-[var(--text-muted)]">
                        {col.description}
                      </p>
                    ) : null}
                  </div>
                  {isDone ? (
                    <button
                      type="button"
                      onClick={() => setDoneCollapsed((prev) => !prev)}
                      className="cursor-pointer rounded-md border border-[var(--border-main)] bg-[var(--bg-surface)] px-2 py-1 text-[10px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      {isCollapsed ? "Show" : "Hide"}
                    </button>
                  ) : null}
                </div>

                {!isCollapsed ? (
                  <div className="flex min-h-[140px] flex-col gap-2.5 p-2.5">
                    {col.tasks.length === 0 ? (
                      <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-[var(--border-main)] px-3 py-8 text-center text-xs text-[var(--text-muted)]">
                        {isActiveKickoff
                          ? "Drag a card here to wake the team"
                          : "No cards in this column"}
                      </div>
                    ) : (
                      col.tasks.map((task, idx) => (
                        <BoardCard
                          key={task.id}
                          task={task}
                          index={idx}
                          columnLength={col.tasks.length}
                          isDragging={draggedTaskId === task.id}
                          dropIndicator={
                            dragOverCardId === task.id ? dragOverPosition : null
                          }
                          onDragStart={(t) => setDraggedTaskId(t.id)}
                          onDragOverCard={(t, pos) => {
                            setDragOverColumn(t.status);
                            setDragOverCardId(t.id);
                            setDragOverPosition(pos);
                          }}
                          onDropOnCard={(t, pos) => {
                            void handleDropOnCard(t, pos);
                          }}
                          onDragEnd={clearDragState}
                          onEdit={(t) => {
                            setDrawerMode("edit");
                            setEditingTask(t);
                            setDrawerError(null);
                            setDrawerOpen(true);
                          }}
                          onMoveToColumn={(t, target) => {
                            void handleMoveToColumn(t, target);
                          }}
                          onMoveInColumn={(t, dir) => {
                            void handleMoveInColumn(t, dir);
                          }}
                          onRetryKickoff={(t, mode) => {
                            void handleRetryKickoff(t, mode);
                          }}
                          onArchive={(t) => {
                            void handleArchive(t);
                          }}
                        />
                      ))
                    )}
                  </div>
                ) : null}
              </div>
            );
          })}
        </section>
      </main>

      <CardDrawer
        open={drawerOpen}
        mode={drawerMode}
        task={editingTask}
        saving={drawerSaving}
        error={drawerError}
        onClose={() => setDrawerOpen(false)}
        onSave={handleDrawerSave}
        onArchive={handleArchive}
      />
    </div>
  );
}
